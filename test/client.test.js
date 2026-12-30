"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { GardenaClient } = require("../client");
class FakeSocket extends EventEmitter {
  constructor(url, options) {
    super();
    this.url = url;
    this.options = options;
    FakeSocket.last = this;
  }
  send(x) {
    this.sent = JSON.parse(x);
  }
  close() {}
}
function response(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: async () => data,
  };
}
function fixture() {
  const requests = [];
  const fetcher = async (url, opt) => {
    requests.push({ url, opt });
    if (url.includes("oauth2"))
      return response({ access_token: "test", expires_in: 3600 });
    if (url.endsWith("/locations")) return response({ data: [{ id: "loc" }] });
    if (url.endsWith("/locations/loc"))
      return response({
        data: { id: "loc" },
        included: [
          {
            type: "MOWER",
            id: "mower:1",
            relationships: { device: { data: { id: "dev" } } },
            attributes: {
              activity: { value: "OK_CHARGING" },
              state: { value: "OK" },
            },
          },
          {
            type: "COMMON",
            id: "common:1",
            relationships: { device: { data: { id: "dev" } } },
            attributes: {
              batteryLevel: { value: 82 },
              rfLinkState: { value: "ONLINE" },
            },
          },
        ],
      });
    if (url.endsWith("/websocket"))
      return response(
        { data: { attributes: { url: "wss://example.test/events" } } },
        201,
      );
    if (url.includes("/command/")) return response({}, 202);
    throw Error("unexpected");
  };
  const c = new GardenaClient({
    clientId: "id",
    clientSecret: "secret",
    fetcher,
    WebSocket: FakeSocket,
  });
  return { c, requests };
}
test("discover, stream, merge partial update, pong, command and token cache", async () => {
  const { c, requests } = fixture();
  await c.start();
  assert.equal(c.services.MOWER.id, "mower:1");
  const ws = FakeSocket.last;
  ws.emit("open");
  ws.emit(
    "message",
    Buffer.from(
      JSON.stringify({
        type: "MOWER",
        id: "mower:1",
        attributes: { activity: { value: "OK_CUTTING" } },
      }),
    ),
  );
  assert.equal(c.services.MOWER.attributes.activity.value, "OK_CUTTING");
  ws.emit("message", Buffer.from('{"data":{"type":"WEBSOCKET_PING"}}'));
  assert.equal(ws.sent.data.type, "WEBSOCKET_PONG");
  await c.command(true, 10800);
  await c.command(false, 10800);
  const cmds = requests
    .filter((r) => r.url.includes("/command/"))
    .map((r) => JSON.parse(r.opt.body));
  assert.equal(cmds[0].data.attributes.command, "START_SECONDS_TO_OVERRIDE");
  assert.equal(cmds[0].data.attributes.seconds, 10800);
  assert.equal(cmds[1].data.attributes.command, "PARK_UNTIL_NEXT_TASK");
  assert.equal(requests.filter((r) => r.url.includes("oauth2")).length, 1);
  c.stop();
});
test("multiple mowers are rejected rather than controlled arbitrarily", async () => {
  const { c } = fixture();
  c.request = async (method, path) =>
    path === "/locations"
      ? { data: [{ id: "loc" }] }
      : {
          included: [
            { type: "MOWER", id: "one" },
            { type: "MOWER", id: "two" },
          ],
        };
  await assert.rejects(c.discover(), /ambiguous/);
});
test("failed commands propagate HTTP status without leaking body", async () => {
  const { c } = fixture();
  await c.start();
  FakeSocket.last.emit("open");
  c.fetcher = async () => response({}, 403);
  await assert.rejects(c.command(true, 10800), /403/);
  c.stop();
});
test("offline mower receives no commands", async () => {
  const client = new GardenaClient({ fetcher: assert.fail });
  client.services = {
    MOWER: { id: "test" },
    COMMON: { attributes: { rfLinkState: { value: "OFFLINE" } } },
  };
  for (const active of [true, false])
    await assert.rejects(client.command(active, 3600), /offline/);
});
test("schedule pause, resume, dock and timed start", async () => {
  const { c: client } = fixture();
  await client.start();
  FakeSocket.last.emit("open");
  const calls = [];
  client.request = async (method, path, body) =>
    calls.push(body.data.attributes);
  for (const op of ["pause", "resume", false, true])
    await client.command(op, 10800);
  client.stop();
  assert.deepEqual(calls, [
    { command: "PARK_UNTIL_FURTHER_NOTICE" },
    { command: "START_DONT_OVERRIDE" },
    { command: "PARK_UNTIL_NEXT_TASK" },
    { command: "START_SECONDS_TO_OVERRIDE", seconds: 10800 },
  ]);
});

test("unknown radio state and shutdown block commands", async () => {
  const { c, requests } = fixture();
  await c.discover();
  const common = c.services.COMMON.attributes;
  delete common.rfLinkState;
  await assert.rejects(c.command(true, 60), /offline/);
  common.rfLinkState = { value: "ONLINE" };
  c.stop();
  await assert.rejects(c.command(true, 60), /offline/);
  assert.equal(
    requests.some(({ opt }) => opt.method === "PUT"),
    false,
  );
});

test("credentials never follow HTTP redirects and logs omit raw errors", async () => {
  const { safeMessage } = require("../client");
  const { c, requests } = fixture();
  await c.start();
  FakeSocket.last.emit("open");
  for (const { opt } of requests) assert.equal(opt.redirect, "error");
  assert.doesNotMatch(safeMessage(new Error("private payload")), /private/);
  c.fetcher = async () => response({}, 401);
  await assert.rejects(c.command(false), (error) =>
    safeMessage(error).includes("401"),
  );
  assert.equal(c.token, null);
  c.stop();
});

test("shutdown during WebSocket setup prevents a late connection", async () => {
  const { c } = fixture();
  c.request = async () => {
    c.stop();
    return { data: { attributes: { url: "wss://example.test/events" } } };
  };
  await c.connect();
  assert.equal(c.ws, undefined);
});

test("reconnection never substitutes a different mower", async () => {
  const { c } = fixture();
  await c.discover();
  c.request = async (_, path) =>
    path === "/locations"
      ? { data: [{ id: "loc" }] }
      : {
          included: [
            {
              type: "MOWER",
              id: "other",
              relationships: { device: { data: { id: "replacement" } } },
            },
          ],
        };
  await assert.rejects(c.discover(), /deviceId/);
});

test("a lost stream during token refresh cancels the pending start", async () => {
  const { c, requests } = fixture();
  await c.start();
  const ws = FakeSocket.last;
  ws.emit("open");
  c.auth = async () => {
    ws.emit("close");
    return "test";
  };
  await assert.rejects(c.command(true, 60), /offline/);
  assert.equal(
    requests.some((r) => r.opt.method === "PUT"),
    false,
  );
  c.stop();
});

test("faults and unknown status block starting but allow parking", async () => {
  const { c, requests } = fixture();
  await c.start();
  FakeSocket.last.emit("open");
  for (const value of ["ERROR", "UNAVAILABLE", undefined]) {
    c.services.MOWER.attributes.state = { value };
    await assert.rejects(c.command(true, 60), /not ready/);
    await assert.rejects(c.command("resume"), /not ready/);
  }
  await c.command(false);
  assert.equal(requests.filter((r) => r.opt.method === "PUT").length, 1);
  c.stop();
});

test("silent sockets go offline, reconnect once and ignore late data", async () => {
  const { c } = fixture();
  await c.start();
  const ws = FakeSocket.last;
  let pings = 0;
  ws.ping = () => {
    pings++;
  };
  ws.terminate = () => ws.emit("close");
  ws.emit("open");
  c.checkHeartbeat();
  ws.emit("pong");
  c.checkHeartbeat();
  assert.equal(pings, 2);
  assert.equal(c.streamReady, true);
  c.checkHeartbeat();
  const retry = c.timer;
  assert.ok(retry);
  assert.equal(c.streamReady, false);
  assert.equal(c.heartbeat, undefined);
  ws.emit(
    "message",
    JSON.stringify({
      type: "MOWER",
      id: "mower:1",
      attributes: { activity: { value: "OK_CUTTING" } },
    }),
  );
  ws.emit("close");
  assert.equal(c.timer, retry);
  assert.equal(c.services.MOWER.attributes.activity.value, "OK_CHARGING");
  c.stop();
});
