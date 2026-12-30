const { test } = require("node:test");
const assert = require("node:assert/strict");
const { snapshot } = require("../vacuum");
test("offline mower keeps last battery but never reports mowing", () => {
  const s = {
    MOWER: { attributes: { activity: { value: "OK_CUTTING" } } },
    COMMON: {
      attributes: {
        rfLinkState: { value: "OFFLINE" },
        batteryLevel: { value: 99 },
      },
    },
  };
  assert.equal(snapshot(s, true).rvcOperationalState.operationalState, 3);
  assert.equal(snapshot(s, true).powerSource.batPercentRemaining, 198);
  s.COMMON.attributes.rfLinkState.value = "ONLINE";
  assert.equal(snapshot(s, true).rvcRunMode.currentMode, 1);
  assert.equal(snapshot(s, false).rvcRunMode.currentMode, 0);
});
