// Son317: versioned crop reducer candidate tests. Candidate only —
// live v1 commands/state must stay wheat-only and unchanged.
import test from "node:test";
import assert from "node:assert/strict";
import {
  CONTENT_MANIFEST_CANDIDATE, createCropCandidateState, migrateToCropCandidateState,
  validateCropCandidateState, reduceCropCandidate, plotStageCandidate,
  createInitialState, plant, COMMANDS,
} from "./index.mjs";

const TILE = "3,3";
function seeded(cropId) {
  let s = createCropCandidateState();
  s.inventory[`${cropId}_seed`] += 5;
  s = reduceCropCandidate(s, { type: "plant", tileId: TILE, cropId }).data;
  s = reduceCropCandidate(s, { type: "water", tileId: TILE }).data;
  return s;
}

test("manifest is sole source: wheat240 carrot160 corn360", () => {
  const c = CONTENT_MANIFEST_CANDIDATE.crops;
  assert.equal(CONTENT_MANIFEST_CANDIDATE.contentVersion, "0.3.0-candidate");
  assert.deepEqual([c.wheat.growthTicks, c.carrot.growthTicks, c.corn.growthTicks], [240, 160, 360]);
  assert.deepEqual([c.carrot.yieldPerHarvest, c.carrot.seedPackPrice, c.carrot.sellPrice], [2, 20, 5]);
  assert.deepEqual([c.corn.yieldPerHarvest, c.corn.seedPackPrice, c.corn.sellPrice], [2, 45, 12]);
});

test("carrot ready exactly at 160, harvest yields 2", () => {
  let s = seeded("carrot");
  s = reduceCropCandidate(s, { type: "advance", ticks: 159 }).data;
  assert.equal(reduceCropCandidate(s, { type: "harvest", tileId: TILE }).ok, false);
  s = reduceCropCandidate(s, { type: "advance", ticks: 1 }).data;
  assert.equal(plotStageCandidate(s.plots[TILE]).stage, "ready");
  const h = reduceCropCandidate(s, { type: "harvest", tileId: TILE });
  assert.equal(h.ok, true);
  assert.equal(h.data.inventory.carrot, 2);
  assert.equal(h.data.plots[TILE].cropId, null);
});

test("corn clamps at 360 and wheat at 240 in candidate reducer", () => {
  for (const [crop, cap] of [["corn", 360], ["wheat", 240]]) {
    let s = seeded(crop);
    s = reduceCropCandidate(s, { type: "advance", ticks: 10000 }).data;
    assert.equal(s.plots[TILE].growthTicks, cap);
    assert.equal(plotStageCandidate(s.plots[TILE]).ticksRemaining, 0);
  }
});

test("buy/sell use manifest pack prices, fail closed on bad quantity", () => {
  let s = createCropCandidateState(); // 240 coins
  s = reduceCropCandidate(s, { type: "buy-seeds", cropId: "corn", quantity: 5 }).data;
  assert.equal(s.economy.coins, 195);
  assert.equal(s.inventory.corn_seed, 5);
  assert.equal(reduceCropCandidate(s, { type: "buy-seeds", cropId: "corn", quantity: 3 }).ok, false);
  s.inventory.carrot = 4;
  s = reduceCropCandidate(s, { type: "sell", cropId: "carrot", quantity: 4 }).data;
  assert.equal(s.economy.coins, 215);
  assert.equal(reduceCropCandidate(s, { type: "sell", cropId: "carrot", quantity: 1 }).ok, false);
});

test("reducer never mutates input; invalid state/action rejected", () => {
  const s = createCropCandidateState();
  const before = JSON.stringify(s);
  reduceCropCandidate(s, { type: "plant", tileId: TILE, cropId: "wheat" });
  assert.equal(JSON.stringify(s), before);
  assert.equal(reduceCropCandidate(s, { type: "plant", tileId: TILE, cropId: "rice" }).ok, false);
  assert.equal(reduceCropCandidate(s, { type: "plant", tileId: "0,0", cropId: "wheat" }).ok, false);
  assert.equal(reduceCropCandidate({ ...s, contentVersion: "0.2.1" }, { type: "advance", ticks: 1 }).ok, false);
  assert.equal(validateCropCandidateState(s), true);
});

test("migration preview preserves v1 values, adds zeroed candidate items", () => {
  const v1 = createInitialState();
  v1.inventory.wheat = 3; v1.economy.coins = 99; v1.harvests = 2;
  const m = migrateToCropCandidateState(v1);
  assert.equal(validateCropCandidateState(m), true);
  assert.deepEqual([m.inventory.wheat, m.inventory.carrot, m.inventory.corn_seed, m.economy.coins, m.harvests], [3, 0, 0, 99, 2]);
  assert.equal(migrateToCropCandidateState({}), null);
});

test("live v1 stays wheat-only: candidate crops not plantable via commands", () => {
  const v1 = createInitialState();
  assert.equal(plant(v1, { tileId: TILE, cropId: "carrot" }).ok, false);
  assert.deepEqual(Object.keys(COMMANDS).sort(), [
    "agriculture/buy-seeds", "agriculture/harvest", "agriculture/plant",
    "agriculture/sell-wheat", "agriculture/water",
  ]);
});

test("plotStageCandidate derives progress from manifest cap", () => {
  assert.deepEqual(
    plotStageCandidate({ cropId: "carrot", watered: true, growthTicks: 80 }),
    { stage: "growing", progress: 0.5, ticksRemaining: 80, nextAction: "wait" },
  );
  assert.equal(plotStageCandidate({ cropId: "corn", watered: true, growthTicks: 361 }), null);
  assert.equal(plotStageCandidate({ cropId: null, watered: false, growthTicks: 0 }).stage, "empty");
});
