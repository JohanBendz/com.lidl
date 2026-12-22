'use strict';

const { ZigBeeDevice } = require('homey-zigbeedriver');
const { CLUSTER, Cluster } = require('zigbee-clusters');
const TuyaOnOffCluster = require('../../lib/TuyaOnOffCluster');
const TuyaRemoteOnOffBoundCluster = require('../../lib/TuyaRemoteOnOffBoundCluster');

Cluster.addCluster(TuyaOnOffCluster);

const BATTERY_READ_INTERVAL = 6 * 60 * 60 * 1000;
const REPEATED_MESSAGE_WINDOW = 5000;
const DUPLICATE_ACTION_WINDOW = 250;

class SmartRemoteOneButton extends ZigBeeDevice {

  async onNodeInit({ zclNode }) {
    // Buttons paired with an earlier app version do not have this capability yet
    if (!this.hasCapability('measure_battery')) {
      await this.addCapability('measure_battery').catch(this.error);
    }

    zclNode.endpoints[1].bind(CLUSTER.ON_OFF.NAME, new TuyaRemoteOnOffBoundCluster({
      onAction: (action, sequenceNumber) => this.onAction(action, sequenceNumber),
    }));

    zclNode.endpoints[1].clusters[CLUSTER.POWER_CONFIGURATION.NAME]
      .on('attr.batteryPercentageRemaining', value => this.onBattery(value));

    // Do not wait for this, the button is usually asleep
    this.configureWhileAwake();
  }

  onEndDeviceAnnounce() {
    this.configureWhileAwake();
  }

  onAction(action, sequenceNumber) {
    const now = Date.now();
    const elapsed = now - (this._lastActionAt || 0);
    const isRepeated = sequenceNumber !== undefined
      && sequenceNumber === this._lastSequenceNumber
      && elapsed < REPEATED_MESSAGE_WINDOW;
    // One press can be sent both as a standard command and as a Tuya action
    const isDuplicate = action === this._lastAction && elapsed < DUPLICATE_ACTION_WINDOW;
    if (isRepeated || isDuplicate) return;

    this._lastAction = action;
    this._lastActionAt = now;
    this._lastSequenceNumber = sequenceNumber;

    if (action === 'hold') {
      this.log('Hold is not available as a flow option');
    } else {
      this.driver.buttonTrigger.trigger(this, {}, { action })
        .then(() => this.log('Triggered action', action))
        .catch(err => this.error('Could not trigger flow', err));
    }

    this.configureWhileAwake();
  }

  /**
   * The button only answers shortly after a press. Everything that has not succeeded yet is
   * tried again at the next press.
   */
  async configureWhileAwake() {
    if (this._isConfiguring) return;
    this._isConfiguring = true;
    const { clusters } = this.zclNode.endpoints[1];
    const powerConfiguration = clusters[CLUSTER.POWER_CONFIGURATION.NAME];

    const steps = [
      // In event mode the button sends single, double and hold as Tuya actions
      () => this.runOnce('tuya_event_mode_configured', () => clusters.onOff
        .writeAttributes({ tuyaOperationMode: 'event' })),
      () => this.readBattery(powerConfiguration),
      () => this.runOnce('battery_reporting_configured', () => powerConfiguration
        .configureReporting({
          batteryPercentageRemaining: { minInterval: 60, maxInterval: 21600, minChange: 1 },
        })),
    ];

    for (const step of steps) {
      try {
        await step();
      } catch (err) {
        this.log('Could not configure button, trying again at the next press:', err.message);
        // The button is asleep, the remaining steps would fail too
        if (/timeout|reach/i.test(err.message)) break;
      }
    }
    this._isConfiguring = false;
  }

  async runOnce(storeKey, task) {
    if (this.getStoreValue(storeKey) === true) return;
    await task();
    await this.setStoreValue(storeKey, true);
  }

  async readBattery(powerConfiguration) {
    if (Date.now() - (this._lastBatteryAt || 0) < BATTERY_READ_INTERVAL) return;
    const { batteryPercentageRemaining } = await powerConfiguration
      .readAttributes('batteryPercentageRemaining');
    this.onBattery(batteryPercentageRemaining);
  }

  onBattery(batteryPercentageRemaining) {
    if (typeof batteryPercentageRemaining !== 'number') return;
    this._lastBatteryAt = Date.now();
    this.setCapabilityValue('measure_battery', Math.min(100, batteryPercentageRemaining / 2))
      .catch(this.error);
  }

  onDeleted() {
    this.log('1 button Smart Remote Controller has been removed');
  }

}

module.exports = SmartRemoteOneButton;
