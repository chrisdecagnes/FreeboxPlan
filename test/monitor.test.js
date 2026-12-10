'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { diff } = require('../lib/monitor');

const snap = (o = {}) => ({
  at: o.at || 0,
  connection: { state: o.up === false ? 'down' : 'up', up: o.up !== false },
  system: { uptimeSec: o.uptime == null ? 1000 : o.uptime, tempMax: o.temp == null ? 60 : o.temp },
  wifi: { enabled: o.wifi !== false },
  clients: o.clients || [],
  repeaters: o.repeaters || [],
});
const types = (r) => r.events.map((e) => e.type).filter((t) => t !== 'temperature');

test('premier relevé : pas d’événement, signaux faibles mémorisés', () => {
  const r = diff(null, snap({ clients: [{ mac: 'A', name: 'a', signal: -85, ap: 'gateway' }] }));
  assert.deepStrictEqual(types(r), []);
  assert.ok(r.mem.weak.A);
});

test('coupure puis retour d’Internet, avec la durée', () => {
  const a = diff(snap({ at: 0 }), snap({ at: 60000, up: false }));
  assert.deepStrictEqual(types(a), ['internet_lost']);
  const b = diff(snap({ at: 60000, up: false }), snap({ at: 6 * 60000 }), a.mem);
  assert.deepStrictEqual(types(b), ['internet_restored']);
  assert.strictEqual(b.events.find((e) => e.type === 'internet_restored').minutes, 5);
});

test('redémarrage de la box détecté par le temps de fonctionnement', () => {
  assert.deepStrictEqual(types(diff(snap({ uptime: 5000 }), snap({ uptime: 40 }))), ['rebooted']);
  assert.deepStrictEqual(types(diff(snap({ uptime: 5000 }), snap({ uptime: 5060 }))), []);
});

test('Wi-Fi coupé, répéteur hors ligne puis revenu', () => {
  assert.deepStrictEqual(types(diff(snap(), snap({ wifi: false }))), ['wifi_changed']);
  const r1 = [{ id: 1, name: 'R', online: true }];
  const r0 = [{ id: 1, name: 'R', online: false }];
  assert.deepStrictEqual(types(diff(snap({ repeaters: r1 }), snap({ repeaters: r0 }))), ['repeater_offline']);
  assert.deepStrictEqual(types(diff(snap({ repeaters: r0 }), snap({ repeaters: r1 }))), ['repeater_online']);
});

test('arrivée et départ d’un appareil, nom du point d’accès', () => {
  const reps = [{ id: 1, name: 'Répéteur Salon', online: true }];
  const r = diff(snap({ repeaters: reps }), snap({ repeaters: reps, clients: [{ mac: 'A', name: 'Tel', ap: 1 }] }));
  assert.deepStrictEqual(types(r), ['client_connected']);
  assert.strictEqual(r.events[1].apName, 'Répéteur Salon');
  assert.deepStrictEqual(types(diff(snap({ clients: [{ mac: 'A', name: 'Tel', ap: 'gateway' }] }), snap())), ['client_disconnected']);
});

test('signal faible : une seule fois, puis de nouveau après remontée de 5 dB', () => {
  const c = (signal) => snap({ clients: [{ mac: 'A', name: 'a', signal, ap: 'gateway' }] });
  let r = diff(c(-70), c(-80));
  assert.deepStrictEqual(types(r), ['weak_signal']);
  r = diff(c(-80), c(-82), r.mem);
  assert.deepStrictEqual(types(r), []);
  r = diff(c(-82), c(-72), r.mem); // -72 < -75+5 : toujours mémorisé
  r = diff(c(-72), c(-79), r.mem);
  assert.deepStrictEqual(types(r), []);
  r = diff(c(-79), c(-68), r.mem); // remonté
  r = diff(c(-68), c(-77), r.mem);
  assert.deepStrictEqual(types(r), ['weak_signal']);
});

test('débit par appareil : événement seulement si l’appareil n’est pas au repos', () => {
  const { diff } = require('../lib/monitor');
  const c = (down) => ({ at: 1, connection: { up: true }, system: {}, wifi: {}, repeaters: [], clients: [{ mac: 'A', name: 'Tel', ap: 'gateway', down, up: 0.1 }] });
  assert.ok(diff(c(2), c(40)).events.some((e) => e.type === 'client_rate' && e.down === 40 && e.previous === 2));
  assert.ok(!diff(c(0.2), c(0.5)).events.some((e) => e.type === 'client_rate'));
});
