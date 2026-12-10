'use strict';

/**
 * Captures d'aperçu du widget (preview-light.png / preview-dark.png) avec la vraie
 * application sur la Freebox simulée. Sert aussi de contrôle : échoue sur une erreur JS
 * ou une clé de traduction affichée telle quelle.
 *
 *   node bench/widget-preview.js [dossier-sortie]
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { startApp, ROOT } = require('./sim');

const WIDGET = path.join(ROOT, 'widgets', 'summary');
const out = path.resolve(process.argv[2] || WIDGET);

const THEMES = {
  light: { bg: '#FFFFFF', text: '#1A1A1A', light: '#7A7A7A', tile: '#F2F2F4' },
  dark: { bg: '#1E1E20', text: '#F2F2F2', light: '#9A9A9A', tile: '#2C2C2F' },
};

(async () => {
  const s = await startApp({ lang: 'fr' });
  const summary = await s.app.widgetSummary();
  const html = fs.readFileSync(path.join(WIDGET, 'public', 'index.html'), 'utf8');
  const fr = require(path.join(ROOT, 'locales', 'fr.json'));
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] } : {});
  const problems = [];
  try {
    for (const [name, c] of Object.entries(THEMES)) {
      const page = await browser.newPage({ viewport: { width: 360, height: 150 }, deviceScaleFactor: 2 });
      page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
      await page.setContent(html.replace('</style>', `
        :root { --homey-background-color: ${c.bg}; --homey-text-color: ${c.text}; --homey-text-color-light: ${c.light};
          --homey-color-mono-050: ${c.tile}; }
        body { background: ${c.bg}; color: ${c.text}; font-family: -apple-system, Segoe UI, Roboto, sans-serif; font-size: 15px; }
        .homey-widget { padding: 16px; box-sizing: border-box; } .homey-text-bold { font-weight: 700; }
        .homey-text-small, .homey-text-small-light { font-size: 13px; } .homey-text-small-light { color: ${c.light}; }
      </style>`));
      await page.evaluate(({ data, dict }) => {
        const get = (k) => k.split('.').reduce((n, p) => (n ? n[p] : undefined), dict);
        window.onHomeyReady({
          api: async () => data, ready() {}, on() {}, __: (k) => get(k) || k,
        });
      }, { data: summary, dict: fr });
      await page.waitForTimeout(100);
      const text = await page.evaluate(() => document.body.innerText);
      if (/\bwidget\.[a-z_]+/.test(text)) problems.push(`${name}: clé non traduite`);
      await page.screenshot({ path: path.join(out, `preview-${name}.png`) });
      await page.close();
    }
  } finally {
    await browser.close();
    await s.stop();
  }
  if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
  console.log(`aperçus : ${out}`);
})().catch((e) => { console.error(e); process.exit(1); });
