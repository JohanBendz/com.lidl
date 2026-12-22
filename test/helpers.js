'use strict';

const Module = require('node:module');

// The `homey` module only exists on a Homey, replace it with the parts the app needs
class Device {

  constructor() {
    this.values = {};
    this.settings = {};
    this.store = {};
    this.capabilities = [];
    this.errors = [];
    this.error = (...args) => this.errors.push(args);
  }

  log() {}
  debug() {}
  getSetting(key) { return this.settings[key]; }
  async setSettings(settings) { Object.assign(this.settings, settings); }
  getStoreValue(key) { return this.store[key]; }
  async setStoreValue(key, value) { this.store[key] = value; }
  hasCapability(id) { return this.capabilities.includes(id); }
  async addCapability(id) { this.capabilities.push(id); }
  getCapabilityValue(id) { return id in this.values ? this.values[id] : null; }
  async setCapabilityValue(id, value) { this.values[id] = value; }

}

const load = Module._load;
Module._load = function loadWithHomeyStub(request, ...args) {
  if (request === 'homey') return { Device, Driver: class Driver {} };
  return load.call(this, request, ...args);
};

const { ZCLNode } = require('zigbee-clusters');

/** Real ZCLNode where outgoing frames are collected instead of sent */
function createNode(inputClusters) {
  const sent = [];
  const node = {
    endpointDescriptors: [{ endpointId: 1, inputClusters, outputClusters: [] }],
    sendFrame: async (endpointId, clusterId, frame) => { sent.push({ clusterId, frame }); },
  };
  const zclNode = new ZCLNode(node);
  const receive = (clusterId, bytes) => node.handleFrame(1, clusterId, Buffer.from(bytes), {});
  return { zclNode, sent, receive };
}

module.exports = { createNode };
