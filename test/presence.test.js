'use strict';

const test = require('node:test');
const assert = require('node:assert');
const P = require('../lib/presence');

const host = (mac, reachable, name = 'Tel') => ({ primary_name: name, l2ident: { id: mac }, l3connectivities: [{ af: 'ipv4', addr: '192.168.1.9' }], reachable });
const note = (event, mac) => ({ action: 'notification', source: 'lan_host', event, result: host(mac, event === 'l3addr_reachable') });

test('premier relevé : mémorise sans déclencher', () => {
  const st = {};
  assert.deepStrictEqual(P.fromHosts(st, [host('aa:bb:cc:dd:ee:01', true), host('AA:BB:CC:DD:EE:02', false)], 0, true), []);
  assert.strictEqual(st['AA:BB:CC:DD:EE:01'].present, true);
  assert.strictEqual(st['AA:BB:CC:DD:EE:02'].present, false);
});

test('arrivée immédiate, départ après le délai de grâce seulement', () => {
  const st = {};
  P.fromHosts(st, [host('AA:BB:CC:DD:EE:01', false)], 0, true);
  const a = P.fromNotification(st, note('l3addr_reachable', 'AA:BB:CC:DD:EE:01'), 1000);
  assert.deepStrictEqual(a.map((e) => [e.type, e.name, e.ip]), [['host_present', 'Tel', '192.168.1.9']]);
  assert.deepStrictEqual(P.fromNotification(st, note('l3addr_reachable', 'AA:BB:CC:DD:EE:01'), 2000), []);
  P.fromNotification(st, note('l3addr_unreachable', 'AA:BB:CC:DD:EE:01'), 10000);
  assert.deepStrictEqual(P.tick(st, 10000 + 4 * 60000, 5 * 60000), []);
  const gone = P.tick(st, 10000 + 5 * 60000, 5 * 60000);
  assert.deepStrictEqual(gone.map((e) => e.type), ['host_away']);
});

test('retour pendant le délai de grâce : ni départ ni nouvelle arrivée', () => {
  const st = {};
  P.fromHosts(st, [host('AA:BB:CC:DD:EE:01', true)], 0, true);
  P.fromNotification(st, note('l3addr_unreachable', 'AA:BB:CC:DD:EE:01'), 1000);
  assert.deepStrictEqual(P.fromNotification(st, note('l3addr_reachable', 'AA:BB:CC:DD:EE:01'), 60000), []);
  assert.deepStrictEqual(P.tick(st, 3600000, 300000), []);
});

test('relevé de secours : rattrape une arrivée manquée', () => {
  const st = {};
  P.fromHosts(st, [host('AA:BB:CC:DD:EE:01', false)], 0, true);
  const ev = P.fromHosts(st, [host('AA:BB:CC:DD:EE:01', true)], 60000, false);
  assert.deepStrictEqual(ev.map((e) => e.type), ['host_present']);
});

test('messages étrangers ignorés', () => {
  assert.deepStrictEqual(P.fromNotification({}, { action: 'register', success: true }, 0), []);
  assert.deepStrictEqual(P.fromNotification({}, { action: 'notification', source: 'vm', event: 'state_changed', result: {} }, 0), []);
  assert.strictEqual(P.hostInfo({ id: 'pas-une-mac' }), null);
});
