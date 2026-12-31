'use strict';

/** API du widget « Résumé FreeboxPlan ». */
module.exports = {

  async getSummary({ homey }) {
    return homey.app.widgetSummary();
  },

};
