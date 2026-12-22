'use strict';

const { BoundCluster } = require('zigbee-clusters');

const TUYA_ACTIONS = { 0: 'oneClick', 1: 'twoClicks', 2: 'hold' };

/**
 * Receives button presses. `onAction` is called with the action and the sequence number of the
 * message, a repeated message has the same sequence number.
 */
class TuyaRemoteOnOffBoundCluster extends BoundCluster {

  constructor({ onAction }) {
    super();
    this._onAction = onAction;
  }

  // Standard commands are sent for a single press in command mode
  setOn(args, meta, frame) {
    this._handle('oneClick', frame);
  }

  setOff(args, meta, frame) {
    this._handle('oneClick', frame);
  }

  toggle(args, meta, frame) {
    this._handle('oneClick', frame);
  }

  tuyaAction({ value }, meta, frame) {
    this._handle(TUYA_ACTIONS[value], frame);
  }

  // Must not return anything, so the button gets its confirmation immediately
  _handle(action, frame) {
    if (action) this._onAction(action, frame && frame.trxSequenceNumber);
  }

}

module.exports = TuyaRemoteOnOffBoundCluster;
