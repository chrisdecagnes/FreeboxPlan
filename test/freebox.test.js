'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { FreeboxClient, password } = require('../lib/freebox');
const { fakeFreebox } = require('../bench/fake-freebox');

test('mot de passe de session = HMAC-SHA1(app_token, challenge)', () => {
  // valeur de référence calculée indépendamment (openssl dgst -sha1 -hmac)
  assert.strictEqual(password('key', 'The quick brown fox jumps over the lazy dog'), 'de7c9b85b8b78aa6bc8a7a36f70a90701c9db4d9');
});

test('découverte, autorisation puis session', async () => {
  const box = fakeFreebox({ grantAfter: 1 });
  const c = new FreeboxClient({ transport: box.transport });
  const info = await c.discover();
  assert.strictEqual(info.api_version, '12.1');
  assert.strictEqual(c.base, '/api/v12/');
  const { appToken, trackId } = await c.authorize('Homey');
  assert.strictEqual(appToken, box.appToken);
  assert.strictEqual(await c.authorizeStatus(trackId), 'pending');
  assert.strictEqual(await c.authorizeStatus(trackId), 'granted');
  const perms = await c.login();
  assert.strictEqual(perms.settings, true);
  assert.strictEqual((await c.system()).model_info.pretty_name, 'Freebox v8 (r1)');
});

test('session expirée : reconnexion automatique, une fois', async () => {
  const box = fakeFreebox();
  const c = new FreeboxClient({ appToken: box.appToken, transport: box.transport });
  await c.connection();
  box.session = 'autre'; // la box a oublié la session
  const r = await c.connection();
  assert.strictEqual(r.state, 'up');
  assert.strictEqual(box.calls.filter((x) => x === 'POST login/session/').length, 2);
});

test('jeton refusé : erreur claire', async () => {
  const box = fakeFreebox();
  const c = new FreeboxClient({ appToken: 'mauvais', transport: box.transport });
  await assert.rejects(c.system(), (e) => e.code === 'invalid_token');
});

test('sans droit « Modification des réglages » : actions refusées avant l’appel', async () => {
  const box = fakeFreebox({ settingsRight: false });
  const c = new FreeboxClient({ appToken: box.appToken, transport: box.transport });
  await c.system();
  await assert.rejects(c.reboot(), (e) => e.code === 'permission_settings');
  assert.ok(!box.calls.includes('POST system/reboot/'));
});

test('actions : redémarrage, Wi-Fi, canal, répéteur', async () => {
  const box = fakeFreebox();
  const c = new FreeboxClient({ appToken: box.appToken, transport: box.transport });
  await c.login();
  await c.setWifi(false);
  assert.strictEqual(box.wifi, false);
  await c.setChannel(0, 11);
  assert.strictEqual(box.channel24, 11);
  await c.rebootRepeater(2);
  assert.strictEqual(box.rep2Online, true);
  await c.reboot();
  assert.strictEqual(box.uptime, 30);
});

test('adresse sans Freebox', async () => {
  const c = new FreeboxClient({ host: '10.0.0.1', transport: async () => ({ status: 404, json: null }) });
  await assert.rejects(c.discover(), (e) => e.code === 'not_freebox');
});

test('droit coché après coup dans Freebox OS : pris en compte sans réassocier', async () => {
  const box = fakeFreebox({ settingsRight: false });
  const c = new FreeboxClient({ appToken: box.appToken, transport: box.transport });
  await c.system();
  box.settingsRight = true; // l'utilisateur coche le droit
  await c.reboot();
  assert.strictEqual(box.uptime, 30);
});

test('redact : masque les secrets à toute profondeur', () => {
  const { redact } = require('../lib/freebox');
  const r = redact({ a: [{ key: 'x', name: 'n' }], b: { password: 'p', token: '' }, c: 3 });
  assert.deepStrictEqual(r, { a: [{ key: '***', name: 'n' }], b: { password: '***', token: '' }, c: 3 });
});
