'use strict';

const Homey = require('homey');

/** Pilote « Répéteur Wi-Fi » : un appareil par répéteur Free déclaré par la box. */
class RepeaterDriver extends Homey.Driver {

  async onPairListDevices() {
    const { app } = this.homey;
    if (!app.client.paired) throw new Error(this.homey.__('errors.not_paired'));
    if (!app.snap) await app.poll().catch(() => null);
    const snap = app.snap;
    if (!snap || !snap.repeatersSupported) throw new Error(this.homey.__('errors.no_repeater_api'));
    const have = new Set(this.getDevices().map((d) => String(d.getData().id)));
    return snap.repeaters
      .filter((r) => !have.has(String(r.id)))
      .map((r) => ({ name: r.name, data: { id: String(r.id) } }));
  }

}

module.exports = RepeaterDriver;
