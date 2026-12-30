"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const register = require("..");
const schema = require("../config.schema.json");

const credentials = { clientId: "test", clientSecret: "test" };

function setup() {
  const api = new EventEmitter();
  const types = {};
  api.registerPlatform = api.registerAccessory = (name, type) => {
    types[name] = type;
  };
  class Service {
    setCharacteristic() {
      return this;
    }
    getCharacteristic() {
      return this;
    }
    onGet() {
      return this;
    }
    updateCharacteristic() {
      return this;
    }
    onSet() {
      return this;
    }
  }
  api.hap = {
    uuid: { generate: (seed) => seed },
    Characteristic: {},
    Service: {
      Switch: Service,
      Battery: Service,
      AccessoryInformation: Service,
    },
  };
  register(api);
  return { api, types, Platform: types[schema.pluginAlias] };
}

test("default and explicit switch mode expose one HomeKit accessory", () => {
  for (const mode of [undefined, "switch"]) {
    const { api, Platform, types } = setup();
    const p = new Platform(console, { ...credentials, mode }, api);
    let list;
    p.accessories((items) => {
      list = items;
    });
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
      published = { plugin, alias, devices };
    },
  };
  const p = new Platform(console, { ...credentials, mode: "vacuum" }, api);
  assert.ok(p instanceof types.SilenoVacuum);
  assert.equal(p.accessories, undefined);
  p.client.start = async () => {};
  await api.listeners("didFinishLaunching")[0]();
  assert.equal(published.plugin, require("../package.json").name);
  assert.equal(published.alias, schema.pluginAlias);
  assert.equal(
    published.devices[0].UUID,
    "homebridge-gardena-smart-personal:single",
  );
  assert.equal(published.devices.length, 1);
  assert.equal(published.devices[0].deviceType, "vacuum");
  p.connected = true;
  p.client.services = {
    MOWER: {
      attributes: {
        state: { value: "OK" },
        activity: { value: "OK_CHARGING" },
      },
    },
    COMMON: { attributes: { rfLinkState: { value: "ONLINE" } } },
  };
  let calls = 0;
  p.client.command = async () => {
    calls++;
  };
  const result = await p.handlers.rvcRunMode.changeToMode({ newMode: 1 });
  assert.equal(result.status, 3);
  assert.equal(calls, 0);
});

test("bad settings leave Homebridge running without any controls", () => {
  for (const config of [
    undefined,
    {},
    { ...credentials, mode: "other" },
    { ...credentials, mowingDurationSeconds: 61 },
  ]) {
    const { api, Platform } = setup();
    const p = new Platform({ error() {} }, config, api);
    p.accessories((list) => assert.deepEqual(list, []));
    assert.equal(api.listenerCount("didFinishLaunching"), 0);
  }
});

test("switch processes live activity and battery updates", () => {
  const { api, Platform } = setup();
  const { mower } = new Platform(console, credentials, api);
  mower.client.services = {
    MOWER: { attributes: { activity: { value: "OK_CUTTING" } } },
    COMMON: {
      attributes: {
        rfLinkState: { value: "ONLINE" },
        batteryLevel: { value: 73 },
      },
    },
  };
  mower.client.emit("update", mower.client.services);
  assert.equal(mower.running, true);
  assert.equal(mower.battery, 73);
  api.emit("shutdown");
  assert.equal(mower.client.shutdown.signal.aborted, true);
});
