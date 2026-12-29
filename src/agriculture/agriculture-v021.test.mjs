// MiniVerse v0.2.1 REV7 conformance (Will Agriculture lane, Son258 pin).
// Exact contract pin: f7f83fea0b81af23217c3999a51cad3c11b957a5
// contracts/v0.2.1/types.d.ts sha256
// 24c5d957455783cde59f8c3054002e74cf7df3543e09a9da13e1977b4433bd95
// (matches SHA256SUMS.txt at the pin). SharedWorld keeps
// agriculture: World['modules']['agriculture'] (namespace1 unchanged);
// SharedType agriculture subset is the five commands below; actorId is
// 'ren'|'calla' and authorizes only — it never forks shared state.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  advance, createInitialState, register, validateAgricultureState,
  COMMANDS, COMMAND_SCHEMAS, STATE_SCHEMA,
} from "./index.mjs";

const PIN = "f7f83fea0b81af23217c3999a51cad3c11b957a5";
const SHARED_AGRICULTURE_TYPES = [
  "agriculture/plant", "agriculture/water", "agriculture/harvest",
  "agriculture/buy-seeds", "agriculture/sell-wheat",
];
const ACTORS = ["ren", "calla"];

// Serial single-authority dispatch of a SharedCommand envelope: the
// authority (Core/Cloud) checks actor/lease/revision; the reducer sees
// only the strict payload. Unknown type or actor never reaches a handler.
function dispatch(state, command) {
  if (!ACTORS.includes(command.actorId)) return { ok: false, errorCode: "INVALID_PAYLOAD" };
  const handler = COMMANDS[command.type];
  if (!handler) return { ok: false, errorCode: "INVALID_PAYLOAD" };
  return handler(state, command.payload);
}
const cmd = (actorId, type, payload, n) => ({
  id: `v021-${n}`, worldId: "agriculture", actorId, type, payload,
  expectedCommandRevision: n,
});

test(`v0.2.1 pin ${PIN.slice(0, 8)}: command catalog equals SharedType agriculture subset`, () => {
  assert.deepEqual(Object.keys(COMMANDS).sort(), [...SHARED_AGRICULTURE_TYPES].sort());
  assert.deepEqual(Object.keys(COMMAND_SCHEMAS).sort(), [...SHARED_AGRICULTURE_TYPES].sort());
  assert.equal(COMMANDS["core/move"], undefined); // Core namespace2, not Will lane
});

test("v0.2.1: register exposes namespace1 schema v1 and only agriculture commands", () => {
  const commands = []; const systems = []; const schemas = [];
  register({
    registerCommand: (type, schema, fn) => commands.push([type, schema, fn]),
    registerSystem: (name, order, fn) => systems.push([name, order, fn]),
    registerStateSchema: (ns, schema, version) => schemas.push([ns, schema, version]),
  });
  assert.deepEqual(commands.map(([t]) => t).sort(), [...SHARED_AGRICULTURE_TYPES].sort());
  assert.deepEqual(schemas, [["agriculture", STATE_SCHEMA, 1]]);
  assert.deepEqual(systems.map(([n, o]) => [n, o]), [["agriculture/growth", 100]]);
});

test("v0.2.1: ren+calla envelopes drive one shared economy end to end", () => {
  let s = createInitialState(); let n = 0;
  const run = (actor, type, payload) => {
    const r = dispatch(s, cmd(actor, type, payload, n++));
    assert.equal(r.ok, true, `${actor} ${type}`);
    s = r.data;
  };
  run("ren", "agriculture/plant", { tileId: "3,3", cropId: "wheat" });
  run("calla", "agriculture/water", { tileId: "3,3" });
  s = advance(s, 240).data; // authority tick, once — not per device
  run("calla", "agriculture/harvest", { tileId: "3,3" });
  run("ren", "agriculture/sell-wheat", { quantity: 1 });
  run("calla", "agriculture/buy-seeds", { quantity: 5 });
  assert.equal(validateAgricultureState(s), true);
  assert.deepEqual(
    { coins: s.economy.coins, seeds: s.inventory.wheat_seed, wheat: s.inventory.wheat, harvests: s.harvests },
    { coins: 237, seeds: 12, wheat: 0, harvests: 1 },
  );
});

test("v0.2.1: spoofed actor, core/move and actor-in-payload never mutate state", () => {
  const s = createInitialState();
  for (const bad of [
    cmd("mallory", "agriculture/plant", { tileId: "3,3", cropId: "wheat" }, 0),
    cmd("ren", "core/move", { x: 2400, z: 7375 }, 1),
    cmd("ren", "agriculture/plant", { tileId: "3,3", cropId: "wheat", actorId: "calla" }, 2),
    cmd("calla", "agriculture/buy-seeds", { quantity: 5, coins: 9999 }, 3),
  ]) {
    assert.deepEqual(dispatch(s, bad), { ok: false, errorCode: "INVALID_PAYLOAD" });
  }
  assert.deepEqual(s, createInitialState());
});

test("v0.2.1: one-seed / one-harvest races resolve serially, second rejects", () => {
  const oneSeed = createInitialState(); oneSeed.inventory.wheat_seed = 1;
  const first = dispatch(oneSeed, cmd("ren", "agriculture/plant", { tileId: "3,3", cropId: "wheat" }, 0));
  assert.equal(first.ok, true);
  assert.equal(dispatch(first.data, cmd("calla", "agriculture/plant", { tileId: "4,3", cropId: "wheat" }, 1)).ok, false);
  let s = dispatch(first.data, cmd("calla", "agriculture/water", { tileId: "3,3" }, 2)).data;
  s = advance(s, 240).data;
  const harvested = dispatch(s, cmd("ren", "agriculture/harvest", { tileId: "3,3" }, 3));
  assert.equal(harvested.ok, true);
  assert.equal(dispatch(harvested.data, cmd("calla", "agriculture/harvest", { tileId: "3,3" }, 4)).ok, false);
  assert.equal(harvested.data.harvests, 1);
});
