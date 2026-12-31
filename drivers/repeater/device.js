'use strict';

const Homey = require('homey');

const CAPS = ['freeboxplan_online', 'freeboxplan_clients', 'freeboxplan_link', 'button.reboot'];

/** Appareil « Répéteur Wi-Fi » : en ligne, appareils rattachés, lien avec la box, redémarrage. */
class RepeaterDevice extends Homey.Device {

  async onInit() {
    for (const cap of CAPS) {
      if (!this.hasCapability(cap)) await this.addCapability(cap).catch(this.error);
    }
    const { app } = this.homey;
    this.registerCapabilityListener('button.reboot', async () => app.rebootRepeater(this.getData().id));
    await this.applyState(app.snap, app.lastError);
  }

  linkText(r) {
    const l = r.link || {};
    if (l.type === 'ethernet') return this.homey.__('link.ethernet');
    if (l.type === 'wifi') {
      const parts = [this.homey.__('link.wifi')];
      if (l.band) parts.push(`${l.band} GHz`);
      if (typeof l.signal === 'number') parts.push(`${l.signal} dBm`);
      return parts.join(' · ');
    }
    return '—';
  }

  async applyState(snap, error) {
    if (!snap) {
      if (error) {
        const msg = this.homey.__(error.code === 'not_paired' ? 'errors.not_paired' : 'errors.unreachable');
        await this.setUnavailable(msg).catch(() => {});
      }
      return;
    }
    const r = snap.repeaters.find((x) => String(x.id) === String(this.getData().id));
    if (!r) {
      await this.setUnavailable(this.homey.__('errors.repeater_gone')).catch(() => {});
      return;
    }
    if (!this.getAvailable()) await this.setAvailable().catch(() => {});
    const values = {
      freeboxplan_online: r.online,
      freeboxplan_clients: r.clients,
      freeboxplan_link: this.linkText(r),
    };
    for (const [cap, v] of Object.entries(values)) {
      if (v == null) continue;
      if (this.getCapabilityValue(cap) !== v) await this.setCapabilityValue(cap, v).catch(this.error);
    }
  }

}

module.exports = RepeaterDevice;
