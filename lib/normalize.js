'use strict';

/**
 * Mise en forme des réponses de l'API Freebox OS en un « instantané » stable,
 * indépendant de la version d'API et du modèle (Pop, Delta, Ultra, Revolution).
 * Fonctions pures : testées dans test/normalize.test.js.
 */

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/** Nombre, y compris écrit en texte (« 40 » : l'API renvoie la largeur de canal en texte). */
const int = (v) => num(typeof v === 'string' && v.trim() !== '' ? Number(v) : v);
const round1 = (v) => (v == null ? null : Math.round(v * 10) / 10);
const mac = (m) => (typeof m === 'string' ? m.toUpperCase() : null);

/** « 2d4g » → « 2.4 », « 5g » → « 5 », « 6g » → « 6 ». */
function band(b) {
  if (b == null) return null;
  const s = String(b).toLowerCase();
  if (s.startsWith('2')) return '2.4';
  if (s.startsWith('5')) return '5';
  if (s.startsWith('60')) return '60';
  if (s.startsWith('6')) return '6';
  return s;
}

/** Octets par seconde → Mbit/s. */
const bytesToMbps = (v) => (num(v) == null ? null : round1((v * 8) / 1e6));
/** Bits par seconde → Mbit/s. */
const bitsToMbps = (v) => (num(v) == null ? null : Math.round(v / 1e6));

const FAMILY_NAMES = {
  pop: 'Freebox Pop', delta: 'Freebox Delta', ultra: 'Freebox Ultra', revolution: 'Freebox Revolution', mini: 'Freebox Mini 4K',
};

/**
 * Famille du Freebox Server (pop, delta, ultra, revolution, mini) d'après le nom commercial,
 * le nom de carte (board_name / model_info.name : fbxgw8 = Pop, fbxgw7 = Delta, fbxgw9 = Ultra,
 * fbxgw / fbxgw1 = Revolution, fbxgw2 = Mini 4K) ou le box_model_name de /api_version (« Freebox v8 (r1) »).
 * Renvoie null si rien n'est reconnu.
 */
function family(...hints) {
  const txt = hints.filter((h) => typeof h === 'string' && h).map((h) => h.toLowerCase());
  for (const t of txt) {
    if (/\bpop\b/.test(t)) return 'pop';
    if (/delta/.test(t)) return 'delta';
    if (/ultra/.test(t)) return 'ultra';
    if (/r[ée]volution/.test(t)) return 'revolution';
    if (/mini/.test(t)) return 'mini';
  }
  const byNum = { 1: 'revolution', 2: 'mini', 6: 'revolution', 7: 'delta', 8: 'pop', 9: 'ultra' };
  for (const t of txt) {
    const m = t.match(/fbxgw(\d*)[-_]?r/) || t.match(/freebox v(\d+)/);
    if (m) return byNum[m[1] || '1'] || null;
  }
  return null;
}

function system(s) {
  s = s || {};
  const temps = {};
  // API récente : sensors[] ; ancienne : temp_cpum, temp_cpub, temp_sw
  (Array.isArray(s.sensors) ? s.sensors : []).forEach((t) => {
    if (num(t.value) != null) temps[t.name || t.id] = t.value;
  });
  ['temp_cpum', 'temp_cpub', 'temp_sw', 'temp_hdd'].forEach((k) => {
    if (num(s[k]) != null && temps[k] == null) temps[k] = s[k];
  });
  const values = Object.values(temps);
  const fans = (Array.isArray(s.fans) ? s.fans.map((f) => f.value) : [s.fan_rpm]).filter((v) => num(v) != null);
  const mi = s.model_info || {};
  const fam = family(mi.pretty_name, mi.name, s.board_name);
  // Sur la Pop, pretty_name vaut « Freebox v8 (r1) » : on préfère alors le nom commercial.
  const pretty = mi.pretty_name && family(mi.pretty_name) === fam && /pop|delta|ultra|r[ée]volution|mini/i.test(mi.pretty_name)
    ? mi.pretty_name : null;
  const model = pretty || FAMILY_NAMES[fam] || mi.pretty_name || mi.name || s.board_name || null;
  return {
    model,
    family: fam,
    board: s.board_name || mi.name || null,
    firmware: s.firmware_version || null,
    serial: s.serial || null,
    uptimeSec: num(s.uptime_val),
    uptimeText: s.uptime || null,
    temps,
    tempMax: values.length ? Math.max(...values) : null,
    fans,
  };
}

/** « ftth » → « FTTH », « xdsl » → « xDSL », « backup_4g » → « 4G ». */
function mediaLabel(m) {
  if (!m) return null;
  const k = String(m).toLowerCase();
  return { ftth: 'FTTH', xdsl: 'xDSL', backup_4g: '4G', '4g': '4G', ethernet: 'Ethernet' }[k] || String(m).toUpperCase();
}

function connection(c) {
  c = c || {};
  return {
    state: c.state || 'unknown',
    up: c.state === 'up',
    media: c.media || null,
    ipv4: c.ipv4 || null,
    down: bytesToMbps(c.rate_down),
    upRate: bytesToMbps(c.rate_up),
    maxDown: bitsToMbps(c.bandwidth_down),
    maxUp: bitsToMbps(c.bandwidth_up),
    type: c.type || null,
  };
}

function accessPoints(list) {
  return (Array.isArray(list) ? list : []).map((ap) => {
    const cfg = ap.config || {};
    const st = ap.status || {};
    return {
      id: ap.id,
      name: ap.name || String(ap.id),
      band: band(cfg.band || st.band),
      channel: int(st.primary_channel) || int(cfg.primary_channel),
      width: int(st.channel_width) || int(cfg.channel_width),
      auto: int(cfg.primary_channel) === 0,
      state: st.state || null,
    };
  });
}

function neighbors(list) {
  return (Array.isArray(list) ? list : []).map((n) => ({
    ssid: n.ssid || '',
    bssid: mac(n.bssid),
    channel: int(n.channel) || int(n.primary_channel),
    width: int(n.channel_width),
    band: band(n.band),
    signal: num(n.signal),
  })).filter((n) => n.channel);
}

/** Toutes les MAC d'un répéteur (principale, liens vers la box, BSSID diffusés). */
function repeaterMacs(r) {
  const out = new Set();
  if (r.main_mac) out.add(mac(r.main_mac));
  (Array.isArray(r.backhaul) ? r.backhaul : []).forEach((b) => b.mac && out.add(mac(b.mac)));
  (Array.isArray(r.fronthaul) ? r.fronthaul : []).forEach((f) => f.bssid && out.add(mac(f.bssid)));
  return [...out];
}

function repeaters(list) {
  return (Array.isArray(list) ? list : []).map((r) => {
    const bh = (Array.isArray(r.backhaul) ? r.backhaul : [])[0] || {};
    const status = r.status || r.state || null;
    const signal = num(bh.signal) != null ? bh.signal : num(bh.rssi);
    return {
      id: r.id,
      name: r.name || `Répéteur ${r.id}`,
      model: r.model || null,
      firmware: r.firmware_version || r.version || null,
      serial: r.sn || null,
      online: status ? ['running', 'connected', 'up', 'online', 'ok'].includes(String(status).toLowerCase()) : null,
      status,
      link: { type: bh.type ? (String(bh.type).startsWith('eth') ? 'ethernet' : 'wifi') : null, signal, band: band(bh.band) },
      macs: repeaterMacs(r),
    };
  });
}

/** Appareils connectés en Wi-Fi, depuis l'explorateur réseau (lan/browser/pub). */
function clients(hosts, stationsByAp, reps) {
  const byMac = new Map();
  const repByMac = new Map();
  (reps || []).forEach((r) => r.macs.forEach((m) => repByMac.set(m, r)));
  const repMacs = new Set(repByMac.keys());

  (Array.isArray(hosts) ? hosts : []).forEach((h) => {
    if (h.active === false) return;
    const ap = h.access_point || {};
    if (ap.connectivity_type && ap.connectivity_type !== 'wifi') return;
    if (!ap.connectivity_type) return;
    const m = mac((h.l2ident && h.l2ident.id) || h.id);
    if (!m || repMacs.has(m)) return; // un répéteur n'est pas un « client »
    const wi = ap.wifi_information || {};
    const ip = (Array.isArray(h.l3connectivities) ? h.l3connectivities : []).find((l) => l.af === 'ipv4' && l.active !== false);
    let where = 'gateway';
    if (ap.type === 'repeater') {
      const r = repByMac.get(mac(ap.mac));
      where = r ? r.id : 'repeater';
    }
    byMac.set(m, {
      mac: m,
      name: h.primary_name || m,
      ip: ip ? ip.addr : null,
      band: band(wi.band),
      signal: num(wi.signal),
      ssid: wi.ssid || null,
      ap: where,
    });
  });

  // stations de la box : complètent le signal et ajoutent les appareils absents de l'explorateur
  Object.entries(stationsByAp || {}).forEach(([, list]) => {
    (Array.isArray(list) ? list : []).forEach((s) => {
      const m = mac(s.mac);
      if (!m) return;
      const prev = byMac.get(m);
      const host = s.host || {};
      const item = prev || {
        mac: m, name: host.primary_name || s.hostname || m, ip: null, band: null, signal: null, ssid: null, ap: 'gateway',
      };
      if (item.signal == null && num(s.signal) != null) item.signal = s.signal;
      if (item.band == null && s.band) item.band = band(s.band);
      if (num(s.conn_duration) != null) item.since = s.conn_duration;
      // débits instantanés (octets/s) : tx = de la box vers l'appareil (descendant), rx = montant
      if (num(s.tx_rate) != null) item.down = round1((item.down || 0) + bytesToMbps(s.tx_rate));
      if (num(s.rx_rate) != null) item.up = round1((item.up || 0) + bytesToMbps(s.rx_rate));
      byMac.set(m, item);
    });
  });
  return [...byMac.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Filtrage MAC : mode (désactivé, liste blanche, liste noire) et entrées. */
function macFilter(wc, list) {
  const state = wc && typeof wc.mac_filter_state === 'string' ? wc.mac_filter_state : null;
  if (!Array.isArray(list) && !state) return null;
  return {
    state,
    entries: (Array.isArray(list) ? list : []).map((f) => ({
      mac: mac(f.mac || (typeof f.id === 'string' ? f.id.split('-')[0] : null)),
      name: (f.host && f.host.primary_name) || f.hostname || null,
      comment: f.comment || '',
      type: f.type || null,
    })).filter((f) => f.mac),
  };
}

/** Profils Freebox OS et leur contrôle d'accès (network_control). */
function profiles(list, controls) {
  const byId = new Map((Array.isArray(controls) ? controls : []).map((c) => [String(c.profile_id), c]));
  const ids = new Set([...(Array.isArray(list) ? list : []).map((p) => String(p.id)), ...byId.keys()]);
  const meta = new Map((Array.isArray(list) ? list : []).map((p) => [String(p.id), p]));
  return [...ids].map((id) => {
    const p = meta.get(id) || {};
    const c = byId.get(id) || {};
    const hosts = Array.isArray(c.hosts) ? c.hosts : [];
    return {
      id: Number(id),
      name: p.name || c.profile_name || `Profil ${id}`,
      mode: c.current_mode || null,
      ruleMode: c.rule_mode || null,
      override: !!c.override,
      overrideMode: c.override ? (c.override_mode || null) : null,
      until: c.override && num(c.override_until) ? c.override_until : null,
      nextChange: num(c.next_change) || null,
      macs: (Array.isArray(c.macs) ? c.macs : []).map(mac).filter(Boolean),
      devices: hosts.map((h) => (typeof h === 'string' ? h : (h && (h.primary_name || (h.l2ident && h.l2ident.id))) || '')).filter(Boolean),
      // appareils du profil absents du réseau (souvent : ancienne adresse Wi-Fi privée d'un iPhone)
      offline: hosts.filter((h) => h && typeof h === 'object' && h.active === false)
        .map((h) => h.primary_name || (h.l2ident && h.l2ident.id) || '').filter(Boolean),
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Assemble l'instantané complet.
 * @param {object} raw réponses brutes { system, connection, wifiConfig, planning, aps, stations, hosts, repeaters, neighbors }
 */
function snapshot(raw, at = Date.now()) {
  const reps = repeaters(raw.repeaters);
  const cl = clients(raw.hosts, raw.stations, reps);
  reps.forEach((r) => { r.clients = cl.filter((c) => c.ap === r.id).length; });
  const aps = accessPoints(raw.aps);
  const nb = {};
  Object.entries(raw.neighbors || {}).forEach(([id, list]) => { nb[id] = neighbors(list); });
  const wc = raw.wifiConfig || {};
  return {
    at,
    system: system(raw.system),
    connection: connection(raw.connection),
    wifi: {
      enabled: typeof wc.enabled === 'boolean' ? wc.enabled : (aps.some((a) => a.state === 'active') || null),
      planning: raw.planning && typeof raw.planning.use_planning === 'boolean' ? raw.planning.use_planning : null,
      macFilter: macFilter(raw.wifiConfig, raw.macFilter),
    },
    profiles: raw.profiles || raw.networkControl ? profiles(raw.profiles, raw.networkControl) : null,
    aps,
    clients: cl,
    repeaters: reps,
    repeatersSupported: Array.isArray(raw.repeaters),
    neighbors: nb,
  };
}

/** Durée lisible courte (j, h, min). */
function duration(sec, units = { d: 'j', h: 'h', m: 'min' }) {
  if (num(sec) == null) return '—';
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d) return `${d} ${units.d} ${h} ${units.h}`;
  if (h) return `${h} ${units.h} ${m} ${units.m}`;
  return `${m} ${units.m}`;
}

module.exports = {
  band, family, FAMILY_NAMES, mediaLabel, system, connection, accessPoints, neighbors, repeaters, repeaterMacs, clients, macFilter, profiles, snapshot, duration,
};
