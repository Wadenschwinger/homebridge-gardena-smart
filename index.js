"use strict";
const { GardenaClient, safeMessage } = require("./client");
const { Vacuum, platform } = require("./vacuum");
const alias = "GardenaSmart";
function validDuration(seconds) {
  return (
    Number.isInteger(seconds) &&
    seconds >= 60 &&
    seconds <= 86400 &&
    seconds % 60 === 0
  );
}

class GardenaMower {
  constructor(log, config, api) {
    const hap = api.hap;
    this.hap = hap;
    this.log = log;
    this.name =
      (typeof config.name === "string" && config.name.trim()) || "Robot mower";
    this.duration = Number(config.mowingDurationSeconds ?? 10800);
    if (!validDuration(this.duration)) {
      log.error("Invalid mowing duration. Mower controls disabled.");
      return;
    }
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
    const readBattery = (value) => {
      if (value == null || !this.online || this.client.offline)
        throw new hap.HapStatusError(
          hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE,
        );
      return value;
    };
    this.batteryService
      .getCharacteristic(hap.Characteristic.BatteryLevel)
      .onGet(() => readBattery(this.battery));
    this.batteryService
      .getCharacteristic(hap.Characteristic.StatusLowBattery)
      .onGet(() => (readBattery(this.battery) <= 20 ? 1 : 0));
    this.batteryService
      .getCharacteristic(hap.Characteristic.ChargingState)
      .onGet(() => (readBattery(this.charging) ? 1 : 0));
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
    const hap = this.hap;
    const a = s.MOWER?.attributes || {},
      b = s.COMMON?.attributes || {};
    if (this.wasOffline !== this.client.offline) {
      this.wasOffline = this.client.offline;
      this.log.info(
        this.wasOffline ? "Mower offline, commands disabled" : "Mower online",
      );
    }
    const act = a.activity?.value;
    if (typeof act === "string" && act && act !== "NONE") {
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
    } else {
      this.running = this.charging = null;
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
    } else {
      this.battery = null;
    }
  }
  getServices() {
    if (!this.switch) return [];
    return [this.info, this.switch, this.batteryService];
  }
}
// Homebridge detects static and dynamic platforms by their instance methods.
class GardenaPlatform {
  constructor(log, config, api) {
    const mode = config?.mode ?? "switch";
    const credentials = [config?.clientId, config?.clientSecret];
    if (
      !credentials.every((value) => typeof value === "string" && value.trim())
    ) {
      log.error("Set an application key and secret to enable the mower.");
      return;
    }
    const seconds = config.mowingDurationSeconds ?? 10800;
    if (!validDuration(seconds)) {
      log.error(
        "Use a mowing duration of 60 to 86400 seconds in whole minutes.",
      );
      return;
    }
    if (mode === "vacuum") return new Vacuum(log, config, api, alias);
    if (mode !== "switch") {
      log.error("Mower mode must be switch or vacuum.");
      return;
    }
    this.mower = new GardenaMower(log, config, api);
  }

  accessories(callback) {
    callback(this.mower ? [this.mower] : []);
  }
}

module.exports = (api) => {
  api.registerPlatform(alias, GardenaPlatform);
  // Preserve the original registration names for existing installations.
  api.registerAccessory("GardenaSmartMower", GardenaMower);
  api.registerPlatform(platform, Vacuum);
};
