'use strict';

/**
 * Banc d'essai : Homey simulé + vraie application FreeboxPlan + Freebox simulée.
 * Aucun module npm requis : « homey » est remplacé ici.
 *
 *   const { startApp } = require('./bench/sim');
 *   const { app, homey, box } = await startApp({ lang: 'fr', paired: true });
 */
const path = require('path');
const Module = require('module');
const { EventEmitter } = require('events');
const { fakeFreebox } = require('./fake-freebox');

const ROOT = path.resolve(__dirname, '..');

function loadLocale(lang) {
  try { return require(path.join(ROOT, 'locales', `${lang}.json`)); } catch (e) { return require(path.join(ROOT, 'locales', 'en.json')); }
}
function translator(lang) {
  const dict = loadLocale(lang);
  const en = loadLocale('en');
  const get = (d, key) => key.split('.').reduce((n, p) => (n ? n[p] : undefined), d);
  return (key, tokens) => {
    let s = get(dict, key);
    if (typeof s !== 'string') s = get(en, key);
    if (typeof s !== 'string') return key;
    Object.entries(tokens || {}).forEach(([k, v]) => { s = s.split(`__${k}__`).join(v); });
    return s;
  };
}

function card(log, id) {
  return {
    id,
    registerRunListener(f) { this.run = f; return this; },
    registerArgumentAutocompleteListener(arg, f) { this.auto = f; return this; },
    async trigger(...a) {
      // carte d'appareil : trigger(device, tokens, state) ; carte d'app : trigger(tokens, state)
      const device = a.length === 3 ? a.shift() : null;
      const [tokens, st] = a;
      if (this.args && this.run && !(await this.run(this.args, st || {}))) return;
      log.push([id, tokens, st, device && device.getName()]);
    },
  };
}

// ------------------------------------------------------------------ appareils simulés
const devices = [];
class Device {
  constructor(data, name) { this._caps = {}; this._listeners = {}; this._data = data; this._name = name; this._available = true; }
  getData() { return this._data; }
  getName() { return this._name; }
  hasCapability(c) { return c in this._caps; }
  async addCapability(c) { this._caps[c] = null; }
  getCapabilityValue(c) { return this._caps[c]; }
  async setCapabilityValue(c, v) { this._caps[c] = v; }
  registerCapabilityListener(c, f) { this._listeners[c] = f; }
  async _set(c, v) { await this._listeners[c](v); }
  getSettings() { return { ...(this._settings || {}) }; }
  async setSettings(s) { this._settings = { ...(this._settings || {}), ...s }; }
  getAvailable() { return this._available; }
  async setAvailable() { this._available = true; }
  async setUnavailable(msg) { this._available = false; this._unavailable = msg; }
  log() {}
  error(...a) { console.error('[device]', ...a); }
}

function mockHomey({ lang = 'fr', settings = {} } = {}) {
  const store = { ...settings };
  const ee = new EventEmitter();
  const timers = new Set();
  const triggers = [];
  const cards = {};
  const get = (id) => { cards[id] = cards[id] || card(triggers, id); return cards[id]; };
  const homey = {
    manifest: require(path.join(ROOT, 'app.json')),
    app: null,
    __: translator(lang),
    settings: {
      get: (k) => (k in store ? store[k] : null),
      set: (k, v) => { store[k] = v; ee.emit('set', k); },
      unset: (k) => { delete store[k]; ee.emit('unset', k); },
      on: (e, f) => ee.on(e, f),
    },
    api: { realtime: (ev, data) => { homey._realtime.push([ev, data]); } },
    drivers: { getDriver: (id) => ({ getDevices: () => devices.filter((d) => d._driver === id) }) },
    flow: {
      createToken: async (id) => ({ setValue: async (v) => { homey._tokens[id] = v; } }),
      getTriggerCard: get,
      getDeviceTriggerCard: get,
      getActionCard: get,
      getConditionCard: get,
    },
    setTimeout: (f, ms) => { const t = setTimeout(f, ms); timers.add(t); return t; },
    clearTimeout: (t) => clearTimeout(t),
    setInterval: (f, ms) => { const t = setInterval(f, ms); timers.add(t); return t; },
    clearInterval: (t) => clearInterval(t),
    _store: store,
    _realtime: [],
    _triggers: triggers,
    _tokens: {},
    _cards: cards,
    _stop: () => timers.forEach((t) => { clearTimeout(t); clearInterval(t); }),
  };
  return homey;
}

const stubs = {
  homey: {
    App: class App {
      log(...a) { if (process.env.BENCH_LOG) console.log('[app]', ...a); }
      error(...a) { console.error('[app]', ...a); }
    },
    Driver: class Driver {},
    Device,
  },
};
const origLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(stubs, request)) return stubs[request];
  return origLoad.call(this, request, parent, isMain);
};

async function addDevice(homey, driver, data, name) {
  const Cls = require(path.join(ROOT, `drivers/${driver}/device.js`));
  const d = new Cls(data, name);
  d.homey = homey;
  d._driver = driver;
  devices.push(d);
  await d.onInit();
  return d;
}

/**
 * @param {object} o
 * @param {boolean} [o.paired=true]  application déjà associée
 * @param {boolean} [o.devices=true] appareils Freebox Server et répéteurs ajoutés
 * @param {object}  [o.box]          options de la Freebox simulée
 */
async function startApp(o = {}) {
  const paired = o.paired !== false;
  devices.length = 0;
  const box = fakeFreebox(o.box || {});
  const homey = mockHomey({
    lang: o.lang || 'fr',
    settings: paired ? { freebox: { host: 'mafreebox.freebox.fr', appToken: box.appToken, paired: true } } : {},
  });
  const App = require(path.join(ROOT, 'app.js'));
  const app = new App();
  app.homey = homey;
  app.transport = box.transport;
  app.eventsFactory = box.openEvents;
  homey.app = app;
  await app.onInit();
  if (paired) await app.poll();
  if (paired && o.devices !== false) {
    await addDevice(homey, 'server', { id: 'server' }, 'Freebox Pop');
    await addDevice(homey, 'repeater', { id: '1' }, 'Répéteur Salon');
    await addDevice(homey, 'repeater', { id: '2' }, 'Répéteur Garage');
  }
  return {
    app, homey, box, devices,
    stop: async () => { await app.onUninit(); homey._stop(); },
  };
}

module.exports = {
  startApp, mockHomey, translator, ROOT, devices,
};
