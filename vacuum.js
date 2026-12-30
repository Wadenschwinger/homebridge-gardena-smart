"use strict";
const { GardenaClient, safeMessage } = require("./client");
const plugin = require("./package.json").name;
// Keep existing Matter UUIDs stable across the npm package rename.
const uuidNamespace = "homebridge-gardena-smart-personal";
const platform = "SilenoVacuum";
const mode = (label, mode, value) => ({ label, mode, modeTags: [{ value }] });
function snapshot({ MOWER, COMMON }, connected, paused = false) {
  const a = MOWER?.attributes || {},
    b = COMMON?.attributes || {};
  const act = a.activity?.value;
  const fault =
    !connected ||
    b.rfLinkState?.value !== "ONLINE" ||
    typeof act !== "string" ||
    !act ||
    act === "NONE" ||
    ["ERROR", "UNAVAILABLE"].includes(a.state?.value);
  const running = [
    "OK_CUTTING",
    "OK_CUTTING_TIMER_OVERRIDDEN",
    "OK_LEAVING",
  ].includes(act);
  const state = fault
    ? 3
    : paused || act === "PARKED_PARK_SELECTED"
      ? 2
      : running
        ? 1
        : act === "OK_SEARCHING"
          ? 64
          : act === "OK_CHARGING"
            ? 65
            : act.startsWith("PARKED")
              ? 66
              : 0;
  const level = b.batteryLevel?.value;
  return {
    rvcRunMode: { currentMode: [1, 2].includes(state) ? 1 : 0 },
    rvcOperationalState: {
      operationalState: state,
      operationalError: { errorStateId: fault ? 1 : 0 },
    },
    powerSource: {
      batPercentRemaining: Number.isFinite(level)
        ? Math.max(0, Math.min(200, Math.round(level * 2)))
        : null,
    },
  };
}
class Vacuum {
  constructor(log, c, api, alias = platform) {
    this.client = new GardenaClient({
      clientId: c.clientId,
      clientSecret: c.clientSecret,
      deviceId: c.deviceId,
      locationId: c.locationId,
      WebSocket: require("ws"),
    });
    const client = this.client;
    this.connected = false;
    const UUID = api.hap.uuid.generate(
      uuidNamespace + ":" + (c.deviceId || "single"),
    );
    const state = () => snapshot(client.services, this.connected, this.paused);
    const command = async (on) => {
      if (
        !this.connected ||
        client.offline ||
        !client.services.MOWER ||
        this.busy
      )
        return false;
      if (
        (on === true || on === "resume") &&
        (c.allowStart !== true ||
          state().rvcOperationalState.operationalState === 3 ||
          client.services.MOWER.attributes.state?.value !== "OK")
      )
        return false;
      const standard = c.mowingDurationSeconds ?? 10800;
      const duration = this.quick ? Math.min(standard, 1800) : standard;
      if (
        (on === true || on === "resume") &&
        (!Number.isInteger(duration) ||
          duration < 60 ||
          duration > 86400 ||
          duration % 60)
      )
        return false;
      this.busy = true;
      try {
        await client.command(on, duration);
        this.paused = on === "pause";
        setImmediate(sync);
        return true;
      } catch {
        log.warn("Gardena did not confirm the command");
        return false;
      } finally {
        this.busy = false;
      }
    };
    const result = (ok) => ({
      commandResponseState: { errorStateId: ok ? 0 : 2 },
    });
    this.handlers = {
      rvcRunMode: {
        changeToMode: async ({ newMode }) => ({
          status: ![0, 1].includes(newMode)
            ? 1
            : (await command(newMode === 1))
              ? 0
              : 3,
        }),
      },
      rvcCleanMode: {
        changeToMode: ({ newMode }) => {
          if (![0, 1].includes(newMode)) return { status: 1 };
          this.quick = newMode === 1;
          sync();
          return { status: 0 };
        },
      },
      rvcOperationalState: {
        goHome: async () => result(await command(false)),
        pause: async () => result(await command("pause")),
        resume: async () => result(await command("resume")),
      },
    };
    const publish = async () => {
      if (!this.registered) return;
      const current = {
        ...state(),
        rvcCleanMode: { currentMode: this.quick ? 1 : 0 },
      };
      for (const [cluster, attrs] of Object.entries(current))
        await api.matter.updateAccessoryState(UUID, cluster, attrs);
    };
    // Coalesce bursts while a prior snapshot is still being published.
    let publishing = false;
    let pending = false;
    const sync = async () => {
      pending = true;
      if (publishing) return;
      publishing = true;
      try {
        while (pending && !client.closed) {
          pending = false;
          await publish().catch(() =>
            log.warn("Could not update Matter state"),
          );
        }
      } finally {
        publishing = false;
      }
    };
    client.on("connected", () => {
      this.connected = true;
      log.info("Connected to Gardena");
      sync();
    });
    client.on("disconnected", () => {
      this.connected = false;
      sync();
    });
    client.on("update", () => {
      const activity = client.services.MOWER?.attributes?.activity?.value;
      if (
        typeof activity === "string" &&
        activity.startsWith("OK_CUTTING") &&
        !this.busy
      )
        this.paused = false;
      sync();
    });
    client.on("notice", (msg) => log.warn(msg));
    api.on("shutdown", () => client.stop());
    api.on("didFinishLaunching", async () => {
      if (!api.matter) return log.warn("Matter is disabled");
      const s = state();
      const accessory = {
        UUID,
        displayName: c.name || "Robot mower",
        manufacturer: "GARDENA",
        model: "smart SILENO city",
        serialNumber: UUID.replaceAll("-", ""),
        context: {},
        deviceType: api.matter.deviceTypes.RoboticVacuumCleaner,
        handlers: this.handlers,
        clusters: {
          rvcRunMode: {
            supportedModes: [mode("Ready", 0, 16384), mode("Mow", 1, 16385)],
            ...s.rvcRunMode,
          },
          rvcCleanMode: {
            supportedModes: [
              mode("Standard", 0, 16385),
              {
                ...mode("Quick", 1, 16385),
                modeTags: [{ value: 16385 }, { value: 1 }],
              },
            ],
            currentMode: 0,
          },
          rvcOperationalState: {
            operationalStateList: [0, 1, 2, 3, 64, 65, 66].map(
              (operationalStateId) => ({ operationalStateId }),
            ),
            ...s.rvcOperationalState,
          },
          powerSource: {
            status: 1,
            order: 0,
            description: "Battery",
            batChargeLevel: 0,
            batReplacementNeeded: false,
            batReplaceability: 1,
            ...s.powerSource,
          },
        },
      };
      try {
        await api.matter.registerPlatformAccessories(plugin, alias, [
          accessory,
        ]);
        this.registered = true;
        await client.start();
      } catch (e) {
        log.error("SILENO Matter: " + safeMessage(e));
      }
    });
  }
  configureAccessory() {}
}
module.exports = { Vacuum, snapshot, platform };
