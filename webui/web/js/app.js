(() => {
  'use strict';

  const { FM } = window;
  const { parse, fmt, codec } = FM;
  const UI_VERSION = '1.0.0';
  const BUILD_TIME = '__BUILD_TIME__';
  const A = 'modem_main_state network_type sub_network_type network_provider signalbar rssi lte_rsrp lte_rsrq lte_snr lte_pci lte_earfcn cell_id detail_cell_rsrq detail_cell_sinr detail_cell_pci';
  const B = 'ppp_status wan_ipaddr ipv6_wan_ipaddr realtime_tx_thrpt realtime_rx_thrpt realtime_tx_bytes realtime_rx_bytes realtime_time monthly_tx_bytes monthly_rx_bytes';
  const C = 'cr_version hw_version imei imsi ziccid msisdn SSID1 wifi_cur_state sta_count lan_ipaddr blc_wan_mode';
  const N = 'net_select dial_mode roam_setting_option ppp_status modem_main_state network_type network_provider lte_earfcn lte_pci detail_cell_pci';
  const W = 'AuthMode WPAPSK1_encode EncrypType SSID1 HideSSID MAX_Access_num wifi_cur_state m_ssid_enable Channel wifi_coverage';
  const L = 'lan_ipaddr lan_netmask dhcpEnabled dhcpStart dhcpEnd dhcpLease_hour DMZEnable DMZIPAddress upnpEnabled';
  const read = fields => FM.get(fields.split(' '));
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const app = $('#app');
  const modalRoot = $('#modal-root');
  const S = { authed: false, page: null, cache: {}, samples: [], unread: null, failures: 0, overlay: false,
    sms: { items: [], loaded: false, page: 0, more: false, signature: '' }, globals: [], atHistory: [], terminal: [],
    cnumByIccid: {} };
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const show = value => esc(value === '' || value == null ? '—' : value);
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const icon = name => `<svg class="ic" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const btn = (text, act, style = '', attrs = '') => `<button type="button" class="btn ${style}" data-act="${act}" ${attrs}><span>${text}</span></button>`;
  const iconBtn = (name, label, act, attrs = '', style = '') => `<button type="button" class="icon-btn ${style}" data-act="${act}" aria-label="${label}" title="${label}" ${attrs}>${icon(name)}</button>`;
  const submit = (text, style = 'primary', attrs = '') => `<button type="submit" class="btn ${style}" ${attrs}><span>${text}</span></button>`;
  const chip = (text, tone = '') => `<span class="chip ${tone}">${text}</span>`;
  const led = tone => `<i class="led ${tone}" aria-hidden="true"></i>`;
  const slot = (key, content = '') => `<div data-k="${key}">${content}</div>`;
  const card = (title, body, span = 6, tools = '') => `<section class="card span-${span}"><header class="card-h"><h2>${title}</h2>${tools}</header>${body}</section>`;
  const grid = body => `<div class="page-grid">${body}</div>`;
  const empty = (name, title, desc = '') => `<div class="empty">${icon(name)}<strong>${title}</strong>${desc ? `<p class="help">${desc}</p>` : ''}</div>`;
  const skeleton = '<div class="skel" role="status" aria-label="正在加载"></div><div class="skel" aria-hidden="true"></div>';
  const kv = (label, body, style = '') => `<dl class="kv${style ? ' ' + style : ''}"><dt class="label">${label}</dt><dd>${body}</dd></dl>`;
  const numText = value => `<span class="num">${show(value)}</span>`;
  const datum = (label, value) => kv(label, numText(value));
  function reading(value) {
    const [number, unit] = value.split(' ');
    return `<span class="num">${esc(number)}${unit ? `<span class="unit">${esc(unit)}</span>` : ''}</span>`;
  }
  const stat = (label, value) => `<div class="stat"><span class="label">${label}</span>${reading(value)}</div>`;
  const field = (name, label, value = '', attrs = '', type = 'text') => `<div class="field${type === 'password' ? ' pw' : ''}"><label for="f-${name}">${label}</label>${type === 'password' ? '<div class="pw-box">' : ''}<input id="f-${name}" name="${name}" type="${type}" value="${esc(value)}" ${attrs}>${type === 'password' ? iconBtn('eye', '显示密码', 'eye') + '</div>' : ''}<span class="field-error" id="e-${name}" hidden></span></div>`;
  const toggle = (name, text, checked, act = '') => `<label class="switch"><input type="checkbox" role="switch" name="${name}" ${checked ? 'checked' : ''} ${act ? `data-act="${act}"` : ''}><span>${text}</span></label>`;
  const seg = (name, label, options, value, act = '') => `<fieldset class="seg" aria-label="${label}" ${act ? `data-act="${act}"` : ''}>${Object.entries(options).map(([key, text]) => `<label><input type="radio" name="${name}" value="${key}" ${key === value ? 'checked' : ''}><span>${text}</span></label>`).join('')}</fieldset>`;
  const form = (act, content, save = '保存', attrs = '') => `<form class="stack" data-form="${act}" novalidate ${attrs}>${content}<div class="form-foot">${submit(save, 'primary', attrs.includes('data-dirty') ? 'disabled' : '')}</div></form>`;

  function toast(text, tone = 'ok') {
    const host = $('#toasts');
    while (host.children.length >= 3) host.firstElementChild.remove();
    const el = document.createElement('div');
    el.className = `toast row spread ${tone}`;
    el.innerHTML = `<span>${esc(text)}</span>${tone === 'bad' ? iconBtn('x', '关闭提示', 'toast-close') : ''}`;
    host.append(el);
    setTimeout(() => el.remove(), tone === 'bad' ? 6000 : 3200);
  }

  let closeDialog;
  function dialog(title, content, configure) {
    if (closeDialog) closeDialog(false);
    const previous = document.activeElement;
    modalRoot.innerHTML = `<div class="modal-shade"><section class="modal stack" role="dialog" aria-modal="true" aria-labelledby="dialog-title" tabindex="-1"><h2 id="dialog-title">${title}</h2>${content}</section></div>`;
    const modal = $('.modal', modalRoot);
    return new Promise(resolve => {
      closeDialog = result => {
        closeDialog = null;
        modalRoot.textContent = '';
        if (previous?.isConnected) previous.focus();
        resolve(result);
      };
      modal.addEventListener('keydown', event => {
        if (event.key === 'Escape') { event.preventDefault(); closeDialog(false); }
        if (event.key !== 'Tab') return;
        const items = $$('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), a[href]', modal).filter(el => el.offsetWidth);
        const first = items[0];
        const last = items[items.length - 1];
        if (!first) { event.preventDefault(); return; }
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      });
      configure(modal, closeDialog);
      ($('[data-focus]', modal) || $('button, input, textarea', modal) || modal).focus();
    });
  }

  function confirm(title, text, word = '', danger = false) {
    return dialog(title, `<p>${esc(text)}</p>${word ? field('confirm-word', `输入 ${word} 确认`, '', 'autocomplete="off" spellcheck="false"') : ''}<div class="actions">${btn('取消', 'cancel', '', 'data-focus')}${btn('确定', 'confirm', danger ? 'danger solid' : 'primary', word ? 'disabled' : '')}</div>`, (modal, done) => {
      const yes = $('[data-act=confirm]', modal);
      $('[data-act=cancel]', modal).onclick = () => done(false);
      yes.onclick = () => done(true);
      const input = $('input', modal);
      if (input) input.oninput = () => { yes.disabled = input.value !== word; };
    });
  }

  async function copyText(value, control) {
    try {
      if (window.isSecureContext && navigator.clipboard) await navigator.clipboard.writeText(value);
      else {
        const previous = document.activeElement;
        const input = document.createElement('textarea');
        input.value = value;
        input.readOnly = true;
        input.className = 'copy-fallback';
        document.body.append(input);
        let copied;
        try { input.select(); input.setSelectionRange(0, value.length); copied = document.execCommand('copy'); }
        finally { input.remove(); previous?.focus(); }
        if (!copied) throw new Error('复制失败');
      }
      if (control?.matches('.code-button')) {
        const prior = control.textContent;
        control.textContent = '已复制';
        setTimeout(() => { control.textContent = prior; }, 2000);
      } else toast('已复制');
    } catch (_) {
      dialog('请手动复制', `<div class="field"><textarea rows="3" readonly data-focus aria-label="复制内容">${esc(value)}</textarea></div><div class="actions">${btn('完成', 'cancel')}</div>`, (modal, done) => {
        $('button', modal).onclick = () => done(false);
        const input = $('textarea', modal);
        input.onfocus = () => input.select();
      });
    }
  }

  function checked(response, accept = FM.ok) {
    if (!accept(response)) throw { type: 'result', message: `设备拒绝了该操作（返回 ${String(response?.result ?? '—').slice(0, 140)}）` };
    return response;
  }

  async function busy(control, work, scope) {
    if (control?.dataset.pending) return;
    const elements = scope ? $$('input, select, textarea, button', scope) : [];
    if (control && !elements.includes(control)) elements.push(control);
    const states = elements.map(el => [el, el.disabled]);
    for (const [el] of states) el.disabled = true;
    if (control) {
      control.dataset.pending = '1';
      control.style.minWidth = `${control.getBoundingClientRect().width}px`;
    }
    const timer = setTimeout(() => control?.setAttribute('aria-busy', 'true'), 600);
    try { return await work(); }
    finally {
      clearTimeout(timer);
      for (const [el, disabled] of states) el.disabled = disabled;
      if (control) {
        delete control.dataset.pending;
        control.removeAttribute('aria-busy');
        control.style.removeProperty('min-width');
      }
    }
  }

  function report(error) {
    if (error?.type === 'auth') { expired(); return; }
    toast('操作失败：' + (error?.message || '设备响应异常'), 'bad');
  }

  function theme(value) {
    if (value) {
      document.documentElement.dataset.theme = value;
      const color = value === 'dark' ? '#0B1220' : '#F2F6FC';
      document.documentElement.style.backgroundColor = color;
      $('[name=theme-color]').content = color;
      try { localStorage.setItem('fm.theme', value); } catch (_) {}
    }
    const dark = document.documentElement.dataset.theme === 'dark';
    for (const control of $$('[data-act=theme]')) {
      const text = dark ? '切换浅色主题' : '切换深色主题';
      control.title = text;
      control.setAttribute('aria-label', text);
      control.innerHTML = icon(dark ? 'sun' : 'moon') + (control.classList.contains('icon-btn') ? '' : `<span class="side-text">${text}</span>`);
    }
    for (const input of $$('[name=appearance]')) input.checked = input.value === (dark ? 'dark' : 'light');
  }

  const NAV = {
    overview: ['概览仪表盘', '概览', 'gauge', '#/overview'], wifi: ['无线网络', '无线', 'wifi', '#/wifi'],
    network: ['频段与网络', '网络', 'tower', '#/network/mobile'], sms: ['短信中心', '短信', 'msg', '#/sms'],
    system: ['高级工具与系统', '工具', 'tool', '#/system']
  };

  function layout() {
    app.innerHTML = `<aside class="sidebar"><div class="brand"><span class="brand-mark">${icon('gauge')}</span><div class="brand-text"><div class="brand-name">FM-U8</div><span class="help">LTE · 2.4 GHz</span></div></div><nav class="nav" aria-label="主导航">${Object.entries(NAV).map(([key, [title, name, glyph, href]]) => `<a href="${href}" data-nav="${key}" title="${title}" aria-label="${title}">${icon(glyph)}<span>${name}</span></a>`).join('')}</nav><div class="side-foot">${btn('', 'theme', 'ghost')}${btn(`${icon('logout')}<span class="side-text">退出登录</span>`, 'logout', 'ghost', 'aria-label="退出登录" title="退出登录"')}<div class="fw num help">—</div></div></aside><div class="shell"><header class="topbar"><div class="frame"><h1></h1><div class="status"><div class="row" id="top-status"></div>${iconBtn('moon', '切换主题', 'theme', '', 'mobile-only')}</div></div></header><div class="frame"><div class="banner" role="status" hidden>与设备的连接中断，正在重试…</div></div><main id="view" class="frame view"></main></div>`;
    theme();
  }

  function loginView() {
    app.innerHTML = `<main class="login"><section class="card"><div class="row spread"><div class="row">${led('')}<h1 class="brand-name">FM-U8</h1></div>${iconBtn('moon', '切换主题', 'theme')}</div><p class="help">4G LTE 随身 Wi-Fi 控制台</p><form class="stack" data-form="login" novalidate>${field('password', '管理密码', '', 'autocomplete="current-password"', 'password')}${submit('登录')}</form><p class="num help">${esc(location.hostname)}</p></section></main>`;
    theme();
    $('[name=password]').focus();
  }

  function fieldError(input, message) {
    const info = $('#e-' + input.name, input.closest('.field') || document);
    if (info) { info.textContent = message; info.hidden = !message; }
    if (message) {
      input.setAttribute('aria-invalid', 'true');
      if (info) input.setAttribute('aria-describedby', info.id);
    } else {
      input.removeAttribute('aria-invalid');
      input.removeAttribute('aria-describedby');
    }
  }

  async function login(formEl, button) {
    const input = formEl.elements.password;
    if (!input.value) { fieldError(input, '请输入密码'); input.focus(); return; }
    fieldError(input, '');
    let response;
    try { response = await busy(button, () => FM.login(input.value), formEl); }
    catch (_) { fieldError(input, '无法连接设备，请检查是否已连接 FM-U8 的 Wi-Fi 或 USB 网络'); return; }
    if (FM.ok(response, '0', '4')) { enter(); return; }
    const code = String(response?.result ?? '—');
    if (code === '1') {
      const panel = formEl.closest('.card');
      panel.classList.remove('shake');
      requestAnimationFrame(() => panel.classList.add('shake'));
      input.value = '';
      fieldError(input, '密码错误');
      input.focus();
    } else if (code === '3') {
      fieldError(input, '尝试次数过多，账户已锁定，请稍后再试');
      button.disabled = true;
      const until = Date.now() + 60000;
      const tick = () => {
        if (!button.isConnected) return;
        const seconds = Math.max(0, Math.ceil((until - Date.now()) / 1000));
        $('span', button).textContent = seconds ? `登录（${seconds} 秒）` : '登录';
        if (seconds) setTimeout(tick, 1000);
        else button.disabled = false;
      };
      tick();
    } else fieldError(input, `登录失败（代码 ${code}）`);
  }

  const linkLabels = { up: ['已连接', 'ok live'], busy: ['正在连接', 'warn live'], down: ['未连接', ''], nosim: ['无卡', 'bad'], pin: ['需要 PIN 或 PUK', 'warn'] };
  function link(data) {
    const [label, tone] = linkLabels[parse.linkState(data)];
    return chip(led(tone) + `<span>${label}</span>`);
  }
  function networkType(value) {
    if (!value || /No Service/i.test(value)) return '无服务';
    if (/Limited[ _]Service/i.test(value)) return '受限服务';
    return value;
  }
  function header() {
    if (!S.authed || !$('#top-status')) return;
    const data = S.cache;
    const bars = Math.max(0, Math.min(5, parse.num(data.signalbar) || 0));
    setHTML($('#top-status'), `${link(data)}${chip(`<span class="desktop-only">${esc(networkType(data.network_type))}</span><span class="bars" aria-label="信号 ${bars} 格">${Array.from({ length: 5 }, (_, i) => `<i class="${i < bars ? 'on' : ''}"></i>`).join('')}</span>`)}${S.unread > 0 ? `<a href="#/sms" class="chip accent desktop-only">${esc(S.unread)} 条未读短信</a>` : ''}`);
    $('.fw').textContent = data.cr_version || '—';
  }

  function setHTML(node, content) {
    if (node && node.renderedHTML !== content) { node.innerHTML = content; node.renderedHTML = content; }
  }
  function put(ctx, key, content) { setHTML($(`[data-k="${key}"]`, ctx.root), content); }
  function cache(ctx, data) {
    if (!active(ctx)) return;
    Object.assign(S.cache, data);
    header();
  }
  const active = ctx => S.authed && S.page === ctx;

  function task(ctx, every, run, keys = []) {
    const job = { ctx, every, run, keys, timer: null, running: false };
    (ctx ? ctx.jobs : S.globals).push(job);
    schedule(job, true);
    return job;
  }

  function schedule(job, immediate = false) {
    clearTimeout(job.timer);
    if (document.hidden || S.overlay || !S.authed || job.running || (job.ctx && !active(job.ctx))) return;
    job.timer = setTimeout(async () => {
      job.running = true;
      try {
        await job.run();
        if (!job.ctx || active(job.ctx)) {
          S.failures = 0;
          if ($('.banner')) $('.banner').hidden = true;
          for (const key of job.keys) $(`[data-load-error="${key}"]`, job.ctx.root)?.remove();
        }
      } catch (error) {
        if (!job.ctx || active(job.ctx)) {
          if (error.type === 'auth') expired();
          else {
            if (['network', 'timeout'].includes(error.type)) S.failures++;
            if (S.failures >= 3 && $('.banner')) $('.banner').hidden = false;
            for (const key of job.keys) {
              const anchor = $(`[data-k="${key}"]`, job.ctx.root);
              if (anchor && !$(`[data-load-error="${key}"]`, job.ctx.root)) {
                anchor.insertAdjacentHTML('afterend', `<div class="row help" data-load-error="${key}">加载失败${btn('重试', 'retry', 'ghost', `data-key="${key}"`)}</div>`);
              }
            }
          }
        }
      } finally {
        job.running = false;
        if (job.every) schedule(job);
      }
    }, immediate ? 0 : S.failures >= 3 ? 10000 : job.every);
  }

  function pause() {
    for (const job of [...S.globals, ...(S.page?.jobs || [])]) clearTimeout(job.timer);
  }
  function resume() {
    for (const job of [...S.globals, ...(S.page?.jobs || [])]) schedule(job, true);
  }

  function enter() {
    S.authed = true;
    layout();
    route();
    task(null, 20000, async () => { if (!await FM.isLogin()) expired(); });
    task(null, 10000, async () => {
      const current = S.page;
      if (!current || ['overview', 'sms'].includes(current.name) || (current.name === 'network' && current.sub !== 'lan')) return;
      cache(current, await read('modem_main_state ppp_status network_type signalbar'));
    });
    task(null, 30000, async () => {
      if (S.page?.name === 'sms') return;
      const capacity = await FM.sms.capacity();
      if (!S.authed) return;
      if (capacity.unread != null) S.unread = capacity.unread;
      header();
    });
  }

  function leaveSession() {
    pause();
    if (closeDialog) closeDialog(false);
    S.authed = false;
    S.page = null;
    S.globals = [];
    S.overlay = false;
    S.failures = 0;
    S.cache = {};
    S.samples = [];
    S.unread = null;
    S.terminal = [];
    S.atHistory = [];
    S.sms = { items: [], loaded: false, page: 0, more: false, signature: '' };
    loginView();
  }

  function expired() {
    if (!S.authed) return;
    leaveSession();
    toast('登录已过期，请重新登录', 'bad');
  }

  let askingLeave = false;
  async function route() {
    if (!S.authed || S.overlay || askingLeave) return;
    let hash = location.hash;
    if (hash === '#/network') hash = '#/network/mobile';
    if (!/^#\/(?:overview|wifi|network\/(?:mobile|band|esim|lan)|sms(?:\/[^/]+)?|system)$/.test(hash)) hash = '#/overview';
    if (hash !== location.hash) history.replaceState(null, '', hash);
    if (S.page?.hash === hash) return;
    if (S.page?.dirty || S.page?.writing) {
      const current = S.page;
      history.replaceState(null, '', current.hash);
      if (current.writing) { toast('正在提交，请等待操作结束', 'warn'); return; }
      askingLeave = true;
      const agreed = await confirm('离开页面', '有未保存的修改，确定离开？');
      askingLeave = false;
      if (!agreed || !S.authed) return;
      history.replaceState(null, '', hash);
    }
    for (const job of S.page?.jobs || []) clearTimeout(job.timer);
    const [name, sub] = hash.slice(2).split('/');
    const root = document.createElement('div');
    const view = $('#view');
    view.textContent = '';
    view.append(root);
    const ctx = { name, sub, hash, root, jobs: [], acts: {}, forms: {}, changes: {}, dirty: false };
    S.page = ctx;
    $('h1', app).textContent = NAV[name][0];
    for (const a of $$('[data-nav]')) {
      if (a.dataset.nav === name) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }
    pages[name](ctx);
    header();
    window.scrollTo(0, 0);
  }

  function updateDirty(ctx) {
    ctx.dirty = false;
    for (const formEl of $$('form[data-dirty]', ctx.root)) {
      const changed = formEl.initial !== snapshot(formEl);
      ctx.dirty = ctx.dirty || changed;
      $('button[type=submit]', formEl).disabled = !changed || Boolean(ctx.writing);
    }
  }
  const values = formEl => Object.fromEntries(new FormData(formEl));
  const snapshot = formEl => JSON.stringify($$('input,select,textarea', formEl).map(el => el.matches('[type=checkbox],[type=radio]') ? el.checked : el.value));
  function initForms(ctx) {
    for (const formEl of $$('form[data-dirty]', ctx.root)) formEl.initial = snapshot(formEl);
    updateDirty(ctx);
  }
  function saved(ctx, formEl) { formEl.initial = snapshot(formEl); updateDirty(ctx); }
  function validate(formEl, errors, only) {
    let invalid;
    for (const el of $$('input,select,textarea', formEl)) {
      if (only && el !== only) continue;
      const message = errors[el.name] || '';
      fieldError(el, message);
      if (message && !invalid) invalid = el;
    }
    if (invalid && !only) invalid.focus();
    return !invalid;
  }

  async function apply(ctx, control, work, scope) {
    if (!active(ctx) || ctx.writing) return;
    ctx.writing = true;
    try { return await busy(control, work, scope); }
    finally { ctx.writing = false; updateDirty(ctx); }
  }

  async function serviceOverlay(kind, nextIP = '') {
    S.overlay = true;
    pause();
    const wifi = kind === 'wifi';
    const off = kind === 'off';
    const title = wifi ? '正在应用 Wi-Fi 设置' : off ? '设备已关机' : '设备正在重启…';
    const sameDevice = 'http:' + '//' + nextIP + '/index.html';
    modalRoot.innerHTML = `<div class="modal-shade"><section class="modal stack" tabindex="-1" role="dialog" aria-modal="true" aria-label="${title}"><h2>${title}</h2><p aria-live="polite" id="wait-detail"></p>${nextIP ? `<a class="btn" href="${esc(sameDevice)}">${esc(nextIP)}/index.html</a>` : ''}</section></div>`;
    $('.modal', modalRoot).focus();
    const detail = $('#wait-detail');
    if (off) return;
    const start = Date.now();
    const limit = nextIP ? 90 : wifi ? 60 : 120;
    while (Date.now() - start < limit * 1000) {
      const seconds = Math.floor((Date.now() - start) / 1000);
      detail.textContent = nextIP ? `${Math.max(0, limit - seconds)} 秒后访问新地址` : `已等待 ${seconds} 秒`;
      if (!nextIP && seconds >= (wifi ? 3 : 20)) {
        try { await FM.isLogin(3000); location.reload(); return; }
        catch (_) { /* 设备仍在重启。 */ }
      }
      await sleep(3000);
    }
    // 固件的 Referer 校验可能绑定默认地址。变更地址后需重新验证后台接口。
    if (nextIP) { location.assign(sameDevice); return; }
    detail.textContent = wifi ? '请重新连接 Wi-Fi 后刷新页面' : '请检查设备连接后手动刷新';
    detail.insertAdjacentHTML('afterend', btn('刷新页面', 'reload'));
  }

  function bandName(key) { return key ? key.replace(/^LTEB/, 'B').replace(/^WB/, 'W') : ''; }
  function bandLabel(key) {
    const entry = parse.bandTable[key];
    return key ? `${bandName(key)}${entry ? ` · ${entry[0]} ${entry[1]}` : ''}` : '未驻留';
  }
  function resident(response, data) {
    if (parse.linkState(data) === 'nosim') return '';
    return parse.resideBand(response, data.network_type || '') || parse.earfcnInfo(data.lte_earfcn)?.key || '';
  }

  function stations(wifi, lan = []) {
    if (!wifi.length && !lan.length) return empty('device', '暂无设备连接');
    const row = (device, kind) => `<li class="station">${icon('device')}<div><strong>${show(device.name || '未知设备')}</strong><div class="small"><span class="num">${show(device.ip)}</span><span class="num muted">${show(device.mac)}</span></div></div>${chip(kind)}</li>`;
    return `<ul class="list">${wifi.map(device => row(device, 'Wi-Fi')).join('')}${lan.map(device => row(device, 'USB')).join('')}</ul>`;
  }

  function readStore(key, fallback) {
    try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; }
    catch (_) { return fallback; }
  }
  function writeStore(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) {}
  }
  const savedNumbers = () => readStore('fm.numbers', {});
  function saveNumber(iccid, number) {
    if (!iccid) return;
    const map = savedNumbers();
    const clean = String(number || '').trim();
    if (clean) map[iccid] = clean;
    else delete map[iccid];
    writeStore('fm.numbers', map);
  }
  const cachedEsim = () => readStore('fm.esimCache', null);
  function saveEsimCache(info) {
    if (!info) return;
    writeStore('fm.esimCache', {
      eid: info.eid || '',
      profiles: (info.profiles || []).map(item => ({
        iccid: item.iccid, nickname: item.nickname, spn: item.spn, name: item.name, enabled: item.enabled
      }))
    });
  }
  function currentEsimProfile(iccid) {
    if (!iccid) return null;
    const list = cachedEsim()?.profiles || [];
    return list.find(item => item.iccid === iccid) || null;
  }
  function resolvePhone(data) {
    const iccid = data.ziccid || '';
    const custom = iccid ? savedNumbers()[iccid] : '';
    if (custom) return { value: custom, source: '手动' };
    const simNum = String(data.msisdn || '').trim() || (iccid ? S.cnumByIccid[iccid] || '' : '');
    if (simNum) return { value: simNum, source: 'SIM' };
    const profile = currentEsimProfile(iccid);
    const fromNick = profile ? codec.extractPhone(profile.nickname || profile.name || '') : '';
    if (fromNick) return { value: fromNick, source: '备注' };
    return { value: '', source: '' };
  }

  function connBody(data, compact = false) {
    const status = parse.linkState(data);
    if (status === 'nosim') return empty('sim', '未检测到 SIM 卡', '插入 SIM 卡后设备会自动识别，仍可管理 Wi-Fi 与局域网');
    const action = status === 'pin' ? '' : btn(status === 'up' ? '断开' : status === 'busy' ? '等待设备响应' : '连接', 'connect', status === 'down' ? 'primary' : '', status === 'busy' ? 'disabled' : '');
    const network = [networkType(data.network_type), data.sub_network_type].filter(Boolean).map(esc).join(' · ');
    const profile = currentEsimProfile(data.ziccid);
    const profileTag = profile ? chip(esc(profile.nickname || profile.name || profile.spn), 'accent') : '';
    const phone = resolvePhone(data);
    const phoneRow = kv('当前号码', phone.value
      ? `<div class="row spread wrap"><span class="row wrap">${btn(esc(phone.value), 'copy-phone', 'ghost num', `data-phone="${esc(phone.value)}" title="复制号码"`)}${phone.source && phone.source !== 'SIM' ? chip(phone.source) : ''}</span>${data.ziccid ? btn('编辑', 'edit-phone', 'ghost') : ''}</div>`
      : `<div class="row spread"><span class="muted">未写入</span>${data.ziccid ? btn('设置', 'edit-phone', 'ghost') : ''}</div>`);
    return `<div class="row spread actions">${link(data)}${action}</div><p class="panel-section row wrap">${show(data.network_provider)} ${chip(network)} ${profileTag}</p>${compact ? '' : `<div>${phoneRow}${datum('在线时长', fmt.dur(data.realtime_time))}${datum('WAN IPv4', data.wan_ipaddr)}${datum('WAN IPv6', data.ipv6_wan_ipaddr)}</div>`}`;
  }

  async function waitLink(target, interval, timeout) {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      await sleep(interval);
      const data = await read('ppp_status');
      if (target === 'down' ? data.ppp_status === 'ppp_disconnected' : parse.linkState(data) === 'up') return true;
    }
    return false;
  }

  async function connection(ctx, control) {
    const disconnect = parse.linkState(S.cache) === 'up';
    if (disconnect && !await confirm('断开连接', '断开后将无法通过移动网络上网，确定断开？')) return;
    await apply(ctx, control, async () => {
      checked(await FM.set(disconnect ? 'DISCONNECT_NETWORK' : 'CONNECT_NETWORK'));
      const changed = await waitLink(disconnect ? 'down' : 'up', 1500, 15000);
      toast(changed ? (disconnect ? '已断开' : '已连接') : '操作已提交，状态暂未变化', changed ? 'ok' : 'warn');
    });
    resume();
  }

  async function resetTraffic(ctx, control) {
    if (!await confirm('重置本月统计', '确定清除本月流量统计？')) return;
    await apply(ctx, control, async () => { checked(await FM.set('RESET_DATA_COUNTER')); toast('已重置本月统计'); });
    resume();
  }

  function specs(data, reveal = new Set()) {
    const identity = (key, label) => {
      const value = data[key];
      return kv(label, value ? `<div class="row spread">${btn(show(reveal.has(key) ? value : fmt.mask(value)), 'copy-id', 'ghost num', `data-id="${key}" title="复制${label}"`)}${iconBtn(reveal.has(key) ? 'eye-off' : 'eye', reveal.has(key) ? `隐藏${label}` : `显示${label}`, 'reveal-id', `data-id="${key}"`)}</div>` : '—');
    };
    return datum('型号', 'FM-U8') + datum('固件', data.cr_version) + datum('硬件', data.hw_version) + identity('imei', 'IMEI') + identity('imsi', 'IMSI') + identity('ziccid', 'ICCID');
  }

  function spark(ctx) {
    const samples = S.samples;
    const peak = Math.max(16384, ...samples.map(point => Math.max(point.rx, point.tx) * 1.15));
    const mag = 10 ** Math.floor(Math.log10(peak));
    const scale = [1, 2, 5, 10].find(step => step * mag >= peak) * mag;
    const line = key => {
      if (!samples.length) return '';
      const offset = 60 - samples.length;
      return samples.map((point, i) => `${i ? 'L' : 'M'}${((offset + i) * 600 / 59).toFixed(1)},${(118 - 116 * point[key] / scale).toFixed(1)}`).join(' ');
    };
    const down = line('rx');
    $('[data-path=rx]', ctx.root).setAttribute('d', down);
    $('[data-path=tx]', ctx.root).setAttribute('d', line('tx'));
    $('[data-path=area]', ctx.root).setAttribute('d', down ? `${down} L600,118 L${((60 - samples.length) * 600 / 59).toFixed(1)},118 Z` : '');
    $('[data-scale]', ctx.root).textContent = fmt.rate(scale);
  }

  function overview(ctx) {
    const graph = `<div class="throughput" data-k="rates">${skeleton}</div><div class="row spread small muted"><span>近 3 分钟</span><span class="num" data-scale>—</span></div><svg class="spark" viewBox="0 0 600 120" preserveAspectRatio="none" role="img" aria-label="最近三分钟上下行吞吐">${[2, 60, 118].map(y => `<line class="gridline" x1="0" x2="600" y1="${y}" y2="${y}" vector-effect="non-scaling-stroke"/>`).join('')}<path class="area" data-path="area"/><path class="down" data-path="rx" vector-effect="non-scaling-stroke"/><path class="up" data-path="tx" vector-effect="non-scaling-stroke"/></svg>`;
    ctx.root.innerHTML = grid(card('连接', slot('connection', skeleton), 5) +
      card('信号', slot('meters', skeleton) + slot('cell'), 7, btn('锁定此小区', 'prefill-cell', 'ghost', 'hidden')) +
      card('实时吞吐', graph, 8, `<span class="row help" data-live>${led('accent live')}实时</span>`) +
      card('流量', slot('traffic', skeleton) + `<div class="form-foot">${btn('重置本月统计', 'traffic')}</div>`, 4) +
      card('已连接设备', slot('devices', skeleton), 6, slot('counts')) + card('设备信息', slot('spec', skeleton)));
    const reveal = new Set();
    const renderSpec = () => {
      const d = S.cache;
      put(ctx, 'spec', specs(d, reveal) + datum('LAN IP', d.lan_ipaddr) + kv('Wi-Fi', `${show(d.SSID1)} ${d.wifi_cur_state ? chip(d.wifi_cur_state === '1' ? '开启' : '关闭') : ''}`) + datum('WAN 模式', d.blc_wan_mode));
    };
    const drawCell = () => {
      const d = S.cache;
      const sim = parse.linkState(d) !== 'nosim';
      const r = parse.radio(d);
      const info = sim ? parse.earfcnInfo(r.earfcn) : null;
      const cell = sim ? parse.cellInfo(r.cellId) : null;
      const data = [['频段', bandLabel(resident(ctx.resident, d))], ['EARFCN', sim ? r.earfcn : ''], ['PCI', sim ? r.pci : ''],
        ['下行频率', info ? info.frequency + ' MHz' : ''], ['Cell ID', sim ? r.cellId : ''], ['eNB / 扇区', cell ? `${cell.enb} / ${cell.sector}` : '']];
      put(ctx, 'cell', `<div class="cell-grid panel-section">${data.map(([label, value]) => `<div><div class="label">${label}</div>${numText(value)}</div>`).join('')}</div>`);
      $('[data-act=prefill-cell]', ctx.root).hidden = !sim || !r.earfcn || !r.pci;
    };
    task(ctx, 3000, async () => {
      const data = { ...await read(A), ...await read(B) };
      if (!active(ctx)) return;
      cache(ctx, data);
      const noSIM = parse.linkState(S.cache) === 'nosim';
      if (!ctx.writing) put(ctx, 'connection', connBody(data));
      const r = parse.radio(data);
      const metrics = [['RSRP', 'lte_rsrp', r.rsrp, 'dBm'], ['RSRQ', 'lte_rsrq', r.rsrq, 'dB'], ['SINR', 'lte_snr', r.sinr, 'dB'], ['RSSI', 'rssi', r.rssi, 'dBm']];
      put(ctx, 'meters', metrics.map(([name, key, raw, unit]) => {
        const m = parse.signal(key, noSIM ? '' : raw);
        return `<div class="signal-row"><span class="label">${name}</span><span class="reading">${reading(m.v === null ? '—' : `${m.v} ${unit}`)}</span><span class="meter ${m.tone}" role="meter" aria-label="${name}" aria-valuemin="0" aria-valuemax="20" aria-valuenow="${m.count}" aria-valuetext="${m.label}">${Array.from({ length: 20 }, (_, i) => `<i${i < m.count ? ' class="on"' : ''}></i>`).join('')}</span>${chip(m.label, m.tone)}</div>`;
      }).join(''));
      const rx = noSIM ? 0 : parse.num(data.realtime_rx_thrpt);
      const tx = noSIM ? 0 : parse.num(data.realtime_tx_thrpt);
      if (S.samples.length === 60) S.samples.shift();
      S.samples.push({ rx: Math.max(0, rx || 0), tx: Math.max(0, tx || 0) });
      put(ctx, 'rates', stat('<span class="rx">↓</span> 下行', fmt.rate(rx)) + stat('<span class="tx">↑</span> 上行', fmt.rate(tx)));
      spark(ctx);
      const mr = parse.num(data.monthly_rx_bytes);
      const mt = parse.num(data.monthly_tx_bytes);
      put(ctx, 'traffic', kv('本次连接', `↓ ${reading(fmt.bytes(data.realtime_rx_bytes))} · ↑ ${reading(fmt.bytes(data.realtime_tx_bytes))}`) + datum('在线时长', fmt.dur(data.realtime_time)) + kv('本月', `↓ ${reading(fmt.bytes(mr))} · ↑ ${reading(fmt.bytes(mt))}`) + kv('本月合计', reading(fmt.bytes(mr === null || mt === null ? null : mr + mt))));
      drawCell();
    }, ['connection', 'meters', 'rates', 'traffic']);
    task(ctx, 10000, async () => { ctx.resident = await FM.cmd('GET_RESIDE_BAND'); if (active(ctx)) drawCell(); }, ['cell']);
    task(ctx, 15000, async () => {
      const w = parse.stations(await FM.cmd('station_list'));
      const lan = parse.stations(await FM.cmd('lan_station_list'), 'lan_station_list');
      if (!active(ctx)) return;
      put(ctx, 'counts', chip(`Wi-Fi ${w.length || parse.num(S.cache.sta_count) || 0} 台`) + ' ' + chip(`USB/LAN ${lan.length} 台`));
      put(ctx, 'devices', stations(w, lan));
    }, ['devices']);
    task(ctx, 60000, async () => {
      const data = await read(C);
      if (!active(ctx)) return;
      cache(ctx, data);
      renderSpec();
      put(ctx, 'connection', connBody(S.cache));
      const iccid = data.ziccid;
      if (iccid && !data.msisdn && !(iccid in S.cnumByIccid) && parse.linkState(S.cache) !== 'nosim') {
        S.cnumByIccid[iccid] = await FM.cnum();
        if (active(ctx)) put(ctx, 'connection', connBody(S.cache));
      }
    }, ['spec']);
    ctx.acts.connect = control => connection(ctx, control);
    ctx.acts.traffic = control => resetTraffic(ctx, control);
    ctx.acts['copy-id'] = control => copyText(S.cache[control.dataset.id], control);
    ctx.acts['copy-phone'] = control => copyText(control.dataset.phone || '', control);
    ctx.acts['edit-phone'] = async () => {
      const iccid = S.cache.ziccid;
      if (!iccid) { toast('未读取到当前 SIM 卡 ICCID', 'warn'); return; }
      const current = savedNumbers()[iccid] || '';
      const next = await dialog('设置当前卡号码',
        `<p class="help">此号码将按当前卡 ICCID（<span class="num">${esc(iccid)}</span>）保存在本浏览器中；留空则恢复自动读取 SIM / eSIM 备注。</p>${field('card-phone', '手机号码', current, 'placeholder="例如 +86 13800138000" autocomplete="tel" data-focus')}<div class="actions">${btn('取消', 'cancel')}${btn('保存', 'save', 'primary')}</div>`,
        (modal, done) => {
          $('[data-act=cancel]', modal).onclick = () => done(null);
          $('[data-act=save]', modal).onclick = () => done($('input[name=card-phone]', modal).value);
          $('input[name=card-phone]', modal).onkeydown = event => { if (event.key === 'Enter') { event.preventDefault(); done(event.target.value); } };
        });
      if (next === null) return;
      saveNumber(iccid, next);
      put(ctx, 'connection', connBody(S.cache));
      toast(next.trim() ? '已保存当前卡号码' : '已清除手动号码');
    };
    ctx.acts['reveal-id'] = control => { const key = control.dataset.id; if (reveal.has(key)) reveal.delete(key); else reveal.add(key); renderSpec(); $(`[data-act=reveal-id][data-id=${key}]`, ctx.root)?.focus(); };
    ctx.acts['prefill-cell'] = () => { const r = parse.radio(S.cache); S.prefill = [r.earfcn, r.pci]; location.hash = '#/network/band'; };
    spark(ctx);
  }

  const securityModes = { WPA2PSK: 'WPA2 个人', WPAPSKWPA2PSK: 'WPA/WPA2 混合', OPEN: '开放' };
  const coverageModes = { short_mode: '近', medium_mode: '中', long_mode: '远' };
  const dialModes = { auto_dial: '自动连接', manual_dial: '手动连接' };
  const networkModes = { NETWORK_auto: '自动', Only_LTE: '仅 4G', Only_WCDMA: '仅 3G' };
  const numeric = 'class="num" inputmode="numeric"';
  const ipInput = 'class="num" inputmode="decimal" autocomplete="off"';

  function wifi(ctx) {
    ctx.root.innerHTML = grid(`<div class="card span-12 help">2.4 GHz · IEEE 802.11b/g/n（Wi-Fi 4）· 单频</div>` +
      card('Wi-Fi 开关', slot('wifi-state', skeleton)) + card('网络名称与安全', slot('wifi-form', skeleton), 6) +
      card('信号覆盖范围', slot('coverage', skeleton) + '<p class="help panel-section">近距离可降低功耗和干扰。</p>') + card('已连接的 Wi-Fi 设备', slot('wifi-stations', skeleton)));

    function paintState() {
      const d = ctx.data;
      put(ctx, 'wifi-state', `<div>${d.wifi_cur_state === '' ? '<p class="help">设备未报告无线开关状态</p>' : toggle('wifi-switch', '启用 Wi-Fi', d.wifi_cur_state === '1', 'wifi-switch')}${kv('网络名称', show(d.SSID1))}${datum('当前信道', d.Channel && d.Channel !== '0' ? d.Channel : '自动')}${datum('已连接', parse.num(d.sta_count) === null ? '—' : d.sta_count + ' 台')}</div>`);
    }
    const updateForm = formEl => {
      const v = values(formEl);
      const opened = v.security_mode === 'OPEN';
      $('[data-open-warning]', formEl).hidden = !opened;
      formEl.elements.passphrase.closest('.field').hidden = opened;
      $('[data-ssid-size]', formEl).textContent = new TextEncoder().encode(v.ssid || '').length + '/32 字节';
    };
    const errors = formEl => {
      const v = values(formEl);
      const bytes = new TextEncoder().encode(v.ssid || '').length;
      return {
        ssid: !bytes || bytes > 32 || v.ssid.trim() !== v.ssid ? '请输入 1–32 字节，首尾不能有空格' : '',
        passphrase: v.security_mode !== 'OPEN' && !/^[\x20-\x7E]{8,63}$/.test(v.passphrase || '') ? '请输入 8–63 个可打印 ASCII 字符' : ''
      };
    };

    task(ctx, 0, async () => {
      const d = { ...await read(W), ...await read('sta_count') };
      if (!active(ctx)) return;
      ctx.data = d;
      cache(ctx, { SSID1: d.SSID1, wifi_cur_state: d.wifi_cur_state });
      paintState();
      const mode = Object.prototype.hasOwnProperty.call(securityModes, d.AuthMode) ? d.AuthMode : 'WPA2PSK';
      const max = Math.max(10, Math.min(64, parse.num(d.MAX_Access_num) || 0));
      put(ctx, 'wifi-form', form('wifi-settings', (mode !== d.AuthMode ? '<p class="notice warn">设备返回未知安全模式，界面预选 WPA2 个人。</p>' : '') +
        field('ssid', '网络名称（SSID）', d.SSID1, 'autocomplete="off"') + '<p class="help num" data-ssid-size></p>' +
        toggle('hide-ssid', '隐藏网络', d.HideSSID === '1') + seg('security_mode', '安全模式', securityModes, mode) +
        '<p class="notice warn" data-open-warning hidden>开放网络不加密，任何人都可以连接。</p>' +
        field('passphrase', 'Wi-Fi 密码', codec.b64dec(d.WPAPSK1_encode), 'autocomplete="new-password"', 'password') +
        `<div class="field"><label for="f-access">最大接入数</label><select id="f-access" name="access">${Array.from({ length: max }, (_, i) => `<option${i + 1 === +d.MAX_Access_num ? ' selected' : ''}>${i + 1}</option>`).join('')}</select></div>` +
        (d.EncrypType ? `<p class="help">当前加密 ${show(d.EncrypType)}</p>` : ''), '保存', 'data-dirty'));
      put(ctx, 'coverage', seg('coverage-mode', '覆盖范围', coverageModes, d.wifi_coverage, 'coverage'));
      updateForm($('[data-form=wifi-settings]', ctx.root));
      initForms(ctx);
    }, ['wifi-state', 'wifi-form', 'coverage']);
    task(ctx, 10000, async () => {
      const d = await read('wifi_cur_state sta_count Channel');
      if (!active(ctx) || !ctx.data || ctx.writing || ctx.switchPending) return;
      Object.assign(ctx.data, d);
      paintState();
    }, ['wifi-state']);
    task(ctx, 10000, async () => {
      const list = parse.stations(await FM.cmd('station_list'));
      if (active(ctx)) put(ctx, 'wifi-stations', stations(list));
    }, ['wifi-stations']);

    ctx.changes['wifi-switch'] = async input => {
      const enabled = input.checked;
      ctx.switchPending = true;
      input.disabled = true;
      try {
        if (!enabled && !await confirm('关闭 Wi-Fi', '关闭后所有 Wi-Fi 设备会断开。如果你正通过 Wi-Fi 访问后台，将无法继续操作，需要通过 USB 连接重新打开。')) { input.checked = true; return; }
        if (!active(ctx) || ctx.writing) { input.checked = !enabled; return; }
        await apply(ctx, null, async () => {
          checked(await FM.set('SET_WIFI_INFO', { wifiEnabled: enabled ? '1' : '0', m_ssid_enable: '0' }));
          ctx.data.wifi_cur_state = enabled ? '1' : '0';
          toast(enabled ? 'Wi-Fi 已开启' : 'Wi-Fi 已关闭');
        });
      } catch (error) { input.checked = !enabled; throw error; }
      finally { ctx.switchPending = false; input.disabled = false; }
    };

    ctx.changes.coverage = async input => {
      const group = input.closest('fieldset');
      const current = ctx.data.wifi_coverage;
      const revert = () => { for (const option of $$('input', group)) option.checked = option.value === current; };
      if (ctx.writing) { revert(); return; }
      try { await apply(ctx, null, async () => {
        checked(await FM.set('SET_WIFI_COVERAGE', { wifi_coverage: input.value }));
        ctx.data.wifi_coverage = input.value;
        toast('已保存覆盖范围');
      }, group); }
      catch (error) { revert(); throw error; }
    };

    ctx.input = formEl => { if (formEl.dataset.form === 'wifi-settings') updateForm(formEl); };
    ctx.validate = { 'wifi-settings': errors };
    ctx.forms['wifi-settings'] = async (formEl, control) => {
      if (!validate(formEl, errors(formEl))) return;
      const v = values(formEl);
      if (!await confirm('保存 Wi-Fi 设置', '保存后 Wi-Fi 会重启，已连接设备会断开约 10–30 秒。通过 Wi-Fi 访问时需要用新的名称或密码重新连接。')) return;
      const mode = v.security_mode;
      const params = { ssid: v.ssid, broadcastSsidEnabled: v['hide-ssid'] ? '1' : '0', MAX_Access_num: v.access,
        security_mode: mode, cipher: mode === 'WPA2PSK' ? '1' : '2', security_shared_mode: mode === 'OPEN' ? 'NONE' : mode === 'WPA2PSK' ? '1' : '2', NoForwarding: '0' };
      if (mode !== 'OPEN') params.passphrase = codec.b64enc(v.passphrase);
      await apply(ctx, control, async () => {
        checked(await FM.set('SET_WIFI_SSID1_SETTINGS', params));
        saved(ctx, formEl);
        serviceOverlay('wifi');
      }, formEl);
    };
  }

  async function reconnectFlow(ctx, operation) {
    let wasUp = false;
    let stage = '读取连接状态';
    const progress = text => put(ctx, 'network-progress', `<p class="help" role="status">${text}</p>`);
    try {
      const before = await read('ppp_status dial_mode modem_main_state');
      wasUp = parse.linkState(before) === 'up';
      if (wasUp) {
        stage = '断开连接'; progress('正在断开…');
        checked(await FM.set('DISCONNECT_NETWORK'));
        if (!await waitLink('down', 1000, 10000)) throw new Error('设备未确认断开');
      }
      stage = '应用设置'; progress('正在应用…');
      checked(await operation());
      if (wasUp && before.dial_mode === 'auto_dial') {
        stage = '重新连接'; progress('正在重新连接…');
        await sleep(2000);
        checked(await FM.set('CONNECT_NETWORK'));
      }
      toast(wasUp && before.dial_mode !== 'auto_dial' ? '已应用，请手动连接' : '已应用');
    } catch (error) {
      if (wasUp) {
        try { checked(await FM.set('CONNECT_NETWORK')); }
        catch (_) { toast('未能恢复连接，请检查拨号状态', 'warn'); }
      }
      if (error.type === 'auth') throw error;
      throw new Error(`${stage}失败，${error.message || '设备响应异常'}`);
    } finally { put(ctx, 'network-progress', ''); }
  }

  function mobileNetwork(ctx) {
    ctx.root.insertAdjacentHTML('beforeend', grid(card('拨号连接', slot('mobile-link', skeleton) + slot('dial-form')) +
      card('网络制式', slot('mode-form', skeleton) + slot('network-progress'))));
    task(ctx, 0, async () => {
      const d = await read(N);
      if (!active(ctx)) return;
      cache(ctx, d);
      put(ctx, 'mobile-link', connBody(d, true));
      put(ctx, 'dial-form', form('dial', seg('dial', '连接模式', dialModes, d.dial_mode) +
        toggle('roam', '允许漫游', d.roam_setting_option === 'on') + `<p class="notice warn" data-roam ${d.roam_setting_option === 'on' ? '' : 'hidden'}>漫游可能产生额外费用。</p>`, '保存', 'data-dirty'));
      put(ctx, 'mode-form', form('bearer', seg('bearer', '网络制式', networkModes, d.net_select), '应用', 'data-dirty'));
      initForms(ctx);
    }, ['mobile-link', 'mode-form']);
    task(ctx, 3000, async () => {
      const d = await read('ppp_status modem_main_state network_type network_provider signalbar');
      if (active(ctx)) { cache(ctx, d); if (!ctx.writing) put(ctx, 'mobile-link', connBody(d, true)); }
    }, ['mobile-link']);
    ctx.acts.connect = control => connection(ctx, control);
    ctx.input = formEl => { if (formEl.dataset.form === 'dial') $('[data-roam]', formEl).hidden = !formEl.elements.roam.checked; };
    ctx.forms.dial = async (formEl, control) => {
      const v = values(formEl);
      if (!v.dial) { toast('请选择连接模式', 'warn'); return; }
      await apply(ctx, control, async () => {
        checked(await FM.set('SET_CONNECTION_MODE', { ConnectionMode: v.dial, roam_setting_option: v.roam ? 'on' : 'off' }));
        saved(ctx, formEl);
        const fresh = await read('dial_mode roam_setting_option');
        if (fresh.dial_mode !== v.dial || fresh.roam_setting_option !== (v.roam ? 'on' : 'off')) toast('设备读回的连接模式或漫游状态与提交值不同', 'warn');
        else toast('已保存连接设置');
      }, formEl);
    };
    ctx.forms.bearer = async (formEl, control) => {
      const { bearer } = values(formEl);
      if (!bearer) { toast('请选择网络制式', 'warn'); return; }
      await apply(ctx, control, async () => {
        await reconnectFlow(ctx, () => FM.set('SET_BEARER_PREFERENCE', { BearerPreference: bearer }));
        saved(ctx, formEl);
        if ((await read('net_select')).net_select !== bearer) toast('设备读回的网络制式与提交值不同', 'warn');
      }, formEl);
      resume();
    };
  }

  function bandNetwork(ctx) {
    const prefill = S.prefill || [];
    S.prefill = null;
    const unknownCell = `<div class="actions">${chip('状态未知', 'warn')}${btn('重试', 'retry-cell')}</div>`;
    ctx.root.insertAdjacentHTML('beforeend', grid(card('频段锁定', slot('band-head', skeleton) + slot('band-options', skeleton) + slot('network-progress'), 12) +
      card('锁定小区（EARFCN + PCI）', slot('cell-status', unknownCell) + slot('current-cell', skeleton) +
        `<div class="panel-section">${form('cell-lock', `<div class="form-pair">${field('earfcn', 'EARFCN', prefill[0], numeric)}${field('pci', 'PCI', prefill[1], numeric)}</div><p class="help" data-frequency></p><div class="actions">${btn('解除锁定', 'unlock-cell', '', 'disabled')}${btn('立即重新连接', 'reconnect-cell', '', 'hidden')}</div>`, '锁定小区', 'data-dirty')}</div>`, 12)));

    const bandInputs = () => $$('input[name=band]', ctx.root);
    const bandValidation = () => {
      const selected = bandInputs().filter(el => el.checked);
      const warning = $('[data-band-error]', ctx.root);
      if (!warning) return;
      const text = !selected.length ? '至少选择一个频段' : ctx.netMode === 'Only_LTE' && !selected.some(el => el.value.startsWith('LTE')) ? '仅 4G 模式下至少选择一个 LTE 频段' : '';
      warning.textContent = text;
      if (text) $('form[data-form=band] button[type=submit]', ctx.root).disabled = true;
      return !text;
    };
    const bandMeta = () => {
      const d = S.cache;
      const key = resident(ctx.resident, d);
      const selected = ctx.locked?.filter(band => ctx.supported.includes(band)) || [];
      put(ctx, 'band-head', `<div class="actions">${chip(esc(bandLabel(key)), key ? 'accent' : '')}<span class="help">${ctx.supported ? (selected.length && selected.length < ctx.supported.length ? `已锁定 ${selected.length} 个频段` : '未锁定（全部频段）') : '正在读取锁定状态'}</span></div>`);
      for (const option of bandInputs()) $('.led', option.closest('label')).hidden = option.value !== key;
    };
    const loadBands = async () => {
      const supported = parse.bands(await FM.cmd('get_support_band'));
      const locked = parse.bands(await FM.cmd('set_band_list'));
      if (!active(ctx)) return;
      ctx.supported = supported;
      ctx.locked = locked;
      if (!supported.length) { put(ctx, 'band-options', empty('tower', '设备未报告支持的频段')); bandMeta(); return; }
      const options = (title, prefix) => `<h3>${title}</h3><div class="band-grid">${supported.filter(key => key.startsWith(prefix)).map(key => {
        const entry = parse.bandTable[key];
        return `<label class="band"><span class="row"><input type="checkbox" name="band" value="${esc(key)}" ${!locked.length || locked.includes(key) ? 'checked' : ''}><strong class="num">${esc(bandName(key))}</strong><i class="led accent" hidden></i></span><span class="help">${entry ? `${entry[0]} MHz · ${entry[1]}` : '—'}</span></label>`;
      }).join('')}</div>`;
      put(ctx, 'band-options', form('band', `<div class="stack panel-section">${options('4G LTE', 'LTE')}${options('3G WCDMA', 'WB')}<div class="actions">${btn('全选', 'all-bands')}${btn('仅 4G 全选', 'lte-bands')}</div><p class="help" data-band-error role="status"></p></div>`, '应用', 'data-dirty'));
      const bandForm = $('[data-form=band]', ctx.root);
      bandForm.initial = snapshot(bandForm);
      updateDirty(ctx);
      bandValidation();
      bandMeta();
    };

    const cellForm = $('[data-form=cell-lock]', ctx.root);
    const whole = (value, max) => /^\d{1,5}$/.test(value || '') && +value <= max;
    const cellErrors = formEl => {
      const v = values(formEl);
      return { earfcn: whole(v.earfcn, 65535) ? '' : '请输入 0–65535 的整数', pci: whole(v.pci, 503) ? '' : '请输入 0–503 的整数' };
    };
    const frequency = () => {
      const n = cellForm.elements.earfcn.value;
      const info = parse.earfcnInfo(n);
      const preview = $('[data-frequency]', ctx.root);
      preview.textContent = info ? `${bandLabel(info.key)} · ${info.frequency} MHz` : n ? '未知频段' : '';
      preview.classList.toggle('notice', Boolean(n && !info));
      preview.classList.toggle('warn', Boolean(n && !info));
    };
    const lockStatus = async () => {
      let status = null;
      try { status = parse.zltelc(await FM.at('AT+ZLTELC?')); }
      catch (error) { if (error.type === 'auth') throw error; }
      if (!active(ctx)) return null;
      put(ctx, 'cell-status', status ? `<div class="actions">${chip(status.enable ? `已锁定 EARFCN ${status.earfcn} · PCI ${status.pci}` : '未锁定', status.enable ? 'accent' : '')}</div>` : unknownCell);
      $('[data-act=unlock-cell]', ctx.root).disabled = !status?.enable;
      return status;
    };
    const loadRadio = async () => {
      const d = await read(N);
      if (!active(ctx)) return;
      cache(ctx, d);
      ctx.netMode = d.net_select;
      bandValidation();
      const sim = parse.linkState(d) !== 'nosim';
      ctx.resident = sim ? await FM.cmd('GET_RESIDE_BAND') : null;
      if (!active(ctx)) return;
      const r = parse.radio(d);
      const bandKey = resident(ctx.resident, d);
      const hasEarfcn = sim && whole(r.earfcn, 65535);
      const hasPci = sim && whole(r.pci, 503);
      const valid = hasEarfcn && hasPci;
      const info = valid && parse.earfcnInfo(r.earfcn);
      const summary = valid
        ? `${r.earfcn} / ${r.pci}${info ? ` · ${bandLabel(info.key)} · ${info.frequency} MHz` : ''}`
        : hasPci ? `${bandKey ? `${bandLabel(bandKey)} · ` : ''}PCI ${r.pci}`
        : bandKey ? bandLabel(bandKey) : '未驻留';
      put(ctx, 'current-cell', `<div class="panel-section actions"><span class="help">当前服务小区</span>${numText(summary)}${valid ? btn('使用当前小区', 'current-cell') : ''}</div>`);
      bandMeta();
    };
    task(ctx, 0, async () => {
      try { await loadBands(); }
      catch (error) {
        if (active(ctx)) put(ctx, 'band-options', empty('tower', '设备暂未返回频段列表'));
        throw error;
      }
      if (active(ctx) && ctx.supported.length) await lockStatus();
    }, ['band-options']);
    task(ctx, 10000, loadRadio, ['current-cell']);
    initForms(ctx);
    if (prefill.length) { cellForm.initial = JSON.stringify(['', '']); updateDirty(ctx); }
    frequency();

    const selectBands = lte => {
      for (const option of bandInputs()) option.checked = !lte || option.value.startsWith('LTE');
      updateDirty(ctx);
      bandValidation();
    };
    ctx.acts['all-bands'] = () => selectBands(false);
    ctx.acts['lte-bands'] = () => selectBands(true);
    ctx.acts['retry-cell'] = () => lockStatus();
    ctx.acts['current-cell'] = () => {
      const r = parse.radio(S.cache);
      cellForm.elements.earfcn.value = r.earfcn;
      cellForm.elements.pci.value = r.pci;
      updateDirty(ctx);
      frequency();
    };
    ctx.input = formEl => { if (formEl === cellForm) frequency(); else bandValidation(); };
    ctx.validate = { 'cell-lock': cellErrors };

    ctx.forms.band = async (formEl, control) => {
      if (!bandValidation()) return;
      const selected = bandInputs().filter(el => el.checked).map(el => el.value);
      const keys = ctx.supported.filter(key => selected.includes(key));
      if (!await confirm('应用频段设置', '锁频后若所选频段无信号，设备将无法联网。确定应用？')) return;
      await apply(ctx, control, async () => {
        await reconnectFlow(ctx, () => FM.set('GOFORM_SET_BAND', { band_list: keys.join(',') }));
        saved(ctx, formEl);
        $('[data-k=band-options]', ctx.root).renderedHTML = null;
        await loadBands();
        await loadRadio();
      }, formEl);
    };

    async function changeLock(control, v) {
      const locking = Boolean(v);
      if (!await confirm(locking ? '锁定小区' : '解除小区锁定', locking ? '锁定后设备只会连接该小区。若该小区不可用，设备将无法联网，需在此页解除锁定。' : '确定解除当前小区锁定？')) return;
      await apply(ctx, control, async () => {
        const result = await FM.at(locking ? `AT+ZLTELC=1,${Number(v.earfcn)},${Number(v.pci)}` : 'AT+ZLTELC=0,65535,65535');
        if (!/^OK\s*$/m.test(result) || /ERROR/i.test(result)) throw new Error('调制解调器未接受设置');
        const status = await lockStatus();
        if (!status || status.enable !== locking || (locking && (status.earfcn !== +v.earfcn || status.pci !== +v.pci))) throw new Error('写入后未能确认小区状态');
        saved(ctx, cellForm);
        $('[data-act=reconnect-cell]', ctx.root).hidden = false;
        toast('设置已写入，可能需要重新连接或重启后生效');
      }, cellForm);
      await lockStatus();
    }
    ctx.acts['unlock-cell'] = control => changeLock(control);
    ctx.forms['cell-lock'] = (formEl, control) => { if (validate(formEl, cellErrors(formEl))) return changeLock(control, values(formEl)); };
    ctx.acts['reconnect-cell'] = async control => {
      if (!await confirm('重新连接', '操作期间移动网络将短暂中断，确定重新连接？')) return;
      await apply(ctx, control, async () => {
        const d = await read('modem_main_state ppp_status');
        if (parse.linkState(d) === 'nosim') throw new Error('未检测到 SIM 卡');
        if (parse.linkState(d) === 'up') {
          checked(await FM.set('DISCONNECT_NETWORK'));
          if (!await waitLink('down', 1000, 10000)) throw new Error('设备未确认断开');
        }
        checked(await FM.set('CONNECT_NETWORK'));
        const online = await waitLink('up', 1500, 15000);
        toast(online ? '已重新连接' : '操作已提交，状态暂未变化', online ? 'ok' : 'warn');
      });
    };
  }

  const ipv4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
  const ipInt = ip => ip.split('.').reduce((value, part) => (value * 256 + Number(part)) >>> 0, 0);
  const subnet = (address, mask) => (ipInt(address) & ipInt(mask)) >>> 0;
  const privateIP = ip => /^(?:10\.|172\.(?:1[6-9]|2[0-9]|3[01])\.|192\.168\.)/.test(ip);
  const validMask = mask => ipv4.test(mask || '') && /^1{16,30}0+$/.test(ipInt(mask).toString(2).padStart(32, '0'));
  function hostOnLAN(ip, host, mask) {
    if (!ipv4.test(ip || '') || !ipv4.test(host || '') || !validMask(mask)) return false;
    const network = subnet(host, mask);
    const broadcast = (network | ~ipInt(mask)) >>> 0;
    return subnet(ip, mask) === network && ipInt(ip) > network && ipInt(ip) < broadcast;
  }

  function lanNetwork(ctx) {
    ctx.root.insertAdjacentHTML('beforeend', grid(card('LAN 与 DHCP', slot('dhcp-form', skeleton), 6) +
      `<div class="span-6 stack">${card('DMZ 主机', slot('dmz-form', skeleton) + '<p class="help panel-section">将所有未匹配的入站连接转发到该主机。运营商通常不分配公网 IP，此功能多数情况下无效。</p>')}${card('UPnP', slot('upnp-switch', skeleton))}</div>`));
    const dhcpFields = formEl => {
      const v = values(formEl);
      const validIP = ipv4.test(v.lanIp || '') && privateIP(v.lanIp) && !/\.(?:0|255)$/.test(v.lanIp) && (!validMask(v.lanNetmask) || hostOnLAN(v.lanIp, v.lanIp, v.lanNetmask));
      const errors = { lanIp: validIP ? '' : '请输入私有网段内可用的 IPv4 地址', lanNetmask: validMask(v.lanNetmask) ? '' : '请输入连续掩码（/16–/30）' };
      if (v.dhcp) {
        errors.dhcpStart = hostOnLAN(v.dhcpStart, v.lanIp, v.lanNetmask) ? '' : '起始地址必须是同网段可用地址';
        errors.dhcpEnd = hostOnLAN(v.dhcpEnd, v.lanIp, v.lanNetmask) ? '' : '结束地址必须是同网段可用地址';
        if (!errors.dhcpStart && !errors.dhcpEnd) {
          const [start, end, host] = [v.dhcpStart, v.dhcpEnd, v.lanIp].map(ipInt);
          if (start > end) errors.dhcpEnd = '结束地址不能小于起始地址';
          else if (host >= start && host <= end) errors.dhcpStart = '地址池不能包含设备 IP';
        }
        errors.dhcpLease = /^\d{1,3}$/.test(v.dhcpLease || '') && +v.dhcpLease >= 1 && +v.dhcpLease <= 168 ? '' : '请输入 1–168 小时';
      }
      return errors;
    };
    const dmzFields = formEl => {
      const v = values(formEl);
      return { DMZIPAddress: !v.dmz || (hostOnLAN(v.DMZIPAddress, ctx.data.lan_ipaddr, ctx.data.lan_netmask) && v.DMZIPAddress !== ctx.data.lan_ipaddr) ? '' : '请输入同网段的其他主机 IPv4 地址' };
    };
    ctx.validate = { dhcp: dhcpFields, dmz: dmzFields };
    const updateForm = formEl => {
      if (formEl.dataset.form === 'dhcp') $('[data-pool]', formEl).hidden = !formEl.elements.dhcp.checked;
      if (formEl.dataset.form === 'dmz') formEl.elements.DMZIPAddress.closest('.field').hidden = !formEl.elements.dmz.checked;
    };
    ctx.input = updateForm;
    task(ctx, 0, async () => {
      const d = await read(L);
      if (!active(ctx)) return;
      ctx.data = d;
      put(ctx, 'dhcp-form', form('dhcp', `<div class="form-pair">${field('lanIp', '设备 IP', d.lan_ipaddr, ipInput)}${field('lanNetmask', '子网掩码', d.lan_netmask, ipInput)}</div>` +
        toggle('dhcp', '启用 DHCP 服务', d.dhcpEnabled === '1') + `<div class="stack" data-pool><div class="form-pair">${field('dhcpStart', '地址池起始', d.dhcpStart, ipInput)}${field('dhcpEnd', '地址池结束', d.dhcpEnd, ipInput)}</div>${field('dhcpLease', '租期（小时）', d.dhcpLease_hour.match(/^\d+/)?.[0] || '', numeric)}</div>`, '保存', 'data-dirty'));
      put(ctx, 'dmz-form', form('dmz', toggle('dmz', '启用 DMZ', d.DMZEnable === '1') + field('DMZIPAddress', '主机 IP', d.DMZIPAddress, ipInput), '保存', 'data-dirty'));
      put(ctx, 'upnp-switch', d.upnpEnabled === '' ? '<p class="help">设备未报告 UPnP 状态</p>' : toggle('upnp', '启用 UPnP', d.upnpEnabled === '1', 'upnp'));
      for (const formEl of $$('form', ctx.root)) updateForm(formEl);
      initForms(ctx);
    }, ['dhcp-form', 'dmz-form', 'upnp-switch']);
    ctx.forms.dhcp = async (formEl, control) => {
      if (!validate(formEl, dhcpFields(formEl))) return;
      const v = values(formEl);
      if (!await confirm('保存局域网设置', '保存后设备将重启，约需 1 分钟。修改设备 IP 后需使用新地址访问后台。', 'CONFIRM', true)) return;
      const d = ctx.data;
      const params = { lanIp: v.lanIp, lanNetmask: v.lanNetmask, lanDhcpType: v.dhcp ? 'SERVER' : 'DISABLE',
        dhcpStart: v.dhcp ? v.dhcpStart : d.dhcpStart, dhcpEnd: v.dhcp ? v.dhcpEnd : d.dhcpEnd,
        dhcpLease: v.dhcp ? String(Number(v.dhcpLease)) : d.dhcpLease_hour.match(/^\d+/)?.[0] || '', dhcp_reboot_flag: '1' };
      await apply(ctx, control, async () => {
        try { checked(await FM.set('DHCP_SETTING', params)); }
        catch (error) { if (!['network', 'timeout'].includes(error.type)) throw error; }
        saved(ctx, formEl);
        serviceOverlay('restart', v.lanIp === d.lan_ipaddr ? '' : v.lanIp);
      }, formEl);
    };
    ctx.forms.dmz = async (formEl, control) => {
      if (!validate(formEl, dmzFields(formEl))) return;
      const v = values(formEl);
      await apply(ctx, control, async () => {
        checked(await FM.set('DMZ_SETTING', { DMZEnabled: v.dmz ? '1' : '0', DMZIPAddress: v.dmz ? v.DMZIPAddress : ctx.data.DMZIPAddress }));
        saved(ctx, formEl);
        const after = await read('DMZEnable DMZIPAddress');
        if (after.DMZEnable !== (v.dmz ? '1' : '0') || (v.dmz && after.DMZIPAddress !== v.DMZIPAddress)) toast('设备读回的 DMZ 状态与提交值不同', 'warn');
        else toast('已保存 DMZ 设置');
      }, formEl);
    };
    ctx.changes.upnp = async input => {
      const on = input.checked;
      if (ctx.writing) { input.checked = !on; return; }
      try { await apply(ctx, input, async () => {
        checked(await FM.set('UPNP_SETTING', { upnp_setting_option: on ? '1' : '0' }));
        const after = await read('upnpEnabled');
        if (after.upnpEnabled !== (on ? '1' : '0')) throw new Error('设备读回的 UPnP 状态与提交值不同');
        toast(on ? 'UPnP 已开启' : 'UPnP 已关闭');
      }); } catch (error) { input.checked = !on; throw error; }
    };
  }

  function esimNetwork(ctx) {
    const { AID_PRESETS, DEFAULT_AID, normalizeAid } = FM.esim;
    let aid = DEFAULT_AID;
    try { aid = normalizeAid(localStorage.getItem('fm.esimAid') ?? DEFAULT_AID); } catch (_) {}
    const custom = !Object.prototype.hasOwnProperty.call(AID_PRESETS, aid);
    let loading = false;
    ctx.root.insertAdjacentHTML('beforeend', grid(
      card('eSIM 卡片', `<form class="esim-aid" data-form="esim-aid" novalidate>
        <div class="field"><label for="f-esim-preset">ISD-R AID</label><select id="f-esim-preset" name="preset" data-act="esim-preset">${Object.entries(AID_PRESETS).map(([value, label]) => `<option value="${esc(value)}" ${value === aid ? 'selected' : ''}>${esc(label)}</option>`).join('')}<option value="custom" ${custom ? 'selected' : ''}>自定义</option></select></div>
        <div ${custom ? '' : 'hidden'} data-esim-custom>${field('isd-aid', '自定义 AID', custom ? aid : '', 'class="num" autocomplete="off" spellcheck="false"')}</div>
        <div>${submit('应用并读取', '', 'data-esim-control')}</div></form>` + slot('esim-meta', skeleton) + slot('esim-progress'), 12,
        `<div class="actions">${btn('刷新', 'esim-refresh', 'ghost')}${btn('重启生效', 'esim-reboot', 'ghost')}</div>`) +
      card('Profile 列表', slot('esim-list', skeleton), 12) +
      card('待处理通知', slot('esim-notifications', skeleton), 12)
    ));

    const setProgress = text => put(ctx, 'esim-progress', text ? `<p class="help panel-section" role="status">${esc(text)}</p>` : '');
    const setBusy = busy => {
      for (const el of $$('[data-act^=esim-], .esim-aid input, [data-esim-control]', ctx.root)) el.disabled = busy;
    };

    const render = () => {
      if (!active(ctx)) return;
      const info = ctx.esim;
      const d = S.cache;
      if (!info) return;
      const current = info.profiles.find(item => item.enabled);
      const currentLabel = current ? (current.nickname || current.name || current.spn || current.iccid) : '未启用任何 Profile';
      const pendingReboot = Boolean(current && d.ziccid && current.iccid !== d.ziccid);
      const c = info.chip || {};
      const addr = info.addresses || {};
      const ciPrimary = c.ciList && c.ciList.length
        ? c.ciList.map(item => item.name || item.id.slice(0, 12) + '…').join('、')
        : '—';
      const ciFull = c.ciList && c.ciList.length
        ? c.ciList.map(item => `<span>${esc(item.name ? item.name + ' · ' : '')}${esc(item.id)}</span>`).join('')
        : '—';
      const countSummary = `${info.profiles.length} 个 Profile${info.notifications != null ? ` · ${info.notifications.length} 条待处理通知` : ''}`;
      const detailsWasOpen = $('.esim-details', ctx.root)?.open;
      const details = info.chip ? `<details class="esim-details panel-section"><summary class="help">芯片与协议详情</summary><div class="esim-meta">${
        datum('SGP.22 版本 (SVN)', c.svn || '—') +
        datum('Profile 版本', c.profileVersion || '—') +
        datum('芯片固件版本', c.firmwareVer || '—') +
        datum('GlobalPlatform', c.gpVer || '—') +
        datum('TS 102.241', c.ts102241Ver || '—') +
        datum('SAS 认证编号', c.sasNumber || '—') +
        datum('默认 SM-DP+', addr.defaultDp || '—') +
        datum('Root SM-DS', addr.rootDs || '—')
      }${kv('CI 根证书 PKID', `<span class="esim-pkids num small">${ciFull}</span>`, 'esim-pkid-row')}</div></details>` : '';
      put(ctx, 'esim-meta', `<div class="esim-meta">${
        kv('EID', info.eid ? `<span class="row wrap"><span class="num wrap">${esc(info.eid)}</span>${info.issuer ? chip(esc(info.issuer), 'accent') : ''}${iconBtn('copy', '复制 EID', 'esim-copy', `data-copy="${esc(info.eid)}"`)}</span>` : '—') +
        kv('卡内已启用', `<span class="row wrap">${led(current ? 'ok' : 'warn')}<strong>${esc(currentLabel)}</strong>${pendingReboot ? chip('待重启生效', 'warn') : ''}</span>`) +
        datum('剩余存储 (NVM)', c.freeNvm != null ? fmt.bytes(c.freeNvm) : '—') +
        datum('剩余内存 (RAM)', c.freeRam != null ? fmt.bytes(c.freeRam) : '—') +
        datum('容量与通知', countSummary) +
        datum('CI 根证书', ciPrimary) +
        datum('基带当前 ICCID', d.ziccid || '—')
      }</div>${details}`);
      if (detailsWasOpen && details) $('.esim-details', ctx.root).open = true;
      const notifications = info.notifications;
      put(ctx, 'esim-notifications', notifications == null ? '<p class="help">无法读取卡内通知。</p>' :
        `<p class="help">${esc(notifications.length)} 条待处理通知</p>${notifications.length ? `<ul class="list">${notifications.map(item =>
          `<li class="esim-item"><div class="esim-main"><div class="row wrap"><strong>序号 ${esc(item.seqNumber)}</strong>${item.operation.length ? item.operation.map(label => chip(esc(label))).join('') : chip('未知操作')}</div><div class="help wrap">ICCID <span class="num">${show(item.iccid)}</span></div><div class="help wrap">SM-DP+ <span class="num">${show(item.address)}</span></div></div><div class="actions">${btn('清除', 'esim-remove-notification', 'danger', `data-seq="${esc(item.seqNumber)}"`)}</div></li>`
        ).join('')}</ul>` : ''}`);
      if (!info.profiles.length) {
        put(ctx, 'esim-list', empty('sim', '卡内暂无 Profile', '请先使用读卡器或手机 LPA 下载 eSIM 配置后再切卡。'));
        return;
      }
      put(ctx, 'esim-list', `<ul class="list esim-list">${info.profiles.map(item => {
        const title = item.nickname || item.name || item.spn || '未命名 Profile';
        const subParts = [];
        if (item.spn && item.spn !== title) subParts.push(item.spn);
        if (item.name && item.name !== title && item.name !== item.spn) subParts.push(item.name);
        const target = `data-iccid="${esc(item.iccid)}"`;
        return `<li class="esim-item${item.enabled ? ' enabled' : ''}"><div class="esim-main"><div class="row wrap">${led(item.enabled ? 'ok' : '')}<strong>${esc(title)}</strong>${item.enabled ? chip('已启用', 'ok') : chip('未启用')}</div>${subParts.length ? `<div class="help">${esc(subParts.join(' · '))}</div>` : ''}<div class="row wrap small muted"><span class="num wrap">${esc(item.iccid)}</span>${iconBtn('copy', '复制 ICCID', 'esim-copy', `data-copy="${esc(item.iccid)}"`)}</div></div><div class="actions">${item.iccid ? btn('备注', 'esim-nickname', '', target) + (item.enabled ? btn('停用', 'esim-disable', 'danger', target) : btn('启用', 'esim-enable', 'primary', target) + btn('删除', 'esim-delete', 'danger', target)) : ''}</div></li>`;
      }).join('')}</ul>`);
    };

    const loadEsim = async () => {
      if (!active(ctx) || loading) return false;
      loading = true;
      setBusy(true);
      setProgress('正在读取 eSIM 卡片信息…');
      try {
        const d = await read('modem_main_state network_provider ziccid');
        if (!active(ctx)) return false;
        cache(ctx, d);
        const info = await FM.esim.info(aid);
        if (!active(ctx)) return false;
        ctx.esim = info;
        saveEsimCache(ctx.esim);
        render();
        return true;
      } catch (error) {
        if (error.type === 'auth') throw error;
        if (!active(ctx)) return false;
        ctx.esim = null;
        put(ctx, 'esim-meta', empty('sim', '未检测到可用 eSIM', esc(error.message || '当前卡槽可能为普通实体卡或未插卡。')));
        put(ctx, 'esim-list', `<div class="actions">${btn('重试读取', 'esim-refresh', 'primary')}</div>`);
        put(ctx, 'esim-notifications', '<p class="help">读取卡片后显示通知。</p>');
        return false;
      } finally {
        loading = false;
        if (active(ctx)) { setProgress(''); setBusy(false); }
      }
    };

    const triggerReboot = async () => {
      try { await FM.set('REBOOT_DEVICE', {}, 5000); }
      catch (error) { if (!['network', 'timeout'].includes(error.type)) throw error; }
      serviceOverlay('restart');
    };

    const switchProfile = async (iccid, enable, control) => {
      const snapshot = ctx.esim;
      const target = ctx.esim?.profiles.find(item => item.iccid === iccid);
      if (!target) return;
      const label = target ? (target.nickname || target.name || target.spn || iccid) : iccid;
      const title = enable ? '切换并启用 Profile' : '停用 Profile';
      const desc = enable
        ? `确定启用「${label}」（${iccid}）？切换后需要重启设备以重新加载新卡与 APN（约 30 秒）。`
        : `确定停用「${label}」（${iccid}）？停用后设备将暂时无可用移动网络，直到重新启用其他 Profile。`;
      const choice = await dialog(title,
        `<p>${esc(desc)}</p>${toggle('auto-reboot', '写入后自动重启设备生效', true)}<div class="actions">${btn('取消', 'cancel', '', 'data-focus')}${btn('确定', 'confirm', enable ? 'primary' : 'danger solid')}</div>`,
        (modal, done) => {
          $('[data-act=cancel]', modal).onclick = () => done(null);
          $('[data-act=confirm]', modal).onclick = () => done({ reboot: modal.querySelector('input[name=auto-reboot]').checked });
        });
      if (!choice || loading || snapshot !== ctx.esim) return;

      await apply(ctx, control, async () => {
        setBusy(true);
        try {
          setProgress(enable ? `正在写入启用「${label}」…` : `正在写入停用「${label}」…`);
          if (enable) await FM.esim.enable(iccid, { refresh: false, aid });
          else await FM.esim.disable(iccid, { refresh: false, aid });

          if (choice.reboot) {
            setProgress('切换已写入卡片，正在重启设备使新配置生效…');
            await triggerReboot();
            return;
          }
          toast(enable ? `已写入启用「${label}」，重启设备后生效` : `已写入停用「${label}」，重启设备后生效`);
          await loadEsim();
        } finally {
          if (active(ctx)) { setProgress(''); setBusy(false); }
        }
      });
    };

    const updateCard = async (control, snapshot, progress, write, success, updateCache) => {
      if (loading || snapshot !== ctx.esim) return;
      await apply(ctx, control, async () => {
        setBusy(true);
        setProgress(progress);
        try {
          await write();
          if (updateCache) { updateCache(); saveEsimCache(snapshot); }
          toast(success);
          await loadEsim();
        } finally {
          if (active(ctx)) { setProgress(''); setBusy(false); }
        }
      });
    };

    ctx.changes['esim-preset'] = input => {
      const customField = $('[data-esim-custom]', ctx.root);
      customField.hidden = input.value !== 'custom';
      if (!customField.hidden) $('input', customField).focus();
    };
    ctx.forms['esim-aid'] = async (formEl, control) => {
      if (loading) return;
      const input = formEl.elements['isd-aid'];
      const preset = formEl.elements.preset.value;
      let next;
      try { next = normalizeAid(preset === 'custom' ? input.value : preset); }
      catch (error) { fieldError(input, error.message); input.focus(); return; }
      fieldError(input, '');
      await apply(ctx, control, async () => {
        localStorage.setItem('fm.esimAid', next);
        aid = next;
        if (preset === 'custom') input.value = next;
        await loadEsim();
      });
    };
    ctx.acts['esim-nickname'] = async control => {
      const snapshot = ctx.esim;
      const item = snapshot?.profiles.find(profile => profile.iccid === control.dataset.iccid);
      if (!item) return;
      const suffix = item.nicknameSuffix;
      const limit = 64 - suffix.length / 2;
      const nickname = await dialog('修改 Profile 备注', `<form class="stack">${field('nickname', '新备注', item.nickname, 'data-focus aria-describedby="esim-nickname-limit"')}<p class="help" id="esim-nickname-limit" aria-live="polite"></p>${suffix ? '<p class="help">保存时将自动保留卡片元数据。</p>' : ''}<div class="actions">${btn('取消', 'cancel')}${submit('保存')}</div></form>`, (modal, done) => {
        const input = $('input', modal);
        const save = $('button[type=submit]', modal);
        const update = () => {
          const count = new TextEncoder().encode(input.value).length;
          const remaining = limit - count;
          $('#esim-nickname-limit', modal).textContent = `已用 ${count} / ${Math.max(0, limit)} 字节，${remaining >= 0 ? `剩余 ${remaining} 字节` : `超出 ${-remaining} 字节，请缩短备注`}`;
          save.disabled = remaining < 0;
        };
        input.oninput = update;
        update();
        $('[data-act=cancel]', modal).onclick = () => done(false);
        $('form', modal).onsubmit = event => { event.preventDefault(); if (!save.disabled) done(input.value); };
      });
      if (nickname === false) return;
      await updateCard(control, snapshot, '正在保存备注…', () => FM.esim.setNickname(item.iccid, nickname, { suffix, aid }), '备注已保存',
        () => { item.nickname = nickname.trim(); });
    };
    ctx.acts['esim-delete'] = async control => {
      const snapshot = ctx.esim;
      const item = snapshot?.profiles.find(profile => profile.iccid === control.dataset.iccid);
      if (!item || item.enabled) return;
      if (!await confirm('删除 Profile', `删除 ${item.iccid} 后无法撤销，部分运营商二维码无法复用。删除操作不会自动向运营商发送退卡通知。`, 'DELETE', true)) return;
      await updateCard(control, snapshot, '正在删除 Profile…', () => FM.esim.deleteProfile(item.iccid, { aid }), 'Profile 已删除',
        () => { snapshot.profiles = snapshot.profiles.filter(profile => profile !== item); });
    };
    ctx.acts['esim-remove-notification'] = async control => {
      const snapshot = ctx.esim;
      const seq = Number(control.dataset.seq);
      if (!snapshot?.notifications?.some(item => item.seqNumber === seq)) return;
      if (!await confirm('清除待处理通知', `清除通知 ${seq} 后将无法再向运营商上报该事件。涉及可退卡或换机 eSIM 时，建议先用读卡器或 lpac 上报，再清除。`, '', true)) return;
      await updateCard(control, snapshot, '正在清除通知…', () => FM.esim.removeNotification(seq, { aid }), '通知已清除');
    };
    ctx.acts['esim-refresh'] = () => { if (!ctx.writing) return loadEsim(); };
    ctx.acts['esim-copy'] = control => copyText(control.dataset.copy || '', control);
    ctx.acts['esim-enable'] = control => switchProfile(control.dataset.iccid, true, control);
    ctx.acts['esim-disable'] = control => switchProfile(control.dataset.iccid, false, control);
    ctx.acts['esim-reboot'] = async control => {
      if (!await confirm('重启设备', '重启将重新初始化 SIM 卡并加载当前已启用的 Profile，约需 30 秒。确定重启？')) return;
      await apply(ctx, control, triggerReboot);
    };

    task(ctx, 0, () => { if (!ctx.writing) return loadEsim(); }, ['esim-meta', 'esim-list', 'esim-notifications']);
  }

  function network(ctx) {
    const tabs = { mobile: '移动网络', band: '频段与小区', esim: 'eSIM 卡', lan: '局域网' };
    ctx.root.innerHTML = `<nav class="tabs" aria-label="网络设置">${Object.entries(tabs).map(([key, name]) => `<a ${key === ctx.sub ? 'aria-current="page"' : ''} href="#/network/${key}">${name}</a>`).join('')}</nav>`;
    ({ mobile: mobileNetwork, band: bandNetwork, esim: esimNetwork, lan: lanNetwork })[ctx.sub](ctx);
  }

  const normalizedNumber = value => value.replace(/[\s-]/g, '').replace(/^\+86(?=\d{11}$)/, '');
  const smsHref = number => '#/sms/' + encodeURIComponent(number);
  const validNumber = number => /^\+?[0-9]{3,20}$/.test(number);
  function smsText(name) {
    return `<div class="field"><label for="f-${name}">短信内容</label><textarea id="f-${name}" name="${name}" rows="2"></textarea><span class="help num" data-segments></span><span class="field-error" id="e-${name}" hidden></span></div>`;
  }
  function smsCount(formEl) {
    const input = $('textarea', formEl);
    const info = codec.smsSegments(input.value);
    $('[data-segments]', formEl).textContent = `${info.count} 字 · ${info.parts ? '第 ' + info.parts + ' 条' : '0 条'} · 编码 ${info.enc === 'UNICODE' ? 'UCS2' : 'GSM'}${info.parts > 5 ? ' · 最多发送 5 段' : ''}`;
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight + 2, 142)}px`;
    $('button[type=submit]', formEl).disabled = Boolean(formEl.dataset.unavailable) || !input.value.trim() || info.parts > 5;
  }

  function smsPage(ctx) {
    let number = '';
    try { number = ctx.sub ? normalizedNumber(decodeURIComponent(ctx.sub)) : ''; }
    catch (_) { history.replaceState(null, '', '#/sms'); }
    ctx.root.innerHTML = `<div class="card row spread actions"><div data-k="sms-capacity" class="num">—</div><div class="actions">${btn(`${icon('check')} 全部已读`, 'mark-all-read', 'ghost', 'disabled')}${iconBtn('refresh', '刷新短信', 'refresh-sms')}${btn(`${icon('plus')} 写短信`, 'compose', 'primary', 'disabled')}</div></div><div class="sms-grid ${number ? 'selected' : ''} panel-section"><section class="card inbox" aria-label="短信会话"><header class="card-h"><h2>会话</h2><div class="actions">${btn('批量管理', 'toggle-inbox-manage', 'ghost', 'disabled')}</div></header>${slot('inbox-bar')}${slot('inbox', skeleton)}</section><section class="card thread" aria-label="会话详情">${slot('thread-head')}${slot('thread-bar')}${slot('messages', number ? skeleton : empty('msg', '选择一个会话'))}<div data-k="composer" class="composer"></div></section></div>`;
    const state = S.sms;
    const group = () => {
      const groups = new Map();
      for (const item of state.items) {
        const key = normalizedNumber(item.number) || '未知号码';
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(item);
      }
      return groups;
    };
    const codeButton = item => `<button type="button" class="btn ghost code-button num" data-act="copy-code" data-id="${esc(item.id)}" aria-label="复制验证码">${esc(item.code)}</button>`;
    const simReady = () => Boolean(S.cache.modem_main_state) && !['nosim', 'pin'].includes(parse.linkState(S.cache));
    let capacity;
    let load, mark;
    let loadingMore = false;
    let draft = '';
    let inboxManage = false;
    const selectedThreads = new Set();
    let threadManage = false;
    const selectedMessages = new Set();

    function paint() {
      if (!active(ctx)) return;
      const groups = group();
      const canSend = simReady();
      const count = state.items.filter(item => item.tag === '1').length;
      S.unread = capacity?.unread ?? (state.loaded ? count : null);
      header();
      put(ctx, 'sms-capacity', capacity ? `已存 ${capacity.used} / 总 ${capacity.total}${S.unread > 0 ? ' ' + chip(`${S.unread} 条未读`, 'accent') : ''}` : '—');
      $('[data-act=compose]', ctx.root).disabled = !canSend;
      const readAllBtn = $('[data-act=mark-all-read]', ctx.root);
      if (readAllBtn) readAllBtn.disabled = !state.loaded || (count === 0 && !(capacity?.unread > 0) && !state.more);
      const manageBtn = $('[data-act=toggle-inbox-manage]', ctx.root);
      if (manageBtn) {
        if (!groups.size && state.loaded) { inboxManage = false; selectedThreads.clear(); }
        manageBtn.disabled = !state.loaded || (!groups.size && !inboxManage);
        $('span', manageBtn).textContent = inboxManage ? '完成' : '批量管理';
      }
      if (state.loaded) {
        for (const key of [...selectedThreads]) if (!groups.has(key)) selectedThreads.delete(key);
        const totalThreads = groups.size;
        const pickedThreads = [...selectedThreads];
        const pickedMessages = pickedThreads.flatMap(key => groups.get(key) || []).filter(item => /^\d+$/.test(item.id));
        const pickedUnread = pickedMessages.filter(item => item.tag === '1');
        const allThreadsSelected = totalThreads > 0 && selectedThreads.size === totalThreads;
        put(ctx, 'inbox-bar', inboxManage && totalThreads ? `<div class="sms-batch-bar"><span class="small num muted">已选 ${selectedThreads.size} / ${totalThreads} 个会话${pickedMessages.length ? `（${pickedMessages.length} 条）` : ''}</span><div class="actions">${btn(allThreadsSelected ? '取消全选' : '全选', 'inbox-select-all', 'ghost')}${btn('标为已读', 'inbox-mark-read', 'ghost', pickedUnread.length ? '' : 'disabled')}${btn(`删除所选${pickedMessages.length ? ` (${pickedMessages.length})` : ''}`, 'inbox-delete-selected', 'danger', pickedMessages.length ? '' : 'disabled')}</div></div>` : '');
        const conversations = [...groups].map(([key, messages]) => {
          const item = messages[0];
          const unread = messages.filter(message => message.tag === '1').length;
          if (inboxManage) {
            const picked = selectedThreads.has(key);
            return `<li class="conversation selectable${picked ? ' picked' : ''}"><label class="sms-pick"><input type="checkbox" data-act="pick-thread" data-key="${esc(key)}" ${picked ? 'checked' : ''}><span class="stack-xs"><span class="row spread"><strong class="num wrap">${esc(key)}</strong><time class="small num muted">${esc(fmt.time(item.date))}</time></span><span class="row spread"><span class="excerpt help">${show(item.text)}</span>${unread ? chip(unread, 'accent') : ''}</span></span></label></li>`;
          }
          return `<li class="conversation${state.fresh?.has(item.id) ? ' fresh' : ''}"><a class="${item.code ? 'has-code ' : ''}${number === key ? 'selected' : ''}" ${number === key ? 'aria-current="page"' : ''} href="${esc(smsHref(key))}"><span class="row spread"><strong class="num wrap">${esc(key)}</strong><time class="small num muted">${esc(fmt.time(item.date))}</time></span><span class="row spread"><span class="excerpt help">${show(item.text)}</span>${unread ? chip(unread, 'accent') : ''}</span></a>${item.code ? `<div class="preview-code">${codeButton(item)}</div>` : ''}</li>`;
        }).join('');
        const more = state.more ? `<div class="form-foot">${btn('加载更多', 'more-sms')}</div>` : '';
        put(ctx, 'inbox', conversations ? `<ul class="list">${conversations}</ul>${more}` : empty('msg', '暂无短信', canSend ? '' : '未检测到 SIM 卡，无法收发短信'));
      }
      if (!number) { put(ctx, 'thread-bar', ''); return; }
      const items = groups.get(number) || [];
      const deletable = items.filter(item => /^\d+$/.test(item.id));
      const deletableIds = new Set(deletable.map(item => item.id));
      for (const id of [...selectedMessages]) if (!deletableIds.has(id)) selectedMessages.delete(id);
      if (!deletable.length) { threadManage = false; selectedMessages.clear(); }
      const valid = validNumber(number);
      const sending = items.some(item => item.tag === 'pending');
      put(ctx, 'thread-head', `<header class="card-h"><div class="row"><a class="btn ghost back-sms" href="#/sms" aria-label="返回会话列表">‹</a><h2 class="num wrap">${esc(number)}</h2></div><div class="actions">${deletable.length ? btn(threadManage ? '完成' : '多选', 'toggle-thread-manage', 'ghost') : ''}${iconBtn('copy', '复制号码', 'copy-number')}${items.length ? iconBtn('trash', '删除会话', 'delete-thread', sending ? 'disabled' : '') : ''}</div></header>`);
      const allMsgSelected = deletable.length > 0 && selectedMessages.size === deletable.length;
      put(ctx, 'thread-bar', threadManage && deletable.length ? `<div class="sms-batch-bar"><span class="small num muted">已选 ${selectedMessages.size} / ${deletable.length} 条短信</span><div class="actions">${btn(allMsgSelected ? '取消全选' : '全选', 'thread-select-all', 'ghost')}${btn(`删除所选${selectedMessages.size ? ` (${selectedMessages.size})` : ''}`, 'thread-delete-selected', 'danger', selectedMessages.size ? '' : 'disabled')}</div></div>` : '');
      if (!state.loaded) return;
      const output = $('[data-k=messages]', ctx.root);
      const old = $('.messages', output);
      const top = old?.scrollTop || 0;
      const follow = !old || old.scrollHeight - old.clientHeight - top <= 24;
      put(ctx, 'messages', items.length ? `<div class="messages">${[...items].reverse().map(item => {
        const attrs = `data-id="${esc(item.id)}"`;
        const out = ['2', '3', 'pending'].includes(item.tag);
        if (threadManage && item.tag !== 'pending') {
          const picked = selectedMessages.has(item.id);
          return `<label class="message selectable${out ? ' out' : ''}${picked ? ' picked' : ''}"><input type="checkbox" class="sms-check" data-act="pick-message" ${attrs} ${picked ? 'checked' : ''}><span class="message-body"><span class="bubble block">${show(item.text)}</span><span class="row small muted"><time class="num">${esc(fmt.time(item.date))}</time>${item.tag === '3' ? chip('发送失败', 'bad') : ''}</span></span></label>`;
        }
        return `<article class="message${out ? ' out' : ''}" tabindex="0">${item.code ? `<div class="row small">验证码 ${codeButton(item)}</div>` : ''}<div class="bubble">${show(item.text)}</div><div class="row small muted"><time class="num">${esc(fmt.time(item.date))}</time>${item.tag === '3' ? chip('发送失败', 'bad') + btn('重发', 'resend', 'ghost', attrs + (canSend ? '' : ' disabled')) : ''}${item.tag === 'pending' ? chip('发送中') : ''}</div>${item.tag !== 'pending' ? `<div class="message-tools">${iconBtn('copy', '复制全文', 'copy-message', attrs)}${iconBtn('trash', '删除短信', 'delete-message', attrs)}</div>` : ''}</article>`;
      }).join('')}</div>` : empty('msg', '此会话暂无短信'));
      const messages = $('.messages', output);
      if (messages && messages !== old) messages.scrollTop = follow ? messages.scrollHeight : top;
      const compose = $('[data-k=composer]', ctx.root);
      if (!valid || !canSend) {
        if ($('textarea', compose)) draft = $('textarea', compose).value;
        put(ctx, 'composer', valid ? '<p class="help panel-section">未检测到可用 SIM 卡，无法发送短信</p>' : '');
      } else if (!$('form', compose)) {
        put(ctx, 'composer', `<div class="panel-section">${form('sms-inline', smsText('thread-text'), '发送')}</div>`);
        $('textarea', compose).value = draft;
        smsCount($('form', compose));
      }
    }

    function merge(items) {
      const unique = new Map(items.map(item => [item.id, item]));
      state.items = [...unique.values()].sort((a, b) => (b.date?.getTime() || 0) - (a.date?.getTime() || 0) || (Number(b.id) || 0) - (Number(a.id) || 0));
    }
    async function threadItems() {
      const result = new Map((group().get(number) || []).map(item => [item.id, item]));
      let more = state.more;
      for (let page = state.page + 1; more && active(ctx); page++) {
        const next = await FM.sms.list(page);
        more = next.more;
        for (const item of next.messages) if (normalizedNumber(item.number) === number) result.set(item.id, item);
      }
      return [...result.values()];
    }

    async function markRead() {
      if (mark || !number || !active(ctx)) return;
      mark = (async () => {
        const ids = (await threadItems()).filter(item => item.tag === '1').map(item => item.id);
        if (!ids.length || !active(ctx)) return;
        checked(await FM.sms.read(ids));
        if (S.sms === state) {
          for (const item of state.items) if (ids.includes(item.id)) item.tag = '0';
          state.signature = '';
          paint();
        }
      })();
      try { await mark; }
      catch (error) { if (active(ctx)) report(error); }
      finally { mark = null; }
    }
    function loadSMS(more = false) {
      if (load) return load;
      load = (async () => {
        const page = more ? state.page + 1 : 0;
        const data = await FM.sms.list(page);
        if (!active(ctx)) return;
        const known = new Set(state.items.map(item => item.id));
        state.fresh = state.loaded && !more ? new Set(data.messages.filter(item => !known.has(item.id)).map(item => item.id)) : new Set();
        if (more) merge([...state.items, ...data.messages]);
        else {
          const all = [...data.messages];
          let hasMore = data.more;
          for (let index = 1; index <= state.page && hasMore; index++) {
            const next = await FM.sms.list(index);
            if (!active(ctx)) return;
            all.push(...next.messages);
            hasMore = next.more;
          }
          merge(all);
          state.more = hasMore;
        }
        if (more || !state.page) state.more = data.more;
        if (more) state.page = page;
        state.loaded = true;
        paint();
        await markRead();
      })().finally(() => { load = null; });
      return load;
    }

    async function refresh(force = false) {
      capacity = await FM.sms.capacity();
      if (!active(ctx)) return;
      const signature = `${capacity.used}:${capacity.unread}`;
      if (force || state.signature !== signature || !state.loaded) await loadSMS();
      if (active(ctx)) { state.signature = signature; paint(); }
    }
    task(ctx, 20000, async () => {
      if (state.deferUntil > Date.now()) await sleep(state.deferUntil - Date.now());
      if (!active(ctx)) return;
      await refresh(!ctx.smsVisited);
      ctx.smsVisited = true;
    }, ['inbox']);
    task(ctx, 10000, async () => { const d = await read('modem_main_state network_type signalbar ppp_status'); if (active(ctx)) { cache(ctx, d); paint(); } });

    const find = control => state.items.find(item => item.id === control.dataset.id);
    ctx.acts['copy-code'] = control => copyText(find(control)?.code || '', control);
    ctx.acts['copy-number'] = control => copyText(number, control);
    ctx.acts['copy-message'] = control => copyText(find(control)?.text || '', control);
    ctx.acts['refresh-sms'] = control => busy(control, () => refresh(true));
    ctx.acts['more-sms'] = async control => {
      if (loadingMore || !state.more) return;
      loadingMore = true;
      try { await busy(control, () => loadSMS(true)); }
      finally { loadingMore = false; }
    };
    async function loadAllPages() {
      while (state.more && active(ctx)) {
        const nextPage = state.page + 1;
        const next = await FM.sms.list(nextPage);
        if (!active(ctx)) return;
        merge([...state.items, ...next.messages]);
        state.page = nextPage;
        state.more = next.more;
      }
    }
    ctx.acts['mark-all-read'] = async control => {
      await apply(ctx, control, async () => {
        await loadAllPages();
        if (!active(ctx)) return;
        const ids = state.items.filter(item => item.tag === '1' && /^\d+$/.test(item.id)).map(item => item.id);
        if (!ids.length) { toast('没有未读短信'); await refresh(true); return; }
        checked(await FM.sms.read(ids));
        for (const item of state.items) if (ids.includes(item.id)) item.tag = '0';
        state.signature = '';
        toast(`已将 ${ids.length} 条短信标为已读`);
        await refresh(true);
      });
    };
    ctx.acts['toggle-inbox-manage'] = () => {
      inboxManage = !inboxManage;
      if (!inboxManage) selectedThreads.clear();
      paint();
    };
    ctx.acts['inbox-select-all'] = () => {
      const keys = [...group().keys()];
      if (keys.length && selectedThreads.size === keys.length) selectedThreads.clear();
      else for (const key of keys) selectedThreads.add(key);
      paint();
    };
    ctx.changes['pick-thread'] = input => {
      const key = input.dataset.key;
      if (input.checked) selectedThreads.add(key); else selectedThreads.delete(key);
      paint();
    };
    ctx.acts['inbox-mark-read'] = async control => {
      if (!selectedThreads.size) return;
      const picked = new Set(selectedThreads);
      await apply(ctx, control, async () => {
        if (state.more) await loadAllPages();
        if (!active(ctx)) return;
        const ids = state.items.filter(item => picked.has(normalizedNumber(item.number) || '未知号码') && item.tag === '1' && /^\d+$/.test(item.id)).map(item => item.id);
        if (!ids.length) { toast('所选会话没有未读短信'); return; }
        checked(await FM.sms.read(ids));
        for (const item of state.items) if (ids.includes(item.id)) item.tag = '0';
        state.signature = '';
        toast(`已将 ${ids.length} 条短信标为已读`);
        await refresh(true);
      });
    };
    ctx.acts['inbox-delete-selected'] = async control => {
      if (!selectedThreads.size) return;
      const picked = new Set(selectedThreads);
      if (state.more) await busy(control, loadAllPages);
      if (!active(ctx)) return;
      const ids = state.items.filter(item => picked.has(normalizedNumber(item.number) || '未知号码') && /^\d+$/.test(item.id)).map(item => item.id);
      if (!ids.length) return;
      if (!await confirm('批量删除短信', `确定删除已选的 ${picked.size} 个会话（共 ${ids.length} 条短信）？此操作不可撤销。`, '', true)) return;
      await apply(ctx, control, async () => {
        checked(await FM.sms.del(ids));
        const removed = new Set(ids);
        state.items = state.items.filter(item => !removed.has(item.id));
        selectedThreads.clear();
        inboxManage = false;
        toast(`已删除 ${ids.length} 条短信`);
        await refresh(true);
      });
      if (number && picked.has(number)) location.hash = '#/sms';
    };
    ctx.acts['toggle-thread-manage'] = () => {
      threadManage = !threadManage;
      if (!threadManage) selectedMessages.clear();
      paint();
    };
    ctx.acts['thread-select-all'] = () => {
      const ids = (group().get(number) || []).filter(item => /^\d+$/.test(item.id)).map(item => item.id);
      if (ids.length && selectedMessages.size === ids.length) selectedMessages.clear();
      else for (const id of ids) selectedMessages.add(id);
      paint();
    };
    ctx.changes['pick-message'] = input => {
      const id = input.dataset.id;
      if (input.checked) selectedMessages.add(id); else selectedMessages.delete(id);
      paint();
    };
    ctx.acts['thread-delete-selected'] = async control => {
      const ids = [...selectedMessages].filter(id => /^\d+$/.test(id));
      if (!ids.length) return;
      if (!await confirm('批量删除短信', `确定删除已选的 ${ids.length} 条短信？此操作不可撤销。`, '', true)) return;
      let emptyThread = false;
      await apply(ctx, control, async () => {
        checked(await FM.sms.del(ids));
        const removed = new Set(ids);
        state.items = state.items.filter(item => !removed.has(item.id));
        selectedMessages.clear();
        threadManage = false;
        emptyThread = !(group().get(number) || []).length;
        toast(`已删除 ${ids.length} 条短信`);
        await refresh(true);
      });
      if (emptyThread) location.hash = '#/sms';
    };
    async function deleteSMS(control, ids, thread) {
      if (!ids.length || !await confirm(thread ? '删除会话' : '删除短信', thread ? `确定删除此会话中的 ${ids.length} 条短信？` : '确定删除这条短信？', '', true)) return;
      await apply(ctx, control, async () => {
        checked(await FM.sms.del(ids));
        state.items = state.items.filter(item => !ids.includes(item.id));
        toast('已删除');
        await refresh(true);
      });
      if (thread) location.hash = '#/sms';
    }
    ctx.acts['delete-thread'] = async control => {
      const items = await busy(control, threadItems);
      if (items && active(ctx)) await deleteSMS(control, items.map(item => item.id).filter(id => /^\d+$/.test(id)), true);
    };
    ctx.acts['delete-message'] = control => deleteSMS(control, [control.dataset.id], false);

    async function send(to, text, control, scope) {
      if (!simReady()) throw new Error('未检测到可用 SIM 卡');
      if (!validNumber(to) || !text.trim() || codec.smsSegments(text).parts > 5) throw new Error('请检查收件人和短信内容');
      let sent = false;
      await apply(ctx, control, async () => {
        checked(await FM.sms.send(to, text));
        const optimistic = { id: `pending-${Date.now()}`, number: to, text, tag: 'pending', code: codec.extractCode(text), date: new Date() };
        merge([...state.items, optimistic]);
        sent = true;
        paint();
      }, scope);
      return sent;
    }
    async function refreshSent() {
      await sleep(1500);
      if (active(ctx)) await refresh(true);
    }

    ctx.input = formEl => { if (formEl.dataset.form === 'sms-inline') smsCount(formEl); };
    ctx.forms['sms-inline'] = async (formEl, control) => {
      const input = $('textarea', formEl);
      if (await send(number, input.value, control, formEl)) { input.value = ''; smsCount(formEl); await refreshSent(); }
    };
    ctx.acts.resend = async control => {
      const item = find(control);
      if (item && await send(number, item.text, control)) await refreshSent();
    };
    ctx.acts.compose = () => dialog('写短信', `<form class="stack" novalidate>${field('recipient', '收件人', '', 'data-focus autocomplete="off" inputmode="tel"')} ${smsText('new-text')}<div class="actions">${btn('取消', 'cancel')}${submit(`${icon('send')} 发送`)}</div></form>`, (modal, done) => {
      const formEl = $('form', modal);
      const input = formEl.elements.recipient;
      const message = $('textarea', formEl);
      smsCount(formEl);
      formEl.oninput = () => smsCount(formEl);
      $('[data-act=cancel]', modal).onclick = () => done(false);
      formEl.onsubmit = async event => {
        event.preventDefault();
        const to = input.value.trim();
        if (!validNumber(to)) { fieldError(input, '请输入 3–20 位号码，可带 + 前缀'); input.focus(); return; }
        try {
          if (await send(to, message.value, $('button[type=submit]', formEl), formEl)) {
            done(true);
            if (normalizedNumber(to) === number) await refreshSent();
            else { S.sms.deferUntil = Date.now() + 1500; location.hash = smsHref(normalizedNumber(to)); }
          }
        } catch (error) { report(error); }
      };
    });

    paint();
  }

  const shortcuts = { '信号 CSQ': 'AT+CSQ', '锁小区状态': 'AT+ZLTELC?', '卡槽': 'AT+ZUSLOT?', '运营商': 'AT+COPS?', 'APN': 'AT+CGDCONT?', ICCID: 'AT+ZICCID?', 'SIM 状态': 'AT+CPIN?' };
  const restrictedAT = /^AT\s*(?:\+EGMR|\+MODIMEI|\+ZIMEI|\+SPIMEI|\+CGSN\s*=)/i;
  const dangerAT = /^AT\s*(?:\+CFUN|\+ZRST|\+ZNV|\+ZSET|&F|Z\b|\+ZFLAG|\+ZSOFTRESET)/i;

  function system(ctx) {
    const power = `${btn(`${icon('refresh')} 重置本月流量统计`, 'traffic')}${btn(`${icon('restart')} 重启设备`, 'restart')}${btn(`${icon('power')} 关机`, 'poweroff', 'danger')}`;
    ctx.root.innerHTML = grid(card('AT 终端', `<div class="stack"><div class="actions">${Object.entries(shortcuts).map(([label, command]) => btn(label, 'at-shortcut', '', `data-command="${command}"`)).join('')}</div><pre class="terminal" tabindex="0" aria-label="AT 响应" aria-live="polite"></pre><form class="row" data-form="at" novalidate><input class="terminal-input num" name="command" maxlength="200" aria-label="AT 指令" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="AT+…">${submit('发送')}</form></div>`, 12, btn('清空', 'clear-at', 'ghost')) +
      card('ADB 调试', `<div class="stack"><p class="help">ADB 开启后，任何连接到本设备的电脑都可以获得 shell 权限。不用时请关闭。</p><div class="actions">${btn('开启 ADB', 'adb', '', 'data-enable="1"')}${btn('关闭 ADB', 'adb', '', 'data-enable="0"')}</div>${slot('adb-result')}</div>`) +
      card('登录密码', form('password', field('old-pwd', '当前密码', '', 'autocomplete="current-password"', 'password') + field('new-pwd', '新密码', '', 'autocomplete="new-password" maxlength="32"', 'password') + field('repeat-pwd', '确认新密码', '', 'autocomplete="new-password" maxlength="32"', 'password'))) +
      card('外观', `${seg('appearance', '主题', { light: '浅色', dark: '深色' }, document.documentElement.dataset.theme)}<div class="panel-section">${btn(`${icon('logout')} 退出登录`, 'logout')}</div>`) +
      card('电源与重置', `<div class="actions">${power}</div><div class="notice bad panel-section">${btn('恢复出厂设置', 'factory', 'danger')}</div>`) + card('关于', slot('about', skeleton), 12));

    const output = $('.terminal', ctx.root);
    let historyIndex = S.atHistory.length;
    let historyDraft = '';
    function writeOutput() {
      const atBottom = output.scrollHeight - output.clientHeight - output.scrollTop < 24;
      const top = output.scrollTop;
      output.innerHTML = S.terminal.map(([line, tone]) => `<span class="${tone}">${esc(line)}</span>`).join('\n');
      output.scrollTop = atBottom ? output.scrollHeight : top;
    }
    function appendLines(lines) {
      S.terminal.push(...lines);
      if (S.terminal.length > 300) S.terminal.splice(0, S.terminal.length - 300);
      writeOutput();
    }
    writeOutput();

    async function terminal(value, control, formEl) {
      if (ctx.writing || !value.trim()) return;
      let command = value.trim();
      if (!/^AT/i.test(command)) command = 'AT' + command;
      command = command.replace(/^AT(?:\+[a-z][a-z0-9]*)?/i, token => token.toUpperCase());
      if (command.length > 200 || /[\x00-\x1f\x7f;]/.test(command)) throw new Error('请输入 2–200 个字符的单条 AT 指令');
      if (restrictedAT.test(command)) throw new Error('此后台禁止写入设备识别码');
      if (dangerAT.test(command) && !await confirm('执行危险指令', '该指令可能修改调制解调器配置或导致设备失联。', 'CONFIRM', true)) return;
      if (/^AT\s*\+CPIN\s*\?$/i.test(command)) {
        const data = await read('modem_main_state');
        if (parse.linkState(data) === 'nosim') {
          // On this firmware, the PIN query without a SIM can stall the web service.
          appendLines([['未检测到 SIM 卡，未查询 PIN 状态', 'muted']]);
          return;
        }
      }
      await apply(ctx, control, async () => {
        S.atHistory.push(command);
        if (S.atHistory.length > 30) S.atHistory.shift();
        historyIndex = S.atHistory.length;
        historyDraft = '';
        appendLines([[`${new Date().toLocaleTimeString('zh-CN', { hour12: false })} > ${command}`, 'muted']]);
        try {
          const text = await FM.at(command);
          appendLines(text.split('\n').map(line => [line, /ERROR/i.test(line) ? 'bad' : line.trim() === 'OK' ? 'ok' : '']));
        } catch (error) { appendLines([[error.message || '执行失败', 'bad']]); throw error; }
      }, formEl);
    }
    ctx.forms.at = (formEl, control) => terminal(formEl.elements.command.value, control, formEl);
    ctx.acts['at-shortcut'] = control => terminal(control.dataset.command, control, $('[data-form=at]', ctx.root));
    ctx.acts['clear-at'] = () => { S.terminal = []; writeOutput(); };
    $('[name=command]', ctx.root).addEventListener('keydown', event => {
      if (!['ArrowUp', 'ArrowDown'].includes(event.key) || !S.atHistory.length) return;
      event.preventDefault();
      if (historyIndex === S.atHistory.length) historyDraft = event.target.value;
      historyIndex = Math.min(S.atHistory.length, Math.max(0, historyIndex + (event.key === 'ArrowUp' ? -1 : 1)));
      event.target.value = historyIndex === S.atHistory.length ? historyDraft : S.atHistory[historyIndex];
    });

    ctx.acts.adb = async control => {
      const enable = control.dataset.enable;
      const name = enable === '1' ? '开启' : '关闭';
      if (!await confirm(`${name} ADB`, `确定${name} ADB？设置将在设备重启后生效。`)) return;
      await apply(ctx, control, async () => {
        checked(await FM.set('SET_DEVICE_MODE', { debug_enable: enable }), FM.modeOK);
        put(ctx, 'adb-result', `<div class="notice warn actions">已设置，重启设备后生效 ${btn('立即重启', 'restart')}</div>`);
        toast('已保存 ADB 设置');
      });
    };

    const passwordErrors = formEl => {
      const v = values(formEl);
      return { 'old-pwd': v['old-pwd'] ? '' : '请输入当前密码',
        'new-pwd': !/^[\x20-\x7e]{1,32}$/.test(v['new-pwd'] || '') ? '请输入 1–32 个可打印 ASCII 字符' : v['new-pwd'] === v['old-pwd'] ? '新密码必须与当前密码不同' : '',
        'repeat-pwd': v['repeat-pwd'] === v['new-pwd'] && v['repeat-pwd'] ? '' : '两次输入的密码不一致' };
    };
    ctx.validate = { password: passwordErrors };
    ctx.forms.password = async (formEl, control) => {
      if (!validate(formEl, passwordErrors(formEl))) return;
      const v = values(formEl);
      await apply(ctx, control, async () => {
        if (!FM.ok(await FM.changePassword(v['old-pwd'], v['new-pwd']))) {
          fieldError(formEl.elements['old-pwd'], '当前密码错误或修改失败');
          return;
        }
        toast('密码已修改，请重新登录');
        await logout();
      }, formEl);
    };

    const powerAction = (id, title, detail, word, danger, kind) => async control => {
      if (!await confirm(title, detail, word, danger)) return;
      await apply(ctx, control, async () => {
        try { checked(await FM.set(id)); }
        catch (error) { if (!['network', 'timeout'].includes(error.type)) throw error; }
        serviceOverlay(kind);
      });
    };
    ctx.acts.traffic = control => resetTraffic(ctx, control);
    ctx.acts.restart = powerAction('REBOOT_DEVICE', '重启设备', '重启约需 1 分钟，期间网络中断。', '', false, 'restart');
    ctx.acts.poweroff = powerAction('TURN_OFF_DEVICE', '关机', '关机后需要重新插拔或按键才能开机，后台将无法访问。', '', true, 'off');
    ctx.acts.factory = powerAction('RESTORE_FACTORY_SETTINGS', '恢复出厂设置', '将恢复出厂 NV 配置：Wi-Fi 名称与密码、登录密码、APN、频段锁定、局域网设置都会被清除，设备随后重启。此操作不可撤销。', 'RESET', true, 'restart');

    const revealed = new Set();
    const about = () => put(ctx, 'about', specs(S.cache, revealed) + datum('Web 后台版本', UI_VERSION) + datum('构建时间', BUILD_TIME.startsWith('__') ? '—' : BUILD_TIME));
    task(ctx, 60000, async () => { const d = await read(C); if (active(ctx)) { cache(ctx, d); about(); } }, ['about']);
    ctx.acts['copy-id'] = control => copyText(S.cache[control.dataset.id], control);
    ctx.acts['reveal-id'] = control => {
      const key = control.dataset.id;
      if (revealed.has(key)) revealed.delete(key); else revealed.add(key);
      about();
      $(`[data-act=reveal-id][data-id=${key}]`, ctx.root)?.focus();
    };
  }

  const pages = { overview, wifi, network, sms: smsPage, system };
  async function logout() {
    pause();
    try { await FM.logout(); }
    finally { leaveSession(); }
  }

  document.addEventListener('click', event => {
    const control = event.target.closest('button[data-act]');
    if (!control || control.disabled) return;
    const act = control.dataset.act;
    const ctx = S.page;
    const actions = {
      theme: () => theme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'),
      logout: () => busy(control, logout),
      eye: () => {
        const input = $('input', control.closest('.field'));
        const reveal = input.type === 'password';
        input.type = reveal ? 'text' : 'password';
        control.title = reveal ? '隐藏密码' : '显示密码';
        control.setAttribute('aria-label', control.title);
        control.innerHTML = icon(reveal ? 'eye-off' : 'eye');
      },
      reload: () => location.reload(),
      'toast-close': () => control.closest('.toast').remove(),
      retry: () => { for (const job of ctx.jobs) if (job.keys.includes(control.dataset.key)) schedule(job, true); }
    };
    const run = actions[act] || ctx?.acts[act];
    if (run) Promise.resolve().then(() => run(control)).catch(report);
  });

  app.addEventListener('submit', event => {
    const formEl = event.target;
    const name = formEl.dataset.form;
    if (!name) return;
    event.preventDefault();
    const control = event.submitter || $('button[type=submit]', formEl);
    if (control?.disabled) return;
    const run = name === 'login' ? login : S.page?.forms[name];
    if (run) Promise.resolve().then(() => run(formEl, control)).catch(report);
  });

  app.addEventListener('input', event => {
    const ctx = S.page;
    const formEl = event.target.form;
    if (!ctx || !formEl) return;
    updateDirty(ctx);
    if (ctx.input) ctx.input(formEl);
  });
  app.addEventListener('change', event => {
    const input = event.target;
    if (input.name === 'appearance') { theme(input.value); return; }
    const ctx = S.page;
    if (ctx && input.form) {
      updateDirty(ctx);
      if (ctx.input) ctx.input(input.form);
    }
    const act = input.closest('[data-act]')?.dataset.act;
    if (ctx?.changes[act]) Promise.resolve().then(() => ctx.changes[act](input)).catch(report);
  });
  app.addEventListener('focusout', event => {
    const el = event.target;
    const formEl = el.form;
    const rule = S.page?.validate?.[formEl?.dataset.form];
    if (rule && !S.page.writing) validate(formEl, rule(formEl), el);
  });

  let press;
  app.addEventListener('pointerdown', event => {
    const message = event.target.closest('.message');
    if (message && event.pointerType !== 'mouse') press = setTimeout(() => $('.message-tools', message)?.classList.add('revealed'), 450);
  });
  for (const eventName of ['pointerup', 'pointercancel', 'pointermove']) app.addEventListener(eventName, () => clearTimeout(press));
  window.addEventListener('hashchange', route);
  window.addEventListener('beforeunload', event => {
    if (S.page?.dirty && !S.overlay) { event.preventDefault(); event.returnValue = ''; }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause(); else resume();
    const live = $('[data-live]');
    if (live) live.innerHTML = document.hidden ? `${led('')}已暂停` : `${led('accent live')}实时`;
  });

  FM.isLogin().then(auth => { if (auth) enter(); else loginView(); }).catch(() => loginView());
})();
