import { test } from "node:test";
import assert from "node:assert/strict";
import {
  advance, buySeeds, createInitialState, harvest, manifest, plant,
  register, sellWheat, validateAgricultureState, water, GROWTH_TICKS,
  COMMANDS, COMMAND_SCHEMAS, CROPS, TILE_IDS,
} from "./index.mjs";

const deepFreeze = (v) => {
  if (v && typeof v === "object") { Object.values(v).forEach(deepFreeze); Object.freeze(v); }
  return v;
};
const planted = () => plant(createInitialState(), { tileId: "3,3", cropId: "wheat" }).data;
const grown = (ticks) => advance(water(planted(), { tileId: "3,3" }).data, ticks).data;

test("initial state matches contract shape and original economy", () => {
  const s = createInitialState();
  assert.equal(validateAgricultureState(s), true);
  assert.deepEqual(s.inventory, { wheat_seed: 8, wheat: 0 });
  assert.equal(s.economy.coins, 240);
  assert.equal(Object.keys(s.plots).length, 18);
});

test("plant consumes one seed; occupied/insufficient/invalid rejected atomically", () => {
  const s = deepFreeze(createInitialState());
  const r = plant(s, { tileId: "3,3", cropId: "wheat" });
  assert.equal(r.ok, true);
  assert.equal(r.data.inventory.wheat_seed, 7);
  assert.deepEqual(r.data.plots["3,3"], { cropId: "wheat", watered: false, growthTicks: 0 });
  assert.equal(s.inventory.wheat_seed, 8); // input untouched
  assert.deepEqual(plant(r.data, { tileId: "3,3", cropId: "wheat" }), { ok: false, errorCode: "CONFLICT" });
  const broke = createInitialState(); broke.inventory.wheat_seed = 0;
  assert.equal(plant(broke, { tileId: "4,3", cropId: "wheat" }).ok, false);
  for (const bad of [null, [], {}, { tileId: "0,0", cropId: "wheat" }, { tileId: "3,3", cropId: "rice" },
    { tileId: "3,3", cropId: "wheat", extra: 1 }, { tileId: 3, cropId: "wheat" }]) {
    assert.deepEqual(plant(createInitialState(), bad), { ok: false, errorCode: "INVALID_PAYLOAD" });
  }
});

test("water requires planted dry plot; re-water rejected", () => {
  assert.deepEqual(water(createInitialState(), { tileId: "3,3" }), { ok: false, errorCode: "NOT_READY" });
  const w = water(planted(), { tileId: "3,3" });
  assert.equal(w.data.plots["3,3"].watered, true);
  assert.deepEqual(water(w.data, { tileId: "3,3" }), { ok: false, errorCode: "CONFLICT" });
});

test("growth: only watered, 239 not ready, 240 ready, clamp beyond", () => {
  const dry = advance(planted(), 500).data;
  assert.equal(dry.plots["3,3"].growthTicks, 0);
  assert.equal(grown(239).plots["3,3"].growthTicks, 239);
  assert.equal(harvest(grown(239), { tileId: "3,3" }).errorCode, "NOT_READY");
  assert.equal(grown(240).plots["3,3"].growthTicks, GROWTH_TICKS);
  assert.equal(grown(10_000).plots["3,3"].growthTicks, GROWTH_TICKS);
  // Stepwise advance equals one equivalent advance.
  let s = water(planted(), { tileId: "3,3" }).data;
  for (let i = 0; i < 240; i++) s = advance(s, 1).data;
  assert.deepEqual(s, grown(240));
  for (const bad of [-1, 1.5, NaN, Infinity, "240"]) {
    assert.equal(advance(createInitialState(), bad).ok, false);
  }
});

test("harvest clears plot, +1 wheat/harvests; double harvest rejected", () => {
  const r = harvest(deepFreeze(grown(240)), { tileId: "3,3" });
  assert.equal(r.ok, true);
  assert.deepEqual(r.data.plots["3,3"], { cropId: null, watered: false, growthTicks: 0 });
  assert.equal(r.data.inventory.wheat, 1);
  assert.equal(r.data.harvests, 1);
  assert.deepEqual(harvest(r.data, { tileId: "3,3" }), { ok: false, errorCode: "NOT_READY" });
  assert.equal(r.data.inventory.wheat, 1); // no duplicate yield
});

test("buy seeds: 5 for 15 coins, exact balance, insufficient/invalid rejected", () => {
  const r = buySeeds(createInitialState(), { quantity: 5 });
  assert.equal(r.data.economy.coins, 225);
  assert.equal(r.data.inventory.wheat_seed, 13);
  const exact = createInitialState(); exact.economy.coins = 15;
  assert.equal(buySeeds(exact, { quantity: 5 }).data.economy.coins, 0);
  const poor = createInitialState(); poor.economy.coins = 14;
  assert.deepEqual(buySeeds(poor, { quantity: 5 }), { ok: false, errorCode: "INSUFFICIENT_FUNDS" });
  assert.equal(poor.economy.coins, 14);
  for (const q of [0, 1, 4, 6, -5, 2.5, NaN, Infinity, 1_000_005, "5"]) {
    assert.equal(buySeeds(createInitialState(), { quantity: q }).errorCode, "INVALID_PAYLOAD", String(q));
  }
});

test("sell wheat: 12 coins each; double sell / oversell rejected atomically", () => {
  const s = createInitialState(); s.inventory.wheat = 3;
  const r = sellWheat(deepFreeze(s), { quantity: 3 });
  assert.equal(r.data.inventory.wheat, 0);
  assert.equal(r.data.economy.coins, 240 + 36);
  assert.equal(sellWheat(r.data, { quantity: 1 }).ok, false); // no duplicate credit
  assert.equal(sellWheat(s, { quantity: 4 }).ok, false);
  assert.equal(s.inventory.wheat, 3);
  for (const q of [0, -1, 1.5, NaN, Infinity, 1_000_001]) {
    assert.equal(sellWheat(s, { quantity: q }).errorCode, "INVALID_PAYLOAD", String(q));
  }
});

test("invalid state rejected; prototype pollution payloads harmless", () => {
  for (const bad of [null, {}, { ...createInitialState(), extra: 1 }]) {
    assert.equal(plant(bad, { tileId: "3,3", cropId: "wheat" }).ok, false);
  }
  const neg = createInitialState(); neg.economy.coins = -1;
  assert.equal(validateAgricultureState(neg), false);
  const payload = JSON.parse('{"tileId":"3,3","cropId":"wheat","__proto__":{"polluted":true}}');
  assert.equal(plant(createInitialState(), payload).ok, false);
  assert.equal({}.polluted, undefined);
});

test("determinism: same inputs, deep-equal outputs; returned state independent", () => {
  const a = grown(240), b = grown(240);
  assert.deepEqual(a, b);
  a.plots["3,3"].growthTicks = 0;
  assert.equal(b.plots["3,3"].growthTicks, 240);
});

test("register wires commands, growth system, state schema; manifest v0.2", () => {
  assert.equal(manifest.apiVersion, "0.2");
  assert.equal(manifest.stateNamespace, "agriculture");
  const commands = {}, systems = {}, schemas = {};
  register({
    registerCommand: (type, schema, handler) => { commands[type] = { schema, handler }; },
    registerSystem: (id, priority, step) => { systems[id] = { priority, step }; },
    registerStateSchema: (ns, schema, version) => { schemas[ns] = { schema, version }; },
  });
  assert.deepEqual(Object.keys(commands).sort(), [
    "agriculture/buy-seeds", "agriculture/harvest", "agriculture/plant",
    "agriculture/sell-wheat", "agriculture/water",
  ]);
  const s = water(planted(), { tileId: "3,3" }).data;
  assert.equal(systems["agriculture/growth"].step(s, {}).plots["3,3"].growthTicks, 1);
  assert.equal(commands["agriculture/plant"].handler(createInitialState(), { tileId: "4,4", cropId: "wheat" }).ok, true);
  assert.equal(schemas.agriculture.version, 1);
});

test("compatibility: normative initial economy is exactly 240 coins / 8 seeds", () => {
  // Sable88 cross-module rerun: Core initialWorld 0/0 diverges from this
  // normative Agriculture createInitialState; Core must align to 240/8
  // (or Son ratifies otherwise) — Agriculture values are pinned here.
  const s = createInitialState();
  assert.equal(s.economy.coins, 240);
  assert.equal(s.inventory.wheat_seed, 8);
  assert.equal(s.inventory.wheat, 0);
  assert.equal(s.harvests, 0);
  assert.deepEqual(Object.keys(s.plots).sort(), [...TILE_IDS].sort());
  assert.equal(CROPS.wheat.seedPackPrice, 15);
  assert.equal(CROPS.wheat.seedPackSize, 5);
  assert.equal(CROPS.wheat.sellPrice, 12);
  assert.equal(CROPS.wheat.yieldPerHarvest, 1);
  assert.equal(CROPS.wheat.growthTicks, 240);
});

test("compatibility: full cycle economy — plant 8, grow 240, harvest, sell, rebuy", () => {
  let s = createInitialState();
  const tiles = TILE_IDS.slice(0, 8);
  for (const tileId of tiles) {
    s = plant(s, { tileId, cropId: "wheat" }).data;
    s = water(s, { tileId }).data;
  }
  assert.equal(s.inventory.wheat_seed, 0);
  assert.equal(s.economy.coins, 240); // planting/watering are free
  s = advance(s, 239).data;
  for (const tileId of tiles) assert.equal(harvest(s, { tileId }).errorCode, "NOT_READY");
  s = advance(s, 1).data; // exactly 240 watered ticks
  for (const tileId of tiles) s = harvest(s, { tileId }).data;
  assert.equal(s.inventory.wheat, 8);
  assert.equal(s.harvests, 8);
  s = sellWheat(s, { quantity: 8 }).data;
  assert.equal(s.inventory.wheat, 0);
  assert.equal(s.economy.coins, 240 + 8 * 12); // 336
  s = buySeeds(s, { quantity: 10 }).data; // 2 packs x 15
  assert.equal(s.economy.coins, 306);
  assert.equal(s.inventory.wheat_seed, 10);
  assert.equal(validateAgricultureState(s), true);
});

test("compatibility: staggered multi-plot growth stays independent per plot", () => {
  let s = createInitialState();
  s = water(plant(s, { tileId: "3,3", cropId: "wheat" }).data, { tileId: "3,3" }).data;
  s = advance(s, 100).data;
  s = water(plant(s, { tileId: "4,3", cropId: "wheat" }).data, { tileId: "4,3" }).data;
  s = plant(s, { tileId: "5,3", cropId: "wheat" }).data; // dry: never grows
  s = advance(s, 140).data;
  assert.equal(s.plots["3,3"].growthTicks, 240); // ready
  assert.equal(s.plots["4,3"].growthTicks, 140); // not ready
  assert.equal(s.plots["5,3"].growthTicks, 0);
  assert.equal(harvest(s, { tileId: "3,3" }).ok, true);
  assert.equal(harvest(s, { tileId: "4,3" }).errorCode, "NOT_READY");
});

test("compatibility: economy conserved under mixed valid/rejected sequence", () => {
  let s = createInitialState();
  const ops = [
    () => buySeeds(s, { quantity: 5 }),        // -15 coins, +5 seeds
    () => buySeeds(s, { quantity: 7 }),        // rejected: not multiple of 5
    () => sellWheat(s, { quantity: 1 }),       // rejected: no wheat
    () => plant(s, { tileId: "3,3", cropId: "wheat" }),
    () => plant(s, { tileId: "3,3", cropId: "wheat" }), // rejected: occupied
  ];
  for (const op of ops) { const r = op(); if (r.ok) s = r.data; }
  assert.equal(s.economy.coins, 225);
  assert.equal(s.inventory.wheat_seed, 8 + 5 - 1);
  assert.equal(s.inventory.wheat, 0);
  assert.ok(s.economy.coins >= 0 && s.inventory.wheat_seed >= 0);
});

test("compatibility: command catalog is exact slash names with strict schemas", () => {
  assert.deepEqual(Object.keys(COMMANDS).sort(), [
    "agriculture/buy-seeds", "agriculture/harvest", "agriculture/plant",
    "agriculture/sell-wheat", "agriculture/water",
  ]);
  assert.deepEqual(Object.keys(COMMAND_SCHEMAS).sort(), Object.keys(COMMANDS).sort());
  for (const schema of Object.values(COMMAND_SCHEMAS)) {
    assert.equal(schema.additionalProperties, false);
  }
  // Registered growth system stepped 240x equals one advance(240).
  const systems = {};
  register({
    registerCommand: () => {},
    registerSystem: (id, priority, step) => { systems[id] = { priority, step }; },
    registerStateSchema: () => {},
  });
  let stepped = water(planted(), { tileId: "3,3" }).data;
  for (let i = 0; i < 240; i++) stepped = systems["agriculture/growth"].step(stepped, {});
  assert.deepEqual(stepped, grown(240));
});

test("dual-actor: Ren+Calla share one economy; interleaved commands conserve it", () => {
  // Son254 dual-device requirement, Will lane = coherent shared economy.
  // There is exactly one coins/inventory pool for the farm: actor identity
  // authorizes a command, it never forks the wallet. Commands from both
  // characters apply serially against the single shared state.
  let s = createInitialState(); // 240 coins, 8 seeds, shared
  const apply = (r) => { assert.equal(r.ok, true); s = r.data; };
  apply(plant(s, { tileId: "3,3", cropId: "wheat" }));   // Ren plants
  apply(plant(s, { tileId: "4,3", cropId: "wheat" }));   // Calla plants
  apply(water(s, { tileId: "3,3" }));                    // Calla waters Ren's plot
  apply(water(s, { tileId: "4,3" }));                    // Ren waters Calla's plot
  assert.equal(s.inventory.wheat_seed, 6);               // one shared seed pool
  s = advance(s, 240).data;
  apply(harvest(s, { tileId: "4,3" }));                  // Ren harvests either plot
  apply(harvest(s, { tileId: "3,3" }));                  // Calla harvests the other
  assert.equal(s.inventory.wheat, 2);
  apply(sellWheat(s, { quantity: 2 }));                  // either actor sells shared wheat
  assert.equal(s.economy.coins, 240 + 24);
  apply(buySeeds(s, { quantity: 5 }));                   // shared coins fund shared seeds
  assert.equal(s.economy.coins, 249);
  assert.equal(s.inventory.wheat_seed, 11);
  assert.equal(validateAgricultureState(s), true);
});

test("dual-actor: second conflicting command on shared state is rejected, no double-spend", () => {
  // Serialized authority applies one actor's command first; the other
  // actor's now-stale command must fail atomically against the new state.
  let s = createInitialState();
  s.inventory.wheat_seed = 1; s.inventory.wheat = 1; s.economy.coins = 15;
  const renPlant = plant(s, { tileId: "3,3", cropId: "wheat" });
  assert.equal(renPlant.ok, true);
  s = renPlant.data; // last seed consumed by Ren
  assert.deepEqual(plant(s, { tileId: "3,3", cropId: "wheat" }),
    { ok: false, errorCode: "CONFLICT" }); // Calla: occupied tile
  assert.deepEqual(plant(s, { tileId: "4,3", cropId: "wheat" }),
    { ok: false, errorCode: "CONFLICT" }); // Calla: no seeds left in shared pool
  const renSell = sellWheat(s, { quantity: 1 });
  assert.equal(renSell.ok, true);
  s = renSell.data; // shared wheat sold once: 15 + 12 = 27 coins
  assert.equal(s.economy.coins, 27);
  assert.equal(sellWheat(s, { quantity: 1 }).ok, false); // Calla cannot re-sell it
  const renBuy = buySeeds(s, { quantity: 5 }); // 27 - 15 = 12
  assert.equal(renBuy.ok, true);
  s = renBuy.data;
  assert.deepEqual(buySeeds(s, { quantity: 5 }),
    { ok: false, errorCode: "INSUFFICIENT_FUNDS" }); // combined buys cannot overdraw
  assert.equal(s.economy.coins, 12);
  assert.ok(s.economy.coins >= 0 && s.inventory.wheat_seed >= 0 && s.inventory.wheat >= 0);
});

test("dual-actor: double harvest of one plot yields once; growth is actor-independent", () => {
  let s = water(plant(createInitialState(), { tileId: "3,3", cropId: "wheat" }).data,
    { tileId: "3,3" }).data;
  s = advance(s, 240).data; // single simulation authority advances growth once
  const first = harvest(s, { tileId: "3,3" });
  assert.equal(first.ok, true);
  assert.deepEqual(harvest(first.data, { tileId: "3,3" }),
    { ok: false, errorCode: "NOT_READY" }); // second actor gets no duplicate yield
  assert.equal(first.data.inventory.wheat, 1);
  assert.equal(first.data.harvests, 1);
});

// REV6 v0.2.1 (Son257): exact deterministic fixture + bounded replay.
// Isolated test harness only — no new module interface is guessed before
// Son's immutable v0.2.1 pin; the log drives the existing namespace1
// COMMANDS handlers plus advance() ticks, serially, as the single
// authority would order Ren/Calla commands.
const FIXTURE_LOG = Object.freeze([
  { actor: "ren", type: "agriculture/plant", payload: { tileId: "3,3", cropId: "wheat" } },
  { actor: "calla", type: "agriculture/plant", payload: { tileId: "4,3", cropId: "wheat" } },
  { actor: "ren", type: "agriculture/water", payload: { tileId: "3,3" } },
  { actor: "calla", type: "agriculture/water", payload: { tileId: "4,3" } },
  { actor: "server", type: "agriculture/growth", ticks: 240 },
  { actor: "calla", type: "agriculture/harvest", payload: { tileId: "3,3" } },
  { actor: "ren", type: "agriculture/harvest", payload: { tileId: "4,3" } },
  { actor: "ren", type: "agriculture/harvest", payload: { tileId: "4,3" } }, // duplicate: rejected
  { actor: "calla", type: "agriculture/sell-wheat", payload: { quantity: 2 } },
  { actor: "ren", type: "agriculture/buy-seeds", payload: { quantity: 5 } },
]);
const FIXTURE_MAX_ENTRIES = 64; // fixture-local bound, not a contract value

const replayFixture = (log, maxEntries = FIXTURE_MAX_ENTRIES) => {
  if (!Array.isArray(log) || log.length > maxEntries) {
    return { ok: false, errorCode: "REPLAY_TOO_LARGE", receipts: [], state: createInitialState() };
  }
  let state = createInitialState();
  const receipts = [];
  for (const entry of log) {
    const r = entry.type === "agriculture/growth"
      ? advance(state, entry.ticks)
      : COMMANDS[entry.type](state, entry.payload);
    receipts.push(r.ok ? "ok" : r.errorCode);
    if (r.ok) state = r.data; // rejected entries leave state untouched
  }
  return { ok: true, receipts, state };
};

test("rev6 fixture: exact receipts and final shared state, replayed twice", () => {
  const expectedReceipts = [
    "ok", "ok", "ok", "ok", "ok", "ok", "ok", "NOT_READY", "ok", "ok",
  ];
  const a = replayFixture(FIXTURE_LOG);
  const b = replayFixture(JSON.parse(JSON.stringify(FIXTURE_LOG))); // serialized log
  assert.deepEqual(a.receipts, expectedReceipts);
  assert.deepEqual(b, a); // deterministic: no clock/random/ambient input
  assert.equal(a.state.economy.coins, 249); // 240 + 2*12 sell - 15 buy
  assert.deepEqual(a.state.inventory, { wheat_seed: 11, wheat: 0 }); // 8 - 2 + 5
  assert.equal(a.state.harvests, 2);
  for (const plot of Object.values(a.state.plots)) {
    assert.deepEqual(plot, { cropId: null, watered: false, growthTicks: 0 });
  }
  assert.equal(validateAgricultureState(a.state), true);
});

test("rev6 fixture: bounded replay rejects oversized log before applying any entry", () => {
  const oversized = Array.from({ length: FIXTURE_MAX_ENTRIES + 1 }, () => FIXTURE_LOG[0]);
  const r = replayFixture(oversized);
  assert.equal(r.ok, false);
  assert.equal(r.errorCode, "REPLAY_TOO_LARGE");
  assert.deepEqual(r.receipts, []);
  assert.deepEqual(r.state, createInitialState()); // nothing applied
  const atBound = replayFixture(FIXTURE_LOG, FIXTURE_LOG.length);
  assert.equal(atBound.ok, true); // exactly at bound replays
  assert.equal(replayFixture(FIXTURE_LOG, FIXTURE_LOG.length - 1).ok, false);
});
