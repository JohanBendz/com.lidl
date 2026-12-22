'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createNode } = require('./helpers');
const Button = require('../drivers/smart_remote_1_button/device');

async function createButton() {
  const { zclNode, sent, receive } = createNode([0, 1, 3, 4, 6]);
  const actions = [];
  const device = new Button();
  device.zclNode = zclNode;
  device.driver = {
    buttonTrigger: { trigger: async (_, tokens, state) => actions.push(state.action) },
  };
  device.configureWhileAwake = async () => {};
  await device.onNodeInit({ zclNode });
  // Cluster specific frame, sequence number, command 0xFD, action
  const press = (sequenceNumber, action) => receive(6, [0x01, sequenceNumber, 0xFD, action]);
  return { device, zclNode, sent, receive, actions, press };
}

test('every press triggers exactly once, also when the message is repeated', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1e12 });
  const { actions, press } = await createButton();
  for (let sequenceNumber = 1; sequenceNumber <= 4; sequenceNumber++) {
    for (let copy = 0; copy < 3; copy++) {
      await press(sequenceNumber, 0);
      t.mock.timers.tick(400);
    }
    t.mock.timers.tick(1000);
  }
  assert.deepEqual(actions, ['oneClick', 'oneClick', 'oneClick', 'oneClick']);
});

test('double click is separate from single click and hold does not trigger', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1e12 });
  const { actions, press } = await createButton();
  await press(1, 1);
  t.mock.timers.tick(1000);
  await press(2, 0);
  t.mock.timers.tick(1000);
  await press(3, 2);
  assert.deepEqual(actions, ['twoClicks', 'oneClick']);
});

test('a press is confirmed so the button does not repeat it', async () => {
  const { sent, press } = await createButton();
  await press(7, 0);
  assert.equal(sent.length, 1);
  // Default response with the same sequence number, for command 0xFD, status success
  assert.deepEqual([...sent[0].frame.subarray(1)], [7, 0x0B, 0xFD, 0x00]);
});

test('already paired buttons get a battery level', async () => {
  const { device } = await createButton();
  assert.ok(device.hasCapability('measure_battery'));
  device.onBattery(150);
  assert.equal(device.values.measure_battery, 75);
});

test('configuration that failed is tried again at the next press', async () => {
  const { device, zclNode } = await createButton();
  delete device.configureWhileAwake;
  const calls = [];
  let isAwake = false;
  const answer = (name, result) => async () => {
    calls.push(name);
    if (!isAwake) throw new Error('timeout');
    return result;
  };
  const { clusters } = zclNode.endpoints[1];
  clusters.onOff.writeAttributes = answer('mode');
  clusters.powerConfiguration.readAttributes = answer('battery', { batteryPercentageRemaining: 200 });
  clusters.powerConfiguration.configureReporting = answer('reporting');

  await device.configureWhileAwake();
  assert.deepEqual(calls, ['mode']);

  isAwake = true;
  await device.configureWhileAwake();
  await device.configureWhileAwake();
  assert.deepEqual(calls, ['mode', 'mode', 'battery', 'reporting']);
  assert.equal(device.values.measure_battery, 100);
});
