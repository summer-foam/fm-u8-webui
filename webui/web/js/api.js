(() => {
  'use strict';

  const BASE = '/goform/goform_';
  const REF = location.origin + '/index.html';
  const MAX_FIELDS = 10;
  const TIMEOUT = 8000;
  const singles = new Set(['station_list', 'lan_station_list', 'get_support_band',
    'set_band_list', 'GET_RESIDE_BAND', 'sms_data_total', 'sms_capacity_info',
    'current_static_addr_list', 'ussd_write_flag', 'ussd_data_info', 'websURLFilters']);
  const pending = [[], []];
  let running = false;
  let lastAuth = 0;
  let authenticated = false;

  const failure = (type, message, code) => ({ type, message, code });
  function queue(work, priority = false) {
    return new Promise((resolve, reject) => {
      pending[priority ? 0 : 1].push({ work, resolve, reject });
      drain();
    });
  }

  async function drain() {
    if (running) return;
    running = true;
    while (pending[0].length || pending[1].length) {
      const job = pending[pending[0].length ? 0 : 1].shift();
      try { job.resolve(await job.work()); }
      catch (error) { job.reject(error); }
    }
    running = false;
  }

  async function request(method, path, body, timeout = TIMEOUT) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(BASE + path, {
        method, body, credentials: 'same-origin', cache: 'no-store',
        referrer: REF, referrerPolicy: 'unsafe-url', signal: controller.signal,
        headers: body ? { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' } : undefined
      });
      if (!response.ok) throw failure('http', `设备返回错误（HTTP ${response.status}）`, response.status);
      const text = await response.text();
      try { return JSON.parse(text); }
      catch (_) { return { _raw: text }; }
    } catch (error) {
      if (error.type === 'http') throw error;
      if (controller.signal.aborted) throw failure('timeout', '设备响应超时');
      throw failure('network', '无法连接设备');
    } finally {
      clearTimeout(timer);
    }
  }

  const getPath = name => 'get_cmd_process?isTest=false&cmd=' + name;
  const validField = name => /^[a-zA-Z0-9_]+$/.test(name);
  async function checkLogin(timeout) {
    const response = await request('GET', getPath('loginfo') + '&multi_data=1', undefined, timeout);
    lastAuth = Date.now();
    authenticated = Boolean(response && response.loginfo === 'ok');
    return authenticated;
  }
  const isLogin = timeout => queue(() => checkLogin(timeout));

  async function get(fields) {
    if (fields.some(name => !validField(name) || singles.has(name))) throw new Error('无效的批量查询字段');
    const out = {};
    for (let i = 0; i < fields.length; i += MAX_FIELDS) {
      const part = fields.slice(i, i + MAX_FIELDS);
      await queue(async () => {
        const response = await request('GET', getPath(part.join(',')) + '&multi_data=1');
        for (const field of part) out[field] = response && response[field] != null ? String(response[field]) : '';
        if (part.every(field => !out[field]) && Date.now() - lastAuth > 5000 && !await checkLogin()) {
          throw failure('auth', '登录已过期，请重新登录');
        }
      });
    }
    return out;
  }

  function cmd(name, params = {}) {
    if (!validField(name)) throw new Error('无效的查询命令');
    const query = new URLSearchParams(params).toString();
    return queue(async () => {
      const response = await request('GET', getPath(name) + (query ? '&' + query : ''));
      if (/^(?:failure|failed|error)$/i.test(response?.result || '')) {
        throw failure('result', '设备暂未返回所请求的数据', String(response.result));
      }
      return response;
    });
  }

  const ok = (response, ...values) => Boolean(response && (values.length ? values : ['success']).includes(String(response.result)));
  const modeOK = response => ok(response) || Boolean(response && /successfully/i.test(response.result));
  function set(goformId, params = {}, timeout) {
    return queue(async () => {
      const body = new URLSearchParams({ isTest: 'false', goformId, ...params,
        ...(goformId === 'FW_SYS' ? { remoteManagementEnabled: '0' } : {}) });
      let response;
      try { response = await request('POST', 'set_cmd_process', body, timeout); }
      catch (error) {
        if (goformId !== 'SET_DEVICE_MODE') throw error;
      }
      if (goformId === 'SET_DEVICE_MODE' && !modeOK(response)) {
        response = await request('GET', 'set_cmd_process?goformId=SET_DEVICE_MODE&debug_enable=' + encodeURIComponent(params.debug_enable));
      }
      return response;
    }, true);
  }

  function b64enc(value) {
    let bytes = '';
    for (const byte of new TextEncoder().encode(String(value))) bytes += String.fromCharCode(byte);
    return btoa(bytes);
  }

  function b64dec(value) {
    try {
      const bytes = Uint8Array.from(atob(String(value || '').trim()), char => char.charCodeAt(0));
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch (_) { return ''; }
  }

  function hexEnc(text) {
    let result = '';
    for (let i = 0; i < text.length; i++) result += text.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
    return result;
  }

  function hexDec(value) {
    const hex = String(value || '').replace(/[^0-9a-f]/gi, '');
    let result = '';
    for (let i = 0; i + 4 <= hex.length; i += 4) result += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
    return result;
  }

  const pad = n => String(n).padStart(2, '0');
  function smsTime(date = new Date()) {
    const zone = -date.getTimezoneOffset() / 60;
    const parts = [date.getFullYear() % 100, date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds()];
    return parts.map(pad).join(';') + ';' + (zone >= 0 ? '+' : '') + zone;
  }

  function parseSmsDate(value) {
    const parts = String(value || '').split(/[,;]/).slice(0, 6);
    if (parts.length !== 6 || parts.some(part => !/^\d{1,2}$/.test(part))) return null;
    const [year, month, day, hour, minute, second] = parts.map(Number);
    const date = new Date(2000 + year, month - 1, day, hour, minute, second);
    return date.getMonth() === month - 1 && date.getDate() === day && hour < 24 && minute < 60 && second < 60 ? date : null;
  }

  const keywords = /验证码|校验码|动态码|动态密码|确认码|激活码|安全码|认证码|取件码|verification(?: code)?|\b(?:code|otp|pin)\b/i;
  function extractCode(value) {
    const text = String(value || '');
    const keyword = keywords.exec(text);
    if (!keyword) return null;
    const after = text.slice(keyword.index + keyword[0].length).match(/^[^0-9]{0,15}([0-9]{4,8})(?![0-9])/);
    if (after) return after[1];
    const before = text.match(/(?:^|[^0-9])([0-9]{4,8})(?![0-9])[^0-9]{0,10}(?:是你的|是您的|为您的|为你的|is your)/i);
    if (before) return before[1];
    const numbers = (text.match(/\d+/g) || []).filter(number => number.length >= 4 && number.length <= 8);
    return numbers.length === 1 ? numbers[0] : null;
  }

  const GSM7 = '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
  const isGsm7 = text => [...text].every(char => GSM7.includes(char));
  function smsSegments(text) {
    const gsm = isGsm7(text);
    const count = text.length;
    return { enc: gsm ? 'GSM7_default' : 'UNICODE', count,
      parts: count === 0 ? 0 : count <= (gsm ? 160 : 70) ? 1 : Math.ceil(count / (gsm ? 153 : 67)) };
  }

  const num = value => value == null || String(value).trim() === '' || !Number.isFinite(+value) ? null : +value;
  const levels = {
    lte_rsrp: [-140, -44, -125, -75, -80, -90, -105],
    lte_rsrq: [-34, 3, -20, -5, -9, -12, -16],
    lte_snr: [-20, 40, -5, 30, 20, 13, 0],
    rssi: [-120, -20, -100, -50, -65, -75, -85]
  };
  function signal(field, value) {
    const [min, max, low, high, best, good, fair] = levels[field];
    const v = num(value);
    if (v === null || v < min || v > max) return { v: null, count: 0, tone: '', label: '无信号' };
    return { v, count: Math.min(20, Math.max(0, Math.round((v - low) / (high - low) * 20))),
      tone: v >= good ? 'ok' : v >= fair ? 'warn' : 'bad', label: v >= best ? '优' : v >= good ? '良' : v >= fair ? '中' : '差' };
  }

  const bandTable = Object.freeze({
    LTEB1: [2100, 'FDD', 0, 599, 2110], LTEB3: [1800, 'FDD', 1200, 1949, 1805],
    LTEB5: [850, 'FDD', 2400, 2649, 869], LTEB8: [900, 'FDD', 3450, 3799, 925],
    LTEB38: [2600, 'TDD', 37750, 38249, 2570], LTEB39: [1900, 'TDD', 38250, 38649, 1880],
    LTEB40: [2300, 'TDD', 38650, 39649, 2300], LTEB41: [2500, 'TDD', 39650, 41589, 2496],
    WB1: [2100, 'WCDMA'], WB8: [900, 'WCDMA']
  });
  function bands(response) {
    const flags = Object.keys(response || {}).filter(key => /^(?:LTEB|WB)\d+$/.test(key));
    if (flags.length) return flags.filter(key => String(response[key]) === '1');
    const source = typeof response === 'string' ? response : JSON.stringify(response || {});
    return [...new Set(source.match(/LTEB\d+|WB\d+/g) || [])];
  }

  function cesqRsrq(value) {
    const v = num(value);
    if (v === null) return null;
    if (v < 0) return v;
    if (Number.isInteger(v) && v >= 0 && v <= 34) return v === 34 ? -3 : -19.5 + 0.5 * v;
    return null;
  }

  function radio(data = {}) {
    const pick = (...values) => {
      const hit = values.find(v => num(v) !== null);
      return hit == null ? '' : String(hit).trim();
    };
    const rsrqRaw = num(data.lte_rsrq);
    const rsrq = rsrqRaw !== null && rsrqRaw >= -34 && rsrqRaw <= 3 ? rsrqRaw : cesqRsrq(data.detail_cell_rsrq);
    const pciRaw = num(pick(data.lte_pci, data.detail_cell_pci));
    const cellId = data.cell_id && String(data.cell_id).trim() !== '0'
      ? String(data.cell_id).trim()
      : String(data.detail_cell_id || data.cell_id || '').trim();
    return {
      rsrp: pick(data.lte_rsrp),
      rsrq: rsrq === null ? '' : String(rsrq),
      sinr: pick(data.lte_snr, data.lte_sinr, data.detail_cell_sinr),
      rssi: pick(data.rssi),
      pci: Number.isInteger(pciRaw) && pciRaw >= 0 && pciRaw <= 503 ? String(pciRaw) : '',
      earfcn: String(data.lte_earfcn ?? '').trim(),
      cellId
    };
  }

  function resideBand(response, networkType = '') {
    const key = bands(response)[0];
    if (key) return key;
    const raw = String(response?.result ?? response ?? '').trim();
    const pair = raw.match(/^(\d+)\s*,\s*(\d+)$/);
    if (pair) {
      const [, rat, band] = pair.map(Number);
      if (!rat || band === 255) return '';
      if (rat === 1) return 'GSM';
      if (!band) return '';
      if (rat === 3) return 'LTEB' + band;
      if (rat === 4) return 'WB' + band;
      return 'B' + band;
    }
    const band = num(raw);
    if (band > 0 && band !== 255 && /LTE|WCDMA/i.test(networkType)) {
      return (/LTE/i.test(networkType) ? 'LTEB' : 'WB') + band;
    }
    return '';
  }

  function arrayField(response, key) {
    const items = response && response[key];
    return Array.isArray(items) ? items.filter(item => item && typeof item === 'object') : [];
  }
  const stations = (response, key = 'station_list') => arrayField(response, key).map(item => ({
    name: String(item.hostname || ''), ip: String(item.ip_addr || ''), mac: String(item.mac_addr || '')
  }));

  function zltelc(text) {
    const match = text.match(/\+ZLTELC:\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    if (!match) return null;
    const [flag, earfcn, pci] = match.slice(1).map(Number);
    return { enable: flag !== 0 && earfcn !== 65535, earfcn, pci };
  }

  function earfcnInfo(value) {
    const n = num(value);
    if (!Number.isInteger(n)) return null;
    for (const [key, [nominal, duplex, low, high, base]] of Object.entries(bandTable)) {
      if (n >= low && n <= high) return { key, nominal, duplex, frequency: (base + 0.1 * (n - low)).toFixed(1) };
    }
    return null;
  }

  function cellInfo(value) {
    const text = String(value || '').trim();
    if (!/^(?:0x[\da-f]+|[\da-f]+)$/i.test(text)) return null;
    const id = parseInt(text, /[a-fx]/i.test(text) ? 16 : 10);
    return id <= 0xfffffff ? { enb: id >>> 8, sector: id & 255 } : null;
  }

  function linkState(data) {
    const modem = data.modem_main_state || '';
    if (/^modem_(?:sim_undetected|undetected|sim_destroy)$/.test(modem)) return 'nosim';
    if (/^modem_wait(?:pin|puk)$/.test(modem)) return 'pin';
    if (modem && modem !== 'modem_init_complete' && data.imsi === '') return 'nosim';
    const ppp = data.ppp_status || '';
    if (/(?:^|_)connected$/.test(ppp)) return 'up';
    if (/^ppp_(?:connecting|disconnecting)$/.test(ppp)) return 'busy';
    return 'down';
  }

  function bytes(value, suffix = '') {
    let n = num(value);
    if (n === null || n < 0) return '—';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let index = 0;
    while (index < units.length - 1 && n >= 1024) { n /= 1024; index++; }
    return (index ? n.toPrecision(3) : Number(n.toPrecision(3)).toString()) + ' ' + units[index] + suffix;
  }

  function dur(value) {
    const n = num(value);
    if (n === null || n < 0) return '—';
    const days = Math.floor(n / 86400);
    return (days ? days + '天 ' : '') + [Math.floor(n / 3600) % 24, Math.floor(n / 60) % 60, Math.floor(n) % 60].map(pad).join(':');
  }

  const mask = value => value ? (value.length > 8 ? value.slice(0, 4) + '•'.repeat(value.length - 8) + value.slice(-4) : '•'.repeat(value.length)) : '—';
  function time(date, now = new Date()) {
    if (!date) return '—';
    const hm = [date.getHours(), date.getMinutes()].map(pad).join(':');
    const md = [date.getMonth() + 1, date.getDate()].map(pad).join('-');
    if (date.toDateString() === now.toDateString()) return hm;
    return date.getFullYear() === now.getFullYear() ? md + ' ' + hm : pad(date.getFullYear() % 100) + '-' + md;
  }

  const SMS_BATCH = 20;
  const smsIds = ids => ids.map(id => {
    if (!/^\d+$/.test(id)) throw new Error('无效的短信编号');
    return id + ';';
  }).join('');
  async function smsBatch(ids, action) {
    const clean = [...new Set(ids.map(String))];
    if (!clean.length) return { result: 'success' };
    let last = { result: 'success' };
    for (let i = 0; i < clean.length; i += SMS_BATCH) {
      last = await action(clean.slice(i, i + SMS_BATCH));
      if (!ok(last)) return last;
    }
    return last;
  }
  const sms = {
    async list(page = 0) {
      const response = await cmd('sms_data_total', { page, data_per_page: 50, mem_store: 1, tags: 10, order_by: 'order by id desc' });
      const items = arrayField(response, 'messages');
      const messages = items.filter(item => /^\d+$/.test(item.id) && /^[0-3]$/.test(item.tag)).map(item => {
        const text = hexDec(item.content);
        return { id: String(item.id), number: String(item.number || ''), text, tag: String(item.tag),
          date: parseSmsDate(item.date), code: extractCode(text) };
      });
      return { messages, more: items.length === 50 };
    },
    send: (number, text) => set('SEND_SMS', { notCallback: true, Number: number, sms_time: smsTime(),
      MessageBody: hexEnc(text), ID: -1, encode_type: smsSegments(text).enc }),
    read: ids => smsBatch(ids, part => set('SET_MSG_READ', { msg_id: smsIds(part), tag: 0 })),
    del: ids => smsBatch(ids, part => set('DELETE_SMS', { msg_id: smsIds(part), notCallback: true })),
    async capacity() {
      const data = await cmd('sms_capacity_info');
      const sum = keys => keys.reduce((n, key) => n + (num(data && data[key]) || 0), 0);
      return { total: sum(['sms_nv_total', 'sms_sim_total']), used: num(data && data.sms_nvused_total) ??
        sum(['sms_nv_rev_total', 'sms_nv_send_total', 'sms_nv_draftbox_total', 'sms_sim_rev_total', 'sms_sim_send_total', 'sms_sim_draftbox_total']),
        unread: num(data && (data.sms_unread_total ?? data.sms_nv_unread_total)) };
    }
  };

  const ESIM_AID = 'A0000005591010FFFFFFFF8900000100';
  const AID_PRESETS = Object.freeze({
    [ESIM_AID]: '标准 GSMA / ESTKme / 9eSIM',
    A0000005591010FFFFFFFF8900000177: '5ber / 部分兼容卡',
    A0000005591010000000008900000100: 'eSIM.me（定制 AID）'
  });
  function normalizeAid(aid) {
    const clean = String(aid ?? '').trim().toUpperCase();
    if (!/^(?:[0-9A-F]{2}){5,16}$/.test(clean)) throw new Error('ISD-R AID 须由 10–32 个十六进制字符组成，且字符数为偶数');
    return clean;
  }
  const ESIM_RESULTS = {
    0: '成功', 1: '未找到对应的 Profile', 2: 'Profile 当前状态不支持此操作',
    3: '卡内策略禁止此操作', 4: '无法重新启用原 Profile', 5: 'SIM 卡正忙，请稍后重试', 127: '卡片返回未知错误'
  };
  const ESIM_CIS = {
    '81370F5125D0B1D408D4C3B232E6D25E795BEBFB': 'GSMA RSP2 Root CI1',
    'F54172BDF98A95D65CBEB88A38A1C11D800A85C3': 'GSMA RSP2 Root CI2',
    'C91292684B8163F2678A2256E552809850735805': 'GSMA RSP2 Root CI3',
    'B404178C39C7B7A77A280A365A162D50F3983650': 'GSMA Test CI (SGP.26)'
  };
  const ESIM_ISSUERS = [
    ['89049032', 'ESTKme'],
    ['89044045', 'eSIM.me'],
    ['89033023', 'G+D'],
    ['89049038', 'XeSIM']
  ];
  const hexToBytes = hex => {
    const clean = String(hex || '').replace(/[^0-9a-f]/gi, '');
    const out = new Uint8Array(clean.length >> 1);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    return out;
  };
  const bytesToHex = bytes => Array.from(bytes, b => b.toString(16).toUpperCase().padStart(2, '0')).join('');
  const bytesToUint = bytes => bytes.reduce((acc, b) => acc * 256 + b, 0);
  const versionStr = bytes => bytes && bytes.length === 3 ? `${bytes[0]}.${bytes[1]}.${bytes[2]}` : '';
  const utf8Dec = bytes => {
    try { return new TextDecoder('utf-8').decode(bytes); }
    catch (_) { return ''; }
  };
  function parseTlv(bytes) {
    const out = [];
    let i = 0;
    while (i < bytes.length) {
      const first = bytes[i++];
      const tagBytes = [first];
      if ((first & 0x1f) === 0x1f) {
        while (i < bytes.length) {
          const next = bytes[i++];
          tagBytes.push(next);
          if ((next & 0x80) === 0) break;
        }
      }
      if (i >= bytes.length) break;
      const lenByte = bytes[i++];
      let length = lenByte;
      if (lenByte & 0x80) {
        const count = lenByte & 0x7f;
        length = 0;
        for (let j = 0; j < count && i < bytes.length; j++) length = (length << 8) | bytes[i++];
      }
      const end = Math.min(bytes.length, i + length);
      out.push({ tag: bytesToHex(tagBytes), value: bytes.slice(i, end) });
      i = end;
    }
    return out;
  }
  function encodeTlv(tagHex, valueBytes) {
    const tag = hexToBytes(tagHex);
    const val = valueBytes instanceof Uint8Array ? valueBytes : hexToBytes(valueBytes);
    const len = val.length;
    const lenBytes = len < 0x80 ? [len] : len <= 0xff ? [0x81, len] : [0x82, (len >> 8) & 0xff, len & 0xff];
    const out = new Uint8Array(tag.length + lenBytes.length + len);
    out.set(tag, 0);
    out.set(lenBytes, tag.length);
    out.set(val, tag.length + lenBytes.length);
    return out;
  }
  function concatBytes(...arrays) {
    const total = arrays.reduce((sum, item) => sum + item.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const item of arrays) { out.set(item, offset); offset += item.length; }
    return out;
  }
  function decodeIccid(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i++) {
      const lo = bytes[i] & 0x0f;
      const hi = (bytes[i] >> 4) & 0x0f;
      if (lo <= 9) out += String(lo);
      if (hi <= 9) out += String(hi);
    }
    return out;
  }
  function encodeIccid(iccid) {
    const clean = String(iccid || '').replace(/\D/g, '');
    if (clean.length < 18 || clean.length > 20) throw new Error('无效的 ICCID');
    const padded = clean.padEnd(20, 'F');
    const out = new Uint8Array(10);
    for (let i = 0; i < 10; i++) {
      const lo = parseInt(padded[i * 2], 16);
      const hi = parseInt(padded[i * 2 + 1], 16);
      out[i] = (hi << 4) | lo;
    }
    return out;
  }
  function cleanNickname(bytes) {
    const zero = bytes.indexOf(0);
    return utf8Dec(zero >= 0 ? bytes.slice(0, zero) : bytes).trim();
  }
  function parseEid(bytes) {
    const root = parseTlv(bytes).find(item => item.tag === 'BF3E');
    const eidNode = root && parseTlv(root.value).find(item => item.tag === '5A');
    return eidNode ? bytesToHex(eidNode.value) : '';
  }
  function identifyIssuer(eid) {
    const hit = ESIM_ISSUERS.find(([prefix]) => String(eid || '').startsWith(prefix));
    return hit ? hit[1] : '';
  }
  function parseEuiccInfo2(bytes) {
    const root = parseTlv(bytes).find(item => item.tag === 'BF22');
    if (!root) return null;
    const map = {};
    for (const item of parseTlv(root.value)) map[item.tag] = item.value;
    const res = {};
    if (map['84']) {
      for (const child of parseTlv(map['84'])) res[child.tag] = bytesToUint(child.value);
    }
    const ciList = map['A9'] ? parseTlv(map['A9']).filter(item => item.tag === '04').map(item => {
      const id = bytesToHex(item.value);
      return { id, name: ESIM_CIS[id] || '' };
    }) : [];
    const sasRaw = map['0C'] || map['8C'];
    return {
      profileVersion: versionStr(map['81']),
      svn: versionStr(map['82']),
      firmwareVer: versionStr(map['83']),
      ts102241Ver: versionStr(map['86']),
      gpVer: versionStr(map['87']),
      installedApps: res['81'] ?? null,
      freeNvm: res['82'] ?? null,
      freeRam: res['83'] ?? null,
      sasNumber: sasRaw ? utf8Dec(sasRaw).trim() : '',
      ciList
    };
  }
  function parseAddresses(bytes) {
    const root = parseTlv(bytes).find(item => item.tag === 'BF3C');
    if (!root) return { defaultDp: '', rootDs: '' };
    const map = {};
    for (const item of parseTlv(root.value)) map[item.tag] = utf8Dec(item.value).trim();
    return { defaultDp: map['80'] || '', rootDs: map['81'] || '' };
  }
  function parseNotifications(bytes) {
    const root = parseTlv(bytes).find(item => item.tag === 'BF28');
    const container = root && parseTlv(root.value).find(item => item.tag === 'A0');
    if (!container) throw new Error('卡片未返回有效的通知列表');
    const operations = [[0x80, '安装'], [0x40, '启用'], [0x20, '停用'], [0x10, '删除']];
    return parseTlv(container.value).filter(item => item.tag === 'BF2F').map(item => {
      const fields = Object.fromEntries(parseTlv(item.value).map(child => [child.tag, child.value]));
      const seq = fields['80'];
      const seqNumber = seq?.length ? bytesToUint(seq) : NaN;
      if (!Number.isSafeInteger(seqNumber)) throw new Error('卡片返回的通知序号无效');
      const bits = fields['81'];
      const flags = bits?.length >= 2 && bits[0] <= 7 ? bits[1] & (bits.length === 2 ? 0xff << bits[0] : 0xff) : 0;
      return { seqNumber, operation: operations.filter(([mask]) => flags & mask).map(([, label]) => label),
        address: fields['0C'] ? utf8Dec(fields['0C']) : '', iccid: fields['5A'] ? decodeIccid(fields['5A']) : '' };
    });
  }
  function parseCnum(text) {
    const match = String(text || '').match(/\+CNUM:\s*"[^"]*"\s*,\s*"([^"]+)"/i);
    if (!match) return '';
    const number = match[1].trim();
    return /^\+?[0-9][0-9\s-]{4,20}$/.test(number) ? number : '';
  }
  function extractPhone(text) {
    const value = String(text || '');
    const intl = value.match(/\+\d{1,4}[\s-]?(?:\d[\s-]?){6,14}\d/);
    if (intl) return intl[0].replace(/\s+/g, ' ').trim();
    const local = value.match(/(?:^|[^0-9])(1[3-9]\d{9})(?![0-9])/);
    return local ? local[1] : '';
  }
  function parseProfiles(bytes) {
    const root = parseTlv(bytes).find(item => item.tag === 'BF2D');
    const container = root && parseTlv(root.value).find(item => item.tag === 'A0');
    if (!container) return [];
    return parseTlv(container.value).filter(item => item.tag === 'E3').map(item => {
      const fields = {};
      for (const child of parseTlv(item.value)) fields[child.tag] = child.value;
      const state = fields['9F70'] && fields['9F70'].length ? fields['9F70'][0] : 0;
      const pClass = fields['95'] && fields['95'].length ? fields['95'][0] : 2;
      const suffixStart = fields['90']?.indexOf(0) ?? -1;
      return {
        iccid: fields['5A'] ? decodeIccid(fields['5A']) : '',
        aid: fields['4F'] ? bytesToHex(fields['4F']) : '',
        enabled: state === 1,
        nickname: fields['90'] ? cleanNickname(fields['90']) : '',
        nicknameSuffix: suffixStart < 0 ? '' : bytesToHex(fields['90'].slice(suffixStart)),
        spn: fields['91'] ? utf8Dec(fields['91']).trim() : '',
        name: fields['92'] ? utf8Dec(fields['92']).trim() : '',
        profileClass: pClass
      };
    });
  }
  function parseEs10Result(bytes, rootTag) {
    const root = parseTlv(bytes).find(item => item.tag === rootTag);
    const codeNode = root && parseTlv(root.value).find(item => item.tag === '80');
    if (!codeNode || !codeNode.value.length) throw new Error('卡片未返回有效结果码');
    const code = codeNode.value[0];
    const specific = { BF30: { 1: '通知不存在' }, BF33: { 2: '请先停用 Profile 再删除', 3: '卡内策略禁止删除' } };
    return { code, ok: code === 0, message: specific[rootTag]?.[code] || ESIM_RESULTS[code] || `错误码 ${code}` };
  }
  function buildSwitchTlv(rootTag, iccid, refresh = false) {
    const target = encodeTlv('A0', encodeTlv('5A', encodeIccid(iccid)));
    const flag = encodeTlv('81', new Uint8Array([refresh ? 0xff : 0x00]));
    return encodeTlv(rootTag, concatBytes(target, flag));
  }

  function buildNicknameTlv(iccid, nickname, suffix) {
    if (!/^(?:00(?:[0-9a-f]{2})*)?$/i.test(suffix)) throw new Error('无效的备注元数据后缀');
    if (String(nickname).includes('\0')) throw new Error('备注不能包含空字符');
    const name = new TextEncoder().encode(nickname);
    const metadata = hexToBytes(suffix);
    if (name.length + metadata.length > 64) throw new Error(`请缩短备注，保留卡片元数据后最多可输入 ${Math.max(0, 64 - metadata.length)} 字节`);
    return encodeTlv('BF29', concatBytes(encodeTlv('5A', encodeIccid(iccid)), encodeTlv('90', concatBytes(name, metadata))));
  }

  function buildRemoveNotificationTlv(seqNumber) {
    if (!Number.isSafeInteger(seqNumber) || seqNumber < 0) throw new Error('无效的通知序号');
    let hex = seqNumber.toString(16);
    if (hex.length % 2) hex = '0' + hex;
    if (parseInt(hex.slice(0, 2), 16) >= 128) hex = '00' + hex;
    return encodeTlv('BF30', encodeTlv('80', hex));
  }

  async function at(command, timeout = 10000) {
    const data = await set('EXECUTE_AT_COMMAND', { at_cmd: command }, timeout);
    return (typeof data?.result === 'string' ? data.result : data?._raw ?? JSON.stringify(data)).replace(/\r\n?/g, '\n');
  }

  function channelCla(sid) {
    return (sid < 4 ? (0x80 | sid) : (0xc0 | (sid - 4))).toString(16).toUpperCase().padStart(2, '0');
  }
  let esimQueue = Promise.resolve();
  function withEsimChannel(work, aid) {
    const cleanAid = normalizeAid(aid);
    const job = esimQueue.then(() => runEsimChannel(work, cleanAid));
    esimQueue = job.catch(() => {});
    return job;
  }

  async function runEsimChannel(work, aid) {
    const open = async () => {
      const response = await at(`AT+CCHO="${aid}"`);
      const match = response.match(/^(?:\+CCHO:[ \t]*)?(\d+)[ \t]*$/m);
      return match && !/ERROR/i.test(response) ? Number(match[1]) : null;
    };
    let sid = await open();
    if (!(sid >= 1 && sid <= 3)) {
      if (sid > 3) {
        try { await at(`AT+CCHC=${sid}`, 2000); } catch (_) {}
      }
      for (const stale of [1, 2, 3]) {
        try { await at(`AT+CCHC=${stale}`, 2000); } catch (_) {}
      }
      sid = await open();
    }
    if (!(sid >= 1 && sid <= 3)) {
      if (sid > 3) {
        try { await at(`AT+CCHC=${sid}`, 2000); } catch (_) {}
      }
      throw new Error('未能打开 eSIM 通道，请检查卡片和 ISD-R AID');
    }
    const cla = channelCla(sid);
    const sendCsim = async apdu => {
      const resp = await at(`AT+CSIM=${apdu.length},${apdu}`);
      const m = resp.match(/\+CSIM:\s*\d+,"?([0-9A-Fa-f]+)"?/);
      if (!m || /ERROR/i.test(resp)) throw new Error('APDU 通信失败');
      return m[1].toUpperCase();
    };
    const transceive = async tlvBytes => {
      const payload = tlvBytes instanceof Uint8Array ? tlvBytes : hexToBytes(tlvBytes);
      const chunks = [];
      for (let off = 0; off < payload.length || !chunks.length; off += 255) {
        chunks.push(payload.slice(off, off + 255));
      }
      const exchange = async apdu => {
        let full = '';
        for (let step = 0; step < 40; step++) {
          const response = await sendCsim(apdu);
          if (response.length < 4 || response.length % 2) throw new Error('卡片响应格式异常');
          const sw = response.slice(-4);
          if (sw.startsWith('6C')) {
            apdu = apdu.slice(0, -2) + sw.slice(2);
            continue;
          }
          full += response.slice(0, -4);
          if (sw === '9000') return full;
          if (!sw.startsWith('61')) throw new Error(`卡片返回异常状态 (${sw})`);
          apdu = `${cla}C00000${sw.slice(2)}`;
        }
        throw new Error('卡片响应分段过多');
      };
      let result = '';
      for (let idx = 0; idx < chunks.length; idx++) {
        const part = chunks[idx];
        const p1 = idx === chunks.length - 1 ? '91' : '11';
        const p2 = idx.toString(16).toUpperCase().padStart(2, '0');
        const lc = part.length.toString(16).toUpperCase().padStart(2, '0');
        result += await exchange(`${cla}E2${p1}${p2}${lc}${bytesToHex(part)}00`);
      }
      return hexToBytes(result);
    };
    try {
      return await work(transceive, sid);
    } finally {
      try { await at(`AT+CCHC=${sid}`, 3000); } catch (_) {}
    }
  }

  function writeEs10(tag, payload, aid) {
    return withEsimChannel(async transceive => {
      const result = parseEs10Result(await transceive(payload), tag);
      if (!result.ok) throw new Error(result.message);
      return result;
    }, aid);
  }

  const esim = {
    DEFAULT_AID: ESIM_AID, AID_PRESETS, normalizeAid,
    parseTlv, encodeTlv, decodeIccid, encodeIccid, cleanNickname, parseEid, identifyIssuer,
    parseEuiccInfo2, parseAddresses, parseNotifications, parseProfiles, parseEs10Result, buildSwitchTlv,
    async info(aid = ESIM_AID) {
      return withEsimChannel(async transceive => {
        const eid = parseEid(await transceive('BF3E035C015A'));
        const profiles = parseProfiles(await transceive('BF2D0A5C085A4F9F7090919295'));
        let chip = null;
        let addresses = { defaultDp: '', rootDs: '' };
        let notifications = null;
        try { chip = parseEuiccInfo2(await transceive('BF2200')); } catch (_) {}
        try { addresses = parseAddresses(await transceive('BF3C00')); } catch (_) {}
        try { notifications = parseNotifications(await transceive('BF2800')); } catch (_) {}
        return { eid, issuer: identifyIssuer(eid), profiles, chip, addresses, notifications };
      }, aid);
    },
    async enable(iccid, { refresh = false, aid = ESIM_AID } = {}) {
      return writeEs10('BF31', buildSwitchTlv('BF31', iccid, refresh), aid);
    },
    async disable(iccid, { refresh = false, aid = ESIM_AID } = {}) {
      return writeEs10('BF32', buildSwitchTlv('BF32', iccid, refresh), aid);
    },
    async setNickname(iccid, nickname, { suffix = '', aid = ESIM_AID } = {}) {
      return writeEs10('BF29', buildNicknameTlv(iccid, nickname, suffix), aid);
    },
    async removeNotification(seqNumber, { aid = ESIM_AID } = {}) {
      return writeEs10('BF30', buildRemoveNotificationTlv(seqNumber), aid);
    },
    async deleteProfile(iccid, { aid = ESIM_AID } = {}) {
      return writeEs10('BF33', encodeTlv('BF33', encodeTlv('5A', encodeIccid(iccid))), aid);
    }
  };

  const tokenKey = 'fm.ext.token';
  let token = '';
  let tokenGeneration = 0;
  try { token = sessionStorage.getItem(tokenKey) || ''; } catch (_) {}

  function saveToken(value) {
    token = value;
    tokenGeneration++;
    try {
      if (value) sessionStorage.setItem(tokenKey, value);
      else sessionStorage.removeItem(tokenKey);
    } catch (_) {}
  }

  async function extRequest(path, payload, timeout = 8000) {
    const generation = tokenGeneration;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    const headers = {};
    if (payload !== undefined) headers['Content-Type'] = 'application/json';
    if (token && !['ping', 'auth'].includes(path)) headers['X-FM-Token'] = token;
    try {
      let response;
      try {
        response = await fetch(`http://${location.hostname}:8088/api/${path}`, {
          method: payload === undefined ? 'GET' : 'POST', body: JSON.stringify(payload),
          headers, signal: controller.signal, cache: 'no-store', credentials: 'omit'
        });
      } catch (_) {
        throw failure('ext-network', controller.signal.aborted ? '进阶服务响应超时' : '无法连接进阶控制服务');
      }
      if (response.status === 401) {
        if (generation === tokenGeneration) saveToken('');
        throw failure('ext-auth', path === 'auth' ? '管理密码验证失败' : '请验证管理密码以解锁进阶控制', 401);
      }
      const data = await response.json().catch(() => null);
      if ((!response.ok && !(path === 'smsfwd_test' && response.status === 502 && (data?.bark || data?.telegram))) || !data) {
        const message = { 400: '参数不符合机内服务要求', 409: '配置与当前服务状态冲突', 502: '机内服务执行失败' }[response.status];
        throw failure('ext-result', message || `进阶控制请求失败（HTTP ${response.status}）`, response.status);
      }
      return data;
    } finally { clearTimeout(timer); }
  }

  const extFields = {
    wifi_rf: { enable: 1, power_pct: [10, 100], bw_mode: ['20', 'auto40', 'force40'], short_gi: 1 },
    net: { ttl_enable: 1, ttl_value: [1, 255], fastnat_https: 1, adblock_enable: 1, custom_hosts_enable: 1, custom_hosts: 0 },
    watchdog: { enable: 1, ntp_auto: 1, interval: [10, 3600], fail_count: [2, 20], allow_reboot: 1, log_trim_enable: 1 },
    smsfwd: { enable: 1, bark_enable: 1, bark_url: 0, bark_key: 0, clear_bark_key: [1, 1], bark_group: 0, bark_sound: 0,
      tg_enable: 1, tg_api_base: 0, tg_token: 0, clear_tg_token: [1, 1], tg_chat_id: 0, highlight_code: 1, tls_insecure: 1 },
    ssh: { enable: 1, allow_password: 1, pubkey: 0, tunnel_enable: 1, tunnel_host: 0,
      tunnel_port: [1, 65535], tunnel_user: 0, tunnel_remote_web: [1, 65535], tunnel_remote_ssh: [1, 65535] },
    socks: { enable: 1, port: [1, 65535], user: 0, pass: 0 }
  };

  function extPayload(section, values) {
    const result = {};
    for (const [key, rule] of Object.entries(extFields[section])) {
      if (!Object.prototype.hasOwnProperty.call(values, key)) continue;
      let value = values[key];
      if (['bark_key', 'tg_token', 'pass'].includes(key) && value === '') continue;
      if (rule === 0) {
        if (typeof value !== 'string') throw new Error(`${key}：应为文本`);
        if (key === 'custom_hosts') value = formatHosts(parseHosts(value));
      } else if (rule === 1 || typeof rule[0] === 'number') {
        const [min, max] = rule === 1 ? [0, 1] : rule;
        if (rule === 1 && typeof value === 'boolean') value = Number(value);
        if (!['number', 'string'].includes(typeof value) || !/^\d+$/.test(String(value)) || +value < min || +value > max) {
          throw new Error(`${key}：请输入 ${min}–${max} 的整数`);
        }
        value = Number(value);
      } else if (!rule.includes(value)) throw new Error(`${key}：无效选项`);
      result[key] = value;
    }
    for (const key of ['bark_key', 'tg_token']) {
      if (result[key] && result['clear_' + key]) throw new Error('请清空输入框后再移除已保存凭据');
    }
    return result;
  }

  const ext = {
    ping: () => extRequest('ping', undefined, 1500),
    async auth(password) {
      const generation = tokenGeneration;
      const data = await extRequest('auth', { password }, 2500);
      if (!/^[a-f0-9]{64}$/i.test(data.token || '')) throw new Error('进阶控制服务返回的令牌无效');
      if (generation === tokenGeneration) saveToken(data.token);
    },
    hasToken: () => Boolean(token), clearToken: () => saveToken(''), status: () => extRequest('status'),
    setWifiRf: p => extRequest('wifi_rf', extPayload('wifi_rf', p)),
    setNet: p => extRequest('net', extPayload('net', p)),
    setWatchdog: p => extRequest('watchdog', extPayload('watchdog', p)),
    syncTime: () => extRequest('sync_time', {}, 35000),
    setSmsFwd: p => extRequest('smsfwd', extPayload('smsfwd', p)),
    testSmsFwd: () => extRequest('smsfwd_test', {}, 45000),
    setSsh: p => extRequest('ssh', extPayload('ssh', p)),
    setSocks: p => extRequest('socks', extPayload('socks', p))
  };

  const ipv4 = value => /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(value) && value.split('.').every(n => +n <= 255);
  const macAddress = value => /^(?:[\da-f]{2}:){5}[\da-f]{2}$/i.test(value);
  const hostname = value => value.length <= 253 && value.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));

  function parseHosts(text) {
    return String(text || '').replace(/\r\n/g, '\n').split('\n').filter(Boolean).map(line => {
      const match = /^address=\/([^/]+)\/([^/]+)$/.exec(line);
      if (!match || !hostname(match[1]) || !ipv4(match[2])) throw new Error('域名规则必须为 address=/域名/IPv4');
      return { host: match[1], ip: match[2] };
    });
  }

  function formatHosts(rows) {
    const text = rows.map(({ host, ip }) => {
      if (!hostname(host) || !ipv4(ip)) throw new Error('请输入有效域名与 IPv4 地址');
      return `address=/${host}/${ip}`;
    }).join('\n');
    if (text.length > 8192) throw new Error('自定义域名规则超过 8192 字节');
    return text;
  }

  const indexed = (key, count = 10, start = 0) => Array.from({ length: count }, (_, i) => key + (i + start));
  const profileKeys = ['wifi_profile', ...indexed('wifi_profile', 9, 1)];
  const profileFields = ['id', 'provider', 'connected', 'signal', 'ssid', 'auth', 'cipher', 'password', 'key', 'mac'];
  const scanFields = ['provider', 'connected', 'ssid', 'signal', 'channel', 'auth', 'cipher', 'mac'];
  const unpack = (row, keys) => Object.fromEntries(keys.map((key, i) => [key, row[i] ?? '']));
  const wifiRows = (data, keys, fields) => keys.flatMap(key => String(data[key] || '').split(';'))
    .map(line => line.split(',')).filter(row => row[0] && row.length === fields.length).map(row => unpack(row, fields));
  const wifiProfiles = data => wifiRows(data, profileKeys, profileFields);
  const wifiScan = data => wifiRows(data, ['EX_APLIST', 'EX_APLIST1'], scanFields);

  function wifiProfilePayload(profiles, profile, action) {
    const serialize = item => profileFields.map(key => {
      const value = String(item[key] || (key === 'password' ? '0' : ''));
      if (/[,;\r\n]/.test(value)) throw new Error('热点配置不允许逗号、分号或换行');
      return value;
    }).join(',');
    const remaining = profiles.filter(item => item.id !== profile.id);
    if (action !== 'delete') remaining.splice(action === 'add' ? remaining.length : profiles.indexOf(profile), 0, profile);
    const bins = profileKeys.map(() => []);
    remaining.forEach((item, i) => bins[i % bins.length].push(serialize(item)));
    return { action, wifi_profile_num: remaining.length, wifi_update_profile: serialize(profile),
      ...Object.fromEntries(profileKeys.map((key, i) => [key, bins[i].join(';')])) };
  }

  const apnFields = ['name', 'apn', 'apnMode', 'dial', 'auth', 'user', 'password', 'pdp',
    'pdpSelect', 'address', 'dnsMode', 'dns1', 'dns2', 'extra'];
  const apn = raw => unpack(String(raw || '').split('($)'), apnFields);
  const encodeApn = profile => apnFields.map(key => {
    const value = String(profile[key] ?? '');
    if (/\(\$\)|[\r\n]/.test(value)) throw new Error('APN 字段含有无效分隔符');
    return value;
  }).join('($)');

  function apnPayload(action, profile = {}) {
    if (action === 'auto') return { apn_mode: 'auto' };
    const base = { apn_mode: 'manual', apn_action: action, index: profile.index };
    if (action === 'delete') return base;
    const pdp = profile.pdp;
    if (!['IP', 'IPv6', 'IPv4v6'].includes(pdp)) throw new Error('请选择 PDP 类型');
    if (action === 'set_default') return { ...base, pdp_type: pdp, set_default_flag: '1' };
    const v4 = profile.v4 || {};
    const v6 = profile.v6 || {};
    encodeApn({ ...v4, name: profile.name });
    encodeApn(v6);
    const family = (values, prefix) => Object.fromEntries(Object.entries({ wan_apn: values.apn, ppp_auth_mode: values.auth,
      ppp_username: values.user, ppp_passtmp: values.password }).map(([key, value]) => [prefix + key, value || '']));
    return { ...base, profile_name: profile.name, wan_dial: '*99#', pdp_type: pdp, pdp_select: 'auto',
      ...(pdp !== 'IPv6' ? family(v4, '') : {}), ...(pdp !== 'IP' ? family(v6, 'ipv6_') : {}),
      ...(pdp === 'IPv4v6' ? { dns_mode: v4.dnsMode || 'auto', prefer_dns_manual: v4.dns1 || '', standby_dns_manual: v4.dns2 || '' } : {}) };
  }

  const rateLimitFields = ['ip', 'download', 'upload', 'comment'];
  const portMapFields = ['ip', 'from', 'to', 'protocol', 'comment'];
  const filterFields = ['source', 'sourceMask', 'sourceFrom', 'sourceTo', 'destination', 'destinationMask',
    'destinationFrom', 'destinationTo', 'protocol', 'action', 'comment', 'mac'];
  const rules = (data, prefix, fields) => indexed(prefix).map((key, index) => {
    const row = String(data[key] || '').split(',');
    return row.length >= fields.length ? { index, ...unpack(row, fields) } : null;
  }).filter(Boolean);
  const rateLimit = data => rules(data, 'RateLimitRules_', rateLimitFields);
  const portMap = data => rules(data, 'PortMapRules_', portMapFields);
  const ipFilter = data => ['IPv4', 'IPv6'].flatMap(family => rules(data,
    family === 'IPv4' ? 'IPPortFilterRules_' : 'IPPortFilterRulesv6_', filterFields).map(rule => ({ ...rule, family })));
  const urlFilter = data => String(data.websURLFilters || '').split(';').map((url, index) => ({ url, index })).filter(item => item.url);
  const staticDhcp = data => arrayField(data, 'current_static_addr_list').map(item => ({
    name: String(item.hostname || ''), mac: String(item.mac || ''), ip: String(item.ip || ''), domain: String(item.domain || '')
  }));

  const ussdErrors = { 1: '移动网络无服务', 2: '运营商终止了会话', 3: '请求超时', 4: '请求超时',
    10: '网络繁忙，请重试', 41: '运营商不支持此操作', 99: '当前网络不支持 USSD', unknown: '请求超时' };
  function ussdText(data) {
    const text = String(data.ussd_data || '');
    const dcs = /^0x/i.test(data.ussd_dcs) ? parseInt(data.ussd_dcs, 16) : Number(data.ussd_dcs);
    if (!/^(?:[0-9a-f]{2})+$/i.test(text)) return text;
    // The stock UI also receives modem-converted UTF-16 hex for plain text.
    const converted = /^(?:00[0-7][0-9a-f]){2}/i.test(text);
    if ((converted || data.ussd_dcs == null || data.ussd_dcs === '' || dcs === 72 || dcs === 8 || (dcs & 0x0c) === 8) && text.length % 4 === 0) {
      return hexDec(text).replace(/\0/g, '');
    }
    if (dcs === 0 || dcs === 15) {
      const gsm = GSM7.slice(0, 27) + '\x1b' + GSM7.slice(27);
      const extended = { 10: '\f', 20: '^', 40: '{', 41: '}', 47: '\\', 60: '[', 61: '~', 62: ']', 64: '|', 101: '€' };
      const bytes = hexToBytes(text);
      let result = '', escape = false;
      for (let bit = 0; bit + 7 <= bytes.length * 8; bit += 7) {
        const offset = bit >> 3;
        const septet = ((bytes[offset] | ((bytes[offset + 1] || 0) << 8)) >> (bit % 8)) & 127;
        if (escape) { result += extended[septet] || ' '; escape = false; }
        else if (septet === 27) escape = true;
        else result += gsm[septet];
      }
      return result.replace(/\r$/, '');
    }
    return text;
  }

  const native = {
    wifiInfo: p => set('SET_WIFI_INFO', p), guest: p => set('SET_WIFI_SSID2_SETTINGS', p),
    repeater: enable => set('WIFI_STA_CONTROL', { wifi_sta_connection: enable }),
    scan: () => set('WLAN_SET_STA_REFRESH'), connectSpot: p => set('WLAN_SET_STA_CON', p),
    disconnectSpot: () => set('WLAN_SET_STA_DISCON'), updateSpot: p => set('WIFI_SPOT_PROFILE_UPDATE', p),
    macFilter: p => set('WIFI_MAC_FILTER', p), wifiSleep: value => set('SET_WIFI_SLEEP_INFO', { sysIdleTimeToSleep: value }),
    wifiSchedule: p => set('SAVE_TSW', p), apn: (action, profile) => set('APN_PROC_EX', apnPayload(action, profile)),
    mtu: p => set('SET_DEVICE_MTU', p), ussd: (action, text) => set('USSD_PROCESS', { USSD_operator: 'ussd_' + action,
      notCallback: true, ...(action === 'send' ? { USSD_send_number: text } : action === 'reply' ? { USSD_reply_number: text } : {}) }),
    staticDhcp: enable => set('SET_BIND_STATIC_ADDRESS', { mac_ip_status: enable }),
    bindDhcp: p => set('BIND_STATIC_ADDRESS_ADD', p), unbindDhcp: mac => set('BIND_STATIC_ADDRESS_DEL', { mac_address: mac }),
    dns: p => set('DNS_SETTING', p), addRate: p => set('ADD_RATE_LIMIT', p),
    delRate: index => set('DEL_RATE_LIMIT', { delete_id: index + ';' }), addPort: p => set('ADD_PORT_MAP', p),
    delPort: index => set('DEL_PORT_MAP', { delete_id: index + ';' }), filterPolicy: p => set('BASIC_SETTING', p),
    addFilter: p => set('ADD_IP_PORT_FILETER_V4V6', p), delFilter: ({ index, family }) => set('DEL_IP_PORT_FILETER_V4V6', {
      delete_id: family === 'IPv4' ? index + ';' : '', delete_id_v6: family === 'IPv6' ? index + ';' : '' }),
    addUrl: url => set('URL_FILTER_ADD', { addURLFilter: url }),
    delUrl: index => set('URL_FILTER_DELETE', { url_filter_delete_id: index + ';' }),
    wanPing: enable => set('FW_SYS', { pingFrmWANFilterEnabled: enable }),
    sntp: p => set('SNTP', p), sntpRefresh: () => set('SNTP_Getdatastatic')
  };

  window.FM = {
    get, cmd, set, ok, modeOK, isLogin,
    async login(password) {
      const response = await set('LOGIN', { password: b64enc(password) });
      authenticated = ok(response, '0', '4');
      lastAuth = authenticated ? Date.now() : 0;
      if (authenticated) {
        ext.clearToken();
        await ext.auth(password).catch(() => {});
      }
      return response;
    },
    async logout() { ext.clearToken(); try { return await set('LOGOUT'); } finally { authenticated = false; lastAuth = 0; } },
    changePassword: (old, next) => set('CHANGE_PASSWORD', { oldPassword: b64enc(old), newPassword: b64enc(next) }),
    at, esim, ext, native,
    async cnum() {
      try { return parseCnum(await at('AT+CNUM', 5000)); }
      catch (_) { return ''; }
    },
    sms, codec: { b64enc, b64dec, hexEnc, hexDec, isGsm7, smsSegments, smsTime, parseSmsDate, extractCode, extractPhone },
    parse: { num, signal, radio, resideBand, bands, stations, zltelc, earfcnInfo, cellInfo, linkState, bandTable, cnum: parseCnum,
      ipv4, macAddress, hostname, indexed, profileKeys, wifiProfiles, wifiScan, wifiProfilePayload, apn, encodeApn, apnPayload,
      rateLimit, portMap, ipFilter, urlFilter, staticDhcp, ussdText, ussdErrors, parseHosts, formatHosts, extPayload },
    fmt: { bytes, rate: value => bytes(value, '/s'), dur, mask, time }
  };
})();
