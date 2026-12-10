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
    assert.strictEqual(e.probes.guestKeys.result[0].params.key, '***');
    assert.ok(!JSON.stringify(e).includes('motdepasse-invite'));
    assert.strictEqual(e.probes.profiles.result[0].name, 'Enfants');
    assert.strictEqual(e.probes.networkControl.result[0].current_mode, 'allowed');
    assert.strictEqual(e.probes.parentalFilters.error, 'invalid_request');
    assert.strictEqual(e.probes.parentalFilters.status, 404);
  } finally {
    await s.stop();
  }
});

test('débits par appareil : affichés et carte au franchissement du seuil', async () => {
  const s = await startApp();
  try {
    const { app, box, homey } = s;
    const tel = app.snap.clients.find((c) => c.mac === 'AA:00:00:00:00:01');
    assert.strictEqual(tel.down, 12);
    assert.strictEqual(tel.up, 2);
    box.phoneRate = 6250000; // 50 Mbit/s
    homey._triggers.length = 0;
    await app.poll();
    const ev = homey._triggers.find((x) => x[0] === 'client_rate_above' && x[1].mac === 'AA:00:00:00:00:01');
    assert.ok(ev);
    assert.strictEqual(ev[1].rate, 50);
    const card = homey._cards.client_rate_above;
    assert.strictEqual(await card.run({ rate: 30 }, ev[2]), true);
    assert.strictEqual(await card.run({ rate: 60 }, ev[2]), false);
    assert.strictEqual(await card.run({ rate: 10 }, ev[2]), false); // déjà au-dessus avant
  } finally {
    await s.stop();
  }
});

test('historique des coupures : relevé, gardé, compté sur 30 jours', async () => {
  const s = await startApp();
  try {
    const { app, box, homey, devices } = s;
    box.up = false;
    await app.poll();
    let st = await app.apiStatus();
    assert.strictEqual(st.outages.last[0].kind, 'internet');
    assert.strictEqual(st.outages.last[0].end, null);
    box.up = true;
    await app.poll();
    st = await app.apiStatus();
    assert.ok(st.outages.last[0].end);
    assert.strictEqual(st.outages.d30.count, 1);
    assert.strictEqual(homey.settings.get('outages').length, 1);
    assert.strictEqual(devices[0].getCapabilityValue('freeboxplan_outages_30d'), 1);
    await app.poll(); // pas de nouvel événement : rien n'est réécrit
    assert.strictEqual(homey.settings.get('outages').length, 1);
  } finally {
    await s.stop();
  }
});

test('accès invité : création, liste, carte Flow, suppression', async () => {
  const s = await startApp();
  try {
    const { app, box, homey } = s;
    assert.strictEqual(app.guests.length, 1);
    const g = await app.apiAction({ action: 'guest_create', description: 'Anniversaire', hours: 4, access: 'net_only' });
    assert.strictEqual(g.ssid, 'Freebox-BENCH');
    assert.match(g.password, /^[a-zA-Z2-9]{12}$/);
    const k = box.guestKeys.find((x) => x.params.description === 'Anniversaire');
    assert.deepStrictEqual({ d: k.params.duration, a: k.params.access_type, key: k.params.key }, { d: 14400, a: 'net_only', key: g.password });
    const st = await app.apiStatus();
    assert.strictEqual(st.guests.length, 2);
    await assert.rejects(app.apiAction({ action: 'guest_create', hours: 0 }), /Valeur invalide/);
    const tokens = await homey._cards.guest_create.run({ description: 'Voisins', hours: 2, access: 'full' });
    assert.strictEqual(tokens.hours, 2);
    assert.strictEqual(box.guestKeys.find((x) => x.params.description === 'Voisins').params.access_type, 'full');
    await app.apiAction({ action: 'guest_delete', id: k.id });
    assert.ok(!box.guestKeys.some((x) => x.id === k.id));
    await homey._cards.guest_delete_all.run({});
    assert.strictEqual(box.guestKeys.length, 0);
    const e = await app.apiExport();
    assert.ok(!JSON.stringify(e).includes(g.password));
  } finally {
    await s.stop();
  }
});

test('accès invité : refusé sans le droit « Modification des réglages »', async () => {
  const s = await startApp({ box: { settingsRight: false } });
  try {
    await assert.rejects(s.app.apiAction({ action: 'guest_create', hours: 1 }), /Modification des réglages|droit/i);
  } finally {
    await s.stop();
  }
});

test('présence en direct : abonnement, arrivée, départ après le délai, reconnexion', async () => {
  const s = await startApp();
  try {
    const { app, box, homey } = s;
    await new Promise((r) => setImmediate(r));
    assert.deepStrictEqual(box.wsSent[0], { action: 'register', events: ['lan_host_l3addr_reachable', 'lan_host_l3addr_unreachable'] });
    assert.strictEqual((await app.apiStatus()).live, true);
    const tel = (await homey._cards.host_arrived.auto('iphone'))[0];
    homey._triggers.length = 0;
    box.notify('l3addr_reachable', 'BB:00:00:00:00:09', 'Console', '192.168.1.77');
    await new Promise((r) => setImmediate(r));
    const ev = homey._triggers.find((t) => t[0] === 'host_arrived');
    assert.deepStrictEqual(ev[1], { name: 'Console', mac: 'BB:00:00:00:00:09', ip: '192.168.1.77' });
    box.notify('l3addr_unreachable', 'AA:00:00:00:00:01', 'iPhone de Christophe');
    await app.presenceTick(Date.now() + 60000);
    assert.ok(!homey._triggers.some((t) => t[0] === 'host_left'));
    assert.strictEqual(await homey._cards.host_is_present.run({ client: tel }), true);
    await app.presenceTick(Date.now() + 6 * 60000);
    const left = homey._triggers.find((t) => t[0] === 'host_left');
    assert.strictEqual(left[1].mac, 'AA:00:00:00:00:01');
    assert.strictEqual(await homey._cards.host_left.run({ client: tel }, left[2]), true);
    assert.strictEqual(await homey._cards.host_is_present.run({ client: tel }), false);
    // coupure du flux : reconnexion automatique
    const first = box.ws;
    first.emit('close', 'socket_closed');
    assert.strictEqual((await app.apiStatus()).live, false);
    app.wsDelay = 10;
    if (app.wsRetry) { clearTimeout(app.wsRetry); app.wsRetry = null; }
    app.retryEvents();
    await new Promise((r) => setTimeout(r, 50));
    assert.notStrictEqual(box.ws, first);
    assert.strictEqual(app.wsLive, true);
  } finally {
    await s.stop();
  }
});

test('filtrage MAC (lecture seule) et résumé du widget', async () => {
  const s = await startApp();
  try {
    const { app } = s;
    assert.deepStrictEqual(app.snap.wifi.macFilter, {
      state: 'blacklist', entries: [{ mac: 'CC:00:00:00:00:01', name: 'tablette-old', comment: 'Ancienne tablette', type: 'blacklist' }],
    });
    const w = app.widgetSummary();
    assert.strictEqual(w.paired, true);
    assert.strictEqual(w.reachable, true);
    assert.strictEqual(w.clients, 9);
    assert.deepStrictEqual([w.repeatersOnline, w.repeatersTotal], [1, 2]);
    assert.strictEqual(w.finding.level, 'alert');
    const api = require('../widgets/summary/api');
    assert.strictEqual((await api.getSummary({ homey: s.homey })).clients, 9);
  } finally {
    await s.stop();
  }
});

test('contrôle parental : pause, reprise, garde-fous', async () => {
  const s = await startApp();
  try {
    const { app, box, homey } = s;
    const [p] = app.snap.profiles;
    assert.strictEqual(p.name, 'Enfants');
    assert.strictEqual(p.mode, 'allowed');
    assert.deepStrictEqual(p.devices, ['Galaxy-Tab']);
    const auto = await homey._cards.profile_pause.auto('enf');
    assert.deepStrictEqual(auto.map((x) => x.id), [1]);

    const t0 = Math.floor(Date.now() / 1000);
    await homey._cards.profile_pause.run({ profile: { id: 1 }, minutes: 30 });
    const c = box.controls[0];
    assert.strictEqual(c.override, true);
    assert.strictEqual(c.override_mode, 'denied');
    assert.ok(c.override_until >= t0 + 1800 && c.override_until <= t0 + 1805);
    assert.deepStrictEqual(box.lastControlPut.macs, ['AA:00:00:00:00:09']);
    assert.ok(!('hosts' in box.lastControlPut));
    await app.poll();
    assert.strictEqual(await homey._cards.profile_paused.run({ profile: { id: 1 } }), true);

    await app.apiAction({ action: 'profile_resume', id: 1 });
    assert.strictEqual(c.override, false);
    await app.poll();
    assert.strictEqual(await homey._cards.profile_paused.run({ profile: { id: 1 } }), false);

    await app.apiAction({ action: 'profile_pause', id: 1, minutes: 0 });
    assert.strictEqual(c.override_until, 0);

    // Homey lui-même dans le profil : refus
    app.ownMacs = () => new Set(['AA:00:00:00:00:09']);
    await assert.rejects(app.profilePause(1, 10), (e) => e.code === 'profile_has_homey');
    await assert.rejects(app.profilePause(99, 10), (e) => e.code === 'invalid_value');
  } finally {
    await s.stop();
  }
});

test('contrôle parental sans le droit « Profils »', async () => {
  const s = await startApp({ box: { profileRight: false } });
  try {
    await assert.rejects(s.app.profilePause(1, 10), (e) => e.code === 'permission_profile');
    assert.strictEqual(s.box.controls[0].override, false);
  } finally {
    await s.stop();
  }
});
