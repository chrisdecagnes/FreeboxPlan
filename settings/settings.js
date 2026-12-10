/* FreeboxPlan – page de réglages */
(function () {
  'use strict';

  let H = null;
  const $ = (id) => document.getElementById(id);
  const state = { status: null, pairTimer: null };
  const LEVEL_ICO = { alert: '⛔', warn: '⚠️', info: 'ℹ️' };

  // ------------------------------------------------------------------ outils

  function __(key, tokens) {
    let s = H ? H.__(key) : key;
    if (!s) s = key;
    if (tokens) Object.keys(tokens).forEach((k) => { s = s.split(`__${k}__`).join(tokens[k]); });
    return s;
  }

  function api(method, path, body) {
    return new Promise((resolve, reject) => {
      H.api(method, path, body || null, (err, result) => (err ? reject(err) : resolve(result)));
    });
  }

  function el(tag, attrs, children) {
    const e = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => {
      if (v == null || v === false) return;
      if (k === 'text') e.textContent = v;
      else if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'checked' || k === 'value') e[k] = v;
      else e.setAttribute(k, v === true ? '' : v);
    });
    (children || []).forEach((c) => { if (c != null) e.append(c); });
    return e;
  }

  let toastTimer = null;
  function toast(msg, isError) {
    const t = $('toast');
    t.textContent = msg;
    t.className = `toast${isError ? ' error' : ''}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add('hidden'), isError ? 6000 : 2500);
  }

  const errorMessage = (e) => (e && e.message) || String(e);

  /** Confirmation par la boîte de dialogue de Homey (window.confirm ne marche pas partout). */
  function ask(msg) {
    return new Promise((resolve) => {
      if (H && H.confirm) H.confirm(msg, 'warning', (err, ok) => resolve(!err && !!ok));
      else resolve(window.confirm(msg));
    });
  }

  function translatePage() {
    document.querySelectorAll('[data-i18n]').forEach((n) => {
      const v = __(n.getAttribute('data-i18n'));
      if (v && v !== n.getAttribute('data-i18n')) n.textContent = v;
    });
  }

  const dec = (v, d = 1) => (typeof v === 'number' ? v.toFixed(d).replace('.', __('settings.decimal')) : '—');

  function duration(sec) {
    if (typeof sec !== 'number') return '—';
    const d = Math.floor(sec / 86400);
    const h = Math.floor((sec % 86400) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    if (d) return `${d} ${__('units.d')} ${h} ${__('units.h')}`;
    if (h) return `${h} ${__('units.h')} ${m} ${__('units.m')}`;
    return `${m} ${__('units.m')}`;
  }

  const ghz = (b) => (b ? `${String(b).replace('.', __('settings.decimal'))} GHz` : null);

  function pill(kind, text) {
    return el('span', { class: `pill ${kind}`, text });
  }

  /** Barres de signal : ≥ -55 : 4 ; ≥ -65 : 3 ; ≥ -75 : 2 ; sinon 1. */
  function bars(signal, weakAt) {
    const n = signal >= -55 ? 4 : signal >= -65 ? 3 : signal >= -75 ? 2 : 1;
    const cls = signal <= weakAt ? 'weak' : n === 2 ? 'mid' : '';
    return el('span', { class: `bars ${cls}`, title: `${signal} dBm` },
      [1, 2, 3, 4].map((i) => el('i', { class: i <= n ? 'on' : '', style: `height:${4 + i * 3}px` })));
  }

  function kv(label, value) {
    return el('div', { class: 'kv' }, [el('span', { text: label }), el('span', { text: value == null || value === '' ? '—' : String(value) })]);
  }

  async function act(body, okMsg) {
    try {
      await api('POST', '/action', body);
      if (okMsg) toast(okMsg);
      setTimeout(() => refresh().catch(() => {}), 4000);
    } catch (e) {
      toast(errorMessage(e), true);
    }
  }

  // ------------------------------------------------------------------ association

  function renderPair(st) {
    const p = st.pairing;
    const msg = $('p-state');
    $('p-host').value = $('p-host').value || st.host || '';
    if (!p) { msg.classList.add('hidden'); return; }
    msg.classList.remove('hidden');
    msg.textContent = __(`settings.pair_${p.state}`, { error: p.error || '' });
    $('p-start').disabled = p.state === 'pending';
  }

  async function pairStart() {
    try {
      $('p-start').disabled = true;
      await api('POST', '/pair', { host: $('p-host').value.trim() || null });
      await refresh();
      clearInterval(state.pairTimer);
      state.pairTimer = setInterval(async () => {
        await refresh().catch(() => {});
        const p = state.status && state.status.pairing;
        if (!p || p.state !== 'pending') clearInterval(state.pairTimer);
      }, 2000);
    } catch (e) {
      $('p-start').disabled = false;
      toast(errorMessage(e), true);
    }
  }

  // ------------------------------------------------------------------ onglet Freebox

  function renderBox(st) {
    const s = st.snapshot;
    $('b-model').textContent = (s && s.system.model) || st.model || 'Freebox';
    $('b-perm').classList.toggle('hidden', !(st.permissions && st.permissions.settings === false));
    const err = $('b-error');
    if (st.error) {
      err.classList.remove('hidden');
      err.textContent = __('settings.unreachable', { message: st.error.message || st.error.code });
    } else err.classList.add('hidden');
    const p = $('b-pill');
    p.textContent = '';
    if (!s) { $('b-sub').textContent = __('settings.waiting'); return; }
    const c = s.connection;
    p.append(c.up ? pill('ok', __('settings.internet_up')) : pill('bad', __('settings.internet_down', { state: c.state })));
    $('b-sub').textContent = [s.system.firmware ? `Freebox OS ${s.system.firmware}` : null, c.media ? c.media.toUpperCase() : null]
      .filter(Boolean).join(' · ');
    $('t-down').textContent = dec(c.down);
    $('t-up').textContent = dec(c.upRate);
    $('t-clients').textContent = String(s.clients.length);
    $('t-temp').textContent = typeof s.system.tempMax === 'number' ? String(Math.round(s.system.tempMax)) : '—';

    const det = $('b-details');
    det.textContent = '';
    det.append(
      kv(__('settings.uptime'), duration(s.system.uptimeSec)),
      kv(__('settings.max_rate'), c.maxDown ? `${c.maxDown} / ${c.maxUp} Mbit/s` : '—'),
      kv(__('settings.ipv4'), c.ipv4),
      kv(__('settings.live'), __(st.live ? 'settings.live_on' : 'settings.live_off')),
      kv(__('settings.fans'), s.system.fans.length ? s.system.fans.map((f) => `${f} ${__('units.rpm')}`).join(', ') : '—'),
    );
    Object.entries(s.system.temps).forEach(([k, v]) => det.append(kv(`${__('settings.sensor')} ${k}`, `${Math.round(v)} °C`)));

    renderOutages(st.outages);
    renderProfiles(s.profiles);

    const reps = $('b-repeaters');
    reps.textContent = '';
    if (!s.repeatersSupported) reps.append(el('p', { class: 'muted', text: __('settings.no_repeater_api') }));
    else if (!s.repeaters.length) reps.append(el('p', { class: 'muted', text: __('settings.no_repeater') }));
    s.repeaters.forEach((r) => {
      const l = r.link || {};
      const linkTxt = l.type === 'ethernet' ? __('link.ethernet')
        : l.type === 'wifi' ? [__('link.wifi'), ghz(l.band), typeof l.signal === 'number' ? `${l.signal} dBm` : null].filter(Boolean).join(' · ') : '';
      reps.append(el('div', { class: 'item' }, [
        el('div', { class: 'main' }, [
          el('div', { class: 't', text: r.name }),
          el('div', { class: 'muted', text: [r.model, linkTxt, __('settings.n_clients', { n: r.clients })].filter(Boolean).join(' · ') }),
        ]),
        r.online === false ? pill('bad', __('settings.offline')) : r.online ? pill('ok', __('settings.online')) : pill('off', r.status || '?'),
        el('button', {
          class: 'icon-btn',
          title: __('settings.reboot_repeater'),
          text: '↻',
          onclick: async () => {
            if (await ask(__('settings.confirm_repeater', { name: r.name }))) act({ action: 'reboot_repeater', id: r.id }, __('settings.done'));
          },
        }),
      ]));
    });
  }

  function when(t) {
    try {
      return new Date(t).toLocaleString(__('settings.locale'), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    } catch (e) {
      return new Date(t).toISOString().slice(0, 16).replace('T', ' ');
    }
  }

  function renderProfiles(list) {
    const box = $('b-profiles');
    box.textContent = '';
    (list || []).forEach((p) => {
      const cut = p.mode === 'denied';
      const state = p.override
        ? [__('settings.profile_paused_manual'), p.until ? __('settings.profile_until', { t: when(p.until * 1000) }) : __('settings.unlimited')].join(' ')
        : (p.mode === 'webonly' ? __('settings.profile_webonly') : null);
      box.append(el('div', { class: 'item' }, [
        el('div', { class: 'main' }, [
          el('div', { class: 't', text: p.name }),
          el('div', { class: 'muted', text: [p.devices.map((d) => ((p.offline || []).includes(d) ? `${d} (${__('settings.profile_offline')})` : d)).join(', ') || '—', state].filter(Boolean).join(' · ') }),
          (p.offline || []).length ? el('div', { class: 'muted', text: __('settings.profile_offline_hint') }) : null,
        ]),
        cut ? pill('bad', __('settings.profile_denied')) : pill('ok', __('settings.profile_allowed')),
        el('button', {
          class: `btn ${p.override ? 'light' : 'danger'} small`,
          text: p.override ? __('settings.resume') : __('settings.pause'),
          onclick: async () => {
            if (p.override) { act({ action: 'profile_resume', id: p.id }, __('settings.done')); return; }
            if (await ask(__('settings.confirm_pause', { name: p.name, devices: p.devices.join(', ') || '—' }))) {
              act({ action: 'profile_pause', id: p.id, minutes: Number($('pf-min').value) }, __('settings.done'));
            }
          },
        }),
      ]));
    });
    if (!list || !list.length) box.append(el('p', { class: 'muted', text: __('settings.no_profile') }));
  }

  function renderOutages(o) {
    const box = $('b-outages');
    box.textContent = '';
    if (!o) return;
    $('b-outages-sum').textContent = __('settings.outages_summary', { n7: o.d7.count, n30: o.d30.count, min: o.d30.minutes });
    o.last.forEach((x) => {
      const text = x.kind === 'reboot' ? __('settings.reboot_item')
        : x.end == null ? __('settings.outage_ongoing') : __('settings.outage_item', { min: x.minutes });
      box.append(el('div', { class: 'item' }, [
        el('div', { class: 'main' }, [el('div', { text }), el('div', { class: 'muted', text: when(x.start) })]),
        x.kind === 'internet' ? pill(x.end == null ? 'bad' : 'off', '!') : null,
      ]));
    });
    if (!o.last.length) box.append(el('p', { class: 'muted', text: __('settings.no_outage') }));
  }

  // ------------------------------------------------------------------ onglet Wi-Fi

  function renderGuests(list) {
    const box = $('w-guests');
    box.textContent = '';
    (list || []).forEach((g) => {
      box.append(el('div', { class: 'item' }, [
        el('div', { class: 'main' }, [
          el('div', { class: 't', text: g.description || '—' }),
          el('div', {
            class: 'muted',
            text: [g.key ? __('settings.guest_password', { k: g.key }) : null,
              g.accessType ? __(`settings.${g.accessType === 'full' ? 'full' : 'net_only'}`) : null,
              typeof g.remaining === 'number' ? __('settings.guest_left', { t: duration(g.remaining) }) : null].filter(Boolean).join(' · '),
          }),
        ]),
        el('button', {
          class: 'icon-btn',
          title: __('settings.delete_guest'),
          text: '✕',
          onclick: async () => {
            if (await ask(__('settings.confirm_guest_delete', { name: g.description || g.id }))) act({ action: 'guest_delete', id: g.id }, __('settings.done'));
          },
        }),
      ]));
    });
    if (!list || !list.length) box.append(el('p', { class: 'muted', text: __('settings.no_guest') }));
  }

  function renderMac(m) {
    $('w-mac-state').textContent = m && m.state ? __(`settings.mac_${m.state}`) : '—';
    const box = $('w-mac');
    box.textContent = '';
    ((m && m.entries) || []).forEach((f) => {
      box.append(el('div', { class: 'item' }, [
        el('div', { class: 'main' }, [
          el('div', { class: 't', text: f.comment || f.name || f.mac }),
          el('div', { class: 'muted', text: [f.mac, f.name && f.comment ? f.name : null].filter(Boolean).join(' · ') }),
        ]),
        f.type ? pill(f.type === 'whitelist' ? 'ok' : 'bad', __(`settings.mac_${f.type}_short`)) : null,
      ]));
    });
    if (!m || !m.entries.length) box.append(el('p', { class: 'muted', text: __('settings.no_mac') }));
  }

  async function createGuest() {
    const btn = $('g-create');
    btn.disabled = true;
    try {
      const g = await api('POST', '/action', {
        action: 'guest_create', description: $('g-desc').value.trim(), hours: Number($('g-hours').value), access: $('g-access').value,
      });
      const r = $('g-result');
      r.textContent = __('settings.guest_created', { ssid: g.ssid || '—', password: g.password });
      r.classList.remove('hidden');
      refresh().catch(() => {});
    } catch (e) {
      toast(errorMessage(e), true);
    } finally {
      btn.disabled = false;
    }
  }

  function renderWifi(st) {
    const s = st.snapshot;
    if (!s) return;
    renderGuests(st.guests);
    renderMac(s.wifi.macFilter);
    $('w-on').checked = !!s.wifi.enabled;
    $('w-plan').checked = !!s.wifi.planning;
    $('w-plan').disabled = s.wifi.planning == null;

    const aps = $('w-aps');
    aps.textContent = '';
    s.aps.forEach((ap) => {
      aps.append(el('div', { class: 'item' }, [
        el('div', { class: 'main' }, [
          el('div', { class: 't', text: ghz(ap.band) || ap.name }),
          el('div', {
            class: 'muted',
            text: [ap.channel ? __('settings.channel', { n: ap.channel }) : null, ap.width ? `${ap.width} MHz` : null,
              ap.auto ? __('settings.auto') : null].filter(Boolean).join(' · '),
          }),
        ]),
        ap.state === 'active' ? pill('ok', __('settings.active')) : pill('off', ap.state || '—'),
      ]));
    });
    if (!s.aps.length) aps.append(el('p', { class: 'muted', text: '—' }));

    const where = (id) => {
      if (id === 'gateway') return 'Freebox Server';
      const r = s.repeaters.find((x) => String(x.id) === String(id));
      return r ? r.name : __('settings.repeater');
    };
    $('w-clients-title').textContent = `${__('settings.clients')} (${s.clients.length})`;
    const list = $('w-clients');
    list.textContent = '';
    const sorted = s.clients.slice().sort((a, b) => (a.signal == null) - (b.signal == null) || (a.signal || 0) - (b.signal || 0));
    sorted.forEach((c) => {
      list.append(el('div', { class: 'item' }, [
        el('div', { class: 'main' }, [
          el('div', { class: 't', text: c.name }),
          el('div', {
            class: 'muted',
            text: [where(c.ap), ghz(c.band), c.ip, typeof c.signal === 'number' ? `${c.signal} dBm` : null,
              typeof c.down === 'number' ? `↓ ${dec(c.down)} ↑ ${dec(c.up)} Mbit/s` : null].filter(Boolean).join(' · '),
          }),
        ]),
        typeof c.signal === 'number' ? bars(c.signal, st.config.weakSignal) : null,
      ]));
    });
    if (!s.clients.length) list.append(el('p', { class: 'muted', text: __('settings.no_client') }));
  }

  async function toggleWifi() {
    const on = $('w-on').checked;
    if (!on && !(await ask(__('settings.confirm_wifi_off')))) { $('w-on').checked = true; return; }
    await act({ action: 'wifi', on }, __('settings.done'));
  }

  // ------------------------------------------------------------------ onglet Diagnostic

  function renderDiag(st) {
    const box = $('d-list');
    box.textContent = '';
    if (!st.snapshot) { box.append(el('p', { class: 'muted', text: __('settings.waiting') })); return; }
    if (!st.findings.length) {
      box.append(el('div', { class: 'finding' }, [el('div', { class: 'ico', text: '✅' }), el('div', { class: 'body', text: __('settings.all_good') })]));
      return;
    }
    st.findings.forEach((f) => {
      const body = el('div', { class: 'body' }, [el('div', { text: f.text }), el('div', { class: 'muted', text: __(`advice.${f.code}`, f.params) })]);
      if (f.fix) {
        body.append(el('div', { class: 'actions' }, [el('button', {
          class: 'btn primary',
          text: __(`fix.${f.fix.type}`, { channel: f.fix.channel }),
          onclick: async () => {
            if (await ask(__('settings.confirm_fix'))) act({ action: 'fix', fix: f.fix }, __('settings.done'));
          },
        })]));
      }
      box.append(el('div', { class: 'finding' }, [el('div', { class: 'ico', text: LEVEL_ICO[f.level] }), body]));
    });
  }

  async function showExport() {
    try {
      const data = await api('GET', '/export');
      const t = $('d-raw');
      t.value = JSON.stringify(data, null, 2);
      t.classList.remove('hidden');
    } catch (e) {
      toast(errorMessage(e), true);
    }
  }

  // ------------------------------------------------------------------ onglet Réglages

  function fillOptions(cfg) {
    $('o-interval').value = cfg.interval;
    $('o-weak').value = cfg.weakSignal;
    $('o-temp').value = cfg.tempAlert;
    $('o-link').value = cfg.repeaterLink;
    $('o-nb').value = cfg.neighborsHours;
    $('o-uptime').value = cfg.uptimeDays;
    $('o-grace').value = cfg.presenceGrace;
  }

  async function saveOptions() {
    try {
      const cfg = await api('PUT', '/config', {
        interval: Number($('o-interval').value),
        weakSignal: Number($('o-weak').value),
        tempAlert: Number($('o-temp').value),
        repeaterLink: Number($('o-link').value),
        neighborsHours: Number($('o-nb').value),
        uptimeDays: Number($('o-uptime').value),
        presenceGrace: Number($('o-grace').value),
      });
      fillOptions(cfg);
      toast(__('settings.saved'));
    } catch (e) {
      toast(errorMessage(e), true);
    }
  }

  async function unpair() {
    if (!(await ask(__('settings.confirm_unpair')))) return;
    try {
      await api('DELETE', '/pair');
      await refresh();
      showTab('box');
    } catch (e) {
      toast(errorMessage(e), true);
    }
  }

  // ------------------------------------------------------------------ général

  let optionsFilled = false;
  async function refresh() {
    const st = await api('GET', '/status');
    state.status = st;
    $('pair').classList.toggle('hidden', st.paired);
    $('box').classList.toggle('hidden', !st.paired);
    if (!st.paired) renderPair(st);
    else {
      renderBox(st);
      renderWifi(st);
      renderDiag(st);
    }
    $('o-host').textContent = st.host;
    $('o-api').textContent = st.apiVersion || '—';
    $('o-unpair').disabled = !st.paired;
    if (!optionsFilled) { fillOptions(st.config); optionsFilled = true; }
    // juste après l'association, le premier relevé arrive dans quelques secondes
    if (st.paired && !st.snapshot) setTimeout(() => refresh().catch(() => {}), 3000);
    $('o-version').textContent = `FreeboxPlan ${st.version}`;
  }

  function showTab(tab) {
    document.querySelectorAll('#sp .tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    document.querySelectorAll('#sp .panel').forEach((p) => p.classList.toggle('hidden', p.id !== `tab-${tab}`));
  }

  window.onHomeyReady = async function onHomeyReady(Homey) {
    H = Homey;
    translatePage();
    document.querySelectorAll('#sp .tab').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
    $('p-start').addEventListener('click', pairStart);
    $('b-refresh').addEventListener('click', () => act({ action: 'refresh' }, __('settings.done')));
    $('b-reboot').addEventListener('click', async () => {
      if (await ask(__('settings.confirm_reboot'))) act({ action: 'reboot' }, __('settings.rebooting'));
    });
    $('w-on').addEventListener('change', toggleWifi);
    $('w-plan').addEventListener('change', () => act({ action: 'planning', on: $('w-plan').checked }, __('settings.done')));
    $('d-auto').addEventListener('click', async () => {
      if (await ask(__('settings.confirm_auto'))) act({ action: 'channel_auto' }, __('settings.done'));
    });
    $('d-export').addEventListener('click', showExport);
    $('g-create').addEventListener('click', createGuest);
    $('o-save').addEventListener('click', saveOptions);
    $('o-unpair').addEventListener('click', unpair);
    Homey.on('update', () => refresh().catch(() => {}));
    try {
      await refresh();
    } catch (e) {
      toast(errorMessage(e), true);
    }
    Homey.ready();
    setInterval(() => refresh().catch(() => {}), 30000);
  };
}());
