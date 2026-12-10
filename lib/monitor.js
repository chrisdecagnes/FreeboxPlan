'use strict';

/**
 * Compare deux instantanés et en déduit les événements (déclencheurs de Flow).
 * Fonction pure : la mémoire (signaux faibles déjà signalés, heure de coupure)
 * est passée et renvoyée.
 */

const HYSTERESIS = 5; // dB : un signal faible n'est re-signalé qu'après être remonté de 5 dB

function diff(prev, next, mem = {}, options = {}) {
  const weakSignal = options.weakSignal == null ? -75 : options.weakSignal;
  const events = [];
  const m = { weak: { ...(mem.weak || {}) }, downSince: mem.downSince || null };
  if (!next) return { events, mem: m };

  // ---- Internet
  const upNow = next.connection && next.connection.up;
  if (prev) {
    const upBefore = prev.connection && prev.connection.up;
    if (upBefore && !upNow) {
      m.downSince = next.at;
      events.push({ type: 'internet_lost', state: next.connection.state });
    } else if (!upBefore && upNow && prev.connection.state !== 'unknown') {
      const since = m.downSince || prev.at;
      events.push({ type: 'internet_restored', minutes: Math.max(0, Math.round((next.at - since) / 60000)) });
      m.downSince = null;
    }
  }

  // ---- Redémarrage de la box : le temps de fonctionnement a diminué
  const u0 = prev && prev.system && prev.system.uptimeSec;
  const u1 = next.system && next.system.uptimeSec;
  if (typeof u0 === 'number' && typeof u1 === 'number' && u1 + 60 < u0) events.push({ type: 'rebooted', uptime: u1 });

  // ---- Température
  const t0 = prev && prev.system && prev.system.tempMax;
  const t1 = next.system && next.system.tempMax;
  if (typeof t1 === 'number') events.push({ type: 'temperature', temp: t1, previous: typeof t0 === 'number' ? t0 : null });

  // ---- Wi-Fi activé / coupé
  if (prev && prev.wifi && next.wifi && typeof prev.wifi.enabled === 'boolean' && typeof next.wifi.enabled === 'boolean'
    && prev.wifi.enabled !== next.wifi.enabled) {
    events.push({ type: 'wifi_changed', enabled: next.wifi.enabled });
  }

  // ---- Répéteurs
  if (prev) {
    const before = new Map((prev.repeaters || []).map((r) => [String(r.id), r]));
    (next.repeaters || []).forEach((r) => {
      const b = before.get(String(r.id));
      if (!b || typeof r.online !== 'boolean' || typeof b.online !== 'boolean' || b.online === r.online) return;
      events.push({ type: r.online ? 'repeater_online' : 'repeater_offline', id: r.id, name: r.name });
    });
  }

  // ---- Appareils Wi-Fi
  const apName = (id) => {
    if (id === 'gateway') return 'Freebox Server';
    const r = (next.repeaters || []).find((x) => String(x.id) === String(id));
    return r ? r.name : String(id);
  };
  if (prev) {
    const before = new Map((prev.clients || []).map((c) => [c.mac, c]));
    const now = new Map((next.clients || []).map((c) => [c.mac, c]));
    now.forEach((c, k) => {
      if (!before.has(k)) events.push({ type: 'client_connected', ...c, apName: apName(c.ap) });
    });
    before.forEach((c, k) => {
      if (!now.has(k)) {
        delete m.weak[k];
        events.push({ type: 'client_disconnected', ...c, apName: apName(c.ap) });
      }
    });
  }
  // ---- Débit par appareil : la carte Flow ne part qu'au franchissement du seuil choisi
  if (prev) {
    const before = new Map((prev.clients || []).map((c) => [c.mac, c]));
    (next.clients || []).forEach((c) => {
      const b = before.get(c.mac);
      if (typeof c.down !== 'number' || !b || typeof b.down !== 'number') return;
      if (Math.max(c.down, b.down) < 1) return; // appareil au repos : rien à signaler
      events.push({ type: 'client_rate', ...c, previous: b.down, apName: apName(c.ap) });
    });
  }
  (next.clients || []).forEach((c) => {
    if (typeof c.signal !== 'number') return;
    if (c.signal <= weakSignal && !m.weak[c.mac]) {
      m.weak[c.mac] = true;
      // au premier relevé (démarrage de l'app), on mémorise sans déclencher
      if (prev) events.push({ type: 'weak_signal', ...c, apName: apName(c.ap) });
    } else if (c.signal >= weakSignal + HYSTERESIS) {
      delete m.weak[c.mac];
    }
  });

  return { events, mem: m };
}

module.exports = { diff, HYSTERESIS };
