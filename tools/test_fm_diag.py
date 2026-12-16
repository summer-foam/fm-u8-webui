import unittest
from unittest.mock import patch

import fm_diag


class DiagnosticsTest(unittest.TestCase):
    def test_busybox_output(self):
        parts = fm_diag.parse_sections('''noise\r\n@@FM memory\r\nMem: 23696 21376 2320 0 0 4720\r\n
-/+ buffers/cache: 16656 7040
Swap: 12284 20 12264
@@FM mounts
rootfs / rootfs rw 0 0
/dev/root / jffs2 ro,relatime 0 0
@@FM radio_powerpercent
wlan0     get_mib:40
@@FM service_fm-ctld
running
@@FM processes
33 fm-ctld 212
@@FM sim_present
no
''')
        report = fm_diag.report(parts)
        self.assertEqual(report['memory'], {'total_kib': 23696, 'available_kib': 7040, 'swap_used_kib': 20})
        self.assertTrue(report['root_read_only'])
        self.assertEqual(report['wifi_rf']['powerpercent'], '40')
        self.assertEqual(report['services']['fm-ctld'], 'running')
        self.assertEqual(report['processes'][0]['rss_kib'], 212)
        self.assertFalse(report['modem']['sim_identifier_present'])

    def test_health_rejects_invalid_lan_address(self):
        with patch('urllib.request.build_opener') as opener:
            self.assertFalse(fm_diag.probe_health('192.168.0.1/example')['ok'])
            opener.assert_not_called()

    def test_sim_absent_ignores_cached_iccid(self):
        data = fm_diag.report({'nv_modem_main_state': 'modem_sim_undetected',
                               'sim_present': 'yes', 'sim_iccid_tail': '0000'})['modem']
        self.assertFalse(data['sim_identifier_present'])
        self.assertIsNone(data['active_iccid_last4'])
        self.assertEqual(data['esim_profile_status'], 'no_sim')


if __name__ == '__main__':
    unittest.main()
