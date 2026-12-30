"use strict";
const { EventEmitter } = require("node:events");
const API = "https://api.smart.gardena.dev/v2";
const AUTH = "https://api.authentication.husqvarnagroup.dev/v1/oauth2/token";
// Only errors created here have messages safe to display in Homebridge.
class GardenaError extends Error {}
function safeMessage(error) {
  return error instanceof GardenaError
    ? error.message
    : "Connection failed or invalid response";
}

class GardenaClient extends EventEmitter {
  constructor({
    clientId,
    clientSecret,
    locationId,
    deviceId,
    fetcher = globalThis.fetch,
    WebSocket,
  }) {
    super();
    Object.assign(this, {
      clientId,
      clientSecret,
      locationId,
      deviceId,
      fetcher,
      WebSocket,
    });
    this.token = null;
    this.expires = 0;
    this.services = {};
    this.closed = false;
    this.shutdown = new AbortController();
    this.delay = 300000;
  }
  async auth() {
    if (this.token && Date.now() < this.expires) return this.token;
    if (this.authPromise) return this.authPromise;
    this.authPromise = (async () => {
      const body = new URLSearchParams({
        grant_type: "client_credentials",
        client_id: this.clientId,
        client_secret: this.clientSecret,
      });
      const r = await this.fetcher(AUTH, {
        redirect: "error",
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
        signal: AbortSignal.any([
          this.shutdown.signal,
          AbortSignal.timeout(15000),
        ]),
      });
      if (!r.ok)
        throw new GardenaError(`Authentication failed (HTTP ${r.status})`);
      const d = await r.json();
      if (!d.access_token)
        throw new GardenaError("Authentication returned no token");
      this.token = d.access_token;
      this.expires =
        Date.now() + Math.max(30, (d.expires_in || 3600) - 300) * 1000;
      return this.token;
    })().finally(() => {
      this.authPromise = null;
    });
    return this.authPromise;
  }
  async request(method, path, body) {
    if (this.closed) throw new GardenaError("Client stopped");
    const token = await this.auth();
    const r = await this.fetcher(API + path, {
      redirect: "error",
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        "Authorization-Provider": "husqvarna",
        "X-Api-Key": this.clientId,
        "Content-Type": "application/vnd.api+json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.any([
        this.shutdown.signal,
        AbortSignal.timeout(15000),
      ]),
    });
    if (!r.ok) {
      if (r.status === 401) {
        this.token = null;
        this.expires = 0;
      }
      const e = new GardenaError(`Gardena API HTTP ${r.status}`);
      e.status = r.status;
      e.retryAfter = Number(r.headers?.get?.("retry-after")) || 0;
      throw e;
    }
    if (r.status === 204 || r.status === 202) return {};
    return r.json();
  }
  async discover() {
    const locations = (await this.request("GET", "/locations")).data || [];
    const location = this.locationId
      ? locations.find((x) => x.id === this.locationId)
      : locations.length === 1
        ? locations[0]
        : null;
    if (!location)
      throw new GardenaError("Location missing or ambiguous. Set locationId.");
    this.locationId = location.id;
    const data = await this.request(
      "GET",
      `/locations/${encodeURIComponent(location.id)}`,
    );
    const all = data.included || [];
    const mowers = all.filter((x) => x.type === "MOWER");
    const mower = this.deviceId
      ? mowers.find((x) => x.relationships?.device?.data?.id === this.deviceId)
      : mowers.length === 1
        ? mowers[0]
        : null;
    if (!mower)
      throw new GardenaError("Mower missing or ambiguous. Set deviceId.");
    const dev = mower.relationships?.device?.data?.id;
    if (!dev || !mower.id)
      throw new GardenaError("Missing device or service ID");
    const common = all.find(
      (x) => x.type === "COMMON" && x.relationships?.device?.data?.id === dev,
    );
    this.services = { MOWER: mower, COMMON: common };
    this.emit("update", this.services);
  }
  async connect() {
    if (this.closed) return;
    const d = await this.request("POST", "/websocket", {
      data: { type: "WEBSOCKET", attributes: { locationId: this.locationId } },
    });
    if (this.closed) return;
    const url = d?.data?.attributes?.url;
    if (!url || !url.startsWith("wss://"))
      throw new GardenaError("Invalid Gardena WebSocket URL");
    const ws = new this.WebSocket(url, {
      headers: {
        "Authorization-Provider": "husqvarna",
        "X-Api-Key": this.clientId,
      },
      handshakeTimeout: 15000,
    });
    this.ws = ws;
    ws.on("open", () => {
      this.delay = 300000;
      this.emit("connected");
    });
    ws.on("message", (buffer) => {
      try {
        const msg = JSON.parse(buffer.toString());
        if (msg.data?.type === "WEBSOCKET_PING") {
          ws.send(
            JSON.stringify({
              data: { type: "WEBSOCKET_PONG", attributes: {} },
            }),
          );
          return;
        }
        if (
          ["MOWER", "COMMON"].includes(msg.type) &&
          this.services[msg.type]?.id === msg.id
        ) {
          this.services[msg.type].attributes = {
            ...this.services[msg.type].attributes,
            ...msg.attributes,
          };
          this.emit("update", this.services);
        }
      } catch {
        this.emit("notice", "Invalid Gardena event");
      }
    });
    ws.on("error", () =>
      this.emit("notice", "Gardena WebSocket connection failed"),
    );
    ws.on("close", () => {
      this.emit("disconnected");
      this.schedule();
    });
  }
  schedule(seconds = 0) {
    if (this.closed || this.timer) return;
    const ms = Math.max(this.delay, seconds * 1000);
    this.delay = Math.min(this.delay * 2, 3600000);
    this.timer = setTimeout(async () => {
      this.timer = null;
      try {
        await this.discover();
        await this.connect();
      } catch (e) {
        this.emit("notice", safeMessage(e));
        this.schedule(e.retryAfter);
      }
    }, ms);
    this.timer.unref?.();
  }
  async start() {
    if (!this.clientId || !this.clientSecret)
      throw new GardenaError("Application key and secret are required");
    try {
      await this.discover();
      await this.connect();
    } catch (e) {
      this.schedule(e.retryAfter);
      throw e;
    }
  }
  get offline() {
    return this.services.COMMON?.attributes?.rfLinkState?.value !== "ONLINE";
  }
  async command(on, seconds) {
    if (this.closed || this.offline) throw new GardenaError("Mower offline");
    const service = this.services.MOWER;
    if (!service) throw new GardenaError("Mower not connected yet");
    const commands = new Map([
      [
        true,
        ["start_override", { command: "START_SECONDS_TO_OVERRIDE", seconds }],
      ],
      [false, ["park_next_task", { command: "PARK_UNTIL_NEXT_TASK" }]],
      [
        "pause",
        ["park_further_notice", { command: "PARK_UNTIL_FURTHER_NOTICE" }],
      ],
      ["resume", ["start_automatic", { command: "START_DONT_OVERRIDE" }]],
    ]);
    if (!commands.has(on)) throw new GardenaError("Unknown command");
    const [id, attributes] = commands.get(on);
    await this.request("PUT", `/command/${encodeURIComponent(service.id)}`, {
      data: {
        id,
        type: "MOWER_CONTROL",
        attributes,
      },
    });
  }
  stop() {
    this.closed = true;
    clearTimeout(this.timer);
    this.shutdown.abort();
    if (this.ws?.terminate) this.ws.terminate();
    else this.ws?.close();
  }
}
module.exports = { GardenaClient, safeMessage };
