"""Exercise the FM-U8 bridge with a mocked goahead and real stdio pipes."""

import base64
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import subprocess
import sys
from threading import Thread
import unittest
from urllib.parse import parse_qs


BRIDGE = Path(__file__).with_name('fm_lpac_bridge.py')
DEFAULT_AID = 'A0000005591010FFFFFFFF8900000100'
CUSTOM_AID = 'A0000005591010FFFFFFFF8900000177'


class MockGoAhead(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def handle_request(self):
        try:
            method, path, form, reply, headers = self.server.expected.popleft()
            assert self.command == method and self.path == path
            assert self.headers['Referer'] == self.server.origin + '/index.html'
            if form is not None:
                payload = self.rfile.read(int(self.headers['Content-Length'])).decode('ascii')
                assert parse_qs(payload) == {key: [value] for key, value in form.items()}
                assert self.headers['Content-Type'].startswith('application/x-www-form-urlencoded')
            if self.server.logged_in:
                assert self.headers['Cookie'] == 'session=mock'
            if 'Set-Cookie' in headers:
                self.server.logged_in = True
            data = reply if isinstance(reply, bytes) else json.dumps(reply).encode('utf-8')
            self.send_response(200)
            for key, value in headers.items():
                self.send_header(key, value)
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        except Exception as error:
            self.server.errors.append(repr(error))
            self.send_error(500)

    do_GET = do_POST = handle_request


class BridgeTest(unittest.TestCase):
    def setUp(self):
        self.server = ThreadingHTTPServer(('127.0.0.1', 0), MockGoAhead)
        self.server.origin = f'http://127.0.0.1:{self.server.server_port}'
        self.server.expected = deque()
        self.server.errors = []
        self.server.logged_in = False
        self.thread = Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.thread.join, 5)
        self.addCleanup(self.server.shutdown)

    def expect_status(self, status):
        self.server.expected.append(('GET', '/goform/goform_get_cmd_process?isTest=false&cmd=loginfo&multi_data=1',
                                     None, {'loginfo': status}, {}))

    def expect_post(self, action, form, result, headers=None):
        reply = result if isinstance(result, bytes) else {'result': result}
        self.server.expected.append(('POST', '/goform/goform_set_cmd_process',
                                     {'isTest': 'false', 'goformId': action, **form}, reply, headers or {}))

    def expect_at(self, command, result):
        self.expect_post('EXECUTE_AT_COMMAND', {'at_cmd': command}, result)

    def expect_csim(self, command, response):
        self.expect_at(f'AT+CSIM={len(command)},{command}', f'\r\n+CSIM: {len(response)},{response}\r\n\r\nOK\r\n')

    def env(self, **overrides):
        env = os.environ.copy()
        for key in ('FM_PASSWORD', 'FM_ESIM_AID', 'LPAC_CUSTOM_ISD_R_AID', 'LPAC_APDU'):
            env.pop(key, None)
        return {**env, 'FM_HOST': self.server.origin, 'PYTHONIOENCODING': 'utf-8', **overrides}

    def run_stdio(self, steps, **env):
        lines = ''.join(json.dumps({'type': 'apdu', 'payload': {'func': func, 'param': param}}) + '\n'
                        for func, param, _response in steps)
        result = subprocess.run([sys.executable, str(BRIDGE)], input=lines, capture_output=True,
                                text=True, encoding='utf-8', env=self.env(**env), timeout=15)
        self.assertEqual(result.returncode, 0, result.stderr)
        expected = [{'type': 'apdu', 'payload': response} for _func, _param, response in steps]
        self.assertEqual([json.loads(line) for line in result.stdout.splitlines()], expected)
        self.assertFalse(self.server.errors)
        self.assertFalse(self.server.expected)
        return result

    def test_login_custom_aid_stale_recovery_and_apdu_continuations(self):
        password = 'Mock密码&+='
        encoded = base64.b64encode(password.encode()).decode()
        self.expect_status('no')
        self.expect_post('LOGIN', {'password': encoded}, '0', {'Set-Cookie': 'session=mock; Path=/'})
        self.expect_at(f'AT+CCHO="{CUSTOM_AID}"', '\r\n+CME ERROR: 15\r\n')
        for channel in (1, 2, 3):
            self.expect_at(f'AT+CCHC={channel}', '\r\nOK\r\n' if channel < 3 else '\r\nERROR\r\n')
        self.expect_at(f'AT+CCHO="{CUSTOM_AID}"', b'{"result":"\r\n1\r\n\r\nOK\r\n"}')
        self.expect_at(f'AT+CCHO="{CUSTOM_AID}"', '\r+ CCHO ignored\r+CCHO: 2\rOK\r')
        apdu = '81E29100FF' + 'AB' * 255 + '00'
        prefix = '12' * 164
        self.expect_csim(apdu, prefix + '6100')
        self.expect_csim('81C0000000', '6C80')
        self.expect_csim('81C0000080', '34' * 128 + '6101')
        self.expect_csim('81C0000001', '569000')
        self.expect_csim('82A40000020102', '6C10')
        self.expect_csim('82A4000002010210', '6A82')
        self.expect_at('AT+CCHC=1', '\r\nOK\r\n')
        self.expect_at('AT+CCHC=2', '\r\nOK\r\n')
        result = self.run_stdio([
            ('connect', None, {'ecode': 0}),
            ('logic_channel_open', DEFAULT_AID.lower(), {'ecode': 1}),
            ('logic_channel_open', DEFAULT_AID, {'ecode': 2}),
            ('transmit', apdu.lower(), {'ecode': 0, 'data': prefix + '34' * 128 + '569000'}),
            ('transmit', '82A40000020102', {'ecode': 0, 'data': '6A82'}),
            ('logic_channel_close', '01', {'ecode': 0}),
            ('disconnect', None, {'ecode': 0}),
        ], FM_PASSWORD=password, FM_ESIM_AID=CUSTOM_AID.lower())
        self.assertEqual(result.stderr, '')
        self.assertNotIn(password, result.stdout)
        self.assertNotIn(encoded, result.stdout)

    def test_no_login_needed_eof_closes_channel_and_validates_requests(self):
        self.expect_status('ok')
        self.expect_at(f'AT+CCHO="{DEFAULT_AID}"', '\r\n3\r\n\r\nOK\r\n')
        self.expect_csim('83CA0000', '6C14')
        self.expect_csim('83CA000014', 'AA9000')
        self.expect_at('AT+CCHC=3', '\r\nOK\r\n')
        self.run_stdio([
            ('transmit', '83CA0000', {'ecode': -1}),
            ('connect', None, {'ecode': 0}),
            ('logic_channel_open', 'AABB', {'ecode': -1}),
            ('logic_channel_open', DEFAULT_AID, {'ecode': 3}),
            ('logic_channel_close', '02', {'ecode': -1}),
            ('transmit', '83CA0000', {'ecode': 0, 'data': 'AA9000'}),
        ])

    def test_login_required_and_lpac_error_code(self):
        self.expect_status('no')
        result = self.run_stdio([('connect', None, {'ecode': -1}), ('disconnect', None, {'ecode': 0})])
        self.assertIn('Set FM_PASSWORD', result.stderr)

    def test_launcher_forwards_result_and_sets_lpac_backend(self):
        self.expect_status('ok')
        child = '''
import json, os, sys
assert os.environ['LPAC_APDU'] == 'stdio'
assert os.environ['LPAC_CUSTOM_ISD_R_AID'] == sys.argv[1]
assert 'FM_PASSWORD' not in os.environ
for func in ('connect', 'disconnect'):
    sys.stdout.buffer.write((json.dumps({'type': 'apdu', 'payload': {'func': func, 'param': None}}) + '\\r\\r\\n').encode())
    sys.stdout.buffer.flush()
    assert json.loads(input()) == {'type': 'apdu', 'payload': {'ecode': 0}}
sys.stdout.buffer.write((json.dumps({'type': 'lpa', 'payload': {'code': 0}}) + '\\r\\r\\n').encode())
sys.stdout.buffer.flush()
'''
        result = subprocess.run([sys.executable, str(BRIDGE), sys.executable, '-c', child, CUSTOM_AID],
                                capture_output=True, text=True, encoding='utf-8', timeout=15,
                                env=self.env(FM_PASSWORD='mock', FM_ESIM_AID=CUSTOM_AID))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stderr, '')
        self.assertEqual(json.loads(result.stdout), {'type': 'lpa', 'payload': {'code': 0}})
        self.assertFalse(self.server.errors)
        self.assertFalse(self.server.expected)


if __name__ == '__main__':
    unittest.main(verbosity=2)
