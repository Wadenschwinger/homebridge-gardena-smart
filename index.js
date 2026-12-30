"use strict";
const { GardenaClient, safeMessage } = require("./client");
let hap;
class GardenaMower {
  constructor(log, config, api) {
    this.log = log;
    this.name = config.name || "Mähroboter";
    this.duration = Number(config.mowingDurationSeconds ?? 10800);
    if (
      !Number.isInteger(this.duration) ||
      this.duration < 60 ||
      this.duration > 86400 ||
      this.duration % 60 !== 0
    )
      throw Error(
        "mowingDurationSeconds muss ein Vielfaches von 60 zwischen 60 und 86400 sein",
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
          this.log.error("Mäherbefehl fehlgeschlagen: " + safeMessage(e));
          throw new hap.HapStatusError(
            hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE,
          );
        }
      });
    this.batteryService = new hap.Service.Battery(`${this.name} Batterie`);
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
      this.log.info("Gardena-Ereignisstream verbunden");
    });
    this.client.on("disconnected", () => {
      this.online = false;
      this.log.warn("Gardena-Ereignisstream getrennt");
    });
    this.client.on("notice", (m) => this.log.warn(m));
    api.on("shutdown", () => this.client.stop());
    api.on("didFinishLaunching", () =>
      this.client
        .start()
        .catch((e) => this.log.error("Gardena-Verbindung: " + safeMessage(e))),
    );
  }
  update(s) {
    const a = s.MOWER?.attributes || {},
      b = s.COMMON?.attributes || {};
    if (this.wasOffline !== this.client.offline) {
      this.wasOffline = this.client.offline;
      this.log.info(
        this.wasOffline
          ? "Mäher offline, Befehle gesperrt"
          : "Mäher erreichbar",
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
module.exports = (api) => {
  hap = api.hap;
  api.registerAccessory("GardenaSmartMower", GardenaMower);
  const { Vacuum, platform } = require("./vacuum");
  api.registerPlatform(platform, Vacuum);
};
