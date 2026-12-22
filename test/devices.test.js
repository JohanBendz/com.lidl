'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createNode } = require('./helpers');
const Doorbell = require('../drivers/doorbell_button/device');
const SmartPlug = require('../drivers/smartplug/device');
const manifest = require('../app.json');

test('one doorbell press triggers once and updates tamper', async () => {
  const { zclNode, receive } = createNode([0, 1, 3, 1280]);
  const doorbell = new Doorbell();
  let presses = 0;
  doorbell.driver = { pressTrigger: { trigger: async () => { presses++; } } };
  doorbell.isFirstInit = () => false;
  await doorbell.onNodeInit({ zclNode });

  // Server to client, sequence number, zone status, extended status, zone id, delay
  const notify = (sequenceNumber, status) => receive(1280, [0x09, sequenceNumber, 0x00, status, 0, 0, 1, 0, 0]);
  await notify(1, 0b001);
  await notify(1, 0b001);
  assert.equal(presses, 1);
  await notify(2, 0b000);
  assert.equal(presses, 1);
  await notify(3, 0b101);
  assert.equal(presses, 2);
  assert.equal(doorbell.values.alarm_tamper, true);
});

test('plug settings are stored as valid ids, also when one is not supported', async () => {
  const { zclNode } = createNode([0, 4, 5, 6, 1794, 2820]);
  const { clusters } = zclNode.endpoints[1];
  clusters.basic.readAttributes = async () => ({});
  clusters.onOff.readAttributes = async name => {
    if (name === 'indicatorMode') throw new Error('unsupported');
    return { relayStatus: 'Remember', childLock: true };
  };
  const plug = new SmartPlug();
  plug.zclNode = zclNode;
  plug.registerCapability = () => {};
  await plug.onNodeInit({ zclNode });
  assert.deepEqual(plug.settings, { relay_status: '2', child_lock: '1' });
});

test('no device matches more than one driver', () => {
  const seen = new Map();
  for (const driver of manifest.drivers) {
    for (const manufacturer of [].concat(driver.zigbee.manufacturerName)) {
      for (const product of [].concat(driver.zigbee.productId)) {
        const key = `${manufacturer} / ${product}`;
        assert.equal(seen.get(key), undefined, `${key} is in ${seen.get(key)} and ${driver.id}`);
        seen.set(key, driver.id);
      }
    }
  }
  assert.equal(seen.get('_TZ3210_r0xgkft5 / TS0505B'), 'rgb_mood_light');
  assert.equal(seen.get('_TZ3000_quqaeew6 / TS0505B'), 'rgb_spot_GU10');
});
