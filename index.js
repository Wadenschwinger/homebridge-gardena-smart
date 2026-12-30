"use strict";
const { GardenaClient, safeMessage } = require("./client");
const { Vacuum, platform } = require("./vacuum");
const alias = "GardenaSmart";
class GardenaMower {
  constructor(log, config, api) {
    const hap = api.hap;
    this.log = log;
    this.name = config.name || "Robot mower";
    this.duration = Number(config.mowingDurationSeconds ?? 10800);
    if (
      !Number.isInteger(this.duration) ||
      this.duration < 60 ||
      this.duration > 86400 ||
      this.duration % 60 !== 0
    )
      throw Error(
        "mowingDurationSeconds must be a multiple of 60 between 60 and 86400",
      );
    this.running = null;
    this.battery = null;
    this.online = false;
    this.info = new hap.Service.AccessoryInformation()
      .setCharacteristic(hap.Characteristic.Manufacturer, "GARDENA")
      .setCharacteristic(hap.Characteristic.Model, "smart SILENO");
    this.switch = new hap.Service.Switch(this.name);
    this.switch
      .getCharacteristic(hap.Characteristic.On)
      .onGet(() => {
        if (this.running === null || !this.online || this.client.offline)
          throw new hap.HapStatusError(
            hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE,
          );
        return this.running;
      })
      .onSet(async (value) => {
        if (!this.online || this.client.offline)
          throw new hap.HapStatusError(
            hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE,
          );
        try {
          await this.client.command(value, this.duration);
        } catch (e) {
          this.log.error("Mower command failed: " + safeMessage(e));
          throw new hap.HapStatusError(
            hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE,
          );
        }
      });
    this.batteryService = new hap.Service.Battery(`${this.name} Battery`);
    this.batteryService
      .getCharacteristic(hap.Characteristic.BatteryLevel)
      .onGet(() => {
        if (this.battery === null || !this.online || this.client.offline)
          throw new hap.HapStatusError(
            hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE,
          );
        return this.battery;
      });
    this.batteryService
      .getCharacteristic(hap.Characteristic.StatusLowBattery)
      .onGet(() => (this.battery !== null && this.battery <= 20 ? 1 : 0));
    this.batteryService
      .getCharacteristic(hap.Characteristic.ChargingState)
      .onGet(() => (this.charging ? 1 : 0));
    this.client = new GardenaClient({
      clientId: config.clientId,
      clientSecret: config.clientSecret,
      locationId: config.locationId,
      deviceId: config.deviceId,
      WebSocket: require("ws"),
    });
    this.client.on("update", (s) => this.update(s));
    this.client.on("connected", () => {
      this.online = true;
      this.log.info("Gardena event stream connected");
    });
    this.client.on("disconnected", () => {
      this.online = false;
      this.log.warn("Gardena event stream disconnected");
    });
    this.client.on("notice", (m) => this.log.warn(m));
    api.on("shutdown", () => this.client.stop());
    api.on("didFinishLaunching", () =>
      this.client
        .start()
        .catch((e) => this.log.error("Gardena connection: " + safeMessage(e))),
    );
  }
  update(s) {
    const a = s.MOWER?.attributes || {},
      b = s.COMMON?.attributes || {};
    if (this.wasOffline !== this.client.offline) {
      this.wasOffline = this.client.offline;
      this.log.info(
        this.wasOffline
          ? "Mower offline, commands disabled"
          : "Mower online",
      );
    }
    const act = a.activity?.value;
    if (typeof act === "string") {
      this.running = [
        "OK_CUTTING",
        "OK_CUTTING_TIMER_OVERRIDDEN",
        "OK_LEAVING",
        "INITIATE_NEXT_ACTION",
      ].includes(act.toUpperCase());
      this.charging = act.toUpperCase() === "OK_CHARGING";
      this.switch.updateCharacteristic(hap.Characteristic.On, this.running);
      this.batteryService.updateCharacteristic(
        hap.Characteristic.ChargingState,
        this.charging ? 1 : 0,
      );
    }
    const battery = b.batteryLevel?.value;
    if (typeof battery === "number" && Number.isFinite(battery)) {
      this.battery = Math.round(Math.max(0, Math.min(100, battery)));
      this.batteryService.updateCharacteristic(
        hap.Characteristic.BatteryLevel,
        this.battery,
      );
      this.batteryService.updateCharacteristic(
        hap.Characteristic.StatusLowBattery,
        this.battery <= 20 ? 1 : 0,
      );
    }
  }
  getServices() {
    return [this.info, this.switch, this.batteryService];
  }
}
// Homebridge detects static and dynamic platforms by their instance methods.
class GardenaPlatform {
  constructor(log, config, api) {
    const mode = config.mode ?? "switch";
    if (mode === "vacuum") return new Vacuum(log, config, api, alias);
    if (mode !== "switch") throw Error("mode must be switch or vacuum");
    this.mower = new GardenaMower(log, config, api);
  }

  accessories(callback) {
    callback([this.mower]);
  }
}

module.exports = (api) => {
  api.registerPlatform(alias, GardenaPlatform);
  // Preserve the original registration names for existing installations.
  api.registerAccessory("GardenaSmartMower", GardenaMower);
  api.registerPlatform(platform, Vacuum);
};
