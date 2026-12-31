'use strict';

const test = require('node:test');
const assert = require('node:assert');
const D = require('../lib/diagnostic');

const base = () => ({
  connection: { state: 'up', up: true },
  system: { tempMax: 60, uptimeSec: 86400 },
  wifi: { enabled: true },
  aps: [{ id: 0, name: '2.4G', band: '2.4', channel: 6, width: 20, state: 'active' }, { id: 1, name: '5G', band: '5', channel: 36, width: 80, state: 'active' }],
  neighbors: {},
  clients: [],
  repeaters: [],
});
const codes = (s, o) => D.analyze(s, o).map((f) => f.code);

test('rien à signaler', () => {
  assert.deepStrictEqual(codes(base()), []);
});

test('canal 2,4 GHz encombré → canal recommandé et correction', () => {
  const s = base();
  s.neighbors[0] = [6, 6, 5, 7].map((channel) => ({ channel, band: '2.4', signal: -60 })).concat([{ channel: 11, band: '2.4', signal: -90 }]);
  const [f] = D.analyze(s);
  assert.strictEqual(f.code, 'channel_24');
  assert.strictEqual(f.params.best, 1);
  assert.deepStrictEqual(f.fix, { type: 'channel', ap: 0, channel: 1 });
});

test('pas de changement de canal pour un petit écart', () => {
  const s = base();
  s.neighbors[0] = [{ channel: 6, band: '2.4', signal: -85 }];
  assert.deepStrictEqual(codes(s), []);
});

test('le meilleur canal tient compte de la puissance des voisins', () => {
  const r = D.best24(6, [{ channel: 1, band: '2.4', signal: -50 }, { channel: 11, band: '2.4', signal: -90 }, { channel: 11, band: '2.4', signal: -90 }]);
  assert.strictEqual(r.best, 6);
});

test('largeur 40 MHz en 2,4 GHz au milieu de nombreux voisins', () => {
  const s = base();
  s.aps[0].width = 40;
  s.neighbors[0] = [1, 1, 6, 11, 11].map((channel) => ({ channel, band: '2.4', signal: -70 }));
  assert.ok(codes(s).includes('width_24'));
});

test('Internet, température, Wi-Fi coupé, point d’accès inactif', () => {
  const s = base();
  s.connection = { state: 'down', up: false };
  s.system.tempMax = 90;
  assert.deepStrictEqual(codes(s).slice(0, 2), ['internet_down', 'temp_high']);
  s.wifi.enabled = false;
  assert.ok(codes(s).includes('wifi_off'));
  const t = base();
  t.aps[1].state = 'disabled';
  assert.ok(codes(t).includes('ap_inactive'));
});

test('appareils qui captent mal, seuil réglable', () => {
  const s = base();
  s.clients = [{ name: 'A', signal: -80 }, { name: 'B', signal: -70 }];
  assert.strictEqual(D.analyze(s)[0].params.count, 1);
  assert.strictEqual(D.analyze(s, { weakSignal: -65 })[0].params.count, 2);
});

test('trop d’appareils en 2,4 GHz', () => {
  const s = base();
  s.clients = ['2.4', '2.4', '2.4', '2.4', '5'].map((band, i) => ({ name: `x${i}`, band, signal: -50 }));
  assert.ok(codes(s).includes('band_24_heavy'));
});

test('répéteurs : hors ligne (alerte + redémarrage proposé), lien faible', () => {
  const s = base();
  s.repeaters = [{ id: 1, name: 'R1', online: false, status: 'disconnected', link: {} }, { id: 2, name: 'R2', online: true, link: { type: 'wifi', signal: -78 } }];
  const f = D.analyze(s);
  assert.strictEqual(f[0].code, 'repeater_offline');
  assert.deepStrictEqual(f[0].fix, { type: 'reboot_repeater', id: 1 });
  assert.ok(f.some((x) => x.code === 'repeater_link'));
});
