"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const register = require("..");
const schema = require("../config.schema.json");

function setup() {
  const api = new EventEmitter();
  const types = {};
  api.registerPlatform = api.registerAccessory = (name, type) => {
    types[name] = type;
  };
  class Service {
    setCharacteristic() { return this; }
    getCharacteristic() { return this; }
    onGet() { return this; }
    onSet() { return this; }
  }
  api.hap = {
    uuid: { generate: () => "test-id" },
    Characteristic: {},
    Service: { Switch: Service, Battery: Service, AccessoryInformation: Service },
  };
  register(api);
  return { api, types, Platform: types[schema.pluginAlias] };
}

test("default and explicit switch mode expose one HomeKit accessory", () => {
  for (const mode of [undefined, "switch"]) {
    const { api, Platform, types } = setup();
    const p = new Platform(console, { mode }, api);
    let list;
    p.accessories((items) => { list = items; });
    assert.equal(list.length, 1);
    assert.ok(list[0] instanceof types.GardenaSmartMower);
    assert.equal(list[0].getServices().length, 3);
    assert.equal(p.configureAccessory, undefined);
  }
});

test("vacuum mode registers only Matter and blocks start by default", async () => {
  const { api, Platform, types } = setup();
  let published;
  api.matter = {
    deviceTypes: { RoboticVacuumCleaner: "vacuum" },
    registerPlatformAccessories: async (plugin, alias, devices) => {
      published = { alias, devices };
    },
  };
  const p = new Platform(console, { mode: "vacuum" }, api);
  assert.ok(p instanceof types.SilenoVacuum);
  assert.equal(p.accessories, undefined);
  p.client.start = async () => {};
  await api.listeners("didFinishLaunching")[0]();
  assert.equal(published.alias, schema.pluginAlias);
  assert.equal(published.devices.length, 1);
  assert.equal(published.devices[0].deviceType, "vacuum");
  p.connected = true;
  p.client.services = {
    MOWER: { attributes: { state: { value: "OK" }, activity: { value: "OK_CHARGING" } } },
    COMMON: { attributes: { rfLinkState: { value: "ONLINE" } } },
  };
  let calls = 0;
  p.client.command = async () => { calls++; };
  const result = await p.handlers.rvcRunMode.changeToMode({ newMode: 1 });
  assert.equal(result.status, 3);
  assert.equal(calls, 0);
});

test("invalid modes fail before any device is created", () => {
  const { api, Platform } = setup();
  assert.throws(() => new Platform(console, { mode: "other" }, api), /mode/);
});
