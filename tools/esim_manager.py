"""FM-U8 外插 eSIM 交互式管理工具（基于 lpac + fm_lpac_bridge）。"""

from getpass import getpass
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import fm_lpac_bridge as bridge_mod  # noqa: E402


DEFAULT_HOST = 'http://192.168.0.1'
DEFAULT_LPAC = SCRIPT_DIR / 'lpac' / ('lpac.exe' if os.name == 'nt' else 'lpac')

AID_PRESETS = [
    ('标准 GSMA / ESTKme / 9eSIM（默认）', 'A0000005591010FFFFFFFF8900000100'),
    ('5ber / 部分兼容卡', 'A0000005591010FFFFFFFF8900000177'),
    ('eSIM.me 常见定制 AID', 'A0000005591010000000008900000100'),
]

ESIM_ISSUERS = (
    ('89049032', 'ESTKme'),
    ('89044045', 'eSIM.me'),
    ('89033023', 'G+D'),
    ('89049038', 'XeSIM'),
)

ESIM_CIS = {
    '81370F5125D0B1D408D4C3B232E6D25E795BEBFB': 'GSMA RSP2 Root CI1',
    'F54172BDF98A95D65CBEB88A38A1C11D800A85C3': 'GSMA RSP2 Root CI2',
    'C91292684B8163F2678A2256E552809850735805': 'GSMA RSP2 Root CI3',
    'B404178C39C7B7A77A280A365A162D50F3983650': 'GSMA Test CI (SGP.26)',
}

OP_LABELS = {
    'install': '安装',
    'enable': '启用',
    'disable': '停用',
    'delete': '删除',
}


def format_bytes(value):
    if value is None:
        return '—'
    n = float(value)
    for unit in ('B', 'KB', 'MB', 'GB'):
        if n < 1024 or unit == 'GB':
            return f'{int(n)} {unit}' if unit == 'B' else f'{n:.1f} {unit}'
        n /= 1024
    return f'{n:.1f} GB'


def identify_issuer(eid):
    eid_str = str(eid or '')
    for prefix, name in ESIM_ISSUERS:
        if eid_str.startswith(prefix):
            return name
    return ''


def aid_label(aid):
    if not aid:
        return f'默认 ({AID_PRESETS[0][1][:12]}…{AID_PRESETS[0][1][-4:]})'
    upper = aid.upper()
    for name, value in AID_PRESETS:
        if upper == value:
            return f'{name} ({upper[:12]}…{upper[-4:]})'
    return f'自定义 ({upper})'


def parse_activation_code(raw):
    text = str(raw or '').strip()
    if not text:
        raise ValueError('激活码不能为空')
    if not text.upper().startswith('LPA:1$'):
        raise ValueError('激活码格式应以 LPA:1$ 开头')
    parts = text.split('$')
    smdp = parts[1].strip() if len(parts) > 1 else ''
    matching_id = parts[2].strip() if len(parts) > 2 else ''
    oid = parts[3].strip() if len(parts) > 3 else ''
    confirm_required = len(parts) > 4 and parts[4].strip() == '1'
    if not smdp:
        raise ValueError('激活码中缺少 SM-DP+ 服务器地址')
    return {
        'raw': text,
        'smdp': smdp,
        'matching_id': matching_id,
        'oid': oid,
        'confirm_required': confirm_required,
    }


def build_download_args(activation=None, smdp='', matching_id='', confirm_code='', imei=''):
    args = ['profile', 'download']
    if activation:
        args += ['-a', activation]
    else:
        if smdp:
            args += ['-s', smdp]
        if matching_id:
            args += ['-m', matching_id]
    if confirm_code:
        args += ['-c', confirm_code]
    if imei:
        args += ['-i', imei]
    return args


def find_lpac(explicit=None):
    candidates = []
    if explicit:
        candidates.append(Path(explicit))
    env_bin = os.getenv('LPAC_BIN')
    if env_bin:
        candidates.append(Path(env_bin))
    candidates.append(DEFAULT_LPAC)
    for item in candidates:
        if item.is_file():
            return str(item)
    found = shutil.which('lpac.exe' if os.name == 'nt' else 'lpac')
    if found:
        return found
    raise FileNotFoundError(f'未找到 lpac 可执行文件（默认路径：{DEFAULT_LPAC}）')


class LpacSession:
    def __init__(self, host=DEFAULT_HOST, password=None, aid=None, lpac_bin=None):
        self.host = host
        self.password = password
        self.aid = bridge_mod.hex_param(aid.strip(), 5, 16) if aid else None
        self.lpac_bin = find_lpac(lpac_bin)
        self.device = bridge_mod.GoAhead(self.host, self.password)

    def reconfigure(self, host=None, password=None, aid=..., reset_device=False):
        if host is not None:
            self.host = host.strip()
            reset_device = True
        if password is not None:
            self.password = password
            reset_device = True
        if aid is not ...:
            self.aid = bridge_mod.hex_param(aid.strip(), 5, 16) if aid else None
        if reset_device:
            self.device = bridge_mod.GoAhead(self.host, self.password)

    def modem_status(self):
        data = self.device.request(
            'get_cmd_process?isTest=false&cmd=loginfo,modem_main_state,ziccid,network_provider,ppp_status&multi_data=1',
            timeout=5,
        )
        return data if isinstance(data, dict) else {}

    def ensure_login(self, ask_password=None):
        status = self.modem_status()
        if status.get('loginfo') == 'ok':
            return status
        if not self.password and ask_password:
            pwd = ask_password()
            if not pwd:
                raise bridge_mod.BridgeError('未输入管理密码')
            self.reconfigure(password=pwd)
        self.device.login()
        return self.modem_status()

    def run_lpac(self, lpac_args, on_progress=None):
        bridge = bridge_mod.Bridge(self.device, self.aid)
        env = os.environ.copy()
        env.pop('FM_PASSWORD', None)
        env['LPAC_APDU'] = 'stdio'
        if bridge.aid:
            env['LPAC_CUSTOM_ISD_R_AID'] = bridge.aid
        else:
            env.pop('LPAC_CUSTOM_ISD_R_AID', None)

        captured_lines = []
        stderr_lines = []
        try:
            with subprocess.Popen(
                [self.lpac_bin, *lpac_args],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                encoding='utf-8',
                errors='replace',
                bufsize=1,
                env=env,
            ) as proc:
                try:
                    for raw_line in proc.stdout:
                        if not raw_line.strip():
                            continue
                        try:
                            msg = json.loads(raw_line)
                        except ValueError:
                            captured_lines.append(raw_line.rstrip('\r\n'))
                            continue

                        if isinstance(msg, dict) and msg.get('type') == 'apdu':
                            try:
                                resp = bridge.dispatch(msg)
                            except bridge_mod.BridgeError as error:
                                stderr_lines.append(str(error))
                                resp = {'ecode': -1}
                            proc.stdin.write(
                                json.dumps({'type': 'apdu', 'payload': resp}, separators=(',', ':')) + '\n'
                            )
                            proc.stdin.flush()
                            continue

                        captured_lines.append(msg)
                        if on_progress and isinstance(msg, dict) and msg.get('type') == 'progress':
                            payload = msg.get('payload') or {}
                            on_progress(payload.get('message', ''), payload.get('data', ''))
                except BaseException:
                    proc.terminate()
                    raise
                err_out = proc.stderr.read().strip() if proc.stderr else ''
                if err_out:
                    stderr_lines.append(err_out)
                returncode = proc.wait()
        finally:
            try:
                bridge.disconnect()
            except bridge_mod.BridgeError as error:
                stderr_lines.append(str(error))

        lpa_result = None
        for item in reversed(captured_lines):
            if isinstance(item, dict) and item.get('type') == 'lpa':
                lpa_result = item.get('payload') or {}
                break

        if lpa_result is None:
            detail = '; '.join(stderr_lines) or f'lpac 异常退出（返回码 {returncode}）'
            raise bridge_mod.BridgeError(detail)

        code = lpa_result.get('code', -1)
        message = lpa_result.get('message', '')
        data = lpa_result.get('data')
        if code != 0:
            extra = f' ({data})' if data else ''
            hint = f'；{"; ".join(stderr_lines)}' if stderr_lines else ''
            raise bridge_mod.BridgeError(f'lpac 返回失败：code={code}, {message}{extra}{hint}')
        return data

    def reboot_device(self, wait=True, on_tick=None):
        try:
            self.device.set('REBOOT_DEVICE', timeout=5)
        except bridge_mod.BridgeError:
            pass
        if not wait:
            return True
        for sec in range(1, 61):
            time.sleep(1)
            if on_tick:
                on_tick(sec)
            if sec >= 12 and sec % 2 == 0:
                try:
                    st = self.modem_status()
                    if st.get('modem_main_state') == 'modem_init_complete':
                        return True
                except bridge_mod.BridgeError:
                    pass
        return False


def display_profiles(profiles, modem_iccid='', out=sys.stdout):
    if not profiles:
        print('（卡内暂无 Profile）', file=out)
        return
    print(f'共 {len(profiles)} 个 Profile：', file=out)
    for idx, p in enumerate(profiles, 1):
        enabled = str(p.get('profileState', '')).lower() == 'enabled'
        state_tag = '[启用]' if enabled else '[停用]'
        title = p.get('profileNickname') or p.get('profileName') or p.get('serviceProviderName') or '未命名'
        spn = p.get('serviceProviderName') or ''
        name = p.get('profileName') or ''
        iccid = p.get('iccid') or ''
        extra = []
        for x in (spn, name):
            if x and x != title and x not in extra:
                extra.append(x)
        suffix = f' ({ " · ".join(extra) })' if extra else ''
        pending = '  <-- 待重启生效' if enabled and modem_iccid and iccid != modem_iccid else ''
        print(f'  {idx}. {state_tag} {title}{suffix}{pending}', file=out)
        print(f'     ICCID: {iccid}', file=out)


def display_chip_info(data, out=sys.stdout):
    eid = data.get('eidValue') or '—'
    issuer = identify_issuer(eid)
    info2 = data.get('EUICCInfo2') or {}
    res = info2.get('extCardResource') or {}
    addr = data.get('EuiccConfiguredAddresses') or {}
    ci_list = info2.get('euiccCiPKIdListForVerification') or []
    ci_names = [f'{ESIM_CIS.get(c.upper(), "未知 CI")} ({c.upper()})' for c in ci_list]

    print(f'  EID            : {eid}{f"  [{issuer}]" if issuer else ""}', file=out)
    print(f'  剩余存储 (NVM) : {format_bytes(res.get("freeNonVolatileMemory"))}', file=out)
    print(f'  剩余内存 (RAM) : {format_bytes(res.get("freeVolatileMemory"))}', file=out)
    print(f'  SGP.22 (SVN)   : {info2.get("svn") or "—"}', file=out)
    print(f'  Profile 版本   : {info2.get("profileVersion") or "—"}', file=out)
    print(f'  芯片固件版本   : {info2.get("euiccFirmwareVer") or "—"}', file=out)
    print(f'  GlobalPlatform : {info2.get("globalplatformVersion") or "—"}', file=out)
    print(f'  TS 102.241     : {info2.get("ts102241Version") or "—"}', file=out)
    print(f'  默认 SM-DP+    : {addr.get("defaultDpAddress") or "—"}', file=out)
    print(f'  Root SM-DS     : {addr.get("rootDsAddress") or "—"}', file=out)
    print(f'  CI 根证书      : {", ".join(ci_names) if ci_names else "—"}', file=out)


def display_notifications(items, out=sys.stdout):
    if not items:
        print('（卡内暂无待处理通知）', file=out)
        return
    print(f'共 {len(items)} 条待处理通知：', file=out)
    for item in items:
        seq = item.get('seqNumber')
        op_raw = str(item.get('profileManagementOperation') or '').lower()
        op = OP_LABELS.get(op_raw, op_raw or '未知')
        iccid = item.get('iccid') or '—'
        addr = item.get('notificationAddress') or '—'
        print(f'  #{seq:<4} [{op}] ICCID={iccid}  ->  {addr}', file=out)


def prompt_yes_no(prompt_text, default=False, input_fn=input):
    hint = '[Y/n]' if default else '[y/N]'
    ans = input_fn(f'{prompt_text} {hint}: ').strip().lower()
    if not ans:
        return default
    return ans in ('y', 'yes', '1')


def pick_index(items, prompt_text, input_fn=input):
    raw = input_fn(f'{prompt_text}（输入序号，直接回车取消）: ').strip()
    if not raw:
        return None
    if not raw.isdigit():
        print('请输入有效数字序号。')
        return None
    idx = int(raw)
    if not (1 <= idx <= len(items)):
        print(f'序号超出范围（1–{len(items)}）。')
        return None
    return idx - 1


def action_download(session, input_fn=input, out=sys.stdout):
    print('\n--- 下载新 eSIM ---', file=out)
    print('可直接粘贴运营商激活码（LPA:1$<SM-DP+>$<匹配码>...），或留空改为分项输入。', file=out)
    raw = input_fn('激活码 (LPA:1$...): ').strip()
    activation = None
    smdp = ''
    matching_id = ''
    confirm_required = False
    if raw:
        parsed = parse_activation_code(raw)
        activation = parsed['raw']
        smdp = parsed['smdp']
        matching_id = parsed['matching_id']
        confirm_required = parsed['confirm_required']
        print(f'  SM-DP+ 服务器 : {smdp}', file=out)
        print(f'  匹配码        : {matching_id or "（空）"}', file=out)
        if confirm_required:
            print('  提示          : 此激活码需要输入确认码 (Confirmation Code)', file=out)
    else:
        smdp = input_fn('SM-DP+ 服务器地址（留空使用卡内默认）: ').strip()
        matching_id = input_fn('匹配码 (Matching ID，可留空): ').strip()
        if not smdp and not matching_id:
            print('已取消。', file=out)
            return

    confirm_code = input_fn(
        '确认码 (Confirmation Code，必填): ' if confirm_required else '确认码 (Confirmation Code，可选，直接回车跳过): '
    ).strip()
    if confirm_required and not confirm_code:
        print('缺少确认码，已取消下载。', file=out)
        return
    imei = input_fn('自定义 IMEI（可选，直接回车跳过）: ').strip()

    if not prompt_yes_no('确认开始下载并写入 eSIM 卡片？', default=True, input_fn=input_fn):
        print('已取消。', file=out)
        return

    args = build_download_args(activation, smdp, matching_id, confirm_code, imei)
    print('正在连接 SM-DP+ 并写入卡片，请勿断开设备…', file=out)
    session.run_lpac(args, on_progress=lambda m, d: print(f'  [进度] {m}{f" - {d}" if d else ""}', file=out))
    print('下载成功！新 Profile 已安装到卡内。', file=out)
    print('提示：可在菜单 [4] 或 WebUI 中启用新 Profile 并重启设备生效。', file=out)


def action_switch(session, modem_iccid='', input_fn=input, out=sys.stdout):
    print('\n--- 切换 / 停用 Profile ---', file=out)
    profiles = session.run_lpac(['profile', 'list'])
    display_profiles(profiles, modem_iccid=modem_iccid, out=out)
    if not profiles:
        return
    idx = pick_index(profiles, '请选择要操作的 Profile', input_fn=input_fn)
    if idx is None:
        return
    target = profiles[idx]
    iccid = target['iccid']
    enabled = str(target.get('profileState', '')).lower() == 'enabled'
    title = target.get('profileNickname') or target.get('profileName') or iccid
    op = 'disable' if enabled else 'enable'
    op_cn = '停用' if enabled else '启用'

    if not prompt_yes_no(f'确认{op_cn}「{title}」({iccid})？（将使用 refreshFlag=0 防止掉卡）', default=not enabled, input_fn=input_fn):
        print('已取消。', file=out)
        return

    session.run_lpac(['profile', op, iccid, '0'])
    print(f'已写入{op_cn}「{title}」。', file=out)
    if prompt_yes_no('是否立即重启 FM-U8 使新卡与 APN 生效？（约 20–30 秒）', default=True, input_fn=input_fn):
        print('正在重启 FM-U8，等待设备恢复…', file=out)
        ok = session.reboot_device(wait=True, on_tick=lambda s: print(f'\r  已等待 {s} 秒…', end='', flush=True, file=out))
        print('', file=out)
        print('设备已恢复就绪！' if ok else '已发出重启指令，请稍候检查设备连接。', file=out)
    else:
        print('提示：新配置将在下次重启 FM-U8 后生效。', file=out)


def action_notifications(session, input_fn=input, out=sys.stdout):
    print('\n--- 管理卡内通知 ---', file=out)
    items = session.run_lpac(['notification', 'list'])
    display_notifications(items, out=out)
    if not items:
        return
    print('\n可选操作：', file=out)
    print('  1. 上报单条通知给运营商（发送后自动从卡内删除）', file=out)
    print('  2. 上报全部通知给运营商（逐条发送，成功即删除）', file=out)
    print('  3. 仅直接清除单条通知（不上报，谨慎使用）', file=out)
    print('  0. 返回主菜单', file=out)
    sub = input_fn('请选择 [0-3]: ').strip()
    if sub == '1':
        seq = input_fn('请输入要上报的通知序号 (seqNumber): ').strip()
        if not seq.isdigit():
            print('序号无效。', file=out)
            return
        if prompt_yes_no(f'确认向运营商上报通知 #{seq} 并在成功后删除？', default=True, input_fn=input_fn):
            session.run_lpac(['notification', 'process', seq, '-r'])
            print(f'通知 #{seq} 已上报并清理。', file=out)
    elif sub == '2':
        if not prompt_yes_no(f'确认逐条向运营商上报全部 {len(items)} 条通知并在成功后删除？', default=True, input_fn=input_fn):
            return
        ok_count = 0
        for item in items:
            seq = str(item['seqNumber'])
            try:
                session.run_lpac(['notification', 'process', seq, '-r'])
                print(f'  #{seq} 上报并清理成功', file=out)
                ok_count += 1
            except bridge_mod.BridgeError as error:
                print(f'  #{seq} 上报失败：{error}', file=out)
        print(f'完成：{ok_count}/{len(items)} 条成功。', file=out)
    elif sub == '3':
        seq = input_fn('请输入要直接清除的通知序号 (seqNumber): ').strip()
        if not seq.isdigit():
            print('序号无效。', file=out)
            return
        print('警告：直接清除不会向运营商发送事件通知，若涉及可换机/退卡 eSIM 请先选择上报。', file=out)
        if prompt_yes_no(f'确认直接删除通知 #{seq}？', default=False, input_fn=input_fn):
            session.run_lpac(['notification', 'remove', seq])
            print(f'通知 #{seq} 已清除。', file=out)


def action_delete(session, modem_iccid='', input_fn=input, out=sys.stdout):
    print('\n--- 删除 Profile ---', file=out)
    profiles = session.run_lpac(['profile', 'list'])
    display_profiles(profiles, modem_iccid=modem_iccid, out=out)
    if not profiles:
        return
    idx = pick_index(profiles, '请选择要删除的【未启用】Profile', input_fn=input_fn)
    if idx is None:
        return
    target = profiles[idx]
    if str(target.get('profileState', '')).lower() == 'enabled':
        print('该 Profile 当前处于启用状态，请先在菜单 [4] 中停用或切换到其他 Profile 后再删除。', file=out)
        return
    iccid = target['iccid']
    title = target.get('profileNickname') or target.get('profileName') or iccid
    print(f'\n高危警告：即将永久删除「{title}」({iccid})。多数运营商二维码删除后无法重复下载！', file=out)
    word = input_fn('请输入大写 DELETE 确认删除（其他内容取消）: ').strip()
    if word != 'DELETE':
        print('已取消删除。', file=out)
        return
    session.run_lpac(['profile', 'delete', iccid])
    print(f'已删除 Profile「{title}」。', file=out)
    if prompt_yes_no('删除会产生一条退卡通知，是否立即查看通知列表以便上报给运营商？', default=True, input_fn=input_fn):
        action_notifications(session, input_fn=input_fn, out=out)


def action_discovery(session, input_fn=input, out=sys.stdout):
    print('\n--- SM-DS 发现可用 Profile ---', file=out)
    smds = input_fn('SM-DS 服务器（留空使用 GSMA 默认 lpa.ds.gsma.com）: ').strip()
    imei = input_fn('IMEI（可选，直接回车跳过）: ').strip()
    args = ['profile', 'discovery']
    if smds:
        args += ['-s', smds]
    if imei:
        args += ['-i', imei]
    items = session.run_lpac(args)
    if not items:
        print('未发现待下载的 Profile。', file=out)
        return
    print(f'发现 {len(items)} 条可用记录：', file=out)
    for idx, item in enumerate(items, 1):
        print(f'  {idx}. SM-DP+={item.get("rspServerAddress")}  EventID={item.get("eventId")}', file=out)


def action_settings(session, input_fn=input, ask_password=getpass, out=sys.stdout):
    print('\n--- 连接与卡片设置 ---', file=out)
    print(f'  1. 修改设备地址（当前：{session.host}）', file=out)
    print('  2. 输入/更新后台管理密码', file=out)
    print(f'  3. 切换 ISD-R AID（当前：{aid_label(session.aid)}）', file=out)
    print('  0. 返回主菜单', file=out)
    sub = input_fn('请选择 [0-3]: ').strip()
    if sub == '1':
        host = input_fn(f'新设备地址（默认 {DEFAULT_HOST}）: ').strip() or DEFAULT_HOST
        session.reconfigure(host=host)
        print(f'设备地址已更新为 {session.host}', file=out)
    elif sub == '2':
        pwd = ask_password('FM-U8 后台管理密码: ')
        session.reconfigure(password=pwd)
        session.device.login()
        print('登录验证成功。', file=out)
    elif sub == '3':
        for idx, (name, value) in enumerate(AID_PRESETS, 1):
            print(f'  {idx}. {name}: {value}', file=out)
        print(f'  {len(AID_PRESETS) + 1}. 手动输入自定义十六进制 AID（5–16 字节）', file=out)
        pick = input_fn(f'请选择 [1-{len(AID_PRESETS) + 1}]: ').strip()
        if pick.isdigit() and 1 <= int(pick) <= len(AID_PRESETS):
            selected = AID_PRESETS[int(pick) - 1][1]
            session.reconfigure(aid=None if int(pick) == 1 else selected)
            print(f'已切换 AID 为：{aid_label(session.aid)}', file=out)
        elif pick == str(len(AID_PRESETS) + 1):
            custom = input_fn('自定义 AID（10–32 位十六进制）: ').strip()
            session.reconfigure(aid=custom)
            print(f'已切换 AID 为：{aid_label(session.aid)}', file=out)


def interactive_loop(session, input_fn=input, ask_password=getpass, out=sys.stdout):
    print('==================================================', file=out)
    print('  FM-U8 外插 eSIM 交互式管理工具 (lpac bridge)', file=out)
    print('==================================================', file=out)

    while True:
        modem_iccid = ''
        status_line = '未连接'
        try:
            st = session.ensure_login(ask_password=lambda: ask_password('FM-U8 需要登录，请输入管理密码: '))
            modem_iccid = st.get('ziccid') or ''
            provider = st.get('network_provider') or '未知运营商'
            mstate = st.get('modem_main_state') or '未知状态'
            status_line = f'{provider} | {mstate} | ICCID: {modem_iccid or "—"}'
        except bridge_mod.BridgeError as error:
            status_line = f'连接/认证异常：{error}'

        print(f'\n设备: {session.host}  |  AID: {aid_label(session.aid)}', file=out)
        print(f'状态: {status_line}', file=out)
        print('--------------------------------------------------', file=out)
        print('  1. 查看 Profile 列表', file=out)
        print('  2. 查看 eSIM 芯片信息', file=out)
        print('  3. 下载新 eSIM（输入 LPA 激活码）', file=out)
        print('  4. 切换 / 停用 Profile', file=out)
        print('  5. 管理通知（查看 / 上报给运营商 / 清除）', file=out)
        print('  6. 删除 Profile', file=out)
        print('  7. SM-DS 发现可用 Profile', file=out)
        print('  8. 设置（设备地址 / 密码 / ISD-R AID）', file=out)
        print('  9. 重启 FM-U8 设备', file=out)
        print('  0. 退出', file=out)

        try:
            choice = input_fn('\n请输入操作编号 [0-9]: ').strip()
        except (EOFError, KeyboardInterrupt):
            print('\n已退出。', file=out)
            return 0

        if choice == '0':
            print('已退出。', file=out)
            return 0

        try:
            if choice == '1':
                print('\n--- Profile 列表 ---', file=out)
                display_profiles(session.run_lpac(['profile', 'list']), modem_iccid=modem_iccid, out=out)
            elif choice == '2':
                print('\n--- eSIM 芯片信息 ---', file=out)
                display_chip_info(session.run_lpac(['chip', 'info']), out=out)
            elif choice == '3':
                action_download(session, input_fn=input_fn, out=out)
            elif choice == '4':
                action_switch(session, modem_iccid=modem_iccid, input_fn=input_fn, out=out)
            elif choice == '5':
                action_notifications(session, input_fn=input_fn, out=out)
            elif choice == '6':
                action_delete(session, modem_iccid=modem_iccid, input_fn=input_fn, out=out)
            elif choice == '7':
                action_discovery(session, input_fn=input_fn, out=out)
            elif choice == '8':
                action_settings(session, input_fn=input_fn, ask_password=ask_password, out=out)
            elif choice == '9':
                if prompt_yes_no('确认重启 FM-U8 设备？（约 20–30 秒）', default=False, input_fn=input_fn):
                    print('正在重启 FM-U8，等待设备恢复…', file=out)
                    ok = session.reboot_device(wait=True, on_tick=lambda s: print(f'\r  已等待 {s} 秒…', end='', flush=True, file=out))
                    print('', file=out)
                    print('设备已恢复就绪！' if ok else '已发出重启指令，请稍候检查设备连接。', file=out)
            else:
                print('无效编号，请输入 0–9。', file=out)
        except (ValueError, bridge_mod.BridgeError) as error:
            print(f'操作失败：{error}', file=out)
        except KeyboardInterrupt:
            print('\n已取消当前操作。', file=out)


def main():
    try:
        session = LpacSession(
            host=os.getenv('FM_HOST') or DEFAULT_HOST,
            password=os.getenv('FM_PASSWORD'),
            aid=os.getenv('FM_ESIM_AID') or os.getenv('LPAC_CUSTOM_ISD_R_AID') or None,
        )
    except (FileNotFoundError, bridge_mod.BridgeError) as error:
        print(f'初始化失败：{error}', file=sys.stderr)
        return 1
    return interactive_loop(session)


if __name__ == '__main__':
    sys.exit(main())
