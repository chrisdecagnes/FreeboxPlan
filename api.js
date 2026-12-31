'use strict';

/** API de l'application : page de réglages. */
module.exports = {

  async getStatus({ homey }) {
    return homey.app.apiStatus();
  },

  async putConfig({ homey, body }) {
    return homey.app.apiPutConfig(body || {});
  },

  async pairStart({ homey, body }) {
    return homey.app.pairStart(body && body.host);
  },

  async pairStatus({ homey }) {
    return homey.app.pairStatus();
  },

  async unpair({ homey }) {
    return homey.app.unpair();
  },

  async postAction({ homey, body }) {
    return homey.app.apiAction(body || {});
  },

  async getExport({ homey }) {
    return homey.app.apiExport();
  },

};
