#!/usr/bin/env python3
"""Read-only FM-U8 diagnostics over ADB, with a LAN HTTP health probe."""

import argparse
import ipaddress
import json
from pathlib import Path
import subprocess
import sys
import urllib.error
import urllib.request


ROOT = Path(__file__).resolve().parents[1]
LOCAL_ADB = ROOT / 'platform-tools' / 'adb.exe'
SERVICE = '/mnt/userdata/custom/scripts/svc_ctrl.sh'
SERVICES = ('fm-ctld', 'netwatch', 'smsd-fwd', 'dropbear', 'microsocks')
RADIO_MIBS = ('powerpercent', 'use40M', 'coexist', 'shortGI20M', 'shortGI40M')
NV_FIELDS = ('modem_main_state', 'network_type', 'signalbar', 'rssi', 'lte_rsrp',
             'lte_rsrq', 'lte_snr', 'network_provider', 'ppp_status',
             'wifi_sta_connection', 'dial_mode')
SECTIONS = {
    'date_iso': 'date +%Y-%m-%dT%H:%M:%S%z',
    'uptime': 'cat /proc/uptime',
    'disk': 'df -h',
    'memory': 'free',
    'mounts': 'cat /proc/mounts',
    'lan_ip': 'nv get lan_ipaddr',
    'fastnat_level': 'cat /proc/net/fastnat_level',
    'fastnat_exclusions': 'cat /proc/net/nofast_port',
    'ttl': 'cat /proc/sys/net/ipv4/ip_default_ttl',
    'boot_log': 'tail -c 32768 /tmp/custom_boot.log',
    'watchdog_status': 'cat /tmp/netwatch.status',
    'smsfwd_status': 'cat /tmp/smsfwd.status',
    'sim_present': "nv get ziccid | awk '/^[0-9]+$/ && length($0)>4 && /[1-9]/ {ok=1} END {print ok ? \"yes\" : \"no\"}'",
    'sim_iccid_tail': "nv get ziccid | awk '/^[0-9]+$/ && length($0)>4 && /[1-9]/ {print substr($0,length($0)-3)}'",
    'processes': '''for p in /proc/[0-9]*/status; do
        awk -v p="$p" '/^Name:/ {name=$2} /^VmRSS:/ {rss=$2}
            END {if (name ~ /^(goahead|zte_mifi|dnsmasq|fm-ctld|smsd-fwd|dropbear|dropbearmulti|dbclient|microsocks|adbd)$/)
            {split(p,a,"/"); print a[3],name,rss+0}}' "$p" 2>/dev/null
    done''',
}
SECTIONS.update({f'service_{name}': f'sh {SERVICE} {name} status' for name in SERVICES})
SECTIONS.update({f'radio_{mib}': f'iwpriv wlan0 get_mib {mib}' for mib in RADIO_MIBS})
SECTIONS.update({f'nv_{key}': f'nv get {key}' for key in NV_FIELDS})
SECTIONS.update({f'netdog_{key}': f'command -v netdog >/dev/null && netdog -g {key}'
                 for key in ('fast', 'skb', 'slab', 'dev', 'errno', 'signal')})


def batch_command():
    sections = '\n'.join(f"printf '\\n@@FM {name}\\n'; {{ {command}; }} 2>/dev/null"
                         for name, command in SECTIONS.items())
    return sections + '\n:'


def parse_sections(text):
    parts = {}
    name = None
    for line in text.replace('\r\r\n', '\n').splitlines():
        if line.startswith('@@FM ') and line[5:] in SECTIONS:
            name = line[5:]
            parts[name] = []
        elif name is not None:
            parts[name].append(line)
    return {key: '\n'.join(lines).strip() for key, lines in parts.items()}


def parse_memory(text):
    memory = {}
    for line in text.splitlines():
        if line.startswith('Mem:'):
            memory['total_kib'] = int(line.split()[1])
        elif line.startswith('-/+ buffers/cache:'):
            memory['available_kib'] = int(line.split()[-1])
        elif line.startswith('Swap:'):
            memory['swap_used_kib'] = int(line.split()[2])
    return memory


def probe_health(ip):
    try:
        address = ipaddress.IPv4Address(ip or '192.168.0.1')
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(f'http://{address}:8088/api/ping', timeout=3) as response:
            body = json.loads(response.read(4096))
            return {'ok': response.status == 200 and body == {'ok': True, 'version': '1.0'},
                    'http_status': response.status,
                    'version': body.get('version') if isinstance(body, dict) else None}
    except urllib.error.HTTPError as exc:
        return {'ok': False, 'http_status': exc.code}
    except (OSError, ValueError) as exc:
        return {'ok': False, 'error': str(exc)}


def report(parts):
    get = parts.get
    no_sim = get('nv_modem_main_state') == 'modem_sim_undetected'
    return {
        'date_iso': get('date_iso'),
        'uptime_sec': float(get('uptime').split()[0]) if get('uptime') else None,
        'disk': [dict(zip(('device', 'total', 'used', 'free', 'usage', 'mount'), line.split(None, 5)))
                 for line in get('disk', '').splitlines()[1:] if len(line.split(None, 5)) == 6],
        'root_read_only': any(row[1:3] == ['/', 'jffs2'] and 'ro' in row[3].split(',')
                              for row in map(str.split, get('mounts', '').splitlines()) if len(row) >= 4),
        'memory': parse_memory(get('memory', '')),
        'free_raw': get('memory'),
        'processes': [{'pid': int(pid), 'name': name, 'rss_kib': int(rss)}
                      for pid, name, rss in (line.split() for line in get('processes', '').splitlines()
                                             if len(line.split()) == 3)],
        'services': {name: get(f'service_{name}') or 'unavailable' for name in SERVICES},
        'network': {'ttl': get('ttl'), 'fastnat_level': get('fastnat_level'),
                    'fastnat_exclusions': get('fastnat_exclusions'), 'lan_ip': get('lan_ip')},
        'wifi_rf': {mib: get(f'radio_{mib}', '').partition('get_mib:')[2].strip() or None
                    for mib in RADIO_MIBS},
        'modem': {**{key: get(f'nv_{key}') or None for key in NV_FIELDS},
                  'sim_identifier_present': False if no_sim else {'yes': True, 'no': False}.get(get('sim_present')),
                  'active_iccid_last4': None if no_sim else get('sim_iccid_tail') or None,
                  'esim_profile_status': 'no_sim' if no_sim else 'not_queried'},
        'netdog': {key[7:]: value or None for key, value in parts.items() if key.startswith('netdog_')},
        'custom_boot_log': get('boot_log'),
        'watchdog_status': get('watchdog_status') or None,
        'smsfwd_status': get('smsfwd_status') or None,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--adb', default=str(LOCAL_ADB) if LOCAL_ADB.is_file() else 'adb')
    parser.add_argument('-s', '--serial', help='ADB device serial')
    args = parser.parse_args()
    adb = [args.adb] + (['-s', args.serial] if args.serial else [])
    try:
        result = subprocess.run([*adb, 'shell', batch_command()], stdin=subprocess.DEVNULL,
                                encoding='utf-8', errors='replace', capture_output=True,
                                timeout=45, check=True)
        parts = parse_sections(result.stdout)
        if not all(parts.get(key) for key in ('date_iso', 'uptime', 'disk', 'memory')):
            raise ValueError('ADB returned incomplete system diagnostics')
        data = report(parts)
        data['fm_ctld_health'] = probe_health(parts.get('lan_ip'))
        print(json.dumps(data, ensure_ascii=False, indent=2))
        return 0
    except (OSError, subprocess.SubprocessError, ValueError) as exc:
        print(f'fm_diag: {exc}', file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())
