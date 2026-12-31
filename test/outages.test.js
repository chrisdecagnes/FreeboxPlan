'use strict';

const test = require('node:test');
const assert = require('node:assert');
const O = require('../lib/outages');

const H = 3600000;
const D = 24 * H;

test('coupure : ouverte puis fermée avec sa durée', () => {
  let l = O.record([], { type: 'internet_lost', state: 'down' }, 1000 * H);
  assert.strictEqual(l[0].end, null);
  l = O.record(l, { type: 'internet_restored', minutes: 30 }, 1000 * H + 30 * 60000);
  assert.deepStrictEqual({ end: l[0].end, minutes: l[0].minutes }, { end: 1000 * H + 30 * 60000, minutes: 30 });
});

test('rétablissement sans début connu : daté par sa durée', () => {
  const l = O.record([], { type: 'internet_restored', minutes: 12 }, 1000 * H);
  assert.strictEqual(l[0].start, 1000 * H - 12 * 60000);
});

test('autre événement : même liste, rien à enregistrer', () => {
  const l = [];
  assert.strictEqual(O.record(l, { type: 'temperature' }), l);
});

test('redémarrage daté par la durée de fonctionnement ; liste bornée', () => {
  let l = O.record([], { type: 'rebooted', uptime: 120 }, 1000 * H);
  assert.strictEqual(l[0].start, 1000 * H - 120000);
  for (let i = 0; i < 60; i += 1) l = O.record(l, { type: 'rebooted', uptime: 0 }, 1001 * H + i);
  assert.strictEqual(l.length, O.MAX);
});

test('statistiques sur 7 et 30 jours, coupure en cours comprise', () => {
  const now = 100 * D;
  const l = [
    { kind: 'internet', start: now - 10 * 60000, end: null },
    { kind: 'internet', start: now - 3 * D, end: now - 3 * D + 20 * 60000 },
    { kind: 'internet', start: now - 20 * D, end: now - 20 * D + 60 * 60000 },
    { kind: 'internet', start: now - 40 * D, end: now - 40 * D + 60000 },
    { kind: 'reboot', start: now - 2 * D },
  ];
  assert.deepStrictEqual(O.stats(l, 7, now), { count: 2, minutes: 30, reboots: 1 });
  assert.deepStrictEqual(O.stats(l, 30, now), { count: 3, minutes: 90, reboots: 1 });
});
