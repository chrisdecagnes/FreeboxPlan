'use strict';

const Homey = require('homey');
const N = require('../../lib/normalize');

const CAPS = ['freeboxplan_internet', 'freeboxplan_rate_down', 'freeboxplan_rate_up', 'freeboxplan_clients',
  'freeboxplan_temp', 'freeboxplan_wifi', 'freeboxplan_uptime', 'button.reboot'];

/**
 * Appareil « Freebox Server » : Internet, débits, appareils Wi-Fi, température,
 * état du Wi-Fi (lecture seule : le couper depuis une tuile, sans confirmation,
 * pourrait déconnecter Homey lui-même) et redémarrage (bouton de maintenance).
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
    const values = {
      freeboxplan_internet: snap.connection.up,
      freeboxplan_rate_down: snap.connection.down,
      freeboxplan_rate_up: snap.connection.upRate,
      freeboxplan_clients: snap.clients.length,
      freeboxplan_temp: snap.system.tempMax,
      freeboxplan_wifi: snap.wifi.enabled,
      freeboxplan_uptime: N.duration(snap.system.uptimeSec, units),
    };
    for (const [cap, v] of Object.entries(values)) {
      if (v == null) continue;
      if (this.getCapabilityValue(cap) !== v) await this.setCapabilityValue(cap, v).catch(this.error);
    }
  }

}

module.exports = ServerDevice;
