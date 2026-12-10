'use strict';

/**
 * Diagnostic du réseau à partir d'un instantané (lib/normalize.js).
 * Chaque constat : { code, level: 'alert' | 'warn' | 'info', params, fix? }.
 * Le texte est dans les traductions (diag.<code>), avec les paramètres __nom__.
 * `fix` décrit une correction que l'application sait appliquer (voir app.applyFix).
 */

const LEVELS = { alert: 0, warn: 1, info: 2 };
const CHANNELS_24 = [1, 6, 11];

const DEFAULTS = {
  weakSignal: -75, // dBm : en dessous, un appareil capte mal
  tempAlert: 85, // °C : température interne la plus haute
  repeaterLink: -72, // dBm : lien Wi-Fi répéteur ↔ box
  uptimeDays: 90,
};

/** Poids d'un réseau voisin selon sa puissance : -65 dBm et plus fort → 1, -95 dBm → 0,1. */
function weight(signal) {
  if (typeof signal !== 'number') return 0.5;
  return Math.min(1, Math.max(0.1, (signal + 95) / 30));
}

/** Encombrement d'un canal 2,4 GHz : voisins dont le canal chevauche (écart < 5). */
function load24(channel, neighbors) {
  return neighbors
    .filter((n) => n.band === '2.4' && Math.abs(n.channel - channel) < 5)
    .reduce((s, n) => s + weight(n.signal), 0);
}

/** Meilleur canal 2,4 GHz parmi 1, 6, 11 et l'écart avec le canal actuel. */
function best24(current, neighbors) {
  const scores = CHANNELS_24.map((c) => ({ channel: c, load: load24(c, neighbors) }));
  scores.sort((a, b) => a.load - b.load || a.channel - b.channel);
  return { best: scores[0].channel, bestLoad: scores[0].load, currentLoad: load24(current, neighbors), scores };
}

function analyze(snap, options = {}) {
  const o = { ...DEFAULTS, ...options };
  const out = [];
  const add = (code, level, params = {}, fix) => out.push({
    code, level, params, ...(fix ? { fix } : {}),
  });

  if (!snap) return out;
  const c = snap.connection || {};
  const s = snap.system || {};

  if (c.state && c.state !== 'up' && c.state !== 'unknown') add('internet_down', 'alert', { state: c.state });
  if (typeof s.tempMax === 'number' && s.tempMax >= o.tempAlert) add('temp_high', 'warn', { temp: Math.round(s.tempMax), max: o.tempAlert });
  if (typeof s.uptimeSec === 'number' && s.uptimeSec > o.uptimeDays * 86400) {
    add('uptime_long', 'info', { days: Math.floor(s.uptimeSec / 86400) });
  }

  if (snap.wifi && snap.wifi.enabled === false) {
    add('wifi_off', 'info', {});
  } else {
    (snap.aps || []).forEach((ap) => {
      if (ap.state && ap.state !== 'active') add('ap_inactive', 'warn', { name: ap.name, band: ap.band || '?', state: ap.state });
      const nb = (snap.neighbors && snap.neighbors[ap.id]) || [];
      if (ap.band === '2.4' && ap.channel && nb.length) {
        const r = best24(ap.channel, nb);
        if (r.best !== ap.channel && r.currentLoad - r.bestLoad >= 1.5) {
          add('channel_24', 'warn', {
            name: ap.name, current: ap.channel, best: r.best, count: nb.filter((n) => n.band === '2.4').length,
          }, { type: 'channel', ap: ap.id, channel: r.best });
        }
        const strong = nb.filter((n) => n.band === '2.4' && (n.signal == null || n.signal > -80)).length;
        if (ap.width && ap.width > 20 && strong >= 5) add('width_24', 'info', { name: ap.name, width: ap.width, count: strong });
      }
      if (ap.band === '5' && ap.channel && nb.length) {
        const same = nb.filter((n) => n.band === '5' && n.channel === ap.channel && (n.signal == null || n.signal > -70)).length;
        if (same >= 3) add('channel_5_busy', 'info', { name: ap.name, channel: ap.channel, count: same });
      }
    });
  }

  const clients = snap.clients || [];
  const weak = clients.filter((x) => typeof x.signal === 'number' && x.signal <= o.weakSignal);
  if (weak.length) {
    add('weak_clients', 'warn', {
      count: weak.length,
      names: weak.slice(0, 5).map((x) => `${x.name} (${x.signal} dBm)`).join(', '),
      threshold: o.weakSignal,
    });
  }
  const withBand = clients.filter((x) => x.band);
  const on24 = withBand.filter((x) => x.band === '2.4').length;
  const has5 = (snap.aps || []).some((a) => a.band === '5' && a.state !== 'stopped');
  if (has5 && withBand.length >= 5 && on24 / withBand.length > 0.7) {
    add('band_24_heavy', 'info', { pct: Math.round((on24 / withBand.length) * 100), count: on24 });
  }

  (snap.repeaters || []).forEach((r) => {
    if (r.online === false) {
      add('repeater_offline', 'alert', { name: r.name, status: r.status || '?' }, { type: 'reboot_repeater', id: r.id });
    } else if (r.link && r.link.type === 'wifi' && typeof r.link.signal === 'number' && r.link.signal <= o.repeaterLink) {
      add('repeater_link', 'warn', { name: r.name, signal: r.link.signal });
    }
  });

  out.sort((a, b) => LEVELS[a.level] - LEVELS[b.level]);
  return out;
}

module.exports = {
  analyze, best24, load24, weight, DEFAULTS, CHANNELS_24,
};
