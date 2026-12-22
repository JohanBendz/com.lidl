'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createNode } = require('./helpers');
const Light = require('../lib/TuyaZigBeeLightDevice');

// Cluster commands are read-only on the prototype
function override(cluster, name, value) {
  Object.defineProperty(cluster, name, { value, configurable: true, writable: true });
}

async function createLight(productId, range = {}) {
  const { zclNode } = createNode([0, 3, 4, 5, 6, 8, 768]);
  const light = new Light();
  light.zclNode = zclNode;
  light.settings.zb_product_id = productId;
  light.capabilities = ['onoff', 'dim', 'light_hue', 'light_saturation', 'light_temperature', 'light_mode'];
  const commands = [];
  const cluster = zclNode.endpoints[1].clusters.colorControl;
  override(cluster, 'readAttributes', async () => range);
  override(cluster, 'tuyaRgbMode', async args => { commands.push(['tuyaRgbMode', args.enable]); });
  override(cluster, 'moveToColorTemperature', async args => { commands.push(['temperature', args.colorTemperature]); });
  override(cluster, 'moveToHueAndSaturation', async () => { commands.push(['color']); });
  await light.initColorTemperatureRange();
  return { light, cluster, commands };
}

test('TS0505B uses its full range, with cold at 0 and warm at 1', async () => {
  const { light, commands } = await createLight('TS0505B');
  await light.changeColorTemperature(0);
  await light.changeColorTemperature(1);
  assert.deepEqual(commands, [
    ['tuyaRgbMode', 0], ['temperature', 153], ['tuyaRgbMode', 0], ['temperature', 500],
  ]);
  assert.equal(light.miredsToTemperature(153), 0);
  assert.equal(light.miredsToTemperature(500), 1);
});

test('TS0505B uses the range reported by the light', async () => {
  const { light } = await createLight('TS0505B', {
    colorTempPhysicalMinMireds: 200, colorTempPhysicalMaxMireds: 400,
  });
  assert.equal(light.temperatureToMireds(0), 200);
  assert.equal(light.temperatureToMireds(1), 400);
});

test('other models keep the existing Tuya scale', async () => {
  for (const productId of ['TS0505A', 'TS0502A']) {
    const { light } = await createLight(productId);
    assert.equal(light.temperatureToMireds(0), 254);
    assert.equal(light.temperatureToMireds(1), 0);
    assert.equal(light.miredsToTemperature(255), 0);
  }
});

test('an unsupported Tuya command does not block color temperature', async () => {
  const { light, cluster, commands } = await createLight('TS0505B');
  override(cluster, 'tuyaRgbMode', async () => { throw new Error('UNSUP_CLUSTER_COMMAND'); });
  await light.changeColorTemperature(1);
  assert.deepEqual(commands, [['temperature', 500]]);
});

test('a failed change is reported to Homey', async () => {
  const { light, cluster } = await createLight('TS0505B');
  override(cluster, 'moveToColorTemperature', async () => { throw new Error('FAILURE'); });
  override(cluster, 'moveToHueAndSaturation', async () => { throw new Error('FAILURE'); });
  await assert.rejects(light.changeColorTemperature(1), /FAILURE/);
  await assert.rejects(light.changeColor({ hue: 0, saturation: 1 }), /FAILURE/);
});

test('changing color updates the light mode', async () => {
  const { light } = await createLight('TS0505A');
  light.values.light_mode = 'temperature';
  await light.changeColor({ hue: 0.5, saturation: 1 });
  assert.equal(light.values.light_mode, 'color');
});
