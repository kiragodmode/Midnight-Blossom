import { test } from "node:test";
import assert from "node:assert/strict";
import {
  advance, buySeeds, createInitialState, farmEconomy, farmSummary, harvest,
  plant, plotStage, sellWheat, water,
} from "./index.mjs";

const plot = (growthTicks, watered = true) => ({ cropId: "wheat", watered, growthTicks });

test("feedback: stage boundaries are exact and deterministic", () => {
  assert.deepEqual(plotStage({ cropId: null, watered: false, growthTicks: 0 }),
    { stage: "empty", growthStage: "empty", needsWater: false, progress: 0, ticksRemaining: 240, nextAction: "plant" });
  assert.equal(plotStage(plot(0, false)).stage, "needs-water");
  assert.equal(plotStage(plot(0, false)).nextAction, "water");
  assert.equal(plotStage(plot(79)).stage, "sprout");
  assert.equal(plotStage(plot(80)).stage, "growing");
  assert.equal(plotStage(plot(159)).stage, "growing");
  assert.equal(plotStage(plot(160)).stage, "maturing");
  assert.equal(plotStage(plot(239)).stage, "maturing");
  assert.deepEqual(plotStage(plot(240)),
    { stage: "ready", growthStage: "ready", needsWater: false, progress: 1, ticksRemaining: 0, nextAction: "harvest" });
  assert.equal(plotStage(plot(120)).progress, 0.5);
  assert.equal(plotStage(plot(120)).ticksRemaining, 120);
});

test("feedback: growthStage + needsWater split the dry-plot seam for Interface", () => {
  // Dry plots: stage stays needs-water, growthStage keeps the band.
  for (const [ticks, band] of [[0, "sprout"], [79, "sprout"], [80, "growing"],
    [159, "growing"], [160, "maturing"], [239, "maturing"]]) {
    const dry = plotStage(plot(ticks, false));
    assert.equal(dry.stage, "needs-water");
    assert.equal(dry.growthStage, band);
    assert.equal(dry.needsWater, true);
    assert.equal(dry.nextAction, "water");
    // Watered twin: stage and growthStage agree, no water badge.
    const wet = plotStage(plot(ticks, true));
    assert.equal(wet.stage, band);
    assert.equal(wet.growthStage, band);
    assert.equal(wet.needsWater, false);
    assert.equal(wet.nextAction, "wait");
  }
  // Ready-but-unwatered: harvest wins, no water badge.
  const readyDry = plotStage(plot(240, false));
  assert.equal(readyDry.stage, "ready");
  assert.equal(readyDry.growthStage, "ready");
  assert.equal(readyDry.needsWater, false);
  assert.equal(readyDry.nextAction, "harvest");
  // Empty: both empty, no water badge.
  const empty = plotStage({ cropId: null, watered: false, growthTicks: 0 });
  assert.equal(empty.growthStage, "empty");
  assert.equal(empty.needsWater, false);
});

test("feedback: invalid plots and states yield null, never a guessed stage", () => {
  for (const bad of [null, [], {}, plot(241), plot(-1), plot(1.5),
    { cropId: "rice", watered: true, growthTicks: 0 },
    { cropId: null, watered: true, growthTicks: 0 },
    { cropId: null, watered: false, growthTicks: 5 },
    { cropId: "wheat", watered: "yes", growthTicks: 0 },
    { cropId: "wheat", watered: true, growthTicks: 0, extra: 1 }]) {
    assert.equal(plotStage(bad), null);
  }
  assert.equal(farmSummary(null), null);
  assert.equal(farmSummary({}), null);
});

test("feedback: full plant-water-grow-harvest loop tracks every stage", () => {
  let s = createInitialState();
  assert.deepEqual(farmSummary(s),
    { empty: 18, needsWater: 0, sprout: 0, growing: 0, maturing: 0, ready: 0 });
  s = plant(s, { tileId: "3,3", cropId: "wheat" }).data;
  assert.equal(farmSummary(s).needsWater, 1);
  s = water(s, { tileId: "3,3" }).data;
  assert.equal(farmSummary(s).sprout, 1);
  s = advance(s, 100).data;
  assert.equal(farmSummary(s).growing, 1);
  s = advance(s, 100).data;
  assert.equal(farmSummary(s).maturing, 1);
  s = advance(s, 40).data;
  assert.equal(farmSummary(s).ready, 1);
  s = harvest(s, { tileId: "3,3" }).data;
  assert.equal(farmSummary(s).empty, 18);
});

test("feedback: Ren/Calla order parity — same shared state, same summary", () => {
  // Ren plants, Calla waters vs Calla plants, Ren waters: identical state.
  const a = water(plant(createInitialState(), { tileId: "4,4", cropId: "wheat" }).data,
    { tileId: "4,4" }).data;
  const b = water(plant(createInitialState(), { tileId: "4,4", cropId: "wheat" }).data,
    { tileId: "4,4" }).data;
  assert.deepEqual(advance(a, 90).data, advance(b, 90).data);
  assert.deepEqual(farmSummary(advance(a, 90).data), farmSummary(advance(b, 90).data));
  assert.equal(farmSummary(advance(a, 90).data).growing, 1);
});

test("feedback: unwatered crop never advances stage; summary counts sum to 18", () => {
  let s = plant(createInitialState(), { tileId: "5,5", cropId: "wheat" }).data;
  s = advance(s, 500).data;
  assert.equal(plotStage(s.plots["5,5"]).stage, "needs-water");
  const total = Object.values(farmSummary(s)).reduce((n, v) => n + v, 0);
  assert.equal(total, 18);
});

test("economy: initial wallet figures are exact", () => {
  assert.deepEqual(farmEconomy(createInitialState()), {
    coins: 240, seeds: 8, wheat: 0, harvests: 0,
    seedPackSize: 5, seedPackPrice: 15, wheatPrice: 12,
    canAffordSeedPack: true, maxSeedPacks: 16, maxSeedsAffordable: 80,
    wheatSellValue: 0,
  });
});

test("economy: figures track buy/sell exactly and agree with reducers", () => {
  let s = createInitialState();
  s = buySeeds(s, { quantity: 80 }).data; // spends all 240 coins
  assert.equal(farmEconomy(s).coins, 0);
  assert.equal(farmEconomy(s).seeds, 88);
  assert.equal(farmEconomy(s).canAffordSeedPack, false);
  assert.equal(farmEconomy(s).maxSeedPacks, 0);
  // One coin short of a pack is not affordable; exactly 15 is.
  const short = createInitialState(); short.economy.coins = 14;
  assert.equal(farmEconomy(short).canAffordSeedPack, false);
  const exact = createInitialState(); exact.economy.coins = 15;
  assert.equal(farmEconomy(exact).maxSeedPacks, 1);
  const rich = createInitialState(); rich.inventory.wheat = 7;
  assert.equal(farmEconomy(rich).wheatSellValue, 84);
  const sold = sellWheat(rich, { quantity: 7 }).data;
  assert.equal(farmEconomy(sold).coins, 240 + 84);
  assert.equal(farmEconomy(sold).wheatSellValue, 0);
});

test("economy: invalid or overflowing state yields null, never a guess", () => {
  assert.equal(farmEconomy(null), null);
  assert.equal(farmEconomy({}), null);
  const future = createInitialState(); future.version = 2; // unknown extra field
  assert.equal(farmEconomy(future), null);
  const huge = createInitialState();
  huge.inventory.wheat = Number.MAX_SAFE_INTEGER;
  assert.equal(farmEconomy(huge), null); // sell value would overflow
});

test("economy: upgrade retention — JSON round-trip keeps figures and play", () => {
  let s = plant(createInitialState(), { tileId: "3,3", cropId: "wheat" }).data;
  s = water(s, { tileId: "3,3" }).data;
  s = advance(s, 240).data;
  const restored = JSON.parse(JSON.stringify(s));
  assert.deepEqual(farmEconomy(restored), farmEconomy(s));
  assert.deepEqual(farmSummary(restored), farmSummary(s));
  const after = harvest(restored, { tileId: "3,3" });
  assert.equal(after.ok, true);
  assert.equal(farmEconomy(after.data).wheat, 1);
  assert.equal(farmEconomy(after.data).harvests, 1);
});
