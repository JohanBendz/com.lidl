'use strict';

const { ZigBeeDevice } = require('homey-zigbeedriver');
const { CLUSTER } = require('zigbee-clusters');

class DoorbellButton extends ZigBeeDevice {

  async onNodeInit({ zclNode }) {
    const iasZone = zclNode.endpoints[1].clusters[CLUSTER.IAS_ZONE.NAME];
    iasZone.onZoneStatusChangeNotification = (payload, meta, frame) => {
      this.onZoneStatusChange(payload, frame);
    };

    zclNode.endpoints[1].clusters[CLUSTER.POWER_CONFIGURATION.NAME]
      .on('attr.batteryPercentageRemaining', value => {
        this.setCapabilityValue('measure_battery', Math.min(100, value / 2)).catch(this.error);
      });

    if (this.isFirstInit()) {
      await this.configureAttributeReporting([{
        endpointId: 1,
        cluster: CLUSTER.POWER_CONFIGURATION,
        attributeName: 'batteryPercentageRemaining',
        minInterval: 60,
        maxInterval: 21600,
        minChange: 1,
      }]).catch(err => this.error('Could not configure battery reporting', err));
    }
  }

  onZoneStatusChange({ zoneStatus }, frame) {
    // The doorbell repeats a message that was not acknowledged in time
    const sequenceNumber = frame && frame.trxSequenceNumber;
    const now = Date.now();
    if (sequenceNumber !== undefined
      && sequenceNumber === this._lastSequenceNumber
      && now - this._lastMessageAt < 5000) return;
    this._lastSequenceNumber = sequenceNumber;
    this._lastMessageAt = now;

    this.setCapabilityValue('alarm_tamper', Boolean(zoneStatus.tamper)).catch(this.error);

    if (zoneStatus.alarm1) {
      this.driver.pressTrigger.trigger(this, {}, {})
        .catch(err => this.error('Could not trigger doorbell flow', err));
    }
  }

  onDeleted() {
    this.log('Doorbell button removed');
  }

}

module.exports = DoorbellButton;
