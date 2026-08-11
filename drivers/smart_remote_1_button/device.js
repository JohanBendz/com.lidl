"use strict";

const { ZigBeeDevice } = require("homey-zigbeedriver");
const { CLUSTER } = require("zigbee-clusters");

const BATTERY_READ_INTERVAL = 6 * 60 * 60 * 1000; // 6 hours
const LAST_BATTERY_READ_STORE_KEY = "lastBatteryRead";
const BATTERY_REPORTING_CONFIGURED_STORE_KEY = "batteryReportingConfigured";

class smart_remote_1b extends ZigBeeDevice {
  async onNodeInit({ zclNode, node }) {
    var debounce = 0;
    this._batteryReadInProgress = false;
    this.printNode();

    // Keep the original ZCLNode frame pipeline alive: without calling it, read responses
    // and attribute reports never reach zigbee-clusters and every readAttributes times out.
    const originalHandleFrame = node.handleFrame.bind(node);
    node.handleFrame = (endpointId, clusterId, frame, meta) => {
      // Do not forward the raw button frames (cluster 6) to the pipeline: zigbee-clusters
      // does not know those Tuya commands and would answer them with a "default response"
      // (unsupported) frame, which disrupts the remote's click sequence.
      if (clusterId !== 6) {
        originalHandleFrame(endpointId, clusterId, frame, meta);
      }
      if (clusterId === 6) {
        debounce = debounce + 1;
        if (debounce === 1) {
          this.buttonCommandParser(frame);
          // The remote is awake right now, best moment to configure reporting and request
          // the battery level
          this.onButtonPress();
        } else {
          debounce = 0;
        }
      }
    };

    this._buttonPressedTriggerDevice = this.homey.flow
      .getDeviceTriggerCard("smart_remote_1_button")
      .registerRunListener(async (args, state) => {
        return null, args.action === state.action;
      });

    // measure_battery // alarm_battery
    // Defensive: the power configuration cluster may not be exposed on this device
    const powerConfigurationEndpoint = this.getClusterEndpoint(CLUSTER.POWER_CONFIGURATION);
    if (powerConfigurationEndpoint !== null) {
      zclNode.endpoints[powerConfigurationEndpoint].clusters[CLUSTER.POWER_CONFIGURATION.NAME]
        .on("attr.batteryPercentageRemaining", this.onBatteryPercentageRemainingAttributeReport.bind(this));
    }
  }

  async onButtonPress() {
    const powerConfigurationEndpoint = this.getClusterEndpoint(CLUSTER.POWER_CONFIGURATION);
    if (powerConfigurationEndpoint === null) return;

    // Request the battery level immediately, while the remote is awake. Do this before any
    // other (potentially slow) Zigbee traffic, otherwise the device may fall back asleep
    // before the read is sent.
    this.readBatteryLevel();

    // Configure attribute reporting once, non-blocking. After this the device will report
    // its battery level itself, so no active reads are needed.
    if (!this.getStoreValue(BATTERY_REPORTING_CONFIGURED_STORE_KEY)) {
      this.configureAttributeReporting([
        {
          endpointId: powerConfigurationEndpoint,
          cluster: CLUSTER.POWER_CONFIGURATION,
          attributeName: "batteryPercentageRemaining",
          minInterval: 3600,
          maxInterval: 62000,
          minChange: 0,
        },
      ])
        .then(() => this.setStoreValue(BATTERY_REPORTING_CONFIGURED_STORE_KEY, true).catch(this.error))
        .catch(err => this.error("Error: could not configure battery reporting", err));
    }
  }

  async readBatteryLevel() {
    // Prevent parallel reads from stacking when the device does not respond in time
    if (this._batteryReadInProgress) return;

    const powerConfigurationEndpoint = this.getClusterEndpoint(CLUSTER.POWER_CONFIGURATION);
    if (powerConfigurationEndpoint === null) return;

    // Only request the battery level if it was not read recently, this saves battery power of
    // the remote (it wakes up to answer the request)
    const lastBatteryRead = this.getStoreValue(LAST_BATTERY_READ_STORE_KEY) || 0;
    const elapsed = Date.now() - lastBatteryRead;
    if (elapsed < BATTERY_READ_INTERVAL) {
      this.log(`Skipping battery level read, last read was ${Math.round(elapsed / 60000)} minutes ago`);
      return;
    }

    this._batteryReadInProgress = true;
    try {
      const { batteryPercentageRemaining } = await this.zclNode.endpoints[powerConfigurationEndpoint]
        .clusters[CLUSTER.POWER_CONFIGURATION.NAME]
        .readAttributes("batteryPercentageRemaining");
      this.onBatteryPercentageRemainingAttributeReport(batteryPercentageRemaining);
      await this.setStoreValue(LAST_BATTERY_READ_STORE_KEY, Date.now()).catch(this.error);
    } catch (err) {
      this.error("Error: could not read battery level", err);
    } finally {
      this._batteryReadInProgress = false;
    }
  }

  onBatteryPercentageRemainingAttributeReport(batteryPercentageRemaining) {
    const batteryThreshold = this.getSetting("batteryThreshold") || 20;
    this.log("measure_battery | powerConfiguration - batteryPercentageRemaining (%): ", batteryPercentageRemaining / 2);
    this.setCapabilityValue("measure_battery", batteryPercentageRemaining / 2).catch(this.error);
    this.setCapabilityValue("alarm_battery", (batteryPercentageRemaining / 2 < batteryThreshold) ? true : false).catch(this.error);
  }

  onEndDeviceAnnounce() {
    // The remote is awake, good moment to request the battery level
    this.readBatteryLevel();
  }

  buttonCommandParser(frame) {
    var action = frame[3] === 0 ? "oneClick" : "twoClicks";
    return this._buttonPressedTriggerDevice
      .trigger(this, {}, { action: `${action}` })
      .then(() => this.log(`Triggered 1 button Smart Remote, action=${action}`))
      .catch((err) => this.error("Error triggering 1 button Smart Remote", err));
  }

  onDeleted() {
    this.log("1 button Smart Remote Controller has been removed");
  }
}

module.exports = smart_remote_1b;
