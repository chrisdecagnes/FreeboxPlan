'use strict';

const Homey = require('homey');
const { FreeboxClient, DEFAULT_HOST, redact } = require('./lib/freebox');
const N = require('./lib/normalize');
const D = require('./lib/diagnostic');
const M = require('./lib/monitor');
const O = require('./lib/outages');
const P = require('./lib/presence');
const crypto = require('crypto');
const os = require('os');

/** Mot de passe invité : 12 caractères faciles à dicter (sans 0/O, 1/l/I). */
function guestPassword(len = 12) {
  const abc = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(len);
  let s = '';
  for (let i = 0; i < len; i += 1) s += abc[bytes[i] % abc.length];
  return s;
}

/** Accès invités tels que la page et les Flows les utilisent. */
function guestList(keys) {
  return (Array.isArray(keys) ? keys : []).map((k) => {
    const p = k.params || {};
    return {
      id: k.id,
      description: p.description || '',
      remaining: typeof k.remaining === 'number' ? k.remaining : null,
      duration: typeof p.duration === 'number' ? p.duration : null,
      accessType: p.access_type || null,
      maxUse: typeof p.max_use_count === 'number' ? p.max_use_count : null,
      key: p.key || null,
    };
  });
}

const PAIR_TIMEOUT = 3 * 60000; // l'utilisateur a 3 minutes pour valider sur la box
const PAIR_POLL = 2000;
const DEFAULTS = {
  interval: 60, // s entre deux relevés
  weakSignal: -75, // dBm
  tempAlert: 85, // °C
  repeaterLink: -72, // dBm
  neighborsHours: 6, // h entre deux lectures des réseaux voisins
  uptimeDays: 90,
  presenceGrace: 5, // min avant de déclarer « parti » un appareil devenu injoignable // j sans redémarrage avant le conseil « redémarrer de temps en temps »
};

/**
 * FreeboxPlan : surveillance et pilotage du Freebox Server (Pop, Delta, Ultra, Revolution)
 * et de ses répéteurs Wi-Fi, par l'API Freebox OS locale.
 * Cahier des charges : docs/CAHIER-DES-CHARGES.md
 */
class FreeboxPlanApp extends Homey.App {

  async onInit() {
    this.log(`Démarrage v${this.homey.manifest.version}`);
    this.snap = null;
    this.findings = [];
    this.lastError = null;
    this.mem = this.homey.settings.get('mem') || {};
    this.outages = this.homey.settings.get('outages') || [];
    this.guests = [];
    this.presence = {};
    this.presenceReady = false;
    this.ws = null;
    this.wsLive = false;
    this.wsDelay = 5000;
    this.presenceTimer = this.homey.setInterval(() => this.presenceTick().catch(() => {}), 30000);
    this.neighbors = {};
    this.neighborsAt = 0;
    this.pairing = null;
    this.client = this.makeClient();

    this.registerFlow();
    await this.registerTokens();
    this.homey.settings.on('set', (key) => {
      if (key === 'config') this.schedule(2000);
    });
    if (this.client.paired) this.schedule(3000);
    this.log('Prêt');
  }

  async onUninit() {
    this.stopped = true;
    if (this.timer) this.homey.clearTimeout(this.timer);
    if (this.pairTimer) this.homey.clearTimeout(this.pairTimer);
    if (this.presenceTimer) this.homey.clearInterval(this.presenceTimer);
    this.stopEvents();
  }

  // ------------------------------------------------------------------ réglages

  config() {
    return { ...DEFAULTS, ...(this.homey.settings.get('config') || {}) };
  }

  link() {
    return this.homey.settings.get('freebox') || {};
  }

  makeClient(transport) {
    const l = this.link();
    return new FreeboxClient({
      host: l.host || DEFAULT_HOST,
      appToken: l.paired ? l.appToken : null,
      version: this.homey.manifest.version,
      transport: transport || this.transport,
    });
  }

  // ------------------------------------------------------------------ relevés

  schedule(ms) {
    if (this.stopped) return;
    if (this.timer) this.homey.clearTimeout(this.timer);
    this.timer = this.homey.setTimeout(() => {
      this.poll().catch((e) => this.log('Relevé', e.message)).finally(() => {
        if (this.client.paired) this.schedule(Math.max(15, this.config().interval) * 1000);
      });
    }, ms);
  }

  /** Lit la box, compare avec le relevé précédent, déclenche les Flows. */
  async poll() {
    if (!this.client.paired) return null;
    const c = this.client;
    let raw;
    try {
      const [system, connection] = await Promise.all([c.system(), c.connection()]);
      const opt = async (f) => { try { return await f(); } catch (e) { return undefined; } };
      const [wifiConfig, planning, aps, hosts, repeaters, guests] = await Promise.all([
        opt(() => c.wifiConfig()), opt(() => c.wifiPlanning()), opt(() => c.accessPoints()),
        opt(() => c.hosts()), opt(() => c.repeaters()), opt(() => c.guestKeys()),
      ]);
      const [macFilter, profiles, networkControl] = await Promise.all([
        opt(() => c.macFilter()), opt(() => c.profiles()), opt(() => c.networkControl()),
      ]);
      if (guests) this.guests = guestList(guests);
      const stations = {};
      await Promise.all((aps || []).map(async (ap) => { stations[ap.id] = await opt(() => c.stations(ap.id)); }));
      const cfg = this.config();
      if (Date.now() - this.neighborsAt > cfg.neighborsHours * 3600000) {
        await Promise.all((aps || []).map(async (ap) => {
          const nb = await opt(() => c.neighbors(ap.id));
          if (nb) this.neighbors[ap.id] = nb;
        }));
        this.neighborsAt = Date.now();
      }
      raw = {
        system, connection, wifiConfig, planning, aps, hosts, repeaters, stations, neighbors: this.neighbors, macFilter, profiles, networkControl,
      };
      this.lastRaw = raw;
      this.lastError = null;
    } catch (e) {
      this.lastError = { code: e.code || 'unreachable', message: e.message, at: Date.now() };
      if (e.code === 'invalid_token' || e.code === 'denied_from_external_ip' || e.code === 'apps_denied') {
        this.log('Accès refusé par la Freebox', e.code);
      }
      await this.applyDevices(null);
      this.pushSettings();
      throw e;
    }

    const next = N.snapshot(raw);
    const cfg = this.config();
    const { events, mem } = M.diff(this.snap, next, this.mem, cfg);
    this.mem = mem;
    this.homey.settings.set('mem', mem);
    const before = this.outages;
    events.forEach((ev) => { this.outages = O.record(this.outages, ev, next.at); });
    if (this.outages !== before) this.homey.settings.set('outages', this.outages);
    const prevCodes = new Set(this.findings.map((f) => f.code + JSON.stringify(f.params.name || '')));
    const hadSnap = !!this.snap;
    this.snap = next;
    this.findings = D.analyze(next, cfg);

    await this.applyDevices(next);
    await this.updateTokens(next);
    for (const ev of events) await this.fire(ev).catch((e) => this.log('Flow', ev.type, e.message));
    if (Array.isArray(raw.hosts)) {
      const pev = P.fromHosts(this.presence, raw.hosts, next.at, !this.presenceReady);
      this.presenceReady = true;
      for (const ev of pev) await this.fire(ev).catch(() => {});
    }
    await this.presenceTick(next.at);
    this.startEvents().catch(() => {});
    if (hadSnap) {
      for (const f of this.findings) {
        if (f.level !== 'info' && !prevCodes.has(f.code + JSON.stringify(f.params.name || ''))) {
          await this.cards.diag_new.trigger({ message: this.findingText(f), level: f.level }).catch(() => {});
        }
      }
    }
    this.pushSettings();
    return next;
  }

  findingText(f) {
    let s = this.homey.__(`diag.${f.code}`) || f.code;
    Object.entries(f.params || {}).forEach(([k, v]) => { s = s.split(`__${k}__`).join(String(v)); });
    return s;
  }

  pushSettings() {
    try { this.homey.api.realtime('update', { at: Date.now() }); } catch (e) { /* page fermée */ }
  }

  // ------------------------------------------------------------------ appareils

  async applyDevices(snap) {
    const run = async (driverId, f) => {
      let devices = [];
      try { devices = this.homey.drivers.getDriver(driverId).getDevices(); } catch (e) { return; }
      for (const d of devices) await f(d).catch((e) => this.log('Appareil', e.message));
    };
    await run('server', (d) => d.applyState(snap, this.lastError));
    await run('repeater', (d) => d.applyState(snap, this.lastError));
  }

  // ------------------------------------------------------------------ Flows

  async fire(ev) {
    const t = this.cards;
    const client = (e) => ({
      name: e.name || '', mac: e.mac || '', ip: e.ip || '', band: e.band ? `${e.band} GHz` : '', access_point: e.apName || '',
    });
    switch (ev.type) {
      case 'internet_lost': return t.internet_lost.trigger({ state: ev.state || '' });
      case 'internet_restored': return t.internet_restored.trigger({ minutes: ev.minutes });
      case 'rebooted': return t.rebooted.trigger({});
      case 'temperature': return t.temperature_above.trigger({ temperature: Math.round(ev.temp) }, ev);
      case 'wifi_changed': return t.wifi_changed.trigger({ enabled: ev.enabled });
      case 'client_connected':
        await t.client_connected.trigger(client(ev));
        return t.device_connected.trigger(client(ev), { mac: ev.mac });
      case 'client_disconnected':
        await t.client_disconnected.trigger(client(ev));
        return t.device_disconnected.trigger(client(ev), { mac: ev.mac });
      case 'host_present':
        return this.cards.host_arrived.trigger({ name: ev.name || '', mac: ev.mac, ip: ev.ip || '' }, { mac: ev.mac });
      case 'host_away':
        return this.cards.host_left.trigger({ name: ev.name || '', mac: ev.mac, ip: ev.ip || '' }, { mac: ev.mac });
      case 'weak_signal': return t.weak_signal.trigger({ ...client(ev), signal: ev.signal });
      case 'client_rate': return t.client_rate_above.trigger({ ...client(ev), rate: ev.down }, { down: ev.down, previous: ev.previous });
      case 'repeater_online':
      case 'repeater_offline': {
        const dev = this.repeaterDevice(ev.id);
        if (dev) await t[ev.type].trigger(dev, {}, {});
        return null;
      }
      default: return null;
    }
  }

  repeaterDevice(id) {
    try {
      return this.homey.drivers.getDriver('repeater').getDevices().find((d) => String(d.getData().id) === String(id)) || null;
    } catch (e) {
      return null;
    }
  }

  clientAutocomplete(query) {
    const q = (query || '').toLowerCase();
    const known = new Map();
    (this.lastRaw && Array.isArray(this.lastRaw.hosts) ? this.lastRaw.hosts : []).forEach((h) => {
      const m = h.l2ident && h.l2ident.id;
      if (m) known.set(m.toUpperCase(), h.primary_name || m);
    });
    ((this.snap && this.snap.clients) || []).forEach((c) => known.set(c.mac, c.name));
    return [...known.entries()]
      .map(([mac, name]) => ({ name, description: mac, mac }))
      .filter((x) => !q || x.name.toLowerCase().includes(q) || x.mac.toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 50);
  }

  registerFlow() {
    const f = this.homey.flow;
    const T = (id) => f.getTriggerCard(id);
    this.cards = {};
    ['internet_lost', 'internet_restored', 'rebooted', 'temperature_above', 'wifi_changed', 'client_connected',
      'client_disconnected', 'device_connected', 'device_disconnected', 'weak_signal', 'client_rate_above', 'host_arrived', 'host_left', 'diag_new'].forEach((id) => {
      this.cards[id] = T(id);
    });
    this.cards.repeater_online = f.getDeviceTriggerCard('repeater_online');
    this.cards.repeater_offline = f.getDeviceTriggerCard('repeater_offline');

    this.cards.temperature_above.registerRunListener(async (args, state) => typeof state.previous === 'number'
      && state.previous < args.temperature && state.temp >= args.temperature);
    this.cards.client_rate_above.registerRunListener(async (args, state) => typeof state.previous === 'number'
      && state.previous < args.rate && state.down >= args.rate);
    ['device_connected', 'device_disconnected', 'host_arrived', 'host_left'].forEach((id) => {
      this.cards[id].registerRunListener(async (args, state) => !!args.client && args.client.mac === state.mac);
      this.cards[id].registerArgumentAutocompleteListener('client', async (q) => this.clientAutocomplete(q));
    });

    // ---- conditions
    f.getConditionCard('internet_up').registerRunListener(async () => !!(this.snap && this.snap.connection.up));
    f.getConditionCard('wifi_enabled').registerRunListener(async () => !!(this.snap && this.snap.wifi.enabled));
    f.getConditionCard('clients_above').registerRunListener(async (args) => !!this.snap && this.snap.clients.length > args.count);
    const cc = f.getConditionCard('client_is_connected');
    cc.registerRunListener(async (args) => !!this.snap && !!args.client && this.snap.clients.some((c) => c.mac === args.client.mac));
    cc.registerArgumentAutocompleteListener('client', async (q) => this.clientAutocomplete(q));
    const hp = f.getConditionCard('host_is_present');
    hp.registerRunListener(async (args) => !!args.client && !!(this.presence[args.client.mac] && this.presence[args.client.mac].present));
    hp.registerArgumentAutocompleteListener('client', async (q) => this.clientAutocomplete(q));
    f.getConditionCard('repeater_is_online').registerRunListener(async (args) => {
      const r = this.repeaterById(args.device.getData().id);
      return !!(r && r.online);
    });

    // ---- actions
    f.getActionCard('reboot_server').registerRunListener(async () => this.reboot());
    f.getActionCard('reboot_repeater').registerRunListener(async (args) => this.rebootRepeater(args.device.getData().id));
    f.getActionCard('wifi_set').registerRunListener(async (args) => this.setWifi(args.state === 'on'));
    f.getActionCard('planning_set').registerRunListener(async (args) => this.setPlanning(args.state === 'on'));
    f.getActionCard('channel_optimize').registerRunListener(async () => this.optimizeChannel());
    f.getActionCard('channel_auto').registerRunListener(async () => this.channelAuto());
    f.getActionCard('refresh').registerRunListener(async () => { await this.poll(); });
    f.getActionCard('guest_create').registerRunListener(async (args) => {
      const g = await this.guestCreate({ description: args.description, hours: args.hours, access: args.access });
      return { ssid: g.ssid || '', password: g.password, hours: g.hours };
    });
    const pp = f.getActionCard('profile_pause');
    pp.registerRunListener(async (args) => this.profilePause(args.profile.id, args.minutes));
    pp.registerArgumentAutocompleteListener('profile', async (q) => this.profileAutocomplete(q));
    const pr = f.getActionCard('profile_resume');
    pr.registerRunListener(async (args) => this.profileResume(args.profile.id));
    pr.registerArgumentAutocompleteListener('profile', async (q) => this.profileAutocomplete(q));
    const pc = f.getConditionCard('profile_paused');
    pc.registerRunListener(async (args) => {
      const p = this.profileById(args.profile.id);
      return !!(p && p.mode === 'denied');
    });
    pc.registerArgumentAutocompleteListener('profile', async (q) => this.profileAutocomplete(q));
    f.getActionCard('guest_delete_all').registerRunListener(async () => this.guestDeleteAll());
  }

  async registerTokens() {
    const f = this.homey.flow;
    const mk = (id, type) => f.createToken(id, { type, title: this.homey.__(`tokens.${id}`) }).catch(() => null);
    this.tokens = {
      rate_down: await mk('rate_down', 'number'),
      rate_up: await mk('rate_up', 'number'),
      clients: await mk('clients', 'number'),
      temperature: await mk('temperature', 'number'),
    };
  }

  async updateTokens(s) {
    const set = (k, v) => (this.tokens[k] && typeof v === 'number' ? this.tokens[k].setValue(v).catch(() => {}) : null);
    await set('rate_down', s.connection.down);
    await set('rate_up', s.connection.upRate);
    await set('clients', s.clients.length);
    await set('temperature', s.system.tempMax);
  }

  repeaterById(id) {
    return ((this.snap && this.snap.repeaters) || []).find((r) => String(r.id) === String(id)) || null;
  }

  // ------------------------------------------------------------------ actions

  err(code) {
    const e = new Error(this.homey.__(`errors.${code}`) || code);
    e.code = code;
    return e;
  }

  async guard(f) {
    if (!this.client.paired) throw this.err('not_paired');
    try {
      return await f();
    } catch (e) {
      if (e.code === 'permission_profile') throw this.err('permission_profile');
      if (e.code === 'permission_settings' || e.code === 'insufficient_rights') throw this.err('permission_settings');
      if (e.code === 'unreachable' || e.code === 'timeout') throw this.err('unreachable');
      throw e;
    }
  }

  async reboot() {
    await this.guard(() => this.client.reboot());
    this.log('Redémarrage du Freebox Server demandé');
    return true;
  }

  async rebootRepeater(id) {
    await this.guard(() => this.client.rebootRepeater(id));
    this.log('Redémarrage du répéteur', id);
    return true;
  }

  async setWifi(on) {
    await this.guard(() => this.client.setWifi(on));
    this.schedule(3000);
    return true;
  }

  async setPlanning(on) {
    await this.guard(() => this.client.setWifiPlanning(on));
    this.schedule(3000);
    return true;
  }

  /** Applique le canal 2,4 GHz recommandé par le diagnostic (s'il y en a un). */
  async optimizeChannel() {
    const fix = this.findings.find((f) => f.fix && f.fix.type === 'channel');
    if (!fix) return false;
    await this.guard(() => this.client.setChannel(fix.fix.ap, fix.fix.channel));
    this.log('Canal 2,4 GHz', fix.params.current, '→', fix.fix.channel);
    this.neighborsAt = 0;
    this.schedule(5000);
    return true;
  }

  /** Rend le choix du canal à la box sur tous les points d'accès. */
  async channelAuto() {
    const aps = (this.snap && this.snap.aps) || [];
    await this.guard(async () => {
      for (const ap of aps) await this.client.setChannel(ap.id, 0);
    });
    this.schedule(5000);
    return true;
  }

  // ------------------------------------------------------------------ présence en direct

  async presenceTick(now = Date.now()) {
    const evs = P.tick(this.presence, now, this.config().presenceGrace * 60000);
    for (const ev of evs) await this.fire(ev).catch(() => {});
  }

  /** Ouvre le flux d'événements de la box ; se reconnecte seul (5 s, puis jusqu'à 1 min). */
  async startEvents() {
    if (this.ws || this.stopped || !this.client.paired) return;
    const open = this.eventsFactory || (() => this.client.openEvents());
    let ws;
    try {
      this.ws = 'opening';
      ws = await open();
    } catch (e) {
      this.ws = null;
      this.retryEvents();
      return;
    }
    if (this.stopped) { ws.close(); this.ws = null; return; }
    this.ws = ws;
    ws.on('open', () => {
      this.wsLive = true;
      this.wsDelay = 5000;
      ws.send({ action: 'register', events: P.EVENTS });
      this.pushSettings();
    });
    ws.on('message', (msg) => {
      const evs = P.fromNotification(this.presence, msg, Date.now());
      evs.forEach((ev) => this.fire(ev).catch(() => {}));
    });
    ws.on('error', () => {});
    ws.on('close', (why) => {
      if (this.ws === ws) this.ws = null;
      this.wsLive = false;
      if (why === 'http_403' || why === 'http_401') this.client.session = null; // session expirée
      this.pushSettings();
      if (why !== 'closed') this.retryEvents();
    });
  }

  retryEvents() {
    if (this.stopped || this.wsRetry) return;
    const delay = this.wsDelay;
    this.wsDelay = Math.min(60000, this.wsDelay * 2);
    this.wsRetry = this.homey.setTimeout(() => { this.wsRetry = null; this.startEvents().catch(() => {}); }, delay);
  }

  stopEvents() {
    if (this.wsRetry) { this.homey.clearTimeout(this.wsRetry); this.wsRetry = null; }
    const ws = this.ws;
    this.ws = null;
    this.wsLive = false;
    if (ws && ws.close) ws.close();
  }

  // ------------------------------------------------------------------ accès invité

  /** Nom du réseau Wi-Fi principal (l'accès invité utilise le même réseau, avec sa propre clé). */
  async mainSsid() {
    const list = await this.client.bss().catch(() => null);
    const all = (Array.isArray(list) ? list : []).filter((x) => x && typeof x === 'object');
    // la box indique le nom à utiliser avec une clé invité (status.custom_key_ssid)
    const g = all.find((x) => x.status && x.status.custom_key_ssid);
    if (g) return g.status.custom_key_ssid;
    const b = all.find((x) => x.config && x.config.ssid && x.config.enabled !== false);
    return b ? b.config.ssid : null;
  }

  /**
   * Crée un accès invité : Internet seul par défaut, mot de passe tiré au hasard.
   * @param {object} o { description, hours (1 à 168), access ('net_only' | 'full') }
   */
  async guestCreate(o = {}) {
    const hours = Math.round(Number(o.hours));
    if (!Number.isFinite(hours) || hours < 1 || hours > 168) throw this.err('invalid_value');
    const password = guestPassword();
    const params = {
      description: String(o.description || this.homey.__('guest.default_name')).slice(0, 40),
      duration: hours * 3600,
      max_use_count: 0,
      access_type: o.access === 'full' ? 'full' : 'net_only',
      key: password,
    };
    await this.guard(() => this.client.createGuestKey(params));
    const ssid = await this.mainSsid();
    this.guests = guestList(await this.client.guestKeys().catch(() => []));
    this.log('Accès invité créé pour', hours, 'h');
    this.pushSettings();
    return { ssid, password, hours, description: params.description, access: params.access_type };
  }

  async guestDelete(id) {
    await this.guard(() => this.client.deleteGuestKey(id));
    this.guests = this.guests.filter((g) => String(g.id) !== String(id));
    this.pushSettings();
    return true;
  }

  async guestDeleteAll() {
    const keys = guestList(await this.guard(() => this.client.guestKeys()));
    for (const g of keys) await this.guard(() => this.client.deleteGuestKey(g.id));
    this.guests = [];
    this.pushSettings();
    return true;
  }

  /** Coupures sur 7 et 30 jours, et les 10 dernières. */
  outageSummary(now = Date.now()) {
    return { d7: O.stats(this.outages, 7, now), d30: O.stats(this.outages, 30, now), last: this.outages.slice(0, 10) };
  }

  async applyFix(fix) {
    if (!fix) throw this.err('invalid_value');
    if (fix.type === 'channel') {
      await this.guard(() => this.client.setChannel(fix.ap, fix.channel));
      this.neighborsAt = 0;
      this.schedule(5000);
      return true;
    }
    if (fix.type === 'reboot_repeater') return this.rebootRepeater(fix.id);
    throw this.err('invalid_value');
  }

  // ------------------------------------------------------------------ association

  /** Lance la demande d'autorisation ; l'utilisateur valide sur l'écran de la box. */
  async pairStart(host) {
    const h = (host || DEFAULT_HOST).trim();
    const client = new FreeboxClient({ host: h, version: this.homey.manifest.version, transport: this.transport });
    let info;
    try {
      info = await client.discover();
    } catch (e) {
      throw this.err(e.code === 'not_freebox' ? 'not_freebox' : 'unreachable');
    }
    const { appToken, trackId } = await client.authorize('Homey');
    this.pairing = {
      client, trackId, state: 'pending', model: info.box_model_name || info.device_name || null, started: Date.now(),
    };
    this.homey.settings.set('freebox', { host: h, appToken, paired: false });
    this.pairPoll();
    return this.pairStatus();
  }

  pairPoll() {
    if (this.pairTimer) this.homey.clearTimeout(this.pairTimer);
    this.pairTimer = this.homey.setTimeout(async () => {
      const p = this.pairing;
      if (!p || p.state !== 'pending') return;
      try {
        const st = await p.client.authorizeStatus(p.trackId);
        if (st === 'granted') {
          p.state = 'granted';
          const perms = await p.client.login().catch(() => ({}));
          p.settings = perms.settings !== false;
          this.homey.settings.set('freebox', { ...this.link(), paired: true });
          this.client = p.client;
          this.snap = null;
          this.schedule(1000);
        } else if (st === 'pending' && Date.now() - p.started < PAIR_TIMEOUT) {
          this.pairPoll();
        } else {
          p.state = st === 'pending' ? 'timeout' : st;
        }
      } catch (e) {
        p.state = 'error';
        p.error = e.message;
      }
      this.pushSettings();
    }, PAIR_POLL);
  }

  pairStatus() {
    const p = this.pairing;
    return p ? {
      state: p.state, model: p.model, settings: p.settings, error: p.error || null,
    } : null;
  }

  async unpair() {
    this.homey.settings.set('freebox', { host: this.link().host || DEFAULT_HOST });
    this.client = this.makeClient();
    this.stopEvents();
    this.presence = {};
    this.presenceReady = false;
    this.snap = null;
    this.findings = [];
    this.pairing = null;
    this.lastError = { code: 'not_paired', message: 'not_paired', at: Date.now() };
    if (this.timer) this.homey.clearTimeout(this.timer);
    await this.applyDevices(null);
    return true;
  }

  // ------------------------------------------------------------------ profils (contrôle parental)

  /** Adresses MAC de Homey : un profil qui les contient ne doit jamais être coupé. */
  ownMacs() {
    const out = new Set();
    try {
      Object.values(os.networkInterfaces()).flat().forEach((i) => {
        if (i && i.mac && i.mac !== '00:00:00:00:00:00') out.add(i.mac.toUpperCase());
      });
    } catch (e) { /* sans importance */ }
    return out;
  }

  profileById(id) {
    return ((this.snap && this.snap.profiles) || []).find((p) => String(p.id) === String(id)) || null;
  }

  /**
   * Coupe l'accès d'un profil, pour une durée ou sans limite.
   * @param {number} id
   * @param {number} minutes 0 = jusqu'à la reprise
   */
  async profilePause(id, minutes = 0) {
    const m = Math.round(Number(minutes) || 0);
    if (m < 0 || m > 7 * 24 * 60) throw this.err('invalid_value');
    const p = this.profileById(id);
    if (!p) throw this.err('invalid_value');
    const mine = this.ownMacs();
    if (p.macs.some((x) => mine.has(x))) throw this.err('profile_has_homey');
    const until = m ? Math.floor(Date.now() / 1000) + m * 60 : 0;
    await this.guard(() => this.client.setProfileOverride(p.id, { override: true, mode: 'denied', until }));
    this.log('Profil en pause', p.name, m ? `${m} min` : 'sans limite');
    this.schedule(2000);
    return true;
  }

  async profileResume(id) {
    const p = this.profileById(id);
    if (!p) throw this.err('invalid_value');
    await this.guard(() => this.client.setProfileOverride(p.id, { override: false }));
    this.schedule(2000);
    return true;
  }

  profileAutocomplete(query) {
    const q = (query || '').toLowerCase();
    return ((this.snap && this.snap.profiles) || [])
      .filter((p) => !q || p.name.toLowerCase().includes(q))
      .map((p) => ({ name: p.name, description: p.devices.join(', '), id: p.id }));
  }

  // ------------------------------------------------------------------ widget

  /** Résumé pour le widget de tableau de bord. */
  widgetSummary() {
    const s = this.snap;
    const paired = !!this.link().paired;
    const order = { alert: 0, warning: 1, info: 2 };
    const f = this.findings.filter((x) => x.level !== 'info').sort((a, b) => order[a.level] - order[b.level])[0];
    const reps = (s && s.repeaters) || [];
    return {
      paired,
      reachable: !!s && !this.lastError,
      model: s ? s.system.model : null,
      internet: !!(s && s.connection.up),
      down: s ? s.connection.down : null,
      up: s ? s.connection.upRate : null,
      clients: s ? s.clients.length : 0,
      repeatersOnline: reps.filter((r) => r.online).length,
      repeatersTotal: reps.length,
      outages30: this.outageSummary().d30.count,
      guests: this.guests.length,
      live: this.wsLive,
      finding: f ? { level: f.level, text: this.findingText(f) } : null,
    };
  }

  // ------------------------------------------------------------------ API (page de réglages)

  async apiStatus() {
    const l = this.link();
    return {
      version: this.homey.manifest.version,
      host: l.host || DEFAULT_HOST,
      paired: !!l.paired,
      permissions: this.client.permissions || {},
      model: this.client.info ? (this.client.info.box_model_name || this.client.info.device_name || null) : null,
      apiVersion: this.client.info ? this.client.info.api_version : null,
      pairing: this.pairStatus(),
      error: l.paired ? this.lastError : null,
      snapshot: this.snap,
      findings: this.findings.map((f) => ({ ...f, text: this.findingText(f) })),
      config: this.config(),
      outages: this.outageSummary(),
      live: this.wsLive,
      guests: this.guests,
    };
  }

  async apiPutConfig(body) {
    const c = { ...this.config() };
    const n = (v, min, max) => {
      const x = Number(v);
      if (!Number.isFinite(x) || x < min || x > max) throw this.err('invalid_value');
      return x;
    };
    if (body.interval != null) c.interval = n(body.interval, 15, 3600);
    if (body.weakSignal != null) c.weakSignal = n(body.weakSignal, -95, -40);
    if (body.tempAlert != null) c.tempAlert = n(body.tempAlert, 40, 110);
    if (body.repeaterLink != null) c.repeaterLink = n(body.repeaterLink, -95, -40);
    if (body.neighborsHours != null) c.neighborsHours = n(body.neighborsHours, 1, 48);
    if (body.uptimeDays != null) c.uptimeDays = n(body.uptimeDays, 7, 365);
    if (body.presenceGrace != null) c.presenceGrace = n(body.presenceGrace, 1, 60);
    this.homey.settings.set('config', c);
    return c;
  }

  async apiAction(body) {
    const a = body && body.action;
    if (a === 'reboot') return this.reboot();
    if (a === 'reboot_repeater') return this.rebootRepeater(body.id);
    if (a === 'wifi') return this.setWifi(!!body.on);
    if (a === 'planning') return this.setPlanning(!!body.on);
    if (a === 'fix') return this.applyFix(body.fix);
    if (a === 'channel_auto') return this.channelAuto();
    if (a === 'refresh') { await this.guard(() => this.poll()); return true; }
    if (a === 'guest_create') return this.guestCreate(body);
    if (a === 'guest_delete') return this.guestDelete(body.id);
    if (a === 'profile_pause') return this.profilePause(body.id, body.minutes);
    if (a === 'profile_resume') return this.profileResume(body.id);
    throw this.err('invalid_value');
  }

  /**
   * Réponses brutes de la box (sans jeton ni mot de passe) : pour signaler un champ mal lu.
   * « probes » : lectures préparant la 0.2 (accès invité, profils, contrôle parental, filtrage MAC).
   */
  async apiExport() {
    let probes = null;
    if (this.client.paired) {
      try { probes = await this.client.probe(); } catch (e) { probes = { error: e.code || 'error' }; }
    }
    return redact({
      app: this.homey.manifest.version,
      api: this.client.info || null,
      permissions: this.client.permissions || {},
      raw: this.lastRaw || null,
      probes,
    });
  }

}

module.exports = FreeboxPlanApp;
