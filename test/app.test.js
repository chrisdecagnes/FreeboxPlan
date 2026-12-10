'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { startApp } = require('../bench/sim');

const fired = (homey) => homey._triggers.map((t) => t[0]);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('association : demande, attente de l’écran, puis relevé', async () => {
  const s = await startApp({ paired: false, box: { grantAfter: 1 } });
  try {
    const st0 = await s.app.apiStatus();
    assert.strictEqual(st0.paired, false);
    await assert.rejects(s.app.reboot(), /pas encore associée/);
    const p = await s.app.pairStart('mafreebox.freebox.fr');
    assert.strictEqual(p.state, 'pending');
    await wait(4500); // 2 lectures toutes les 2 s
    assert.strictEqual(s.app.pairStatus().state, 'granted');
    assert.strictEqual(s.homey.settings.get('freebox').paired, true);
    await wait(1300);
    const st = await s.app.apiStatus();
    assert.strictEqual(st.paired, true);
    assert.ok(st.snapshot);
    assert.strictEqual(st.snapshot.system.model, 'Freebox Pop');
  } finally {
    await s.stop();
  }
});

test('état, appareils, jetons et diagnostic', async () => {
  const s = await startApp();
  try {
    const st = await s.app.apiStatus();
    assert.strictEqual(st.snapshot.clients.length, 9);
    assert.deepStrictEqual(st.findings.map((f) => f.code), ['repeater_offline', 'channel_24', 'weak_clients']);
    assert.ok(st.findings[1].text.includes('le canal 1 est plus libre'));
    const [server, salon, garage] = s.devices;
    assert.strictEqual(server.getCapabilityValue('freeboxplan_internet'), true);
    assert.strictEqual(server.getCapabilityValue('freeboxplan_clients'), 9);
    assert.strictEqual(salon.getCapabilityValue('freeboxplan_clients'), 2);
    assert.strictEqual(garage.getCapabilityValue('freeboxplan_online'), false);
    assert.strictEqual(s.homey._tokens.rate_down, 23);
    assert.strictEqual(server.getCapabilityValue('freeboxplan_line_state'), 'Active');
    assert.strictEqual(server.getCapabilityValue('freeboxplan_media'), 'FTTH');
    assert.strictEqual(server.getCapabilityValue('freeboxplan_max_down'), 5000);
    assert.strictEqual(server.getCapabilityValue('freeboxplan_max_up'), 700);
    assert.strictEqual(server.getCapabilityValue('freeboxplan_firmware'), '4.9.6');
    assert.deepStrictEqual(server.getSettings(), { model: 'Freebox Pop', board: 'fbxgw8r', firmware: '4.9.6', media: 'FTTH' });
  } finally {
    await s.stop();
  }
});

test('déclencheurs : coupure, répéteur, appareils, signal, nouveau problème', async () => {
  const s = await startApp();
  try {
    const { box, app, homey } = s;
    box.up = false;
    await app.poll();
    assert.ok(fired(homey).includes('internet_lost'));
    assert.ok(fired(homey).includes('diag_new'));
    box.up = true;
    box.rep2Online = true;
    box.hosts.push(['AA:00:00:00:00:10', 'Montre', '192.168.1.50', 'gateway', '2d4g', -90]);
    box.hosts = box.hosts.filter((h) => h[1] !== 'MacBook-Pro');
    homey._triggers.length = 0;
    await app.poll();
    const f = fired(homey);
    ['internet_restored', 'repeater_online', 'client_connected', 'client_disconnected', 'weak_signal'].forEach((t) => assert.ok(f.includes(t), t));
    const ro = homey._triggers.find((t) => t[0] === 'repeater_online');
    assert.strictEqual(ro[3], 'Répéteur Garage');
    const cc = homey._triggers.find((t) => t[0] === 'client_connected');
    assert.deepStrictEqual(cc[1], { name: 'Montre', mac: 'AA:00:00:00:00:10', ip: '192.168.1.50', band: '2.4 GHz', access_point: 'Freebox Server' });
  } finally {
    await s.stop();
  }
});

test('appareil choisi : la carte ne se déclenche que pour lui', async () => {
  const s = await startApp();
  try {
    const card = s.homey._cards.device_connected;
    const choices = await card.auto('montre');
    assert.deepStrictEqual(choices, []);
    const tel = (await card.auto('iphone'))[0];
    assert.strictEqual(tel.mac, 'AA:00:00:00:00:01');
    assert.strictEqual(await card.run({ client: tel }, { mac: 'AA:00:00:00:00:01' }), true);
    assert.strictEqual(await card.run({ client: tel }, { mac: 'AA:00:00:00:00:02' }), false);
    assert.strictEqual(await s.homey._cards.client_is_connected.run({ client: tel }), true);
  } finally {
    await s.stop();
  }
});

test('température : déclenche au franchissement du seuil seulement', async () => {
  const s = await startApp();
  try {
    const card = s.homey._cards.temperature_above;
    assert.strictEqual(await card.run({ temperature: 70 }, { temp: 72, previous: 68 }), true);
    assert.strictEqual(await card.run({ temperature: 70 }, { temp: 73, previous: 72 }), false);
  } finally {
    await s.stop();
  }
});

test('actions : Wi-Fi, correction de canal, redémarrages, tuile', async () => {
  const s = await startApp();
  try {
    const { app, box } = s;
    await app.apiAction({ action: 'wifi', on: false });
    assert.strictEqual(box.wifi, false);
    assert.strictEqual(s.devices[0]._listeners.freeboxplan_wifi, undefined); // tuile en lecture seule
    await app.apiAction({ action: 'wifi', on: true });
    assert.strictEqual(box.wifi, true);
    assert.strictEqual(await app.optimizeChannel(), true);
    assert.strictEqual(box.channel24, 1);
    await app.channelAuto();
    assert.strictEqual(box.channel24, 0);
    await s.devices[2]._set('button.reboot', true);
    assert.strictEqual(box.rep2Online, true);
    await app.apiAction({ action: 'reboot' });
    assert.strictEqual(box.uptime, 30);
  } finally {
    await s.stop();
  }
});

test('droit manquant : message qui explique quoi cocher', async () => {
  const s = await startApp({ box: { settingsRight: false } });
  try {
    await assert.rejects(s.app.reboot(), /Modification des réglages de la Freebox/);
    const st = await s.app.apiStatus();
    assert.strictEqual(st.permissions.settings, false);
  } finally {
    await s.stop();
  }
});

test('box injoignable : appareils indisponibles, erreur affichée', async () => {
  const s = await startApp();
  try {
    s.app.client.transport = async () => { const e = new Error('ECONNREFUSED'); e.code = 'unreachable'; throw e; };
    await assert.rejects(s.app.poll());
    assert.strictEqual(s.devices[0].getAvailable(), false);
    assert.strictEqual((await s.app.apiStatus()).error.code, 'unreachable');
  } finally {
    await s.stop();
  }
});

test('dissociation : appareils indisponibles « pas associée », sans bandeau d’erreur', async () => {
  const s = await startApp();
  try {
    await s.app.unpair();
    s.devices.forEach((d) => assert.strictEqual(d.getAvailable(), false));
    assert.match(s.devices[0]._unavailable, /pas encore associée/);
    const st = await s.app.apiStatus();
    assert.strictEqual(st.paired, false);
    assert.strictEqual(st.error, null);
  } finally {
    await s.stop();
  }
});

test('réglages : bornes vérifiées', async () => {
  const s = await startApp();
  try {
    const c = await s.app.apiPutConfig({ interval: 120, weakSignal: -70 });
    assert.strictEqual(c.interval, 120);
    await assert.rejects(s.app.apiPutConfig({ interval: 2 }), /Valeur invalide/);
    assert.strictEqual(c.uptimeDays, 90);
    assert.strictEqual((await s.app.apiPutConfig({ uptimeDays: 30 })).uptimeDays, 30);
    await assert.rejects(s.app.apiPutConfig({ uptimeDays: 2 }), /Valeur invalide/);
  } finally {
    await s.stop();
  }
});

test('export : réponses brutes sans jeton', async () => {
  const s = await startApp();
  try {
    const e = await s.app.apiExport();
    assert.ok(e.raw.system);
    assert.ok(!JSON.stringify(e).includes(s.box.appToken));
    assert.strictEqual(e.probes.guestKeys.result[0].key, '***');
    assert.ok(!JSON.stringify(e).includes('motdepasse-invite'));
    assert.strictEqual(e.probes.profiles.result[0].name, 'Enfants');
    assert.strictEqual(e.probes.networkControl.result[0].current_mode, 'allowed');
    assert.strictEqual(e.probes.parentalFilters.error, 'invalid_request');
    assert.strictEqual(e.probes.parentalFilters.status, 404);
  } finally {
    await s.stop();
  }
});
