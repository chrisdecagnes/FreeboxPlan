'use strict';

const Homey = require('homey');
const N = require('../../lib/normalize');

const CAPS = ['freeboxplan_internet', 'freeboxplan_line_state', 'freeboxplan_media',
  'freeboxplan_rate_down', 'freeboxplan_rate_up', 'freeboxplan_max_down', 'freeboxplan_max_up',
  'freeboxplan_uptime', 'freeboxplan_firmware',
  'freeboxplan_clients', 'freeboxplan_outages_30d', 'freeboxplan_temp', 'freeboxplan_wifi', 'button.reboot'];

/**
 * Appareil « Freebox Server » : Internet et état de la liaison, média (FTTH/xDSL), débits
 * actuels et maximums de la ligne, durée depuis l'allumage, firmware, appareils Wi-Fi,
 * température, état du Wi-Fi (lecture seule : le couper depuis une tuile, sans confirmation,
 * pourrait déconnecter Homey lui-même) et redémarrage (bouton de maintenance).
 * Le modèle détecté (Pop, Delta, Ultra, Revolution…) est affiché dans les réglages de l'appareil.
 */
class ServerDevice extends Homey.Device {

  async onInit() {
    for (const cap of CAPS) {
      if (!this.hasCapability(cap)) await this.addCapability(cap).catch(this.error);
    }
    const { app } = this.homey;
    this.registerCapabilityListener('button.reboot', async () => app.reboot());
    await this.applyState(app.snap, app.lastError);
  }

  async applyState(snap, error) {
    if (!snap) {
      if (error) {
        const msg = this.homey.__(error.code === 'not_paired' ? 'errors.not_paired' : 'errors.unreachable');
        await this.setUnavailable(msg).catch(() => {});
      }
      return;
    }
    if (!this.getAvailable()) await this.setAvailable().catch(() => {});
    const units = { d: this.homey.__('units.d'), h: this.homey.__('units.h'), m: this.homey.__('units.m') };
    const { connection: c, system: s } = snap;
    const state = c.state && c.state !== 'unknown' ? (this.homey.__(`line_state.${c.state}`) || c.state) : null;
    const values = {
      freeboxplan_internet: c.up,
      freeboxplan_line_state: state,
      freeboxplan_media: N.mediaLabel(c.media),
      freeboxplan_rate_down: c.down,
      freeboxplan_rate_up: c.upRate,
      freeboxplan_max_down: c.maxDown,
      freeboxplan_max_up: c.maxUp,
      freeboxplan_uptime: s.uptimeSec == null ? null : N.duration(s.uptimeSec, units),
      freeboxplan_firmware: s.firmware,
      freeboxplan_clients: snap.clients.length,
      freeboxplan_outages_30d: this.homey.app.outageSummary ? this.homey.app.outageSummary(snap.at).d30.count : null,
      freeboxplan_temp: s.tempMax,
      freeboxplan_wifi: snap.wifi.enabled,
    };
    for (const [cap, v] of Object.entries(values)) {
      if (v == null || !this.hasCapability(cap)) continue;
      if (this.getCapabilityValue(cap) !== v) await this.setCapabilityValue(cap, v).catch(this.error);
    }
    await this.updateInfo(snap);
  }

  /** Réglages en lecture seule : modèle, carte, firmware, média. */
  async updateInfo(snap) {
    const info = {
      model: snap.system.model,
      board: snap.system.board,
      firmware: snap.system.firmware,
      media: N.mediaLabel(snap.connection.media),
    };
    const cur = this.getSettings();
    const changed = {};
    for (const [k, v] of Object.entries(info)) if (v && cur[k] !== v) changed[k] = v;
    if (Object.keys(changed).length) await this.setSettings(changed).catch(this.error);
  }

}

module.exports = ServerDevice;
