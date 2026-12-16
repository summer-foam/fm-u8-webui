'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const responses = [];
const requests = [];
const storage = new Map();
const context = {
  window: {}, location: { origin: 'http://192.168.0.1', hostname: '192.168.0.1' }, AbortController, URLSearchParams,
  sessionStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) },
  TextEncoder, TextDecoder, btoa, atob, setTimeout, clearTimeout,
  fetch: async (url, options) => {
    requests.push({ url, ...options });
    assert.ok(responses.length, `Unexpected request: ${url}`);
    const next = responses.shift();
    const status = next.httpStatus || 200;
    return { ok: status < 400, status, text: async () => JSON.stringify(next), json: async () => next };
  }
};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'web/js/api.js'), 'utf8'), context);
const { codec: c, parse: p, fmt: f } = context.window.FM;

assert.equal(c.b64enc('admin'), 'YWRtaW4=');
assert.equal(c.b64dec('MTIzNDU2Nzg='), '12345678');
assert.equal(c.b64dec(c.b64enc('密码Ab1')), '密码Ab1');
assert.equal(c.hexEnc('Hi你好'), '004800694F60597D');
assert.equal(c.hexDec('9A8C8BC17801003A0031003200330034'), '验证码:1234');
assert.equal(c.hexEnc('😀'), 'D83DDE00');
assert.equal(c.hexDec(c.hexEnc('😀')), '😀');
assert.equal(c.smsTime(new Date(2026, 11, 10, 13, 5, 2)).split(';').slice(0, 6).join(';'), '26;12;10;13;05;02');
assert.equal(c.parseSmsDate('26,12,10,13,05,02,+32').getHours(), 13);
assert.equal(c.parseSmsDate('26,02,30,00,00,00,+8'), null);
for (const [text, code] of [
  ['【某银行】验证码 384912，5分钟内有效', '384912'], ['Your verification code is 5521.', '5521'],
  ['384912是您的登录验证码', '384912'], ['您本月已用流量 2048MB', null],
  ['验证码:12345678，订单号 20261210', '12345678'], ['验证码:123456789', null]
]) assert.equal(c.extractCode(text), code);
assert.equal(c.smsSegments('a'.repeat(160)).parts, 1);
assert.equal(c.smsSegments('a'.repeat(161)).parts, 2);
assert.equal(c.smsSegments('汉'.repeat(335)).parts, 5);
assert.equal(c.smsSegments('汉'.repeat(336)).parts, 6);
assert.equal(c.smsSegments('^').enc, 'UNICODE');
assert.equal(c.smsSegments('😀').count, 2);
assert.equal(p.signal('lte_rsrp', '').v, null);
assert.equal(p.signal('lte_rsrp', 0).count, 0);
assert.equal(p.signal('lte_rsrp', '-92').label, '中');
assert.equal(p.signal('lte_snr', 20).label, '优');
assert.deepEqual(
  { ...p.radio({ lte_rsrp: '-91', lte_rsrq: '', lte_snr: '', lte_pci: '', lte_earfcn: '', rssi: '-91', cell_id: '125457669', detail_cell_rsrq: '31', detail_cell_sinr: '16', detail_cell_pci: '443' }) },
  { rsrp: '-91', rsrq: '-4', sinr: '16', rssi: '-91', pci: '443', earfcn: '', cellId: '125457669' }
);
assert.equal(p.radio({ detail_cell_rsrq: '30' }).rsrq, '-4.5');
assert.equal(p.radio({ detail_cell_rsrq: '34' }).rsrq, '-3');
assert.equal(p.radio({ detail_cell_rsrq: '255', detail_cell_pci: '65535' }).rsrq, '');
assert.equal(p.radio({ detail_cell_pci: '65535' }).pci, '');
assert.equal(p.radio({ lte_rsrq: '-11', detail_cell_rsrq: '31', lte_snr: '22', detail_cell_sinr: '16', lte_pci: '123', detail_cell_pci: '443' }).rsrq, '-11');
assert.equal(p.radio({ lte_snr: '22', detail_cell_sinr: '16' }).sinr, '22');
assert.equal(p.radio({ cell_id: '0', detail_cell_id: '77a5505' }).cellId, '77a5505');
assert.equal(p.signal('lte_rsrq', p.radio({ detail_cell_rsrq: '31' }).rsrq).label, '优');
assert.equal(p.signal('lte_snr', p.radio({ detail_cell_sinr: '16' }).sinr).label, '良');
assert.equal(p.resideBand({ result: '3,1' }, 'LTE'), 'LTEB1');
assert.equal(p.resideBand({ result: '3,38' }, 'LTE'), 'LTEB38');
assert.equal(p.resideBand({ result: '4,8' }, 'WCDMA'), 'WB8');
assert.equal(p.resideBand({ result: '1,0' }, 'GSM'), 'GSM');
assert.equal(p.resideBand({ result: '0' }, 'LTE'), '');
assert.equal(p.resideBand({ result: '3,255' }, 'LTE'), '');
assert.equal(p.resideBand({ result: 'LTEB3' }, 'LTE'), 'LTEB3');
assert.equal(p.resideBand({ result: '3' }, 'LTE'), 'LTEB3');
assert.equal(p.linkState({ ppp_status: 'ppp_disconnected' }), 'down');
assert.equal(p.linkState({ ppp_status: 'ipv4_ipv6_connected' }), 'up');
assert.equal(p.linkState({ modem_main_state: 'modem_sim_undetected' }), 'nosim');
assert.equal(p.earfcnInfo('1650').frequency, '1850.0');
assert.equal(p.earfcnInfo('0').key, 'LTEB1');
assert.equal(p.earfcnInfo(37750).key, 'LTEB38');
assert.equal(p.earfcnInfo(39650).key, 'LTEB41');
assert.equal(p.cellInfo('0x1A2B3C').sector, 60);
assert.equal(p.zltelc('\n+ZLTELC: 0,65535,65535\nOK').enable, false);
assert.equal(p.bands({ LTEB1: '1', LTEB2: '0', WB8: '1' }).join(','), 'LTEB1,WB8');
assert.equal(p.stations({ lan_station_list: [{ hostname: '<>&', mac_addr: 'AA' }] }, 'lan_station_list')[0].ip, '');
assert.equal(f.bytes(0), '0 B');
assert.equal(f.bytes(''), '—');
assert.equal(f.dur(90061), '1天 01:01:01');
assert.equal(f.mask('12345678901234'), '1234••••••1234');

async function interfaces() {
  const FM = context.window.FM;
  responses.push({ field0: 'x' }, { field10: 'y' });
  const fields = Array.from({ length: 12 }, (_, i) => 'field' + i);
  const data = await FM.get(fields);
  assert.deepEqual(requests.map(request => request.url.match(/cmd=(.*?)&/)[1].split(',').length), [10, 2]);
  assert.equal(data.field0, 'x');
  assert.equal(data.field1, '');
  assert.equal(data.field10, 'y');
  await assert.rejects(FM.get(['station_list']), /无效/);
  responses.push({ result: 'failure' });
  await assert.rejects(FM.cmd('get_support_band'), { type: 'result', code: 'failure' });
  responses.push({ result: '\r\n+CSQ: 0,99,0\r\n\r\nOK\r\n' });
  assert.equal(await FM.at('AT+CSQ'), '\n+CSQ: 0,99,0\n\nOK\n');
  assert.match(requests.at(-1).body.toString(), /at_cmd=AT%2BCSQ/);
  responses.push({ result: 'set_devicemode successfully!' });
  assert.ok(FM.modeOK(await FM.set('SET_DEVICE_MODE', { debug_enable: '1' })));
  assert.equal(requests.at(-1).method, 'POST');
  responses.push({ result: 'failure' }, { result: 'success' });
  assert.ok(FM.modeOK(await FM.set('SET_DEVICE_MODE', { debug_enable: '1' })));
  assert.equal(requests.at(-1).url, '/goform/goform_set_cmd_process?goformId=SET_DEVICE_MODE&debug_enable=1');
  responses.push({ result: 'success' });
  await FM.sms.read(['12', '15']);
  assert.match(requests.at(-1).body.toString(), /msg_id=12%3B15%3B/);
  const batchIds = Array.from({ length: 25 }, (_, i) => String(i + 1));
  responses.push({ result: 'success' }, { result: 'success' });
  await FM.sms.del([...batchIds, '1', '2']);
  assert.match(requests.at(-2).body.toString(), /goformId=DELETE_SMS/);
  assert.equal(decodeURIComponent(requests.at(-2).body.toString()).match(/;/g).length, 20);
  assert.equal(decodeURIComponent(requests.at(-1).body.toString()).match(/;/g).length, 5);
  assert.equal((await FM.sms.read([])).result, 'success');
  responses.push({ messages: [{ id: 1, number: '+8612345678900', tag: 1, date: '26,12,10,13,05,02,+32', content: c.hexEnc('验证码 1459') }] });
  assert.equal((await FM.sms.list()).messages[0].code, '1459');
  assert.match(requests.at(-1).url, /order_by=order\+by\+id\+desc/);
  assert.equal(requests.at(-1).referrer, 'http://192.168.0.1/index.html');
  assert.equal(responses.length, 0);
  const appSource = fs.readFileSync(path.join(__dirname, 'web/js/app.js'), 'utf8');
  assert.match(appSource, /broadcastSsidEnabled:\s*v\['hide-ssid'\]\s*\?\s*'1'\s*:\s*'0'/);
  assert.match(appSource, /esim:\s*esimNetwork/);

  // eSIM ES10c codec & APDU channel tests
  const e = FM.esim;
  const fromHex = hex => Uint8Array.from(Buffer.from(hex, 'hex'));
  const toHex = bytes => Buffer.from(bytes).toString('hex').toUpperCase();
  const tlv = (tag, value) => toHex(e.encodeTlv(tag, value));
  const atCommands = start => requests.slice(start).map(request => request.body.get('at_cmd'));
  const modem = result => ({ result });
  const opened = sid => modem(`\r\n${sid}\r\n\r\nOK\r\n`);
  const closed = modem('\r\nOK\r\n');
  const csim = hex => modem(`\r\n+CSIM: ${hex.length},${hex}\r\n\r\nOK\r\n`);
  const iccid = '8986000000000000001';
  const iccidHex = '5A0A986800000000000000F1';
  const alternateAid = 'A0000005591010FFFFFFFF8900000177';
  assert.equal(e.decodeIccid(Uint8Array.from([0x98, 0x68, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xf1])), iccid);
  assert.equal(Array.from(e.encodeIccid(iccid), b => b.toString(16).toUpperCase().padStart(2, '0')).join(''), '986800000000000000F1');
  assert.equal(Array.from(e.encodeIccid('89860000000000000022'), b => b.toString(16).toUpperCase().padStart(2, '0')).join(''), '98680000000000000022');
  assert.equal(e.cleanNickname(Uint8Array.from([0x44, 0x65, 0x6d, 0x6f, 0x00, 0x45, 0x53, 0x54, 0x4b, 0x01, 0x01, 0x00])), 'Demo');
  const eidHex = 'BF3E125A1089049032000000000000000000000001';
  assert.equal(e.parseEid(Uint8Array.from(eidHex.match(/../g).map(x => parseInt(x, 16)))), '89049032000000000000000000000001');
  const enTlv = Array.from(e.buildSwitchTlv('BF31', iccid, true), b => b.toString(16).toUpperCase().padStart(2, '0')).join('');
  assert.equal(enTlv, 'BF3111A00C5A0A986800000000000000F18101FF');
  const disTlv = Array.from(e.buildSwitchTlv('BF32', iccid, false), b => b.toString(16).toUpperCase().padStart(2, '0')).join('');
  assert.equal(disTlv, 'BF3211A00C5A0A986800000000000000F1810100');
  assert.equal(e.parseEs10Result(Uint8Array.from([0xbf, 0x31, 0x03, 0x80, 0x01, 0x00]), 'BF31').ok, true);
  assert.equal(e.parseEs10Result(Uint8Array.from([0xbf, 0x31, 0x03, 0x80, 0x01, 0x05]), 'BF31').ok, false);

  assert.equal(e.identifyIssuer('89049032000000000000000000000001'), 'ESTKme');
  assert.equal(p.cnum('\n+CNUM: "MyLine","+8613800138000",145\n\nOK\n'), '+8613800138000');
  assert.equal(p.cnum('\n+CME ERROR: 22\n'), '');
  assert.equal(c.extractPhone('LineA +15550101234'), '+15550101234');
  assert.equal(c.extractPhone('LineB +44 7700 900 123'), '+44 7700 900 123');
  assert.equal(c.extractPhone('DemoCard'), '');

  // Mocked multi-chunk 61XX info() flow + chip/address/notification + guaranteed AT+CCHC cleanup
  const profHex = 'BF2D2EA02CE32A5A0A986800000000000000F19F700101900F44656D6F43617264004553544B0101910744656D6F4E6574';
  const part1 = profHex.slice(0, 40);
  const part2 = profHex.slice(40);
  const remLen = (part2.length / 2).toString(16).toUpperCase().padStart(2, '0');
  const info2Hex = 'BF2242810302030182030202028303202100840F81010082040003216A830400000F2286030F00008703020300A916041481370F5125D0B1D408D4C3B232E6D25E795BEBFB';
  const addrHex = 'BF3C028100';
  const address = 'rsp.example.test';
  const notifHex = tlv('BF28', tlv('A0',
    tlv('BF2F', '80020081810204F0' + tlv('0C', toHex(Buffer.from(address))) + iccidHex) +
    tlv('BF2F', '800200FF81020680') + tlv('BF2F', '8002010081020640') +
    tlv('BF2F', '8002010181020520') + tlv('BF2F', '8002010281020410') +
    tlv('BF2F', '8002010381020580') + '040100'));
  responses.push(
    { result: '\r\n1\r\n\r\nOK\r\n' },
    { result: `\r\n+CSIM: ${eidHex.length + 4},${eidHex}9000\r\n\r\nOK\r\n` },
    { result: `\r\n+CSIM: ${part1.length + 4},${part1}61${remLen}\r\n\r\nOK\r\n` },
    csim('6CFE'),
    { result: `\r\n+CSIM: ${part2.length + 4},${part2}9000\r\n\r\nOK\r\n` },
    { result: `\r\n+CSIM: ${info2Hex.length + 4},${info2Hex}9000\r\n\r\nOK\r\n` },
    { result: `\r\n+CSIM: ${addrHex.length + 4},${addrHex}9000\r\n\r\nOK\r\n` },
    { result: `\r\n+CSIM: ${notifHex.length + 4},${notifHex}9000\r\n\r\nOK\r\n` },
    { result: '\r\nOK\r\n' }
  );
  const infoStart = requests.length;
  const info = await e.info(alternateAid.toLowerCase());
  assert.equal(info.eid, '89049032000000000000000000000001');
  assert.equal(info.issuer, 'ESTKme');
  assert.equal(info.profiles.length, 1);
  assert.equal(info.profiles[0].iccid, iccid);
  assert.equal(info.profiles[0].nickname, 'DemoCard');
  assert.equal(info.profiles[0].nicknameSuffix, '004553544B0101');
  const plainProfile = tlv('BF2D', tlv('A0', tlv('E3', iccidHex + '9003414243')));
  assert.equal(e.parseProfiles(fromHex(plainProfile))[0].nicknameSuffix, '');
  assert.equal(info.profiles[0].spn, 'DemoNet');
  assert.equal(info.profiles[0].enabled, true);
  assert.equal(info.chip.svn, '2.2.2');
  assert.equal(info.chip.profileVersion, '2.3.1');
  assert.equal(info.chip.freeNvm, 205162);
  assert.equal(info.chip.freeRam, 3874);
  assert.equal(info.chip.ciList[0].name, 'GSMA RSP2 Root CI1');
  assert.deepEqual(JSON.parse(JSON.stringify(info.notifications)), [
    { seqNumber: 129, operation: ['安装', '启用', '停用', '删除'], address, iccid },
    { seqNumber: 255, operation: ['安装'], address: '', iccid: '' },
    { seqNumber: 256, operation: ['启用'], address: '', iccid: '' },
    { seqNumber: 257, operation: ['停用'], address: '', iccid: '' },
    { seqNumber: 258, operation: ['删除'], address: '', iccid: '' },
    { seqNumber: 259, operation: ['安装'], address: '', iccid: '' }
  ]);
  assert.equal(e.parseNotifications(fromHex('BF2802A000')).length, 0);
  assert.throws(() => e.parseNotifications(fromHex('BF2803800101')), /通知列表/);
  assert.equal(atCommands(infoStart)[0], `AT+CCHO="${alternateAid}"`);
  assert.deepEqual(atCommands(infoStart).slice(3, 5), [`AT+CSIM=10,81C00000${remLen}`, 'AT+CSIM=10,81C00000FE']);
  assert.match(requests.at(-1).body.toString(), /AT%2BCCHC%3D1/);

  // Mocked enable() failure still closes channel
  responses.push(
    { result: '\r\n2\r\n\r\nOK\r\n' },
    { result: '\r\n+CSIM: 16,BF31038001029000\r\n\r\nOK\r\n' },
    { result: '\r\nOK\r\n' }
  );
  await assert.rejects(e.enable(iccid), /状态不支持/);
  assert.match(requests.at(-1).body.toString(), /AT%2BCCHC%3D2/);

  // Mocked stale channel recovery on CCHO error
  responses.push(
    { result: '\r\n+CME ERROR: 15\r\n' },
    { result: '\r\nOK\r\n' },
    { result: '\r\nOK\r\n' },
    { result: '\r\nOK\r\n' },
    { result: '\r\n1\r\n\r\nOK\r\n' },
    { result: '\r\n+CSIM: 16,BF31038001009000\r\n\r\nOK\r\n' },
    { result: '\r\nOK\r\n' }
  );
  assert.equal((await e.enable(iccid)).ok, true);
  assert.match(requests.at(-2).body.toString(), /81010000/);

  async function mockWrite(invoke, tag, result, payload, error) {
    const start = requests.length;
    responses.push(opened(3), csim(tag + '038001' + result + '9000'), closed);
    if (error) await assert.rejects(invoke, error);
    else assert.equal((await invoke()).ok, true);
    const lc = (payload.length / 2).toString(16).toUpperCase().padStart(2, '0');
    assert.deepEqual(atCommands(start), [
      `AT+CCHO="${alternateAid}"`, `AT+CSIM=${12 + payload.length},83E29100${lc}${payload}00`, 'AT+CCHC=3'
    ]);
  }
  const suffix = '004553544B010100';
  const nickname = '新😀';
  const nicknamePayload = 'BF291D' + iccidHex + '900FE696B0F09F9880' + suffix;
  for (const [result, error] of [['00'], ['01', /未找到/], ['7F', /未知错误/]]) {
    await mockWrite(() => e.setNickname(iccid, nickname, { suffix, aid: alternateAid }), 'BF29', result, nicknamePayload, error);
  }
  const maxNickname = '汉'.repeat(18) + 'ab';
  await mockWrite(() => e.setNickname(iccid, maxNickname, { suffix, aid: alternateAid }), 'BF29', '00',
    'BF294E' + iccidHex + '9040' + toHex(Buffer.from(maxNickname)) + suffix);
  await mockWrite(() => e.setNickname(iccid, '', { aid: alternateAid }), 'BF29', '00', 'BF290E' + iccidHex + '9000');
  const beforeInvalid = requests.length;
  await assert.rejects(e.setNickname(iccid, maxNickname + 'c', { suffix }), /最多可输入 56 字节/);
  await assert.rejects(e.setNickname(iccid, 'a'.repeat(65)), /最多可输入 64 字节/);
  await assert.rejects(e.setNickname(iccid, 'Hi', { suffix: '01' }), /元数据/);
  await assert.rejects(e.removeNotification(-1), /通知序号/);
  await assert.rejects(e.removeNotification(Number.MAX_SAFE_INTEGER + 1), /通知序号/);
  for (const aid of ['', 'ABCDEF123', 'ABCD', 'abcde;12345', 'AB'.repeat(17), 'ABCD EF1234']) {
    await assert.rejects(e.info(aid), /ISD-R AID/);
  }
  assert.equal(requests.length, beforeInvalid);
  assert.equal(e.normalizeAid(' a000000559 '), 'A000000559');
  assert.equal(Object.keys(e.AID_PRESETS).length, 3);
  assert.ok(e.AID_PRESETS[e.DEFAULT_AID]);
  for (const [seq, bytes] of [[0, '00'], [127, '7F'], [128, '0080'], [255, '00FF'], [256, '0100'], [32768, '008000']]) {
    await mockWrite(() => e.removeNotification(seq, { aid: alternateAid }), 'BF30', '00', tlv('BF30', tlv('80', bytes)));
  }
  for (const [result, error] of [['01', /通知不存在/], ['7F', /未知错误/]]) {
    await mockWrite(() => e.removeNotification(128, { aid: alternateAid }), 'BF30', result, 'BF300480020080', error);
  }
  for (const [result, error] of [['00'], ['01', /未找到/], ['02', /先停用/], ['03', /禁止删除/], ['7F', /未知错误/]]) {
    await mockWrite(() => e.deleteProfile(iccid, { aid: alternateAid }), 'BF33', result, 'BF330C' + iccidHex, error);
  }
  const simultaneous = requests.length;
  responses.push(opened(1), csim('BF31038001009000'), closed, opened(2), csim('BF32038001009000'), closed);
  await Promise.all([e.enable(iccid, { aid: alternateAid }), e.disable(iccid, { aid: alternateAid })]);
  assert.deepEqual(atCommands(simultaneous), [
    `AT+CCHO="${alternateAid}"`, 'AT+CSIM=52,81E2910014BF3111A00C' + iccidHex + '81010000', 'AT+CCHC=1',
    `AT+CCHO="${alternateAid}"`, 'AT+CSIM=52,82E2910014BF3211A00C' + iccidHex + '81010000', 'AT+CCHC=2'
  ]);
  assert.equal(responses.length, 0);

  await stage2(FM);
}

async function stage2(FM) {
  const plain = value => JSON.parse(JSON.stringify(value));
  const tests = [
    ['APN 14-field round trip', () => {
      const raw = 'Lab($)internet($)manual($)*99#($)pap($)user($)password($)IPv4v6($)auto($)($)manual($)1.1.1.1($)8.8.8.8($)';
      const apn = p.apn(raw);
      assert.equal(Object.keys(apn).length, 14);
      assert.equal(apn.pdp, 'IPv4v6');
      assert.equal(apn.dns2, '8.8.8.8');
      assert.equal(p.encodeApn(apn), raw);
      assert.throws(() => p.encodeApn({ name: 'invalid($)field' }));
    }],
    ['APN action and PDP payloads', () => {
      const v4 = { apn: 'a', user: 'b', password: 'c', auth: 'pap' };
      const v6 = { apn: 'd', user: 'e', password: 'f', auth: 'chap' };
      assert.deepEqual(plain(p.apnPayload('auto')), { apn_mode: 'auto' });
      assert.deepEqual(plain(p.apnPayload('set_default', { index: 2, pdp: 'IP' })), { apn_mode: 'manual', apn_action: 'set_default', index: 2, pdp_type: 'IP', set_default_flag: '1' });
      assert.equal(p.apnPayload('delete', { index: 2 }).index, 2);
      assert.equal(p.apnPayload('save', { name: 'Lab', index: 2, pdp: 'IPv4v6', v4, v6 }).ipv6_ppp_passtmp, 'f');
      assert.equal(p.apnPayload('save', { name: 'Lab', index: 2, pdp: 'IPv6', v4, v6 }).wan_apn, undefined);
      assert.equal(p.apnPayload('save', { name: 'Lab', index: 2, pdp: 'IP', v4, v6 }).ipv6_wan_apn, undefined);
    }],
    ['Wi-Fi scan and saved profiles', () => {
      const data = { EX_APLIST: '0,0,<SSID>,-55,6,WPA2PSK,AES,AA:BB:CC:DD:EE:FF;',
        EX_APLIST1: '0,0,Second,-80,11,OPEN,NONE,00:AA:CC:BB:EE:FF;broken' };
      assert.deepEqual(plain(p.wifiScan(data).map(x => [x.ssid, x.signal, x.mac])), [['<SSID>', '-55', 'AA:BB:CC:DD:EE:FF'], ['Second', '-80', '00:AA:CC:BB:EE:FF']]);
      const row = '123,0,1,-55,Lab,WPA2PSK,AES,password,1,AA:BB:CC:DD:EE:FF';
      const [profile] = p.wifiProfiles({ wifi_profile: row + ';' });
      assert.equal(profile.password, 'password');
      assert.equal(p.wifiProfilePayload([profile], profile, 'delete').wifi_profile_num, 0);
      assert.equal(p.wifiProfilePayload([], profile, 'add').wifi_profile, row);
      assert.throws(() => p.wifiProfilePayload([], { ...profile, password: 'a,b' }, 'add'));
    }],
    ['IPv4/IPv6 router rule records', () => {
      assert.deepEqual(plain(p.rateLimit({ RateLimitRules_6: '192.168.0.2,512,128,<note>' })), [{ index: 6, ip: '192.168.0.2', download: '512', upload: '128', comment: '<note>' }]);
      assert.deepEqual(plain(p.portMap({ PortMapRules_7: '192.168.0.3,443,8443,1,Svc' })), [{ index: 7, ip: '192.168.0.3', from: '443', to: '8443', protocol: '1', comment: 'Svc' }]);
      const record = 'any/0,,0,0,2001:db8::1/128,,443,443,1,0,<rule>,aa:bb:cc:dd:ee:ff';
      const [v4, v6] = p.ipFilter({ IPPortFilterRules_3: record, IPPortFilterRulesv6_9: record });
      assert.equal(v4.index, 3); assert.equal(v6.index, 9); assert.equal(v6.family, 'IPv6');
      assert.equal(v6.destinationFrom, '443'); assert.equal(v6.mac, 'aa:bb:cc:dd:ee:ff');
      assert.deepEqual(plain(p.urlFilter({ websURLFilters: 'one.example;;two.example;' })), [{ index: 0, url: 'one.example' }, { index: 2, url: 'two.example' }]);
      assert.deepEqual(plain(p.staticDhcp({ current_static_addr_list: [{ hostname: '<host>', mac: 'aa:bb', ip: '192.168.0.2', domain: 'lan' }] })), [{ name: '<host>', mac: 'aa:bb', ip: '192.168.0.2', domain: 'lan' }]);
    }],
    ['USSD UCS2, GSM7 and text', () => {
      assert.equal(p.ussdText({ ussd_data: '4E2D6587', ussd_dcs: '72' }), '中文');
      assert.equal(p.ussdText({ ussd_data: 'E8329BFD06', ussd_dcs: '15' }), 'hello');
      assert.equal(p.ussdText({ ussd_data: '004800690000', ussd_dcs: '15' }), 'Hi');
      assert.equal(p.ussdText({ ussd_data: '<response>', ussd_dcs: '0' }), '<response>');
      assert.equal(Object.keys(p.ussdErrors).length, 8);
    }],
    ['Host formatting and validation', () => {
      const hosts = [{ host: 'u8.lan', ip: '192.168.0.1' }, { host: 'my-router', ip: '10.0.0.255' }];
      const text = 'address=/u8.lan/192.168.0.1\naddress=/my-router/10.0.0.255';
      assert.equal(p.formatHosts(hosts), text);
      assert.deepEqual(plain(p.parseHosts(text.replace('\n', '\r\n') + '\n')), hosts);
      for (const value of ['address=/u8.lan/999.1.1.1', 'server=/example/8.8.8.8', 'address=/-host/1.1.1.1', 'address=/host/1.1.1.1\r']) assert.throws(() => p.parseHosts(value));
      assert.throws(() => p.formatHosts(Array(600).fill(hosts[0])));
    }],
    ['Extension integer fields and secret handling', () => {
      assert.deepEqual(plain(p.extPayload('wifi_rf', { enable: true, power_pct: '70', bw_mode: '20', short_gi: false, live_power_pct: 10 })), { enable: 1, power_pct: 70, bw_mode: '20', short_gi: 0 });
      assert.deepEqual(plain(p.extPayload('net', { ttl_enable: false, ttl_value: '64', fastnat_https: true })), { ttl_enable: 0, ttl_value: 64, fastnat_https: 1 });
      assert.deepEqual(plain(p.extPayload('watchdog', { enable: '0', interval: '10', fail_count: '20', ntp_auto: '1' })), { enable: 0, interval: 10, fail_count: 20, ntp_auto: 1 });
      assert.deepEqual(plain(p.extPayload('smsfwd', { bark_key: '', tg_token: '', clear_bark_key: '1' })), { clear_bark_key: 1 });
      assert.deepEqual(plain(p.extPayload('socks', { enable: '1', port: '1080', user: 'u', pass: '' })), { enable: 1, port: 1080, user: 'u' });
      assert.deepEqual(plain(p.extPayload('ssh', { allow_password: false, tunnel_port: '22' })), { allow_password: 0, tunnel_port: 22 });
      for (const value of ['', '-1', '256', '1.5', true, '0x10']) assert.throws(() => p.extPayload('net', { ttl_value: value }));
      assert.throws(() => p.extPayload('smsfwd', { bark_key: 'new', clear_bark_key: 1 }));
      assert.throws(() => p.extPayload('wifi_rf', { enable: 'true' }));
    }],
    ['Single native reads and privileged firewall invariant', async () => {
      for (const name of ['current_static_addr_list', 'ussd_write_flag', 'ussd_data_info', 'websURLFilters']) {
        await assert.rejects(FM.get([name]));
        responses.push({ [name]: '' });
        await FM.cmd(name);
        assert.ok(!requests[requests.length - 1].url.includes('multi_data'));
      }
      responses.push({ result: 'success' });
      await FM.set('FW_SYS', { remoteManagementEnabled: 1, pingFrmWANFilterEnabled: 1 });
      assert.equal(requests[requests.length - 1].body.get('remoteManagementEnabled'), '0');
      responses.push({ result: 'success' });
      await FM.native.ussd('reply', '1');
      assert.equal(requests[requests.length - 1].body.get('USSD_reply_number'), '1');
    }],
    ['Extension auth, HTTP payloads and logout', async () => {
      const token = 'a'.repeat(64);
      responses.push({ result: '0' }, { ok: true, token }, { wifi_rf: {} }, { ok: true }, { ok: true }, { httpStatus: 502, bark: { ok: false } });
      await FM.login('sample');
      assert.equal(storage.get('fm.ext.token'), token);
      const auth = requests[requests.length - 1];
      assert.equal(auth.url, 'http://192.168.0.1:8088/api/auth');
      assert.equal(auth.body, '{"password":"sample"}');
      await FM.ext.status();
      assert.equal(requests[requests.length - 1].headers['X-FM-Token'], token);
      await FM.ext.setWifiRf({ power_pct: '70', enable: true });
      assert.equal(requests[requests.length - 1].body, '{"enable":1,"power_pct":70}');
      await FM.ext.syncTime();
      assert.equal(requests[requests.length - 1].body, '{}');
      await FM.ext.testSmsFwd();
      assert.equal(requests[requests.length - 1].body, '{}');
      responses.push({ httpStatus: 401 }, { ok: true, token }, { result: 'success' });
      await assert.rejects(FM.ext.status(), { type: 'ext-auth' });
      assert.equal(FM.ext.hasToken(), false);
      await FM.ext.auth('sample');
      await FM.logout();
      assert.equal(storage.has('fm.ext.token'), false);
      assert.equal(FM.ext.hasToken(), false);
      assert.equal(responses.length, 0);
    }],
    ['Native writes and extension service dispatch', async () => {
      const native = [
        ['SET_WIFI_INFO', () => FM.native.wifiInfo({ wifiMode: '4', selectedChannel: '0' }), { wifiMode: '4', selectedChannel: '0' }],
        ['SET_WIFI_SSID2_SETTINGS', () => FM.native.guest({ m_SSID: 'Lab', m_WPAPSK1: c.b64enc('samplepass') }), { m_SSID: 'Lab', m_WPAPSK1: 'c2FtcGxlcGFzcw==' }],
        ['WIFI_STA_CONTROL', () => FM.native.repeater(1), { wifi_sta_connection: '1' }],
        ['WLAN_SET_STA_REFRESH', FM.native.scan, {}],
        ['WLAN_SET_STA_CON', () => FM.native.connectSpot({ EX_wifi_profile: '12' }), { EX_wifi_profile: '12' }],
        ['WLAN_SET_STA_DISCON', FM.native.disconnectSpot, {}],
        ['WIFI_SPOT_PROFILE_UPDATE', () => FM.native.updateSpot({ action: 'delete' }), { action: 'delete' }],
        ['WIFI_MAC_FILTER', () => FM.native.macFilter({ ACL_mode: 1, wifi_mac_white_list: 'aa:bb:cc:dd:ee:ff;00:00:00:00:00:01' }),
          { ACL_mode: '1', wifi_mac_white_list: 'aa:bb:cc:dd:ee:ff;00:00:00:00:00:01' }],
        ['SET_WIFI_SLEEP_INFO', () => FM.native.wifiSleep(-1), { sysIdleTimeToSleep: '-1' }],
        ['SAVE_TSW', () => FM.native.wifiSchedule({ openEnable: 1, closeEnable: 1, openTime: '07:00', closeTime: '23:00' }),
          { openEnable: '1', closeEnable: '1', openTime: '07:00', closeTime: '23:00' }],
        ['APN_PROC_EX', () => FM.native.apn('auto'), { apn_mode: 'auto' }],
        ['SET_DEVICE_MTU', () => FM.native.mtu({ mtu: 1400, tcm_mss: 1360 }), { mtu: '1400', tcm_mss: '1360' }],
        ['USSD_PROCESS', () => FM.native.ussd('cancel'), { USSD_operator: 'ussd_cancel', notCallback: 'true' }],
        ['SET_BIND_STATIC_ADDRESS', () => FM.native.staticDhcp(1), { mac_ip_status: '1' }],
        ['DNS_SETTING', () => FM.native.dns({ dns_manual_enable: 1, dhcpDns: '192.168.0.1' }), { dns_manual_enable: '1', dhcpDns: '192.168.0.1' }],
        ['DEL_RATE_LIMIT', () => FM.native.delRate(2), { delete_id: '2;' }],
        ['DEL_PORT_MAP', () => FM.native.delPort(2), { delete_id: '2;' }],
        ['BASIC_SETTING', () => FM.native.filterPolicy({ portFilterEnabled: 1, defaultFirewallPolicy: 1 }), { portFilterEnabled: '1', defaultFirewallPolicy: '1' }],
        ['DEL_IP_PORT_FILETER_V4V6', () => FM.native.delFilter({ family: 'IPv6', index: 2 }), { delete_id: '', delete_id_v6: '2;' }],
        ['URL_FILTER_ADD', () => FM.native.addUrl('u8.lan'), { addURLFilter: 'u8.lan' }],
        ['URL_FILTER_DELETE', () => FM.native.delUrl(3), { url_filter_delete_id: '3;' }],
        ['SNTP_Getdatastatic', FM.native.sntpRefresh, {}]
      ];
      for (const [id, send, params] of native) {
        responses.push({ result: 'success' });
        await send();
        assert.deepEqual(Object.fromEntries(requests[requests.length - 1].body), { goformId: id, isTest: 'false', ...params });
      }
      const services = [
        ['net', () => FM.ext.setNet({ adblock_enable: true, custom_hosts: 'address=/u8.lan/192.168.0.1' }),
          { adblock_enable: 1, custom_hosts: 'address=/u8.lan/192.168.0.1' }],
        ['watchdog', () => FM.ext.setWatchdog({ enable: 0, log_trim_enable: '1' }), { enable: 0, log_trim_enable: 1 }],
        ['smsfwd', () => FM.ext.setSmsFwd({ enable: false, bark_key: '', clear_tg_token: 1 }), { enable: 0, clear_tg_token: 1 }],
        ['ssh', () => FM.ext.setSsh({ enable: 0, pubkey: '', tunnel_port: '22' }), { enable: 0, pubkey: '', tunnel_port: 22 }],
        ['socks', () => FM.ext.setSocks({ enable: 0, port: '1080', user: '', pass: '' }), { enable: 0, port: 1080, user: '' }]
      ];
      for (const [path, send, params] of services) {
        responses.push({ ok: true });
        await send();
        const req = requests[requests.length - 1];
        assert.equal(req.url.split('/').pop(), path);
        assert.equal(req.headers['Content-Type'], 'application/json');
        assert.deepEqual(JSON.parse(req.body), params);
      }
      assert.equal(responses.length, 0);
    }]
  ];
  for (const [name, run] of tests) {
    await run();
    console.log('PASS ' + name);
  }
  console.log(`Stage 2: ${tests.length}/${tests.length} groups passed; baseline codec, modem, SMS and eSIM checks passed`);
}

interfaces().catch(error => { console.error(error); process.exitCode = 1; });
