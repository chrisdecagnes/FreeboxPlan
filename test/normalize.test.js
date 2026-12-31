'use strict';

const test = require('node:test');
const assert = require('node:assert');
const N = require('../lib/normalize');

test('bandes Wi-Fi', () => {
  assert.strictEqual(N.band('2d4g'), '2.4');
  assert.strictEqual(N.band('5g'), '5');
  assert.strictEqual(N.band('6g'), '6');
  assert.strictEqual(N.band('60g'), '60');
  assert.strictEqual(N.band(null), null);
});

test('système : API récente (sensors[]) et ancienne (temp_cpum)', () => {
  const a = N.system({ firmware_version: '4.9', uptime_val: 100, model_info: { pretty_name: 'Freebox Pop' }, sensors: [{ id: 'cpu', value: 70 }, { id: 'sw', value: 50 }], fans: [{ value: 1500 }] });
  assert.strictEqual(a.model, 'Freebox Pop');
  assert.strictEqual(a.tempMax, 70);
  assert.deepStrictEqual(a.fans, [1500]);
  const b = N.system({ board_name: 'fbxgw-r2', temp_cpum: 64, temp_sw: 48, fan_rpm: 1200 });
  assert.strictEqual(b.tempMax, 64);
  assert.strictEqual(b.model, 'Freebox Revolution');
  assert.strictEqual(b.board, 'fbxgw-r2');
  assert.deepStrictEqual(b.fans, [1200]);
});

test('connexion : octets/s → Mbit/s, bits/s → Mbit/s', () => {
  const c = N.connection({ state: 'up', rate_down: 1250000, rate_up: 125000, bandwidth_down: 8000000000, bandwidth_up: 700000000 });
  assert.strictEqual(c.up, true);
  assert.strictEqual(c.down, 10);
  assert.strictEqual(c.upRate, 1);
  assert.strictEqual(c.maxDown, 8000);
  assert.strictEqual(N.connection({ state: 'down' }).up, false);
});

test('points d’accès : largeur de canal en texte, canal automatique', () => {
  const [ap] = N.accessPoints([{ id: 0, name: '2.4G', config: { band: '2d4g', primary_channel: 0, channel_width: '40' }, status: { state: 'active', primary_channel: 11, channel_width: '20' } }]);
  assert.deepStrictEqual(ap, {
    id: 0, name: '2.4G', band: '2.4', channel: 11, width: 20, auto: true, state: 'active',
  });
});

test('répéteurs : état, lien, toutes les MAC', () => {
  const [r] = N.repeaters([{ id: 3, name: 'Salon', status: 'running', main_mac: 'aa:01', backhaul: [{ type: 'wifi', mac: 'aa:02', signal: -70, band: '5g' }], fronthaul: [{ bssid: 'aa:03' }] }]);
  assert.strictEqual(r.online, true);
  assert.deepStrictEqual(r.link, { type: 'wifi', signal: -70, band: '5' });
  assert.deepStrictEqual(r.macs, ['AA:01', 'AA:02', 'AA:03']);
  assert.strictEqual(N.repeaters([{ id: 1, status: 'disconnected' }])[0].online, false);
  assert.strictEqual(N.repeaters([{ id: 1 }])[0].online, null);
});

test('appareils Wi-Fi : explorateur réseau + stations, sans les filaires ni les répéteurs', () => {
  const reps = N.repeaters([{ id: 1, name: 'R', main_mac: 'RR:00', fronthaul: [{ bssid: 'RR:10' }] }]);
  const hosts = [
    { primary_name: 'Tel', l2ident: { id: 'aa:01' }, access_point: { type: 'gateway', connectivity_type: 'wifi', wifi_information: { band: '5g', signal: -50 } }, l3connectivities: [{ af: 'ipv4', addr: '192.168.1.2' }] },
    { primary_name: 'Prise', l2ident: { id: 'aa:02' }, access_point: { type: 'repeater', mac: 'rr:10', connectivity_type: 'wifi', wifi_information: { band: '2d4g', signal: -80 } } },
    { primary_name: 'PC', l2ident: { id: 'aa:03' }, access_point: { connectivity_type: 'ethernet' } },
    { primary_name: 'Éteint', active: false, l2ident: { id: 'aa:04' }, access_point: { connectivity_type: 'wifi' } },
    { primary_name: 'Répéteur', l2ident: { id: 'rr:00' }, access_point: { connectivity_type: 'wifi' } },
  ];
  const stations = { 0: [{ mac: 'aa:05', signal: -60, host: { primary_name: 'Inconnu' } }, { mac: 'aa:01', signal: -48, conn_duration: 30 }] };
  const c = N.clients(hosts, stations, reps);
  assert.deepStrictEqual(c.map((x) => x.name), ['Inconnu', 'Prise', 'Tel']);
  const tel = c.find((x) => x.name === 'Tel');
  assert.strictEqual(tel.signal, -50); // l'explorateur prime
  assert.strictEqual(tel.ip, '192.168.1.2');
  assert.strictEqual(tel.since, 30);
  assert.strictEqual(c.find((x) => x.name === 'Prise').ap, 1);
});

test('durée lisible', () => {
  assert.strictEqual(N.duration(90061), '1 j 1 h');
  assert.strictEqual(N.duration(3720), '1 h 2 min');
  assert.strictEqual(N.duration(59), '0 min');
  assert.strictEqual(N.duration(null), '—');
});

test('famille du Freebox Server : nom commercial, carte, box_model_name', () => {
  assert.strictEqual(N.family('Freebox Pop'), 'pop');
  assert.strictEqual(N.family(null, 'fbxgw8-r1'), 'pop');
  assert.strictEqual(N.family('fbxgw8r'), 'pop');
  assert.strictEqual(N.family('fbxgw7-r1'), 'delta');
  assert.strictEqual(N.family('fbxgw9-r1'), 'ultra');
  assert.strictEqual(N.family('fbxgw-r2'), 'revolution');
  assert.strictEqual(N.family('Freebox v8 (r1)'), 'pop');
  assert.strictEqual(N.family('inconnu'), null);
  const s = N.system({ board_name: 'fbxgw8r', firmware_version: '4.13.11' });
  assert.strictEqual(s.family, 'pop');
  assert.strictEqual(s.model, 'Freebox Pop');
  assert.strictEqual(s.board, 'fbxgw8r');
  assert.strictEqual(N.system({ model_info: { name: 'fbxgw7-r1', pretty_name: 'Freebox Delta' } }).family, 'delta');
  // Freebox Pop réelle : pretty_name « Freebox v8 (r1) », carte fbxgw8-r1
  const pop = N.system({ board_name: 'fbxgw8r', model_info: { name: 'fbxgw8-r1', pretty_name: 'Freebox v8 (r1)' } });
  assert.strictEqual(pop.family, 'pop');
  assert.strictEqual(pop.model, 'Freebox Pop');
});

test('libellé du média', () => {
  assert.strictEqual(N.mediaLabel('ftth'), 'FTTH');
  assert.strictEqual(N.mediaLabel('xdsl'), 'xDSL');
  assert.strictEqual(N.mediaLabel('backup_4g'), '4G');
  assert.strictEqual(N.mediaLabel(null), null);
});

test('profils : appareils hors ligne repérés', () => {
  const { profiles } = require('../lib/normalize');
  const [p] = profiles([{ id: 1, name: 'test' }], [{
    profile_id: 1, current_mode: 'denied', override: true, override_mode: 'denied', override_until: 10,
    macs: ['06:e2:91:8e:4a:28', '44:1B:F6:0B:64:F0'],
    hosts: [{ primary_name: 'iPhone', active: false }, { primary_name: 'DREO', active: true }],
  }]);
  assert.deepStrictEqual(p.devices, ['iPhone', 'DREO']);
  assert.deepStrictEqual(p.offline, ['iPhone']);
  assert.deepStrictEqual(p.macs, ['06:E2:91:8E:4A:28', '44:1B:F6:0B:64:F0']);
});
