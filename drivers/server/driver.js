'use strict';

const Homey = require('homey');

/** Pilote « Freebox Server » : un seul appareil, une fois l'app associée à la box. */
class ServerDriver extends Homey.Driver {

  async onPairListDevices() {
    const { app } = this.homey;
    if (!app.client.paired) throw new Error(this.homey.__('errors.not_paired'));
    if (this.getDevices().length) return [];
    const model = (app.snap && app.snap.system.model) || (app.client.info && app.client.info.box_model_name) || null;
    return [{ name: model || this.homey.__('pair.server'), data: { id: 'server' } }];
  }

}

module.exports = ServerDriver;
