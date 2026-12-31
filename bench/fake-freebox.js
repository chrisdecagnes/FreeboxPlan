'use strict';

/**
 * Freebox simulée (banc d'essai et tests) : répond comme l'API Freebox OS d'un
 * Freebox Server Pop avec deux répéteurs. S'utilise comme transport du client :
 *
 *   const box = fakeFreebox();
 *   new FreeboxClient({ transport: box.transport });
 *
 * box.grantAfter : nombre de lectures « pending » avant l'acceptation sur l'écran.
 */
const { EventEmitter } = require('events');
const { password } = require('../lib/freebox');

const HOSTS = [
  ['AA:00:00:00:00:01', 'iPhone de Christophe', '192.168.1.20', 'gateway', '5g', -52],
  ['AA:00:00:00:00:02', 'MacBook-Pro', '192.168.1.21', 'gateway', '5g', -61],
  ['AA:00:00:00:00:03', 'Homey Pro', '192.168.1.58', 'gateway', '2d4g', -55],
  ['AA:00:00:00:00:04', 'Tablette cuisine', '192.168.1.22', 'rep1', '5g', -66],
  ['AA:00:00:00:00:05', 'Prise Shelly garage', '192.168.1.40', 'rep1', '2d4g', -82],
  ['AA:00:00:00:00:06', 'Caméra jardin', '192.168.1.41', 'gateway', '2d4g', -79],
  ['AA:00:00:00:00:07', 'Sonos Salon', '192.168.1.30', 'gateway', '2d4g', -63],
  ['AA:00:00:00:00:08', 'Thermostat Netatmo', '192.168.1.31', 'gateway', '2d4g', -70],
  ['AA:00:00:00:00:09', 'Galaxy-Tab', '192.168.1.23', 'gateway', '2d4g', -58],
];

function fakeFreebox(opts = {}) {
  const box = {
    grantAfter: opts.grantAfter == null ? 1 : opts.grantAfter,
    settingsRight: opts.settingsRight !== false,
    appToken: 'tok-bench',
    track: 0,
    session: null,
    challenge: 'chal-1',
    up: opts.up !== false,
    wifi: true,
    planning: false,
    channel24: 6,
    channel5: 36,
    uptime: 12 * 86400 + 3 * 3600,
    temp: opts.temp || 61,
    repeaterApi: opts.repeaterApi !== false,
    rep2Online: opts.rep2Online === true,
    hosts: HOSTS.map((h) => h.slice()),
    phoneRate: opts.phoneRate == null ? 1500000 : opts.phoneRate, // octets/s vers l'iPhone (12 Mbit/s)
    guestKeys: (opts.guestKeys || [{ id: 1, remaining: 3500, params: { description: 'Invités', duration: 3600, max_use_count: 0, access_type: 'net_only', origin: 'user', key: 'motdepasse-invite' } }]).map((k) => ({ ...k })),
    macFilterState: opts.macFilterState || 'blacklist',
    macFilters: opts.macFilters || [{ id: 'CC:00:00:00:00:01-blacklist', mac: 'CC:00:00:00:00:01', comment: 'Ancienne tablette', type: 'blacklist', hostname: 'tablette-old' }],
    profileRight: opts.profileRight !== false,
    controls: [{
      profile_id: 1, profile_name: 'Enfants', current_mode: 'allowed', rule_mode: 'allowed', override: false, override_mode: 'allowed', override_until: 0, next_change: 0,
      macs: ['AA:00:00:00:00:09'], hosts: [{ primary_name: 'Galaxy-Tab', l2ident: { id: 'AA:00:00:00:00:09' } }],
    }],
    calls: [],
  };

  const ok = (result) => ({ status: 200, json: { success: true, result } });
  const fail = (status, code) => ({ status, json: { success: false, error_code: code, msg: code } });

  const repeaters = () => [
    {
      id: 1,
      name: 'Répéteur Salon',
      model: 'fbxwmr-r2',
      sn: 'R2-0001',
      firmware_version: '1.4.0',
      main_mac: '8C:97:EA:00:00:01',
      status: 'running',
      backhaul: [{ type: 'wifi', mac: '8E:97:EA:00:00:01', signal: -63, band: '5g' }],
      fronthaul: [{ bssid: '8C:97:EA:00:00:10' }, { bssid: '8C:97:EA:00:00:11' }],
    },
    {
      id: 2,
      name: 'Répéteur Garage',
      model: 'fbxwmr-r2',
      sn: 'R2-0002',
      firmware_version: '1.4.0',
      main_mac: '8C:97:EA:00:00:02',
      status: box.rep2Online ? 'running' : 'disconnected',
      backhaul: [{ type: 'eth', mac: '8C:97:EA:00:00:02' }],
      fronthaul: [{ bssid: '8C:97:EA:00:00:20' }],
    },
  ];

  const hosts = () => box.hosts.map(([mac, name, ip, where, band, signal]) => ({
    id: `ether-${mac.toLowerCase()}`,
    primary_name: name,
    active: true,
    l2ident: { id: mac, type: 'mac_address' },
    l3connectivities: [{ addr: ip, af: 'ipv4', active: true }],
    access_point: {
      type: where === 'gateway' ? 'gateway' : 'repeater',
      mac: where === 'gateway' ? '68:A3:78:00:00:01' : '8C:97:EA:00:00:10',
      connectivity_type: 'wifi',
      wifi_information: { band, signal, ssid: 'Freebox-ABCDEF' },
    },
  })).concat([{
    id: 'ether-pc', primary_name: 'PC bureau', active: true, l2ident: { id: 'BB:00:00:00:00:01' },
    access_point: { type: 'gateway', connectivity_type: 'ethernet' },
  }]);

  const neighbors = (apId) => (apId === 0 ? [
    { ssid: 'Livebox-1234', bssid: '00:11:22:33:44:01', channel: 6, signal: -55, band: '2d4g' },
    { ssid: 'SFR_ABCD', bssid: '00:11:22:33:44:02', channel: 6, signal: -60, band: '2d4g' },
    { ssid: 'Bbox-9876', bssid: '00:11:22:33:44:03', channel: 5, signal: -62, band: '2d4g' },
    { ssid: 'Freebox-77', bssid: '00:11:22:33:44:04', channel: 7, signal: -67, band: '2d4g' },
    { ssid: 'Voisin', bssid: '00:11:22:33:44:05', channel: 11, signal: -84, band: '2d4g' },
    { ssid: 'HP-Print', bssid: '00:11:22:33:44:06', channel: 1, signal: -88, band: '2d4g' },
  ] : [
    { ssid: 'Livebox-1234', bssid: '00:11:22:33:44:11', channel: 36, signal: -72, band: '5g' },
    { ssid: 'SFR_ABCD', bssid: '00:11:22:33:44:12', channel: 100, signal: -78, band: '5g' },
  ]);

  const routes = {
    'GET login/': () => ok({ logged_in: false, challenge: box.challenge }),
    'POST login/authorize/': () => ok({ app_token: box.appToken, track_id: 7 }),
    'GET login/authorize/7': () => {
      box.track += 1;
      return ok({ status: box.track > box.grantAfter ? 'granted' : 'pending', challenge: box.challenge });
    },
    'POST login/session/': (body) => {
      if (!body || body.password !== password(box.appToken, box.challenge)) return fail(403, 'invalid_token');
      box.session = 'sess-1';
      return ok({ session_token: box.session, permissions: { settings: box.settingsRight, profile: box.profileRight, explorer: true } });
    },
    'GET system/': () => ok({
      firmware_version: '4.9.6',
      uptime: `${Math.floor(box.uptime / 86400)} jours`,
      uptime_val: box.uptime,
      board_name: 'fbxgw8r',
      model_info: { name: 'fbxgw8-r1', pretty_name: 'Freebox v8 (r1)' },
      sensors: [{ id: 'temp_cpu0', name: 'CPU 0', value: box.temp }, { id: 'temp_t1', name: 'Carte', value: box.temp - 9 }],
      fans: [{ id: 'fan0_speed', name: 'Ventilateur', value: 1810 }],
    }),
    'GET connection/': () => ok(box.up ? {
      state: 'up', type: 'ethernet', media: 'ftth', ipv4: '82.65.12.34',
      rate_down: 2875000, rate_up: 312500, bandwidth_down: 5000000000, bandwidth_up: 700000000,
    } : { state: 'down', media: 'ftth', rate_down: 0, rate_up: 0 }),
    'GET wifi/config/': () => ok({ enabled: box.wifi, power_saving: false, mac_filter_state: box.macFilterState }),
    'PUT wifi/config/': (b) => { box.wifi = !!b.enabled; return ok({ enabled: box.wifi }); },
    'GET wifi/planning/': () => ok({ use_planning: box.planning, resolution: 48 }),
    'PUT wifi/planning/': (b) => { box.planning = !!b.use_planning; return ok({ use_planning: box.planning }); },
    'GET wifi/ap/': () => ok([
      {
        id: 0, name: '2.4G', config: { band: '2d4g', primary_channel: box.channel24, channel_width: '40' },
        status: { state: box.wifi ? 'active' : 'disabled', primary_channel: box.channel24 || 6, channel_width: '40' },
      },
      {
        id: 1, name: '5G', config: { band: '5g', primary_channel: box.channel5, channel_width: '80' },
        status: { state: box.wifi ? 'active' : 'disabled', primary_channel: box.channel5 || 44, channel_width: '80' },
      },
    ]),
    'GET wifi/ap/0/stations/': () => ok([{ mac: 'AA:00:00:00:00:03', signal: -55, conn_duration: 86000, tx_rate: 2500, rx_rate: 1200, host: { primary_name: 'Homey Pro' } }]),
    'GET wifi/ap/1/stations/': () => ok([{ mac: 'AA:00:00:00:00:01', signal: -52, conn_duration: 4000, tx_rate: box.phoneRate, rx_rate: 250000, host: { primary_name: 'iPhone de Christophe' } }]),
    'GET wifi/ap/0/neighbors/': () => ok(neighbors(0)),
    'GET wifi/ap/1/neighbors/': () => ok(neighbors(1)),
    'PUT wifi/ap/0': (b) => { box.channel24 = b.config.primary_channel; return ok({}); },
    'PUT wifi/ap/1': (b) => { box.channel5 = b.config.primary_channel; return ok({}); },
    'GET lan/browser/pub/': () => ok(hosts()),
    'GET repeater/': () => (box.repeaterApi ? ok(repeaters()) : fail(404, 'invalid_api_version')),
    'GET wifi/custom_key/': () => ok(box.guestKeys),
    'POST wifi/custom_key/': (body) => {
      if (body.params || typeof body.duration !== 'number') return fail(400, 'internal'); // comme la vraie box
      const id = box.guestKeys.reduce((m, k) => Math.max(m, k.id), 0) + 1;
      const k = { id, remaining: body.duration, params: { ...body, origin: 'user' } };
      box.guestKeys.push(k);
      return ok(k);
    },
    'GET wifi/bss/': () => ok([{ id: 'AA:00:00:00:00:F0', config: { ssid: 'Freebox-BENCH', enabled: true, key: 'cle-wifi-principale' }, status: { custom_key_ssid: 'Freebox-BENCH' } }]),
    'GET network_control/': () => ok(box.controls),
    'GET network_control/1': () => ok(box.controls[0]),
    'PUT network_control/1': (body) => {
      // comme la vraie box : la liste des MAC est obligatoire
      if (!Array.isArray(body.macs)) return fail(400, 'invalid_request', 'Liste d’adresses MAC manquante');
      const c = box.controls[0];
      box.lastControlPut = body;
      c.override = body.override;
      if (body.override) { c.override_mode = body.override_mode; c.override_until = body.override_until; }
      c.current_mode = c.override ? c.override_mode : c.rule_mode;
      return ok(c);
    },
    'GET profile/': () => ok([{ id: 1, name: 'Enfants', icon: '/resources/images/profile/profile_01.png' }]),
    'GET wifi/mac_filter/': () => ok(box.macFilters),
    'POST repeater/1/reboot/': () => ok({}),
    'POST repeater/2/reboot/': () => { box.rep2Online = true; return ok({}); },
    'POST system/reboot/': () => { box.uptime = 30; return ok({}); },
  };

  // flux d'événements simulé (remplace la WebSocket ws/event)
  box.wsSent = [];
  box.openEvents = async () => {
    if (box.wsRefuse) throw new Error('refusé');
    const ee = new EventEmitter();
    ee.send = (m) => box.wsSent.push(m);
    ee.close = () => ee.emit('close', 'closed');
    box.ws = ee;
    setImmediate(() => ee.emit('open'));
    return ee;
  };
  box.notify = (event, mac, name, ip) => box.ws && box.ws.emit('message', {
    action: 'notification', success: true, source: 'lan_host', event,
    result: { id: `ether-${mac.toLowerCase()}`, primary_name: name, l2ident: { id: mac }, l3connectivities: ip ? [{ af: 'ipv4', addr: ip }] : [], reachable: event === 'l3addr_reachable' },
  });

  box.transport = async (method, url, body, headers) => {
    const u = new URL(url);
    if (u.pathname === '/api_version') {
      return {
        status: 200,
        json: {
          uid: 'bench', device_name: 'Freebox Server', box_model_name: 'Freebox v8 (r1)', api_version: '12.1', api_base_url: '/api/', https_available: true,
        },
      };
    }
    const path = u.pathname.replace(/^\/api\/v\d+\//, '');
    box.calls.push(`${method} ${path}`);
    const del = method === 'DELETE' && path.match(/^wifi\/custom_key\/(\d+)$/);
    const route = del ? () => { box.guestKeys = box.guestKeys.filter((k) => k.id !== Number(del[1])); return ok({}); } : routes[`${method} ${path}`];
    if (!route) return fail(404, 'invalid_request');
    const open = path.startsWith('login/');
    if (!open && (!headers || headers['X-Fbx-App-Auth'] !== box.session)) return fail(403, 'auth_required');
    if (!open && method !== 'GET' && !path.startsWith('network_control/') && !box.settingsRight) return fail(403, 'insufficient_rights');
    if (!open && method !== 'GET' && path.startsWith('network_control/') && !box.profileRight) return fail(403, 'insufficient_rights');
    return route(body);
  };

  return box;
}

module.exports = { fakeFreebox, HOSTS };
