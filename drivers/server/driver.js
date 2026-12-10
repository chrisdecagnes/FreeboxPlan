'use strict';

const Homey = require('homey');
const N = require('../../lib/normalize');

/** Icônes par famille de Freebox Server, dans drivers/server/assets/. */
const ICONS = { pop: '/pop.svg', delta: '/delta.svg', ultra: '/ultra.svg', revolution: '/revolution.svg' };

/** Pilote « Freebox Server » : un seul appareil, une fois l'app associée à la box. */
class ServerDriver extends Homey.Driver {

  async onPairListDevices() {
    const { app } = this.homey;
    if (!app.client.paired) throw new Error(this.homey.__('errors.not_paired'));
    if (this.getDevices().length) return [];
    const sys = (app.snap && app.snap.system) || {};
    const boxName = app.client.info && app.client.info.box_model_name;
    const fam = sys.family || N.family(boxName);
    const model = sys.model || N.FAMILY_NAMES[fam] || boxName || null;
    const device = { name: model || this.homey.__('pair.server'), data: { id: 'server' } };
    if (ICONS[fam]) device.icon = ICONS[fam];
    return [device];
  }

}

module.exports = ServerDriver;
