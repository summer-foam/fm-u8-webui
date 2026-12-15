"""Unit tests for the interactive FM-U8 eSIM manager."""

import io
from pathlib import Path
import sys
import unittest

TOOLS_DIR = Path(__file__).resolve().parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

import esim_manager as mgr  # noqa: E402


class FakeSession:
    def __init__(self, responses=None, status=None):
        self.host = 'http://192.168.0.1'
        self.password = None
        self.aid = None
        self.responses = list(responses or [])
        self.status = status or {
            'loginfo': 'ok',
            'modem_main_state': 'modem_init_complete',
            'ziccid': '8986000000000000001',
            'network_provider': 'DemoCarrier',
        }
        self.calls = []
        self.rebooted = False

    def ensure_login(self, ask_password=None):
        return self.status

    def reconfigure(self, host=None, password=None, aid=..., reset_device=False):
        if host is not None:
            self.host = host
        if password is not None:
            self.password = password
        if aid is not ...:
            self.aid = aid.upper() if aid else None

    def run_lpac(self, args, on_progress=None):
        self.calls.append(list(args))
        if on_progress:
            on_progress('es9p_initiate_authentication', 'ok')
        return self.responses.pop(0) if self.responses else {}

    def reboot_device(self, wait=True, on_tick=None):
        self.rebooted = True
        return True


def make_inputs(*answers):
    it = iter(answers)
    return lambda _prompt='': next(it)


class EsimManagerTest(unittest.TestCase):
    def test_parse_activation_code_and_download_args(self):
        parsed = mgr.parse_activation_code('LPA:1$rsp.example.com$MATCH-123$$1')
        self.assertEqual(parsed['smdp'], 'rsp.example.com')
        self.assertEqual(parsed['matching_id'], 'MATCH-123')
        self.assertTrue(parsed['confirm_required'])

        with self.assertRaises(ValueError):
            mgr.parse_activation_code('http://not-lpa')
        with self.assertRaises(ValueError):
            mgr.parse_activation_code('LPA:1$$MATCH-ONLY')

        self.assertEqual(
            mgr.build_download_args(activation='LPA:1$a$b', confirm_code='1234', imei='861234567890123'),
            ['profile', 'download', '-a', 'LPA:1$a$b', '-c', '1234', '-i', '861234567890123'],
        )
        self.assertEqual(
            mgr.build_download_args(smdp='rsp.example.com', matching_id='M1'),
            ['profile', 'download', '-s', 'rsp.example.com', '-m', 'M1'],
        )

    def test_display_helpers(self):
        buf = io.StringIO()
        mgr.display_profiles([
            {'iccid': '8986000000000000001', 'profileState': 'enabled', 'profileNickname': 'DemoA', 'serviceProviderName': 'CarrierA', 'profileName': 'ProfileA'},
            {'iccid': '89860000000000000022', 'profileState': 'disabled', 'profileNickname': 'DemoB', 'serviceProviderName': 'CarrierB', 'profileName': 'ProfileB'},
        ], modem_iccid='8986000000000000001', out=buf)
        text = buf.getvalue()
        self.assertIn('[启用] DemoA', text)
        self.assertIn('[停用] DemoB', text)
        self.assertNotIn('待重启生效', text)

        buf2 = io.StringIO()
        mgr.display_chip_info({
            'eidValue': '89049032000000000000000000000001',
            'EUICCInfo2': {
                'svn': '2.2.2',
                'profileVersion': '2.3.1',
                'euiccFirmwareVer': '32.33.0',
                'globalplatformVersion': '2.3.0',
                'ts102241Version': '15.0.0',
                'extCardResource': {'freeNonVolatileMemory': 205162, 'freeVolatileMemory': 3874},
                'euiccCiPKIdListForVerification': ['81370f5125d0b1d408d4c3b232e6d25e795bebfb'],
            },
            'EuiccConfiguredAddresses': {'defaultDpAddress': None, 'rootDsAddress': ''},
        }, out=buf2)
        chip_text = buf2.getvalue()
        self.assertIn('[ESTKme]', chip_text)
        self.assertIn('200.4 KB', chip_text)
        self.assertIn('GSMA RSP2 Root CI1', chip_text)

    def test_download_flow(self):
        session = FakeSession(responses=[{}])
        buf = io.StringIO()
        mgr.action_download(
            session,
            input_fn=make_inputs('LPA:1$rsp.example.com$ABC', '', '', 'y'),
            out=buf,
        )
        self.assertEqual(session.calls, [['profile', 'download', '-a', 'LPA:1$rsp.example.com$ABC']])
        self.assertIn('[进度] es9p_initiate_authentication', buf.getvalue())
        self.assertIn('下载成功', buf.getvalue())

    def test_switch_uses_refresh_zero_and_optional_reboot(self):
        profiles = [
            {'iccid': '8986000000000000001', 'profileState': 'enabled', 'profileNickname': 'DemoA'},
            {'iccid': '89860000000000000022', 'profileState': 'disabled', 'profileNickname': 'DemoB'},
        ]
        session = FakeSession(responses=[profiles, {}])
        buf = io.StringIO()
        mgr.action_switch(session, input_fn=make_inputs('2', 'y', 'y'), out=buf)
        self.assertEqual(session.calls, [
            ['profile', 'list'],
            ['profile', 'enable', '89860000000000000022', '0'],
        ])
        self.assertTrue(session.rebooted)

    def test_delete_blocks_enabled_and_requires_DELETE_confirmation(self):
        profiles = [
            {'iccid': '8986000000000000001', 'profileState': 'enabled', 'profileNickname': 'DemoA'},
            {'iccid': '89860000000000000022', 'profileState': 'disabled', 'profileNickname': 'DemoB'},
        ]
        session = FakeSession(responses=[profiles, profiles, profiles, {}])
        buf = io.StringIO()
        # 1) Enabled profile is blocked
        mgr.action_delete(session, input_fn=make_inputs('1'), out=buf)
        self.assertEqual(len(session.calls), 1)
        self.assertIn('请先在菜单 [4] 中停用', buf.getvalue())
        # 2) Wrong confirmation word cancels delete
        mgr.action_delete(session, input_fn=make_inputs('2', 'yes'), out=buf)
        self.assertEqual(len(session.calls), 2)
        # 3) Exact DELETE executes delete
        mgr.action_delete(session, input_fn=make_inputs('2', 'DELETE', 'n'), out=buf)
        self.assertEqual(session.calls[-1], ['profile', 'delete', '89860000000000000022'])

    def test_notifications_process_and_remove(self):
        notifs = [
            {'seqNumber': 183, 'profileManagementOperation': 'enable', 'iccid': '8981', 'notificationAddress': 'a.example'},
        ]
        session = FakeSession(responses=[notifs, {}, notifs, {}])
        buf = io.StringIO()
        mgr.action_notifications(session, input_fn=make_inputs('1', '183', 'y'), out=buf)
        self.assertEqual(session.calls[-1], ['notification', 'process', '183', '-r'])
        mgr.action_notifications(session, input_fn=make_inputs('3', '183', 'y'), out=buf)
        self.assertEqual(session.calls[-1], ['notification', 'remove', '183'])


if __name__ == '__main__':
    unittest.main(verbosity=2)
