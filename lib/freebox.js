'use strict';

/**
 * Client de l'API Freebox OS (Freebox Server), sur le réseau local.
 *
 * - Découverte : GET /api_version (version d'API et chemin de base).
 * - Autorisation (une seule fois) : POST login/authorize → app_token + track_id,
 *   puis l'utilisateur valide sur l'écran du Freebox Server.
 * - Session : challenge (GET login/) → mot de passe = HMAC-SHA1(app_token, challenge)
 *   → POST login/session → session_token, envoyé dans l'en-tête X-Fbx-App-Auth.
 *
 * Le transport est injectable (tests, banc d'essai) : transport(method, url, body, headers)
 * → Promise<{ status, json }>.
 */
const http = require('http');
const crypto = require('crypto');
const WS = require('./ws');

const APP_ID = 'fr.cpistre.freeboxplan';
const DEFAULT_HOST = 'mafreebox.freebox.fr';
const TIMEOUT = 10000;

class FreeboxError extends Error {
  constructor(code, message, status) {
    super(message || code);
    this.code = code;
    this.status = status;
  }
}

/** Transport HTTP local (pas de HTTPS : la Freebox signe avec sa propre autorité). */
function httpTransport(method, url, body, headers) {
  return new Promise((resolve, reject) => {
    const data = body == null ? null : Buffer.from(JSON.stringify(body));
    const req = http.request(url, {
      method,
      timeout: TIMEOUT,
      headers: {
        Accept: 'application/json',
        ...(data ? { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': data.length } : {}),
        ...headers,
      },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (e) { json = null; }
        resolve({ status: res.statusCode, json });
      });
    });
    req.on('timeout', () => req.destroy(new FreeboxError('timeout', 'Freebox injoignable (délai dépassé)')));
    req.on('error', (e) => reject(e instanceof FreeboxError ? e : new FreeboxError('unreachable', e.message)));
    if (data) req.write(data);
    req.end();
  });
}

/** Noms de champs secrets, masqués dans tout export (mot de passe invité, clés Wi-Fi, jetons). */
const SECRET = /^(key|password|passphrase|wpa_key|wep_key|psk|secret|token|app_token|session_token)$/i;

function redact(v) {
  if (Array.isArray(v)) return v.map(redact);
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v)) o[k] = SECRET.test(k) && x != null && x !== '' ? '***' : redact(x);
    return o;
  }
  return v;
}

function password(appToken, challenge) {
  return crypto.createHmac('sha1', appToken).update(challenge).digest('hex');
}

class FreeboxClient {

  /**
   * @param {object} o
   * @param {string} [o.host]      adresse de la Freebox (nom ou IP)
   * @param {string} [o.appToken]  jeton obtenu à l'autorisation
   * @param {string} [o.version]   version de l'application (envoyée à l'autorisation)
   * @param {Function} [o.transport]
   */
  constructor(o = {}) {
    this.host = (o.host || DEFAULT_HOST).trim();
    this.appToken = o.appToken || null;
    this.version = o.version || '0.0.0';
    this.transport = o.transport || httpTransport;
    this.base = null; // ex. /api/v12/
    this.info = null; // réponse de /api_version
    this.session = null;
    this.permissions = {};
  }

  get paired() {
    return !!this.appToken;
  }

  url(path) {
    return `http://${this.host}${path}`;
  }

  /** GET /api_version : modèle, version d'API, chemin de base. */
  async discover() {
    const r = await this.transport('GET', this.url('/api_version'), null, {});
    if (!r.json || !r.json.api_version) throw new FreeboxError('not_freebox', `Pas de Freebox à l'adresse ${this.host}`);
    this.info = r.json;
    const major = String(r.json.api_version).split('.')[0];
    this.base = `${r.json.api_base_url || '/api/'}v${major}/`;
    return this.info;
  }

  async raw(method, path, body, auth) {
    if (!this.base) await this.discover();
    const headers = auth && this.session ? { 'X-Fbx-App-Auth': this.session } : {};
    const r = await this.transport(method, this.url(this.base + path), body, headers);
    const j = r.json || {};
    if (j.success === false || r.status >= 400) {
      throw new FreeboxError(j.error_code || `http_${r.status}`, j.msg || `Erreur Freebox (${r.status})`, r.status);
    }
    return j.result === undefined ? j : j.result;
  }

  // ------------------------------------------------------------------ autorisation

  /** Demande l'autorisation : l'utilisateur doit valider sur l'écran du Freebox Server. */
  async authorize(deviceName) {
    const res = await this.raw('POST', 'login/authorize/', {
      app_id: APP_ID,
      app_name: 'FreeboxPlan',
      app_version: this.version,
      device_name: deviceName || 'Homey',
    });
    this.appToken = res.app_token;
    this.session = null;
    return { appToken: res.app_token, trackId: res.track_id };
  }

  /** État de la demande : unknown, pending, timeout, granted, denied. */
  async authorizeStatus(trackId) {
    const res = await this.raw('GET', `login/authorize/${trackId}`);
    return res.status;
  }

  // ------------------------------------------------------------------ session

  async login() {
    if (!this.appToken) throw new FreeboxError('not_paired', 'Application non associée à la Freebox');
    const { challenge } = await this.raw('GET', 'login/');
    const res = await this.raw('POST', 'login/session/', { app_id: APP_ID, password: password(this.appToken, challenge) });
    this.session = res.session_token;
    this.permissions = res.permissions || {};
    return this.permissions;
  }

  /** Appel authentifié ; rouvre la session une fois si elle a expiré. */
  async call(method, path, body) {
    if (!this.session) await this.login();
    try {
      return await this.raw(method, path, body, true);
    } catch (e) {
      if (['auth_required', 'invalid_session', 'invalid_token'].includes(e.code)) {
        this.session = null;
        await this.login();
        return this.raw(method, path, body, true);
      }
      throw e;
    }
  }

  get(path) { return this.call('GET', path); }

  put(path, body) { return this.call('PUT', path, body); }

  post(path, body) { return this.call('POST', path, body || {}); }

  del(path) { return this.call('DELETE', path); }

  /**
   * Les modifications (redémarrage, Wi-Fi) demandent le droit « Modification des réglages ».
   * Les droits sont lus à l'ouverture de la session : s'il manquait, on rouvre une session
   * une fois, au cas où l'utilisateur vient de le cocher dans Freebox OS.
   */
  async requireSettings() {
    if (!this.session) await this.login();
    if (this.permissions && this.permissions.settings === false) {
      this.session = null;
      await this.login();
    }
    if (this.permissions && this.permissions.settings === false) {
      throw new FreeboxError('permission_settings', 'Droit « Modification des réglages de la Freebox » manquant');
    }
  }

  // ------------------------------------------------------------------ lectures

  system() { return this.get('system/'); }

  connection() { return this.get('connection/'); }

  wifiConfig() { return this.get('wifi/config/'); }

  wifiPlanning() { return this.get('wifi/planning/'); }

  accessPoints() { return this.get('wifi/ap/'); }

  stations(apId) { return this.get(`wifi/ap/${apId}/stations/`); }

  neighbors(apId) { return this.get(`wifi/ap/${apId}/neighbors/`); }

  hosts() { return this.get('lan/browser/pub/'); }

  /**
   * Lectures « sondes » pour préparer la 0.2 : accès invité, profils, contrôle parental,
   * filtrage MAC. Lecture seule, seulement à la demande (export du Diagnostic).
   */
  static get PROBES() {
    return {
      guestKeys: 'wifi/custom_key/',
      networkControl: 'network_control/',
      profiles: 'profile/',
      parentalConfig: 'parental/config/',
      parentalFilters: 'parental/filter/',
      macFilter: 'wifi/mac_filter/',
    };
  }

  /** Lit chaque sonde ; une erreur est notée (code, statut) au lieu d'interrompre. */
  async probe() {
    const out = {};
    for (const [name, path] of Object.entries(FreeboxClient.PROBES)) {
      try {
        out[name] = { path, result: await this.get(path) };
      } catch (e) {
        out[name] = { path, error: e.code || 'error', status: e.status || null };
      }
    }
    return out;
  }

  /** API des répéteurs (non documentée par Free, présente sur les box récentes). */
  repeaters() { return this.get('repeater/'); }

  /** Ouvre le flux d'événements en direct (WebSocket ws/event), avec la session en cours. */
  async openEvents() {
    if (!this.base) await this.discover();
    if (!this.session) await this.login();
    return WS.connect(`ws://${this.host}${this.base}ws/event`, { 'X-Fbx-App-Auth': this.session });
  }

  // ------------------------------------------------------------------ actions

  async reboot() {
    await this.requireSettings();
    return this.post('system/reboot/');
  }

  async rebootRepeater(id) {
    await this.requireSettings();
    return this.post(`repeater/${id}/reboot/`);
  }

  async setWifi(enabled) {
    await this.requireSettings();
    return this.put('wifi/config/', { enabled: !!enabled });
  }

  /** Canal principal d'un point d'accès ; 0 = choix automatique par la box. */
  async setChannel(apId, channel) {
    await this.requireSettings();
    return this.put(`wifi/ap/${apId}`, { config: { primary_channel: Number(channel) } });
  }

  // ------------------------------------------------------------------ accès invité

  /** Clés d'accès invité en cours : [{ id, remaining, params: { description, duration, max_use_count, access_type, key } }]. */
  async guestKeys() {
    const r = await this.get('wifi/custom_key/');
    return Array.isArray(r) ? r : [];
  }

  // ------------------------------------------------------------------ profils (contrôle parental)

  async profiles() {
    const r = await this.get('profile/');
    return Array.isArray(r) ? r : [];
  }

  async networkControl() {
    const r = await this.get('network_control/');
    return Array.isArray(r) ? r : [];
  }

  /** Les profils demandent le droit « Profils » (distinct de « Modification des réglages »). */
  async requireProfile() {
    if (!this.session) await this.login();
    if (this.permissions && this.permissions.profile === false) {
      this.session = null;
      await this.login();
    }
    if (this.permissions && this.permissions.profile === false) {
      throw new FreeboxError('permission_profile', 'Droit « Profils » manquant');
    }
  }

  /**
   * Pause (accès coupé) ou reprise d'un profil.
   * @param {number} profileId
   * @param {object} o { override: boolean, mode: 'denied' | 'allowed', until: secondes Unix (0 = sans limite) }
   */
  async setProfileOverride(profileId, o) {
    await this.requireProfile();
    const id = Number(profileId);
    // La box attend l'objet complet (macs, plages horaires…) : on relit la règle
    // actuelle et on ne change que la dérogation.
    const cur = (await this.get(`network_control/${id}`)) || {};
    const body = {};
    Object.keys(cur).forEach((k) => {
      if (!['hosts', 'current_mode', 'next_change', 'profile_name', 'profile_icon'].includes(k)) body[k] = cur[k];
    });
    body.profile_id = id;
    if (!Array.isArray(body.macs)) body.macs = [];
    body.override = !!o.override;
    if (o.override) {
      body.override_mode = o.mode || 'denied';
      body.override_until = Math.max(0, Math.round(o.until || 0));
    } else {
      body.override_until = 0;
    }
    return this.put(`network_control/${id}`, body);
  }

  /** Filtrage MAC du Wi-Fi (lecture seule dans FreeboxPlan). */
  async macFilter() {
    const r = await this.get('wifi/mac_filter/');
    return Array.isArray(r) ? r : [];
  }

  /** Réseaux diffusés par la box (pour le nom du Wi-Fi à donner à l'invité). */
  bss() { return this.get('wifi/bss/'); }

  /**
   * Crée un accès invité. La box refuse { params: … } (« custom_key_params.duration … got nil »
   * sur une Freebox Pop, API 16.1) : les champs vont à la racine du corps.
   * @param {object} p { description, duration (s), max_use_count (0 = illimité), access_type ('net_only' | 'full'), key }
   */
  async createGuestKey(p) {
    await this.requireSettings();
    // corps « à plat » (la lecture, elle, renvoie ces champs sous params)
    return this.post('wifi/custom_key/', {
      description: p.description, key: p.key, duration: p.duration, max_use_count: p.max_use_count, access_type: p.access_type,
    });
  }

  async deleteGuestKey(id) {
    await this.requireSettings();
    return this.del(`wifi/custom_key/${Number(id)}`);
  }

  async setWifiPlanning(on) {
    await this.requireSettings();
    return this.put('wifi/planning/', { use_planning: !!on });
  }

}

module.exports = {
  FreeboxClient, FreeboxError, httpTransport, password, redact, APP_ID, DEFAULT_HOST,
};
