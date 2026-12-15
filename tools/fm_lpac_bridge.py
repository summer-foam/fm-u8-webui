"""Bridge the lpac APDU stdio backend to the FM-U8 WebUI."""

import base64
import http.cookiejar
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request


class BridgeError(Exception):
    pass


def hex_param(value, minimum, maximum=None):
    if (not isinstance(value, str) or not re.fullmatch(r'(?:[0-9A-Fa-f]{2})+', value)
            or len(value) < 2 * minimum or (maximum is not None and len(value) > 2 * maximum)):
        raise BridgeError('Invalid hexadecimal APDU parameter')
    return value.upper()


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class GoAhead:
    def __init__(self, host, password):
        parsed = urllib.parse.urlsplit(host)
        if (parsed.scheme not in ('http', 'https') or not parsed.hostname or parsed.username is not None
                or parsed.path not in ('', '/') or parsed.query or parsed.fragment):
            raise BridgeError('FM_HOST must be an HTTP(S) origin')
        self.origin = f'{parsed.scheme}://{parsed.netloc}'
        self.password = password
        self.opener = urllib.request.build_opener(
            urllib.request.ProxyHandler({}), NoRedirect(),
            urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()),
        )

    def request(self, path, form=None, timeout=10):
        headers = {'Referer': self.origin + '/index.html'}
        body = None
        if form is not None:
            body = urllib.parse.urlencode(form).encode('ascii')
            headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8'
        request = urllib.request.Request(self.origin + '/goform/goform_' + path, body, headers)
        try:
            with self.opener.open(request, timeout=timeout) as response:
                text = response.read().decode('utf-8', errors='replace')
        except (OSError, ValueError) as error:
            raise BridgeError('FM-U8 HTTP request failed') from error
        try:
            # Some builds embed modem CR/LF directly in the JSON result string.
            return json.loads(text, strict=False)
        except ValueError:
            return {'result': text}

    def set(self, action, timeout=10, **fields):
        data = self.request('set_cmd_process', {'isTest': 'false', 'goformId': action, **fields}, timeout)
        return data.get('result') if isinstance(data, dict) else None

    def login(self):
        data = self.request('get_cmd_process?isTest=false&cmd=loginfo&multi_data=1')
        if isinstance(data, dict) and data.get('loginfo') == 'ok':
            return
        if not self.password:
            raise BridgeError('FM-U8 requires login. Set FM_PASSWORD')
        password = base64.b64encode(self.password.encode('utf-8')).decode('ascii')
        if str(self.set('LOGIN', password=password)) not in ('0', '4'):
            raise BridgeError('FM-U8 login rejected')

    def at(self, command, timeout=10):
        response = self.set('EXECUTE_AT_COMMAND', timeout, at_cmd=command)
        if not isinstance(response, str):
            raise BridgeError('Invalid AT response from FM-U8')
        return response.replace('\r\n', '\n').replace('\r', '\n')


def correct_le(apdu, length):
    size = len(apdu) // 2
    if size <= 5:
        return apdu[:8] + length
    lc = int(apdu[8:10], 16)
    if lc:
        if size in (5 + lc, 6 + lc):
            return apdu[:2 * (5 + lc)] + length
    else:
        if size == 7:
            return apdu[:10] + ('00' + length if length != '00' else '0100')
        if size > 7:
            lc = int(apdu[10:14], 16)
            if lc and size in (7 + lc, 9 + lc):
                return apdu[:2 * (7 + lc)] + ('00' + length if length != '00' else '0100')
    raise BridgeError('Cannot correct Le on malformed APDU')


class Bridge:
    def __init__(self, device, aid=None):
        self.device = device
        self.aid = hex_param(aid.strip(), 5, 16) if aid is not None else None
        self.channels = set()
        self.connected = False

    def close_channel(self, channel):
        result = self.device.at(f'AT+CCHC={channel}', timeout=3)
        if not re.search(r'^OK[ \t]*$', result, re.M) or 'ERROR' in result.upper():
            raise BridgeError('FM-U8 could not close the logical channel')
        self.channels.discard(channel)

    def cleanup(self, channels):
        failed = []
        for channel in sorted(channels):
            try:
                self.close_channel(channel)
            except BridgeError:
                failed.append(channel)
        return failed

    def open_once(self, aid):
        result = self.device.at(f'AT+CCHO="{aid}"')
        match = re.search(r'^(?:\+CCHO:[ \t]*)?(\d+)[ \t]*$', result, re.M)
        if match and 'ERROR' not in result.upper():
            channel = int(match[1])
            if 1 <= channel <= 3:
                self.channels.add(channel)
                return channel
            if 3 < channel <= 19:
                self.channels.add(channel)
                self.close_channel(channel)
        return None

    def open_channel(self, aid):
        channel = self.open_once(aid)
        if channel is None:
            self.cleanup({1, 2, 3} - self.channels)
            channel = self.open_once(aid)
        if channel is None:
            raise BridgeError('FM-U8 could not open an eSIM channel. Check the card and ISD-R AID')
        return channel

    def transmit(self, apdu):
        data = []
        cla = apdu[:2]
        for _ in range(40):
            result = self.device.at(f'AT+CSIM={len(apdu)},{apdu}')
            match = re.search(r'^\+CSIM:[ \t]*(\d+),[ \t]*"?([0-9A-Fa-f]+)"?[ \t]*$', result, re.M)
            if not match or 'ERROR' in result.upper():
                raise BridgeError('FM-U8 APDU exchange failed')
            length, response = match.groups()
            if len(response) != int(length):
                raise BridgeError('FM-U8 APDU response length mismatch')
            response = hex_param(response, 2)
            status = response[-4:]
            if status.startswith('6C'):
                apdu = correct_le(apdu, status[2:])
                continue
            data.append(response[:-4])
            if not status.startswith('61'):
                return ''.join(data) + status
            apdu = cla + 'C00000' + status[2:]
        raise BridgeError('FM-U8 APDU continuation limit exceeded')

    def disconnect(self):
        self.connected = False
        if self.cleanup(self.channels):
            raise BridgeError('FM-U8 could not clean up the remaining logical channels')

    def dispatch(self, message):
        if not isinstance(message, dict) or message.get('type') != 'apdu' or not isinstance(message.get('payload'), dict):
            raise BridgeError('Invalid lpac APDU message')
        payload = message['payload']
        func = payload.get('func')
        param = payload.get('param')
        if func in ('connect', 'disconnect'):
            if param is not None:
                raise BridgeError('lpac connect/disconnect expects null')
            if func == 'connect':
                if not self.connected:
                    self.device.login()
                    self.connected = True
            else:
                self.disconnect()
            return {'ecode': 0}
        if not self.connected:
            raise BridgeError('lpac APDU transport is disconnected')
        if func == 'logic_channel_open':
            aid = hex_param(param, 5, 16)
            return {'ecode': self.open_channel(self.aid or aid)}
        if func == 'logic_channel_close':
            channel = int(hex_param(param, 1, 1), 16)
            if channel not in self.channels:
                raise BridgeError('Logical channel is not open in this session')
            self.close_channel(channel)
            return {'ecode': 0}
        if func == 'transmit':
            return {'ecode': 0, 'data': self.transmit(hex_param(param, 4, 65544))}
        raise BridgeError('Unknown lpac APDU function')


def serve(bridge, incoming, outgoing, forward_lpa=False):
    for line in incoming:
        if not line.strip():
            continue
        try:
            message = json.loads(line)
            if forward_lpa and isinstance(message, dict) and message.get('type') != 'apdu':
                print(line.rstrip('\r\n'), flush=True)
                continue
            response = bridge.dispatch(message)
        except (ValueError, BridgeError) as error:
            detail = str(error) if isinstance(error, BridgeError) else 'Invalid lpac JSON input'
            print(f'FM-U8 bridge: {detail}', file=sys.stderr, flush=True)
            response = {'ecode': -1}
        print(json.dumps({'type': 'apdu', 'payload': response}, separators=(',', ':')), file=outgoing, flush=True)


def main(args):
    bridge = None
    try:
        bridge = Bridge(GoAhead(os.getenv('FM_HOST') or 'http://192.168.0.1', os.getenv('FM_PASSWORD')),
                        os.getenv('FM_ESIM_AID') or os.getenv('LPAC_CUSTOM_ISD_R_AID') or None)
        if not args:
            serve(bridge, sys.stdin, sys.stdout)
            return 0
        env = os.environ.copy()
        env.pop('FM_PASSWORD', None)
        env['LPAC_APDU'] = 'stdio'
        if bridge.aid:
            env['LPAC_CUSTOM_ISD_R_AID'] = bridge.aid
        with subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                              encoding='utf-8', bufsize=1, env=env) as process:
            try:
                serve(bridge, process.stdout, process.stdin, forward_lpa=True)
            except BaseException:
                process.terminate()
                raise
            return process.wait()
    except (OSError, ValueError, BridgeError) as error:
        detail = str(error) if isinstance(error, BridgeError) else 'Could not configure or run lpac transport'
        print(f'FM-U8 bridge: {detail}', file=sys.stderr)
        return 1
    finally:
        if bridge is not None:
            try:
                bridge.disconnect()
            except BridgeError as error:
                print(f'FM-U8 bridge: {error}', file=sys.stderr)


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
