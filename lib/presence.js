'use strict';

/**
 * Présence des appareils sur le réseau (Wi-Fi et Ethernet), alimentée par les
 * événements en direct de la box (WebSocket) et, en secours, par chaque relevé.
 * Un appareil qui devient injoignable n'est déclaré « parti » qu'après un délai
 * de grâce (un téléphone en veille disparaît souvent quelques minutes).
 * Fonctions pures : l'état est passé et modifié, les événements sont renvoyés.
 */

const mac = (m) => (typeof m === 'string' ? m.toUpperCase() : null);

/** Informations utiles d'un LanHost (lan/browser ou événement lan_host_*). */
function hostInfo(h) {
  if (!h || typeof h !== 'object') return null;
  const m = mac((h.l2ident && h.l2ident.id) || (typeof h.id === 'string' ? h.id.replace(/^ether-/, '') : null));
  if (!m || !/^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/.test(m)) return null;
  const ip = (Array.isArray(h.l3connectivities) ? h.l3connectivities : []).find((l) => l.af === 'ipv4' && l.reachable !== false && l.active !== false);
  const reachable = typeof h.reachable === 'boolean' ? h.reachable : (typeof h.active === 'boolean' ? h.active : null);
  return {
    mac: m, name: h.primary_name || m, ip: ip ? ip.addr : null, reachable,
  };
}

function reachable(state, info, at) {
  const s = state[info.mac] || (state[info.mac] = { present: false, lostAt: null });
  s.name = info.name;
  if (info.ip) s.ip = info.ip;
  s.lostAt = null;
  if (s.present) return [];
  s.present = true;
  return [{ type: 'host_present', mac: info.mac, name: s.name, ip: s.ip || null, at }];
}

function unreachable(state, info, at) {
  const s = state[info.mac];
  if (!s || !s.present) {
    if (!s) state[info.mac] = { present: false, lostAt: null, name: info.name, ip: info.ip || null };
    return [];
  }
  if (s.lostAt == null) s.lostAt = at;
  return [];
}

/** Déclare partis les appareils injoignables depuis plus que le délai de grâce. */
function tick(state, now, graceMs) {
  const out = [];
  Object.entries(state).forEach(([m, s]) => {
    if (s.present && s.lostAt != null && now - s.lostAt >= graceMs) {
      s.present = false;
      s.lostAt = null;
      out.push({ type: 'host_away', mac: m, name: s.name || m, ip: s.ip || null, at: now });
    }
  });
  return out;
}

/**
 * Relevé complet (lan/browser) : au premier passage, mémorise sans déclencher ;
 * ensuite, rattrape ce que les événements en direct auraient manqué.
 */
function fromHosts(state, hosts, at, first) {
  const out = [];
  (Array.isArray(hosts) ? hosts : []).forEach((h) => {
    const info = hostInfo(h);
    if (!info || info.reachable == null) return;
    if (first) {
      state[info.mac] = {
        present: info.reachable, lostAt: null, name: info.name, ip: info.ip,
      };
      return;
    }
    out.push(...(info.reachable ? reachable(state, info, at) : unreachable(state, info, at)));
  });
  return out;
}

/** Notification WebSocket Freebox OS → événements de présence. */
function fromNotification(state, msg, at) {
  if (!msg || msg.action !== 'notification' || msg.source !== 'lan_host') return [];
  const info = hostInfo(msg.result);
  if (!info) return [];
  if (msg.event === 'l3addr_reachable') return reachable(state, info, at);
  if (msg.event === 'l3addr_unreachable') return unreachable(state, info, at);
  return [];
}

const EVENTS = ['lan_host_l3addr_reachable', 'lan_host_l3addr_unreachable'];

module.exports = {
  hostInfo, reachable, unreachable, tick, fromHosts, fromNotification, EVENTS,
};
