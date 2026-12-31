'use strict';

/**
 * Historique des coupures, tenu par l'application (la Freebox n'en garde pas).
 * Fonctions pures : la liste est passée et renvoyée, la plus récente en premier.
 *   { kind: 'internet', start, end|null, minutes|null }  coupure d'Internet
 *   { kind: 'reboot', start }                             redémarrage de la box
 */

const MAX = 50;
const DAY = 86400000;

function record(list, ev, at = Date.now()) {
  if (!['internet_lost', 'internet_restored', 'rebooted'].includes(ev.type)) return Array.isArray(list) ? list : [];
  const out = (Array.isArray(list) ? list : []).map((o) => ({ ...o }));
  if (ev.type === 'internet_lost') {
    out.unshift({ kind: 'internet', start: at, end: null, minutes: null, state: ev.state || null });
  } else if (ev.type === 'internet_restored') {
    const open = out.find((o) => o.kind === 'internet' && o.end == null);
    if (open) {
      open.end = at;
      open.minutes = Math.max(0, Math.round((at - open.start) / 60000));
    } else {
      // coupure commencée avant le démarrage de l'app : on la date grâce à sa durée
      out.unshift({ kind: 'internet', start: at - (ev.minutes || 0) * 60000, end: at, minutes: ev.minutes || 0, state: null });
    }
  } else if (ev.type === 'rebooted') {
    out.unshift({ kind: 'reboot', start: typeof ev.uptime === 'number' ? at - ev.uptime * 1000 : at });
  }
  out.sort((a, b) => b.start - a.start);
  return out.slice(0, MAX);
}

/** Nombre de coupures et durée cumulée (minutes) sur les N derniers jours. */
function stats(list, days, now = Date.now()) {
  const from = now - days * DAY;
  const cuts = (Array.isArray(list) ? list : []).filter((o) => o.kind === 'internet' && (o.end == null || o.end >= from));
  const minutes = cuts.reduce((sum, o) => {
    const s = Math.max(o.start, from);
    const e = o.end == null ? now : o.end;
    return sum + Math.max(0, Math.round((e - s) / 60000));
  }, 0);
  return { count: cuts.length, minutes, reboots: (list || []).filter((o) => o.kind === 'reboot' && o.start >= from).length };
}

module.exports = { record, stats, MAX };
