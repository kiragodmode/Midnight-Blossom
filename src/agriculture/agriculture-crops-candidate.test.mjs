// Versioned crop candidates (Son309/Son316): corn + carrot definitions
// and pure quotes only. Candidates must never leak into namespace1
// state, commands, or schemas before Son ratifies a new content version.
import test from "node:test";
import assert from "node:assert/strict";
import {
  CROPS,
  CROP_CANDIDATES,
  quoteCropCandidate,
  createInitialState,
  validateAgricultureState,
  plant,
  COMMANDS,
  COMMAND_SCHEMAS,
  STATE_SCHEMA,
} from "./index.mjs";

test("candidates: versioned, frozen, pinned corn/carrot definitions", () => {
  assert.equal(CROP_CANDIDATES.contentVersion, "0.2.0-candidate");
  assert.equal(CROP_CANDIDATES.status, "candidate");
  assert.deepEqual(Object.keys(CROP_CANDIDATES.crops).sort(), ["carrot", "corn"]);
  assert.deepEqual(CROP_CANDIDATES.crops.carrot, {
    id: "carrot", seedItem: "carrot_seed", harvestItem: "carrot",
    growthTicks: 160, yieldPerHarvest: 2, seedPackSize: 5,
    seedPackPrice: 20, sellPrice: 5,
  });
  assert.deepEqual(CROP_CANDIDATES.crops.corn, {
    id: "corn", seedItem: "corn_seed", harvestItem: "corn",
    growthTicks: 360, yieldPerHarvest: 2, seedPackSize: 5,
    seedPackPrice: 45, sellPrice: 12,
  });
  assert.ok(Object.isFrozen(CROP_CANDIDATES));
  assert.ok(Object.isFrozen(CROP_CANDIDATES.crops));
  assert.ok(Object.isFrozen(CROP_CANDIDATES.crops.corn));
  // Item ids never collide with the live wheat namespace keys.
  const live = new Set([CROPS.wheat.seedItem, CROPS.wheat.harvestItem]);
  for (const crop of Object.values(CROP_CANDIDATES.crops)) {
    assert.ok(!live.has(crop.seedItem) && !live.has(crop.harvestItem));
    for (const v of [crop.growthTicks, crop.yieldPerHarvest, crop.seedPackSize,
      crop.seedPackPrice, crop.sellPrice]) {
      assert.ok(Number.isSafeInteger(v) && v > 0);
    }
  }
});

test("candidates: quote math is exact for whole packs", () => {
  assert.deepEqual(quoteCropCandidate("carrot", 1), {
    cropId: "carrot", contentVersion: "0.2.0-candidate", status: "candidate",
    packs: 1, seeds: 5, cost: 20, growthTicks: 160,
    harvestUnits: 10, revenue: 50, margin: 30,
  });
  assert.deepEqual(quoteCropCandidate("corn", 2), {
    cropId: "corn", contentVersion: "0.2.0-candidate", status: "candidate",
    packs: 2, seeds: 10, cost: 90, growthTicks: 360,
    harvestUnits: 20, revenue: 240, margin: 150,
  });
  // Margin per watered tick stays near wheat's 0.0375 coins/tick.
  for (const id of ["carrot", "corn"]) {
    const q = quoteCropCandidate(id, 1);
    const perTick = q.margin / (q.seeds * q.growthTicks);
    assert.ok(perTick > 0.03 && perTick < 0.05, `${id} ${perTick}`);
  }
});

test("candidates: quote fails closed on unknown crop or bad packs", () => {
  for (const bad of ["wheat", "potato", "", null, undefined, 7, "__proto__", "constructor"]) {
    assert.equal(quoteCropCandidate(bad, 1), null, String(bad));
  }
  for (const bad of [0, -1, 1.5, NaN, Infinity, "2", null, Number.MAX_SAFE_INTEGER]) {
    assert.equal(quoteCropCandidate("corn", bad), null, String(bad));
  }
});

test("candidates: not plantable and absent from live state/schemas", () => {
  const state = createInitialState();
  assert.deepEqual(state.inventory, { wheat_seed: 8, wheat: 0 });
  assert.ok(validateAgricultureState(state));
  for (const cropId of ["carrot", "corn"]) {
    assert.deepEqual(plant(state, { tileId: "3,3", cropId }),
      { ok: false, errorCode: "INVALID_PAYLOAD" });
  }
  assert.deepEqual(Object.keys(COMMANDS).sort(), [
    "agriculture/buy-seeds", "agriculture/harvest", "agriculture/plant",
    "agriculture/sell-wheat", "agriculture/water",
  ]);
  assert.equal(COMMAND_SCHEMAS["agriculture/plant"].properties.cropId.const, "wheat");
  assert.deepEqual(STATE_SCHEMA.properties.inventory.required, ["wheat_seed", "wheat"]);
  assert.deepEqual(
    STATE_SCHEMA.properties.plots.additionalProperties.properties.cropId.enum,
    ["wheat", null]);
});
