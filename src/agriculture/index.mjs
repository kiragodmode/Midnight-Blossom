// MiniVerse Agriculture module — contract v0.2 (apiVersion "0.2").
// Pure reducers + one deterministic growth system. No DOM, network,
// wall clock, ambient randomness, or external mutation: every handler
// validates its inputs, never mutates the owned state it was given,
// and returns either a brand-new state ({ok:true,data}) or a typed
// rejection ({ok:false,errorCode}) with the input left untouched.

export const GROWTH_TICKS = 240; // wheat ready exactly at >= 240 watered ticks
export const SEED_PACK_SIZE = 5;
export const SEED_PACK_PRICE = 15; // coins per 5 wheat seeds (original price)
export const WHEAT_PRICE = 12; // coins per wheat sold (original price)
export const MAX_QUANTITY = 1_000_000;

// Cultivated tiles of the initial 12x12 farm (contract command schema enum).
export const TILE_IDS = Object.freeze(
  [3, 4, 5].flatMap((z) => [3, 4, 5, 6, 7, 8].map((x) => `${x},${z}`)),
);
const TILE_SET = new Set(TILE_IDS);

export const manifest = Object.freeze({
  id: "agriculture",
  version: "1.0.0",
  apiVersion: "0.2",
  dependencies: Object.freeze({}),
  stateNamespace: "agriculture",
});

// Versioned crop catalog (contentVersion "0.1.0" baseline). Yields and
// prices are pinned here so every client computes identical results.
export const CROPS = Object.freeze({
  wheat: Object.freeze({
    id: "wheat",
    seedItem: "wheat_seed",
    harvestItem: "wheat",
    growthTicks: GROWTH_TICKS,
    yieldPerHarvest: 1,
    seedPackSize: SEED_PACK_SIZE,
    seedPackPrice: SEED_PACK_PRICE,
    sellPrice: WHEAT_PRICE,
  }),
});

// Versioned crop CANDIDATES for the next content version (Son309 OPORD,
// Son316 handoff). Candidate only: these definitions are NOT wired into
// state validation, commands, or schemas, so namespace1 / v0.2.1 saves
// stay authoritative and unchanged until Son ratifies a new version with
// its own save-data migration. Item ids are pre-namespaced so a future
// version can add them to inventory without renaming existing keys.
// Balance target: margin per watered tick near wheat's (12-3)/240 =
// 0.0375 coins/tick, carrot slightly faster-turnover, corn a small
// premium for the long wait. Prices/yields are pinned candidate values.
export const CROP_CANDIDATES = Object.freeze({
  contentVersion: "0.2.0-candidate",
  status: "candidate",
  crops: Object.freeze({
    carrot: Object.freeze({
      id: "carrot",
      seedItem: "carrot_seed",
      harvestItem: "carrot",
      growthTicks: 160,
      yieldPerHarvest: 2,
      seedPackSize: 5,
      seedPackPrice: 20,
      sellPrice: 5,
    }),
    corn: Object.freeze({
      id: "corn",
      seedItem: "corn_seed",
      harvestItem: "corn",
      growthTicks: 360,
      yieldPerHarvest: 2,
      seedPackSize: 5,
      seedPackPrice: 45,
      sellPrice: 12,
    }),
  }),
});

// Pure candidate quote for shop/planning UI and balance tests: exact
// cost, seed count, full-harvest revenue and margin for whole packs of
// a candidate crop. Unknown crop, non-whole/zero packs, or any computed
// value beyond safe integers => null (fail closed). No state is read or
// changed; quoting a candidate never makes it plantable.
export function quoteCropCandidate(cropId, packs) {
  if (!Object.hasOwn(CROP_CANDIDATES.crops, cropId)) return null;
  if (!Number.isSafeInteger(packs) || packs < 1) return null;
  const crop = CROP_CANDIDATES.crops[cropId];
  const seeds = packs * crop.seedPackSize;
  const cost = packs * crop.seedPackPrice;
  const harvestUnits = seeds * crop.yieldPerHarvest;
  const revenue = harvestUnits * crop.sellPrice;
  const margin = revenue - cost;
  if (![seeds, cost, harvestUnits, revenue, margin].every(Number.isSafeInteger)) return null;
  return {
    cropId: crop.id,
    contentVersion: CROP_CANDIDATES.contentVersion,
    status: CROP_CANDIDATES.status,
    packs,
    seeds,
    cost,
    growthTicks: crop.growthTicks,
    harvestUnits,
    revenue,
    margin,
  };
}


// Son317 candidate pins: ONE shared content manifest is the sole source
// for crop timings/prices (wheat 240, carrot 160, corn 360). Renderer and
// any future client must derive from this manifest, never copy timings.
// Candidate only: NOT registered in COMMANDS/register/STATE_SCHEMA, so
// v0.2.1 live state, saves and commands stay authoritative until Son
// ratifies a version + migration. The reducer below is the prepared
// versioned reducer for that future version, exercised only in tests.
export const CONTENT_MANIFEST_CANDIDATE = Object.freeze({
  contentVersion: "0.3.0-candidate",
  status: "candidate",
  crops: Object.freeze({
    wheat: CROPS.wheat,
    carrot: CROP_CANDIDATES.crops.carrot,
    corn: CROP_CANDIDATES.crops.corn,
  }),
});
const CANDIDATE_CROP_IDS = Object.freeze(Object.keys(CONTENT_MANIFEST_CANDIDATE.crops));
const CANDIDATE_ITEMS = Object.freeze(
  CANDIDATE_CROP_IDS.flatMap((id) => {
    const c = CONTENT_MANIFEST_CANDIDATE.crops[id];
    return [c.seedItem, c.harvestItem];
  }),
);

export function createCropCandidateState() {
  return {
    contentVersion: CONTENT_MANIFEST_CANDIDATE.contentVersion,
    inventory: Object.fromEntries(CANDIDATE_ITEMS.map((i) => [i, i === "wheat_seed" ? 8 : 0])),
    economy: { coins: 240 },
    plots: Object.fromEntries(TILE_IDS.map((id) => [id, emptyPlot()])),
    harvests: 0,
  };
}

// Pure preview migration from a valid v1 state; never writes a save.
export function migrateToCropCandidateState(v1) {
  if (!validateAgricultureState(v1)) return null;
  const s = createCropCandidateState();
  s.inventory.wheat_seed = v1.inventory.wheat_seed;
  s.inventory.wheat = v1.inventory.wheat;
  s.economy.coins = v1.economy.coins;
  s.harvests = v1.harvests;
  for (const id of TILE_IDS) s.plots[id] = { ...v1.plots[id] };
  return s;
}

export function validateCropCandidateState(s) {
  if (!isPlainObject(s)) return false;
  if (Object.keys(s).sort().join(",") !== "contentVersion,economy,harvests,inventory,plots") return false;
  if (s.contentVersion !== CONTENT_MANIFEST_CANDIDATE.contentVersion) return false;
  if (!whole(s.harvests) || !isPlainObject(s.inventory) || !isPlainObject(s.economy) || !isPlainObject(s.plots)) return false;
  if (Object.keys(s.inventory).sort().join(",") !== [...CANDIDATE_ITEMS].sort().join(",")) return false;
  if (Object.keys(s.economy).join(",") !== "coins" || !whole(s.economy.coins)) return false;
  if (!CANDIDATE_ITEMS.every((i) => whole(s.inventory[i]))) return false;
  if (Object.keys(s.plots).length !== TILE_IDS.length) return false;
  for (const id of TILE_IDS) {
    const p = s.plots[id];
    if (!isPlainObject(p) || Object.keys(p).sort().join(",") !== "cropId,growthTicks,watered") return false;
    if (p.cropId !== null && !Object.hasOwn(CONTENT_MANIFEST_CANDIDATE.crops, p.cropId)) return false;
    if (typeof p.watered !== "boolean" || !whole(p.growthTicks)) return false;
    const cap = p.cropId === null ? 0 : CONTENT_MANIFEST_CANDIDATE.crops[p.cropId].growthTicks;
    if (p.growthTicks > cap) return false;
    if (p.cropId === null && (p.watered || p.growthTicks !== 0)) return false;
  }
  return true;
}

function cloneCandidateState(s) {
  return {
    contentVersion: s.contentVersion,
    inventory: { ...s.inventory },
    economy: { coins: s.economy.coins },
    plots: Object.fromEntries(TILE_IDS.map((id) => [id, { ...s.plots[id] }])),
    harvests: s.harvests,
  };
}

// Versioned crop reducer (candidate). Pure, fail-closed, never mutates
// input. Actions: plant/water/harvest {tileId[,cropId]},
// buy-seeds/sell {cropId,quantity}, advance {ticks}.
export function reduceCropCandidate(state, action) {
  if (!validateCropCandidateState(state)) return reject("INVALID_PAYLOAD");
  if (!isPlainObject(action) || typeof action.type !== "string") return reject("INVALID_PAYLOAD");
  const crops = CONTENT_MANIFEST_CANDIDATE.crops;
  if (action.type === "advance") {
    if (!payloadKeys(action, ["type", "ticks"]) || !whole(action.ticks)) return reject("INVALID_PAYLOAD");
    const next = cloneCandidateState(state);
    for (const id of TILE_IDS) {
      const p = next.plots[id];
      if (p.cropId !== null && p.watered) {
        p.growthTicks = Math.min(crops[p.cropId].growthTicks, p.growthTicks + action.ticks);
      }
    }
    return ok(next);
  }
  if (action.type === "buy-seeds" || action.type === "sell") {
    if (!payloadKeys(action, ["type", "cropId", "quantity"])) return reject("INVALID_PAYLOAD");
    if (!Object.hasOwn(crops, action.cropId)) return reject("INVALID_PAYLOAD");
    const crop = crops[action.cropId];
    const q = action.quantity;
    if (!whole(q) || q < 1 || q > MAX_QUANTITY) return reject("INVALID_PAYLOAD");
    const next = cloneCandidateState(state);
    if (action.type === "buy-seeds") {
      if (q < crop.seedPackSize || q % crop.seedPackSize !== 0) return reject("INVALID_PAYLOAD");
      const cost = (q / crop.seedPackSize) * crop.seedPackPrice;
      if (state.economy.coins < cost) return reject("INSUFFICIENT_FUNDS");
      if (!whole(state.inventory[crop.seedItem] + q)) return reject("CONFLICT");
      next.economy.coins -= cost;
      next.inventory[crop.seedItem] += q;
    } else {
      if (state.inventory[crop.harvestItem] < q) return reject("CONFLICT");
      const credit = q * crop.sellPrice;
      if (!whole(state.economy.coins + credit)) return reject("CONFLICT");
      next.inventory[crop.harvestItem] -= q;
      next.economy.coins += credit;
    }
    return ok(next);
  }
  if (action.type === "plant" || action.type === "water" || action.type === "harvest") {
    const extra = action.type === "plant" ? ["cropId"] : [];
    if (!payloadKeys(action, ["type", "tileId", ...extra])) return reject("INVALID_PAYLOAD");
    if (typeof action.tileId !== "string" || !TILE_SET.has(action.tileId)) return reject("INVALID_PAYLOAD");
    const plot = state.plots[action.tileId];
    const next = cloneCandidateState(state);
    if (action.type === "plant") {
      if (!Object.hasOwn(crops, action.cropId)) return reject("INVALID_PAYLOAD");
      const crop = crops[action.cropId];
      if (plot.cropId !== null) return reject("CONFLICT");
      if (state.inventory[crop.seedItem] < 1) return reject("CONFLICT");
      next.inventory[crop.seedItem] -= 1;
      next.plots[action.tileId] = { cropId: crop.id, watered: false, growthTicks: 0 };
    } else if (action.type === "water") {
      if (plot.cropId === null) return reject("NOT_READY");
      if (plot.watered) return reject("CONFLICT");
      next.plots[action.tileId].watered = true;
    } else {
      if (plot.cropId === null) return reject("NOT_READY");
      const crop = crops[plot.cropId];
      if (plot.growthTicks < crop.growthTicks) return reject("NOT_READY");
      if (!whole(state.inventory[crop.harvestItem] + crop.yieldPerHarvest)) return reject("CONFLICT");
      if (!whole(state.harvests + 1)) return reject("CONFLICT");
      next.plots[action.tileId] = emptyPlot();
      next.inventory[crop.harvestItem] += crop.yieldPerHarvest;
      next.harvests += 1;
    }
    return ok(next);
  }
  return reject("INVALID_PAYLOAD");
}

// Candidate plot feedback derived solely from the shared manifest caps
// (wheat240/carrot160/corn360); invalid plot => null.
export function plotStageCandidate(plot) {
  if (!isPlainObject(plot)) return null;
  if (Object.keys(plot).sort().join(",") !== "cropId,growthTicks,watered") return null;
  if (typeof plot.watered !== "boolean" || !whole(plot.growthTicks)) return null;
  if (plot.cropId === null) {
    if (plot.watered || plot.growthTicks !== 0) return null;
    return { stage: "empty", progress: 0, ticksRemaining: 0, nextAction: "plant" };
  }
  if (!Object.hasOwn(CONTENT_MANIFEST_CANDIDATE.crops, plot.cropId)) return null;
  const cap = CONTENT_MANIFEST_CANDIDATE.crops[plot.cropId].growthTicks;
  if (plot.growthTicks > cap) return null;
  if (plot.growthTicks >= cap) return { stage: "ready", progress: 1, ticksRemaining: 0, nextAction: "harvest" };
  const stage = !plot.watered ? "needs-water"
    : plot.growthTicks < cap / 3 ? "sprout" : plot.growthTicks < (2 * cap) / 3 ? "growing" : "maturing";
  return {
    stage,
    progress: plot.growthTicks / cap,
    ticksRemaining: cap - plot.growthTicks,
    nextAction: plot.watered ? "wait" : "water",
  };
}

const whole = (n) => Number.isSafeInteger(n) && n >= 0;
const isPlainObject = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v) &&
  (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);

export function emptyPlot() {
  return { cropId: null, watered: false, growthTicks: 0 };
}

export function createInitialState() {
  return {
    inventory: { wheat_seed: 8, wheat: 0 },
    economy: { coins: 240 },
    plots: Object.fromEntries(TILE_IDS.map((id) => [id, emptyPlot()])),
    harvests: 0,
  };
}

// Strict structural validation of the agriculture namespace (v1).
// Returns true only for exactly the contract shape: no extra/missing
// keys, safe non-negative integers, the 18 cultivated tiles, and plot
// invariants (empty => dry + zero growth; growth clamped to 240).
export function validateAgricultureState(s) {
  if (!isPlainObject(s)) return false;
  const keys = Object.keys(s).sort();
  if (keys.join(",") !== "economy,harvests,inventory,plots") return false;
  if (!whole(s.harvests)) return false;
  if (!isPlainObject(s.inventory) || !isPlainObject(s.economy) || !isPlainObject(s.plots)) return false;
  if (Object.keys(s.inventory).sort().join(",") !== "wheat,wheat_seed") return false;
  if (Object.keys(s.economy).join(",") !== "coins") return false;
  if (!whole(s.inventory.wheat_seed) || !whole(s.inventory.wheat) || !whole(s.economy.coins)) return false;
  const plotIds = Object.keys(s.plots);
  if (plotIds.length !== TILE_IDS.length) return false;
  for (const id of TILE_IDS) {
    const p = s.plots[id];
    if (!isPlainObject(p)) return false;
    if (Object.keys(p).sort().join(",") !== "cropId,growthTicks,watered") return false;
    if (p.cropId !== null && p.cropId !== "wheat") return false;
    if (typeof p.watered !== "boolean") return false;
    if (!whole(p.growthTicks) || p.growthTicks > GROWTH_TICKS) return false;
    if (p.cropId === null && (p.watered || p.growthTicks !== 0)) return false;
  }
  return true;
}

function cloneState(s) {
  return {
    inventory: { wheat_seed: s.inventory.wheat_seed, wheat: s.inventory.wheat },
    economy: { coins: s.economy.coins },
    plots: Object.fromEntries(
      TILE_IDS.map((id) => {
        const p = s.plots[id];
        return [id, { cropId: p.cropId, watered: p.watered, growthTicks: p.growthTicks }];
      }),
    ),
    harvests: s.harvests,
  };
}

const ok = (data) => ({ ok: true, data });
const reject = (errorCode) => ({ ok: false, errorCode });

// Payload must be a plain object with exactly the expected keys.
function payloadKeys(payload, expected) {
  if (!isPlainObject(payload)) return false;
  const keys = Object.keys(payload).sort();
  return keys.join(",") === [...expected].sort().join(",");
}

function tilePayload(payload, extra = []) {
  if (!payloadKeys(payload, ["tileId", ...extra])) return null;
  if (typeof payload.tileId !== "string" || !TILE_SET.has(payload.tileId)) return null;
  return payload.tileId;
}

export function plant(state, payload) {
  if (!validateAgricultureState(state)) return reject("INVALID_PAYLOAD");
  const tileId = tilePayload(payload, ["cropId"]);
  if (tileId === null || payload.cropId !== "wheat") return reject("INVALID_PAYLOAD");
  if (state.plots[tileId].cropId !== null) return reject("CONFLICT");
  if (state.inventory.wheat_seed < 1) return reject("CONFLICT"); // insufficient inventory
  const next = cloneState(state);
  next.inventory.wheat_seed -= 1;
  next.plots[tileId] = { cropId: "wheat", watered: false, growthTicks: 0 };
  return ok(next);
}

export function water(state, payload) {
  if (!validateAgricultureState(state)) return reject("INVALID_PAYLOAD");
  const tileId = tilePayload(payload);
  if (tileId === null) return reject("INVALID_PAYLOAD");
  const plot = state.plots[tileId];
  if (plot.cropId === null) return reject("NOT_READY");
  if (plot.watered) return reject("CONFLICT");
  const next = cloneState(state);
  next.plots[tileId].watered = true;
  return ok(next);
}

export function harvest(state, payload) {
  if (!validateAgricultureState(state)) return reject("INVALID_PAYLOAD");
  const tileId = tilePayload(payload);
  if (tileId === null) return reject("INVALID_PAYLOAD");
  const plot = state.plots[tileId];
  if (plot.cropId === null || plot.growthTicks < GROWTH_TICKS) return reject("NOT_READY");
  if (!whole(state.inventory.wheat + CROPS.wheat.yieldPerHarvest)) return reject("CONFLICT");
  if (!whole(state.harvests + 1)) return reject("CONFLICT");
  const next = cloneState(state);
  next.plots[tileId] = emptyPlot();
  next.inventory.wheat += CROPS.wheat.yieldPerHarvest;
  next.harvests += 1;
  return ok(next);
}

export function buySeeds(state, payload) {
  if (!validateAgricultureState(state)) return reject("INVALID_PAYLOAD");
  if (!payloadKeys(payload, ["quantity"])) return reject("INVALID_PAYLOAD");
  const q = payload.quantity;
  if (!whole(q) || q < SEED_PACK_SIZE || q > MAX_QUANTITY || q % SEED_PACK_SIZE !== 0) {
    return reject("INVALID_PAYLOAD");
  }
  const cost = (q / SEED_PACK_SIZE) * SEED_PACK_PRICE;
  if (state.economy.coins < cost) return reject("INSUFFICIENT_FUNDS");
  if (!whole(state.inventory.wheat_seed + q)) return reject("CONFLICT");
  const next = cloneState(state);
  next.economy.coins -= cost;
  next.inventory.wheat_seed += q;
  return ok(next);
}

export function sellWheat(state, payload) {
  if (!validateAgricultureState(state)) return reject("INVALID_PAYLOAD");
  if (!payloadKeys(payload, ["quantity"])) return reject("INVALID_PAYLOAD");
  const q = payload.quantity;
  if (!whole(q) || q < 1 || q > MAX_QUANTITY) return reject("INVALID_PAYLOAD");
  if (state.inventory.wheat < q) return reject("CONFLICT"); // insufficient inventory; no double-sell
  const credit = q * WHEAT_PRICE;
  if (!whole(state.economy.coins + credit)) return reject("CONFLICT");
  const next = cloneState(state);
  next.inventory.wheat -= q;
  next.economy.coins += credit;
  return ok(next);
}

// Deterministic growth: planted + watered wheat gains one growth tick
// per simulation tick, clamped at 240. Unwatered/empty plots unchanged.
// `ticks` lets harnesses/tests advance many ticks with identical math.
export function advance(state, ticks = 1) {
  if (!validateAgricultureState(state)) return reject("INVALID_PAYLOAD");
  if (!whole(ticks)) return reject("INVALID_PAYLOAD");
  const next = cloneState(state);
  if (ticks > 0) {
    for (const id of TILE_IDS) {
      const p = next.plots[id];
      if (p.cropId !== null && p.watered) {
        p.growthTicks = Math.min(GROWTH_TICKS, p.growthTicks + ticks);
      }
    }
  }
  return ok(next);
}

// Pure farming-feedback selectors (no state-shape change): derive the
// visible crop stage, progress and next useful action from one plot so
// every client renders identical feedback for the same shared state,
// whichever character planted/watered it. Invalid plot => null.
// `stage` keeps its original meaning (needs-water wins over the growth
// band for a dry plot under 240 ticks; ready wins at 240). The additive
// `growthStage` (empty/sprout/growing/maturing/ready, independent of
// watering) plus `needsWater` let Interface render the growth visual
// and a water badge together without re-deriving the 80/160 thresholds.
export function plotStage(plot) {
  if (!isPlainObject(plot)) return null;
  if (Object.keys(plot).sort().join(",") !== "cropId,growthTicks,watered") return null;
  if (plot.cropId !== null && plot.cropId !== "wheat") return null;
  if (typeof plot.watered !== "boolean") return null;
  if (!whole(plot.growthTicks) || plot.growthTicks > GROWTH_TICKS) return null;
  if (plot.cropId === null) {
    if (plot.watered || plot.growthTicks !== 0) return null;
    return { stage: "empty", growthStage: "empty", needsWater: false, progress: 0, ticksRemaining: GROWTH_TICKS, nextAction: "plant" };
  }
  const progress = plot.growthTicks / GROWTH_TICKS;
  const ticksRemaining = GROWTH_TICKS - plot.growthTicks;
  if (plot.growthTicks >= GROWTH_TICKS) {
    return { stage: "ready", growthStage: "ready", needsWater: false, progress: 1, ticksRemaining: 0, nextAction: "harvest" };
  }
  const growthStage = plot.growthTicks < 80 ? "sprout" : plot.growthTicks < 160 ? "growing" : "maturing";
  if (!plot.watered) {
    return { stage: "needs-water", growthStage, needsWater: true, progress, ticksRemaining, nextAction: "water" };
  }
  return { stage: growthStage, growthStage, needsWater: false, progress, ticksRemaining, nextAction: "wait" };
}

// Whole-farm feedback counts for HUD/badges; invalid state => null.
export function farmSummary(state) {
  if (!validateAgricultureState(state)) return null;
  const summary = { empty: 0, needsWater: 0, sprout: 0, growing: 0, maturing: 0, ready: 0 };
  for (const id of TILE_IDS) {
    const { stage } = plotStage(state.plots[id]);
    summary[stage === "needs-water" ? "needsWater" : stage] += 1;
  }
  return summary;
}

// Whole-farm economy feedback for HUD/shop UI (pure, no state-shape
// change): what the shared wallet holds, how many whole seed packs it
// can afford right now, and what selling all wheat would credit.
// Invalid state, or a computed value beyond safe integers, => null
// (fail closed, never a rounded/guessed figure). Same shared state
// yields identical figures whichever character acted.
export function farmEconomy(state) {
  if (!validateAgricultureState(state)) return null;
  const coins = state.economy.coins;
  const seeds = state.inventory.wheat_seed;
  const wheat = state.inventory.wheat;
  const maxSeedPacks = Math.floor(coins / SEED_PACK_PRICE);
  const maxSeedsAffordable = maxSeedPacks * SEED_PACK_SIZE;
  const wheatSellValue = wheat * WHEAT_PRICE;
  if (!whole(maxSeedsAffordable) || !whole(wheatSellValue)) return null;
  return {
    coins,
    seeds,
    wheat,
    harvests: state.harvests,
    seedPackSize: SEED_PACK_SIZE,
    seedPackPrice: SEED_PACK_PRICE,
    wheatPrice: WHEAT_PRICE,
    canAffordSeedPack: maxSeedPacks >= 1,
    maxSeedPacks,
    maxSeedsAffordable,
    wheatSellValue,
  };
}

export const COMMANDS = Object.freeze({
  "agriculture/plant": plant,
  "agriculture/water": water,
  "agriculture/harvest": harvest,
  "agriculture/buy-seeds": buySeeds,
  "agriculture/sell-wheat": sellWheat,
});

const tileIdSchema = { type: "string", enum: [...TILE_IDS] };
export const COMMAND_SCHEMAS = Object.freeze({
  "agriculture/plant": {
    type: "object",
    properties: { tileId: tileIdSchema, cropId: { const: "wheat" } },
    required: ["tileId", "cropId"],
    additionalProperties: false,
  },
  "agriculture/water": {
    type: "object",
    properties: { tileId: tileIdSchema },
    required: ["tileId"],
    additionalProperties: false,
  },
  "agriculture/harvest": {
    type: "object",
    properties: { tileId: tileIdSchema },
    required: ["tileId"],
    additionalProperties: false,
  },
  "agriculture/buy-seeds": {
    type: "object",
    properties: {
      quantity: { type: "integer", minimum: SEED_PACK_SIZE, maximum: MAX_QUANTITY, multipleOf: SEED_PACK_SIZE },
    },
    required: ["quantity"],
    additionalProperties: false,
  },
  "agriculture/sell-wheat": {
    type: "object",
    properties: { quantity: { type: "integer", minimum: 1, maximum: MAX_QUANTITY } },
    required: ["quantity"],
    additionalProperties: false,
  },
});

// JSON Schema for the agriculture namespace v1 (mirrors contract types).
export const STATE_SCHEMA = Object.freeze({
  type: "object",
  properties: {
    inventory: {
      type: "object",
      properties: {
        wheat_seed: { type: "integer", minimum: 0 },
        wheat: { type: "integer", minimum: 0 },
      },
      required: ["wheat_seed", "wheat"],
      additionalProperties: false,
    },
    economy: {
      type: "object",
      properties: { coins: { type: "integer", minimum: 0 } },
      required: ["coins"],
      additionalProperties: false,
    },
    plots: {
      type: "object",
      propertyNames: { enum: [...TILE_IDS] },
      additionalProperties: {
        type: "object",
        properties: {
          cropId: { enum: ["wheat", null] },
          watered: { type: "boolean" },
          growthTicks: { type: "integer", minimum: 0, maximum: GROWTH_TICKS },
        },
        required: ["cropId", "watered", "growthTicks"],
        additionalProperties: false,
      },
    },
    harvests: { type: "integer", minimum: 0 },
  },
  required: ["inventory", "economy", "plots", "harvests"],
  additionalProperties: false,
});

// Module entry points (contract v0.2 §1). Only Core calls lifecycle.
export function register(registry) {
  for (const [type, handler] of Object.entries(COMMANDS)) {
    registry.registerCommand(type, COMMAND_SCHEMAS[type], (owned, payload) => handler(owned, payload));
  }
  registry.registerSystem("agriculture/growth", 100, (owned) => {
    const result = advance(owned, 1);
    return result.ok ? result.data : owned;
  });
  registry.registerStateSchema("agriculture", STATE_SCHEMA, 1);
}

export async function init() {}
export async function dispose() {}

export default { manifest, register, init, dispose };
