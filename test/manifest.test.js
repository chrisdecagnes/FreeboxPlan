'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const app = require('../app.json');
const fr = require('../locales/fr.json');

test('chaque route de app.json a sa fonction dans api.js', () => {
  const api = require('../api.js');
  for (const name of Object.keys(app.api)) assert.strictEqual(typeof api[name], 'function', name);
});

test('icônes et images déclarées présentes, traductions complètes', () => {
  const files = [];
  Object.values(app.capabilities).forEach((c) => c.icon && files.push(c.icon));
  Object.values(app.images).forEach((f) => files.push(f));
  app.drivers.forEach((d) => Object.values(d.images).forEach((f) => files.push(f)));
  files.forEach((f) => assert.ok(fs.existsSync(path.join(ROOT, f)), f));
  const keys = (o, p = '') => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? keys(v, `${p}${k}.`) : [`${p}${k}`])).sort();
  const ref = keys(fr);
  ['en', 'nl', 'de'].forEach((l) => assert.deepStrictEqual(keys(require(`../locales/${l}.json`)), ref, l));
});

test('titres en 4 langues dans le manifeste', () => {
  const langs = ['en', 'fr', 'nl', 'de'];
  const check = (o, where) => {
    if (o && typeof o === 'object' && !Array.isArray(o)) {
      if ('en' in o && 'fr' in o) langs.forEach((l) => assert.ok(o[l], `${where} (${l})`));
      Object.entries(o).forEach(([k, v]) => check(v, `${where}.${k}`));
    } else if (Array.isArray(o)) o.forEach((v, i) => check(v, `${where}[${i}]`));
  };
  check(app, 'app');
});

test('chaque constat du diagnostic a son texte et son conseil', () => {
  const src = fs.readFileSync(path.join(ROOT, 'lib/diagnostic.js'), 'utf8');
  const codes = [...src.matchAll(/add\('([a-z_0-9]+)'/g)].map((m) => m[1]);
  assert.ok(codes.length >= 10);
  codes.forEach((c) => {
    assert.ok(fr.diag[c], `diag.${c}`);
    assert.ok(fr.advice[c], `advice.${c}`);
  });
});

test('chaque carte Flow déclarée est branchée dans app.js', () => {
  const src = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  Object.values(app.flow).flat().forEach((c) => assert.ok(src.includes(`'${c.id}'`), c.id));
});

test('settings.js n’utilise que des clés de traduction existantes', () => {
  const src = fs.readFileSync(path.join(ROOT, 'settings/settings.js'), 'utf8')
    + fs.readFileSync(path.join(ROOT, 'settings/index.html'), 'utf8');
  const get = (key) => key.split('.').reduce((n, p) => (n ? n[p] : undefined), fr);
  const keys = new Set([...src.matchAll(/(?:__\(|data-i18n=)['"]((?:settings|units|link|fix|advice|diag)\.[a-z_0-9.]+)['"]/g)].map((m) => m[1]));
  assert.ok(keys.size > 40);
  keys.forEach((k) => assert.strictEqual(typeof get(k), 'string', k));
});
