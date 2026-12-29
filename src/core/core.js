// MiniVerse Core — module contract v0.2.1 (Atlas lane: src/core).
// Exact contract: kiragodmode/Midnight-Blossom commit
// f7f83fea0b81af23217c3999a51cad3c11b957a5 contracts/v0.2.1/ (plan
// miniverse-operation-genesis-20261229 REV7), extending immutable base v0.2
// 8a91552328f6fa1735d5f31133b998bcceea21c1. Core namespace version 2:
// positions/targets indexed by stable slot IDs ren/calla, no global
// activeCharacter; core/move acts only for the verified actor context.
// Deterministic: 20Hz tick, integer subunit movement, xorshift32,
// FIFO command queue applied at tick start, durable-receipt semantics
// (in-memory store here; IndexedDB transaction is the Cloud lane boundary),
// split tick/commandRevision/storageRevision, standard error codes.
// No DOM, network, wall clock or ambient randomness.

export const manifest = Object.freeze({
  id: "core",
  version: "0.2.1",
  apiVersion: "0.2",
  dependencies: Object.freeze({}),
  stateNamespace: "core",
});

export const GRID_SIZE = 12;
export const TILE_W = 64;
export const TILE_H = 32;
export const TICK_MS = 50; // 20 ticks/sec
export const MAX_TICKS_PER_FRAME = 5; // excess real-time backlog discarded
export const MAX_PENDING_TICKS = 25; // bound on scheduled-but-undurable ticks
export const SUBUNITS = 1000; // integer subunits per tile
export const MAP_SUBUNITS = GRID_SIZE * SUBUNITS; // 12000
export const MOVE_PER_TICK = 135;
export const EVENTS = Object.freeze(["state:changed", "command:rejected", "save:status"]);
export const ERRORS = Object.freeze([
  "INVALID_PAYLOAD", "UNAUTHORIZED", "INSUFFICIENT_FUNDS", "NOT_READY",
  "STALE_REVISION", "CONFLICT", "INCOMPATIBLE_VERSION", "COMMAND_ID_REUSE",
]);

const clone = (v) => JSON.parse(JSON.stringify(v));
const deepFreeze = (v) => {
  if (v && typeof v === "object") {
    for (const k of Object.keys(v)) deepFreeze(v[k]);
    Object.freeze(v);
  }
  return v;
};
const isInt = (v) => Number.isSafeInteger(v);
export const inBoundsSubunits = (x, z) =>
  isInt(x) && isInt(z) && x >= 0 && z >= 0 && x <= MAP_SUBUNITS && z <= MAP_SUBUNITS;
export const tileId = (x, z) => `${x},${z}`; // integer tile indexes

// Canonical JSON fingerprint (contract schema.mjs semantics): sorted keys,
// JSON primitives only; NaN/Infinity/undefined/functions throw.
export function canonical(x) {
  if (x === null || typeof x === "boolean" || typeof x === "string") return JSON.stringify(x);
  if (typeof x === "number" && Number.isFinite(x)) return JSON.stringify(x);
  if (Array.isArray(x)) return "[" + x.map(canonical).join(",") + "]";
  if (x && typeof x === "object" && Object.getPrototypeOf(x) === Object.prototype)
    return "{" + Object.keys(x).sort().map((k) => JSON.stringify(k) + ":" + canonical(x[k])).join(",") + "}";
  throw new Error("INVALID_PAYLOAD");
}

// Stable, bounded, opaque operation IDs (Son255): Cloud requires
// /^[A-Za-z0-9_-]{1,64}$/; colon-joined IDs were rejected. Deterministic
// double cyrb53 hash scoped by world+kind+key, so an idempotent retry
// replays the exact same ID and distinct worlds/commands/ticks differ.
export function operationId(kind, worldId, key) {
  const str = `${worldId}\0${kind}\0${key}`;
  const hash = (seed) => {
    let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
  };
  const tag = kind === "tick" ? `mv-tick${key}-` : "mv-cmd-";
  return (tag + hash(0) + hash(1)).slice(0, 64);
}

// Isometric transforms (float allowed for camera/interpolation only).
export function tileToScreen(x, z, camera = { x: 0, y: 0 }) {
  return { x: camera.x + ((x - z) * TILE_W) / 2, y: camera.y + ((x + z) * TILE_H) / 2 };
}
export function screenToTile(px, py, camera = { x: 0, y: 0 }) {
  const dx = (px - camera.x) / (TILE_W / 2);
  const dy = (py - camera.y) / (TILE_H / 2);
  return { x: (dx + dy) / 2, z: (dy - dx) / 2 };
}
export function clampCamera(camera, viewW, viewH) {
  const worldW = GRID_SIZE * TILE_W, worldH = GRID_SIZE * TILE_H;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  return {
    x: clamp(camera.x, Math.min(0, viewW - worldW), Math.max(0, viewW - worldW) + worldW / 2),
    y: clamp(camera.y, Math.min(0, viewH - worldH), Math.max(0, viewH - worldH)),
  };
}

// xorshift32 (contract schema.mjs rng): nonzero uint32 state, persisted in world.seed.
export function rngNext(s) {
  if (!Number.isInteger(s) || s < 1 || s > 4294967295) throw new Error("INVALID_SEED");
  s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
  return s >>> 0;
}

// Exact integer movement one tick toward target (contract move1 semantics).
const isqrt = (n) => { let lo = 0n, hi = n + 1n; while (hi - lo > 1n) { const m = (lo + hi) >> 1n; if (m * m <= n) lo = m; else hi = m; } return lo; };
const roundDiv = (n, d) => { const a = n < 0n ? -n : n; const q = (2n * a + d) / (2n * d); return n < 0n ? -q : q; };
export function moveStep(p, target) {
  const dx = BigInt(target.x - p.x), dz = BigInt(target.z - p.z);
  const d2 = dx * dx + dz * dz;
  if (d2 <= BigInt(MOVE_PER_TICK) ** 2n) return { x: target.x, z: target.z };
  const d = isqrt(d2);
  const clamp = (n) => Math.max(0, Math.min(MAP_SUBUNITS, n));
  return {
    x: clamp(p.x + Number(roundDiv(dx * BigInt(MOVE_PER_TICK), d))),
    z: clamp(p.z + Number(roundDiv(dz * BigInt(MOVE_PER_TICK), d))),
  };
}

// Stable topological order, lexicographic ID tie-break; duplicate IDs, wrong
// apiVersion, missing/version-mismatched or cyclic dependencies throw.
export function topoSort(manifests) {
  const m = new Map();
  for (const x of manifests) {
    if (!x || typeof x.id !== "string" || m.has(x.id) || x.apiVersion !== "0.2")
      throw new Error("INCOMPATIBLE_VERSION");
    m.set(x.id, x);
  }
  for (const x of m.values())
    for (const [id, v] of Object.entries(x.dependencies ?? {}))
      if (!m.has(id) || m.get(id).version !== v) throw new Error("INCOMPATIBLE_VERSION");
  const out = [], done = new Set();
  while (out.length < m.size) {
    const next = [...m.values()]
      .filter((x) => !done.has(x.id) && Object.keys(x.dependencies ?? {}).every((id) => done.has(id)))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0];
    if (!next) throw new Error("CONFLICT"); // cycle
    out.push(next.id); done.add(next.id);
  }
  return out;
}

// Strict boundary validation (world-v2 / command schemas, contract 8a915523).
// Future schema versions are incompatible, never silently hydrated.
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const exactKeys = (v, keys) =>
  isObj(v) && Object.keys(v).length === keys.length && keys.every((k) => k in v);
const whole = (v) => Number.isSafeInteger(v) && v >= 0;
const PLOT_KEYS = [];
for (let z = 3; z <= 5; z++) for (let x = 3; x <= 8; x++) PLOT_KEYS.push(`${x},${z}`);
export const PLOT_TILE_IDS = Object.freeze([...PLOT_KEYS]);

export const CHARACTER_IDS = Object.freeze(["ren", "calla"]); // slot 0, slot 1

export function validateCoreData(d) {
  // Core namespace v2 (contract v0.2.1): no activeCharacter; both slots
  // always present, indexed by stable IDs.
  if (!exactKeys(d, ["positions", "movementTargets"])) return false;
  if (!exactKeys(d.positions, [...CHARACTER_IDS])) return false;
  for (const c of CHARACTER_IDS)
    if (!exactKeys(d.positions[c], ["x", "z"]) ||
        !inBoundsSubunits(d.positions[c].x, d.positions[c].z)) return false;
  if (!isObj(d.movementTargets) ||
      !Object.keys(d.movementTargets).every((k) => CHARACTER_IDS.includes(k)))
    return false;
  for (const t of Object.values(d.movementTargets))
    if (!exactKeys(t, ["x", "z"]) || !inBoundsSubunits(t.x, t.z)) return false;
  return true;
}

// Legacy Core namespace v1 shape, accepted only as migration input.
export function validateCore1Data(d) {
  if (!exactKeys(d, ["activeCharacter", "positions", "movementTargets"])) return false;
  if (d.activeCharacter !== "Ren" && d.activeCharacter !== "Calla") return false;
  if (!exactKeys(d.positions, ["Ren", "Calla"])) return false;
  for (const c of ["Ren", "Calla"])
    if (!exactKeys(d.positions[c], ["x", "z"]) ||
        !inBoundsSubunits(d.positions[c].x, d.positions[c].z)) return false;
  if (!isObj(d.movementTargets) ||
      !Object.keys(d.movementTargets).every((k) => k === "Ren" || k === "Calla"))
    return false;
  for (const t of Object.values(d.movementTargets))
    if (!exactKeys(t, ["x", "z"]) || !inBoundsSubunits(t.x, t.z)) return false;
  return true;
}

// Core1 -> Core2 migration (contract v0.2.1): Ren->ren, Calla->calla for
// positions/targets exactly; activeCharacter becomes a device-local
// preference only, never world data. Throws on invalid input.
export function migrateCore1To2(d) {
  if (!validateCore1Data(d)) throw new Error("INVALID_PAYLOAD");
  const remap = (obj) => Object.fromEntries(
    Object.entries(obj).map(([k, v]) => [k.toLowerCase(), clone(v)]));
  return {
    data: { positions: remap(d.positions), movementTargets: remap(d.movementTargets) },
    localPreference: d.activeCharacter.toLowerCase(),
  };
}

export function validateAgricultureData(d) {
  if (!exactKeys(d, ["inventory", "economy", "plots", "harvests"])) return false;
  if (!exactKeys(d.inventory, ["wheat_seed", "wheat"]) ||
      !whole(d.inventory.wheat_seed) || !whole(d.inventory.wheat)) return false;
  if (!exactKeys(d.economy, ["coins"]) || !whole(d.economy.coins)) return false;
  if (!whole(d.harvests) || !exactKeys(d.plots, PLOT_KEYS)) return false;
  for (const k of PLOT_KEYS) {
    const p = d.plots[k];
    if (!exactKeys(p, ["cropId", "watered", "growthTicks"])) return false;
    if (p.cropId !== null && p.cropId !== "wheat") return false;
    if (typeof p.watered !== "boolean" || !whole(p.growthTicks) || p.growthTicks > 240)
      return false;
    if (p.cropId === null && (p.watered || p.growthTicks !== 0)) return false;
  }
  return true;
}

export function validateWorld(w) {
  if (!isObj(w)) return false;
  if (w.schemaVersion !== 2) return false;
  if (!exactKeys(w, ["schemaVersion", "worldId", "simulationVersion", "contentVersion",
      "tick", "commandRevision", "storageRevision", "seed", "modules"])) return false;
  if (typeof w.worldId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(w.worldId)) return false;
  if (w.simulationVersion !== 1 || w.contentVersion !== "0.1.0") return false;
  if (!whole(w.tick) || !whole(w.commandRevision) || !whole(w.storageRevision)) return false;
  if (!Number.isInteger(w.seed) || w.seed < 1 || w.seed > 4294967295) return false;
  if (!exactKeys(w.modules, ["core", "agriculture"])) return false;
  // Core namespace 2, Agriculture namespace 1 (contract v0.2.1).
  if (!exactKeys(w.modules.core, ["version", "data"]) || w.modules.core.version !== 2)
    return false;
  if (!exactKeys(w.modules.agriculture, ["version", "data"]) ||
      w.modules.agriculture.version !== 1)
    return false;
  return validateCoreData(w.modules.core.data) &&
    validateAgricultureData(w.modules.agriculture.data);
}

// Minimal JSON-Schema subset for registerCommand payload schemas: type, enum,
// const, required, properties, additionalProperties, items, bounds, pattern,
// allOf/if-then. An empty schema imposes no constraint.
export function validateAgainstSchema(schema, value) {
  if (!isObj(schema) || Object.keys(schema).length === 0) return true;
  if ("const" in schema && value !== schema.const) return false;
  if (schema.enum && !schema.enum.includes(value)) return false;
  const t = schema.type;
  if (t === "object" && !isObj(value)) return false;
  if (t === "array" && !Array.isArray(value)) return false;
  if (t === "string" && typeof value !== "string") return false;
  if (t === "boolean" && typeof value !== "boolean") return false;
  if (t === "null" && value !== null) return false;
  if (t === "integer" && !Number.isSafeInteger(value)) return false;
  if (t === "number" && !(typeof value === "number" && Number.isFinite(value))) return false;
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) return false;
    if (schema.maximum !== undefined && value > schema.maximum) return false;
  }
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) return false;
    if (schema.maxLength !== undefined && value.length > schema.maxLength) return false;
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) return false;
  }
  if (isObj(value)) {
    for (const k of schema.required ?? []) if (!(k in value)) return false;
    for (const [k, sub] of Object.entries(schema.properties ?? {}))
      if (k in value && !validateAgainstSchema(sub, value[k])) return false;
    if (schema.additionalProperties === false) {
      const allowed = new Set(Object.keys(schema.properties ?? {}));
      if (Object.keys(value).some((k) => !allowed.has(k))) return false;
    } else if (isObj(schema.additionalProperties)) {
      for (const [k, v] of Object.entries(value))
        if (!(k in (schema.properties ?? {})) &&
            !validateAgainstSchema(schema.additionalProperties, v)) return false;
    }
  }
  if (Array.isArray(value) && schema.items)
    for (const v of value) if (!validateAgainstSchema(schema.items, v)) return false;
  for (const sub of schema.allOf ?? []) {
    if (sub.if && sub.then) {
      if (validateAgainstSchema(sub.if, value) &&
          !validateAgainstSchema(sub.then, value)) return false;
    } else if (!validateAgainstSchema(sub, value)) return false;
  }
  return true;
}

export function initialWorld(overrides = {}) {
  const plots = {};
  for (const k of PLOT_KEYS) plots[k] = { cropId: null, watered: false, growthTicks: 0 };
  const base = {
    schemaVersion: 2,
    worldId: "miniverse-local",
    simulationVersion: 1,
    contentVersion: "0.1.0",
    tick: 0,
    commandRevision: 0,
    storageRevision: 0,
    seed: 1,
    modules: {
      core: { version: 2, data: {
        positions: { ren: { x: 5000, z: 5000 }, calla: { x: 6000, z: 5000 } },
        movementTargets: {},
      } },
      agriculture: { version: 1, data: {
        // Normative starting economy (Agriculture lane, Will308/Sable88):
        // 240 coins / 8 wheat_seed. Hydrated/migrated worlds keep their
        // persisted values via overrides; only a fresh world starts here.
        inventory: { wheat_seed: 8, wheat: 0 },
        economy: { coins: 240 },
        plots,
        harvests: 0,
      } },
    },
  };
  if (!isObj(overrides)) throw new Error("INVALID_PAYLOAD");
  const merged = { ...base, ...clone(overrides) };
  if (merged.schemaVersion !== 2) throw new Error("INCOMPATIBLE_VERSION");
  if (!validateWorld(merged)) throw new Error("INVALID_PAYLOAD");
  return merged;
}

// Normative command types/payloads (command.schema.json): core/move, not
// core/move-target. Handlers receive owned namespace data only and return
// {ok:true, data} for that namespace (ReducerResult); full-world returns and
// cross-namespace writes are rejected by Core.
const builtinCommands = {
  // Legacy-only (contract v0.2.1): forbidden for shared gameplay; selection
  // is a local preference, never world authority. Kept registered so the
  // rejection is explicit UNAUTHORIZED, not an unknown-command ambiguity.
  "core/select-character": {
    schema: { type: "object", properties: { character: { enum: ["ren", "calla"] } },
      required: ["character"], additionalProperties: false },
    handler: () => ({ ok: false, errorCode: "UNAUTHORIZED" }),
  },
  // Actor context is server-derived (trusted handler sets actorId to the
  // verified slot ID ren/calla); payload cannot name another character.
  "core/move": {
    schema: { type: "object",
      properties: { x: { type: "integer", minimum: 0, maximum: MAP_SUBUNITS },
        z: { type: "integer", minimum: 0, maximum: MAP_SUBUNITS } },
      required: ["x", "z"], additionalProperties: false },
    handler: (data, payload, _snapshot, context) =>
      CHARACTER_IDS.includes(context?.actorId)
        ? { ok: true, data: { ...data,
            movementTargets: { ...data.movementTargets,
              [context.actorId]: { x: payload.x, z: payload.z } } } }
        : { ok: false, errorCode: "UNAUTHORIZED" },
  },
};

function movementSystem(d) {
  const targets = { ...d.movementTargets };
  const positions = { ...d.positions };
  let changed = false;
  for (const who of Object.keys(targets).sort()) {
    const next = moveStep(positions[who], targets[who]);
    positions[who] = next; changed = true;
    if (next.x === targets[who].x && next.z === targets[who].z) delete targets[who];
  }
  return changed ? { ...d, positions, movementTargets: targets } : undefined;
}

export function createCore(options = {}) {
  let state = initialWorld(options.initialState);
  let published = clone(state); // durable-only view when persistence hooks exist
  let initialized = false, paused = false, visible = true;
  let accumulatorMs = 0, eventSeq = 0, queueSeq = 0;
  const commands = new Map(); // type -> handler(ownedWorld, payload, snapshot)
  const systems = new Map(); // id -> {priority, step}
  const schemas = new Map(), migrations = new Map(), renderers = new Map();
  const modules = new Map([["core", { manifest }]]); // Core itself, for dependency pinning
  const receipts = new Map(); // `${worldId}\0${commandId}` -> {fingerprint, receipt}
  // Only durably committed receipts are ever exposed (getReceipts /
  // dispatch duplicate hit). A receipt applied in-core but not yet
  // confirmed by the persistence hook is precommit and must not leak.
  const durableReceipts = new Set();
  for (const r of options.receipts ?? []) {
    const k = `${r.worldId}\0${r.receipt.commandId}`;
    receipts.set(k, r); durableReceipts.add(k); // restored = durable
  }
  // Persistence is both-hooks-or-none (Son259 typed-durability P0):
  // a command hook without a tick hook leaves systems/tick undurable,
  // and a tick-only hook would accept commands before persistence.
  for (const k of ["commitCommand", "commitTick", "commitSnapshot"])
    if (options[k] !== undefined && typeof options[k] !== "function")
      throw new Error("INVALID_PAYLOAD");
  const hasCommandHook = typeof (options.commitCommand ?? options.commitSnapshot) === "function";
  const hasTickHook = typeof options.commitTick === "function";
  if (hasCommandHook !== hasTickHook)
    throw new Error("CONFLICT: persistence requires both commitCommand and commitTick hooks or none");
  const hasPersistence = hasCommandHook && hasTickHook;
  const queue = []; // FIFO {seq, command, fingerprint, resolvers}
  const pendingByKey = new Map(); // key -> entry not yet durably resolved
  const resolveEntry = (entry, receipt) => {
    pendingByKey.delete(`${entry.command.worldId}\0${entry.command.id}`);
    for (const r of entry.resolvers) r(receipt);
  };
  const listeners = new Map(EVENTS.map((e) => [e, new Set()]));
  let registryFrozen = false;

  for (const [type, def] of Object.entries(builtinCommands))
    commands.set(type, { ...def, namespace: "core" });
  systems.set("core/movement", { priority: 0, namespace: "core",
    step: (data) => movementSystem(data) });
  let lastCommit = null; // last per-command commit
  let systemError = null; // critical system abort {systemId, tick, message}
  let lastTickCommit = null; // last commitTick payload

  const emit = (event, detail) => {
    const msg = deepFreeze({ seq: ++eventSeq, event, tick: state.tick,
      commandRevision: state.commandRevision, ...detail });
    for (const fn of [...listeners.get(event)]) fn(msg);
  };
  const receiptFor = (command, status, errorCode) => Object.freeze({
    commandId: command?.id ?? null, status, appliedTick: state.tick,
    commandRevision: state.commandRevision, ...(errorCode ? { errorCode } : {}),
  });

  // Scoped registry: a module may register only its own namespaced IDs.
  const scopedRegistry = (moduleId) => {
    const own = (id) => typeof id === "string" && id.startsWith(`${moduleId}/`);
    const guard = (id, map) => {
      if (registryFrozen || !own(id) || map.has(id)) throw new Error("CONFLICT");
    };
    return Object.freeze({
      registerCommand(type, schema, handler) {
        guard(type, commands);
        if (typeof handler !== "function" || !isObj(schema))
          throw new Error("INVALID_PAYLOAD");
        commands.set(type, { schema, handler, namespace: moduleId });
      },
      registerSystem(id, priority, step) {
        guard(id, systems);
        if (!isInt(priority) || typeof step !== "function") throw new Error("INVALID_PAYLOAD");
        systems.set(id, { priority, step, namespace: moduleId });
      },
      registerStateSchema(namespace, schema, version) {
        if (registryFrozen || namespace !== moduleId || schemas.has(namespace))
          throw new Error("CONFLICT");
        schemas.set(namespace, { schema, version });
      },
      registerMigration(namespace, fromVersion, toVersion, migrate) {
        const key = `${namespace}:${fromVersion}->${toVersion}`;
        if (registryFrozen || namespace !== moduleId || migrations.has(key))
          throw new Error("CONFLICT");
        migrations.set(key, migrate);
      },
      registerRenderer(id, draw) {
        guard(id, renderers);
        if (typeof draw !== "function") throw new Error("INVALID_PAYLOAD");
        renderers.set(id, draw);
      },
    });
  };

  // Owned-data result must validate for its namespace and must not be a
  // full world; namespaces outside the v2 world schema cannot be created.
  const validOwnedData = (namespace, data) => {
    if (!isObj(data) || "worldId" in data || "modules" in data) return false;
    if (namespace === "core") return validateCoreData(data);
    if (namespace === "agriculture") return validateAgricultureData(data);
    const reg = schemas.get(namespace);
    return !!reg && validateAgainstSchema(reg.schema, data) &&
      namespace in state.modules;
  };
  const ownedData = (namespace) =>
    namespace in state.modules ? clone(state.modules[namespace].data) : undefined;
  const commitOwned = (namespace, data) => {
    state = { ...state, modules: { ...state.modules,
      [namespace]: { version: state.modules[namespace].version, data: clone(data) } } };
  };

  function applyCommand(entry) {
    const { command, fingerprint } = entry;
    const key = `${command.worldId}\0${command.id}`;
    // Durable receipt lookup before revision checking.
    const prior = receipts.get(key);
    if (prior) {
      if (prior.fingerprint === fingerprint) return prior.receipt;
      const reuse = receiptFor(command, "rejected", "COMMAND_ID_REUSE");
      emit("command:rejected", { commandId: command.id, type: command.type, errorCode: "COMMAND_ID_REUSE" });
      return reuse; // original receipt unaltered
    }
    const reject = (errorCode) => {
      const receipt = receiptFor(command, "rejected", errorCode);
      receipts.set(key, { worldId: command.worldId, fingerprint, receipt });
      if (!hasPersistence) durableReceipts.add(key);
      emit("command:rejected", { commandId: command.id, type: command.type, errorCode });
      return receipt;
    };
    if (command.worldId !== state.worldId) return reject("INVALID_PAYLOAD");
    if (command.expectedCommandRevision !== undefined &&
        command.expectedCommandRevision !== state.commandRevision)
      return reject("STALE_REVISION");
    const def = commands.get(command.type);
    if (!def) return reject("INVALID_PAYLOAD");
    if (!validateAgainstSchema(def.schema, command.payload))
      return reject("INVALID_PAYLOAD");
    let result;
    try {
      result = def.handler(ownedData(def.namespace),
        deepFreeze(clone(command.payload)), deepFreeze(clone(state)),
        deepFreeze({ actorId: command.actorId, appliedTick: state.tick,
          eventSequence: entry.context?.eventSequence ?? null,
          commandId: command.id }));
    } catch { return reject("CONFLICT"); }
    if (!result || result.ok !== true) {
      const code = ERRORS.includes(result?.errorCode) ? result.errorCode : "CONFLICT";
      return reject(code);
    }
    if ("state" in result || !validOwnedData(def.namespace, result.data))
      return reject("CONFLICT");
    commitOwned(def.namespace, result.data);
    state = { ...state, commandRevision: state.commandRevision + 1 };
    const receipt = receiptFor(command, "accepted");
    receipts.set(key, { worldId: command.worldId, fingerprint, receipt });
    if (!hasPersistence) durableReceipts.add(key);
    return receipt;
  }

  // Critical system failure (contract v0.2.1): a system throw or an
  // invalid owned-namespace return aborts the candidate tick — state
  // rolls back to the pre-system snapshot, the tick does not advance,
  // and the error is surfaced (getSystemError + save:status), never
  // silently skipped. Returning null/undefined means "no change".
  // Further tick advancement halts while systemError is set; commands
  // already durably committed at this tick stand (their receipts were
  // resolved before systems, per the commit seam).
  function runSystems(context = {}) {
    const preSystem = state;
    const ordered = [...systems.entries()]
      .sort((a, b) => a[1].priority - b[1].priority || (a[0] < b[0] ? -1 : 1));
    for (const [id, sys] of ordered) {
      let next;
      try { next = sys.step(ownedData(sys.namespace), deepFreeze(clone(state)),
        deepFreeze({ appliedTick: state.tick,
          eventSequence: context.eventSequence ?? null })); }
      catch (e) {
        state = preSystem;
        systemError = { systemId: id, tick: state.tick,
          message: String(e?.message ?? e) };
        emit("save:status", { status: "system-error", ...systemError });
        return false;
      }
      if (next === undefined || next === null) continue;
      if (!validOwnedData(sys.namespace, next)) {
        state = preSystem;
        systemError = { systemId: id, tick: state.tick,
          message: "INVALID_NAMESPACE_DATA" };
        emit("save:status", { status: "system-error", ...systemError });
        return false;
      }
      commitOwned(sys.namespace, next);
    }
    return true;
  }

  function runTick() {
    if (systemError) return;
    // Fixed FIFO snapshot at tick start: re-entrant dispatch during apply
    // joins the NEXT tick, never this one. Then an explicit commit snapshot
    // {appliedTick, commandRevision, snapshot, receipts} is handed to the
    // optional synchronous commit hook (Cloud seam) BEFORE receipts resolve
    // and before any system mutates state; hook false/throw rolls back the
    // whole command batch and receipts resolve rejected CONFLICT.
    const batch = queue.splice(0, queue.length);
    const preState = state, preReceipts = new Map(receipts);
    const appliedTick = state.tick;
    const done = batch.map((entry) => ({ entry, receipt: applyCommand(entry) }));
    const commit = deepFreeze({
      appliedTick, commandRevision: state.commandRevision,
      snapshot: clone(state),
      commands: done.map(({ entry }) => clone(entry.command)),
      receipts: done.map(({ receipt }) => ({ ...receipt })),
    });
    let committed = true;
    if (batch.length && typeof options.commitSnapshot === "function") {
      try { committed = options.commitSnapshot(commit) !== false; }
      catch { committed = false; }
    }
    if (!committed) {
      state = preState;
      receipts.clear();
      for (const [k, v] of preReceipts) receipts.set(k, v);
      for (const { entry } of done) {
        // Definite refusal: resolve rejected but cache nothing undurable,
        // so an exact redispatch can retry instead of hitting a false receipt.
        const receipt = receiptFor(entry.command, "rejected", "CONFLICT");
        resolveEntry(entry, receipt);
      }
    } else {
      if (batch.length) lastCommit = commit;
      for (const { entry, receipt } of done) resolveEntry(entry, receipt);
    }
    if (!runSystems()) { published = clone(state); return; }
    state = { ...state, tick: state.tick + 1 };
    published = clone(state);
    emit("state:changed", {}); // one state event after commit
  }

  // --- Async persistence (Son250 P0) -------------------------------------
  // With any persistence hook, ticks serialize on tickChain: each FIFO
  // command is applied then AWAITED via commitCommand (legacy alias
  // commitSnapshot) with its own snapshot+receipt at tick T before its
  // receipt resolves; systems then run and commitTick is AWAITED with the
  // post-system snapshot at T+1 before the tick becomes visible. No
  // concurrent ticks; update()/advanceTime() return immediately so render
  // stays responsive, flush() awaits the chain. operationIds are stable
  // bounded opaque IDs (operationId()) so a retry after an
  // ambiguous throw/reject replays the exact same commit for Cloud dedupe:
  // the receipt/tick stays pending (save:status "pending") until a retry
  // triggered by flush()/update() succeeds. commitCommand returning false
  // is a definite refusal: only that command rolls back, receipt rejected
  // CONFLICT, earlier durable commands stand. commitTick false/throw is
  // treated as ambiguous/CAS and retried with the same operationId.
  let tickChain = Promise.resolve();
  let persistencePending = null; // {operationId, kind, appliedTick}
  let retryWaiters = [];
  const triggerRetry = () => {
    const w = retryWaiters; retryWaiters = [];
    for (const r of w) r();
  };
  // Strict typed hook result (Son259 + Son263 retest): the ratified
  // discriminant is exact `kind` in committed|conflict|retryable|
  // fatal|duplicate. `status`-only, `ok`-only and unknown shapes are
  // NEVER durable. committed/duplicate count only with FULL proof
  // matching this exact commit (fields top-level or under `proof`):
  // operationId + commandRevision, plus receipt+fingerprint for a
  // command commit, plus tick+appliedTick for a tick commit; a
  // supplied snapshot must match exactly. Legacy void/true/false is
  // accepted only outside shared mode (options.persistenceMode ===
  // "shared" or options.sharedMode === true removes the fallback:
  // only exact kind results count, anything else stays pending).
  const sharedMode = options.persistenceMode === "shared" || options.sharedMode === true;
  function classifyHookResult(result, commit) {
    if (result === true || result === undefined)
      return sharedMode ? "retry" : "committed";
    if (result === false) return sharedMode ? "retry" : "refused";
    if (!isObj(result)) return "retry"; // unverified shape
    const kind = result.kind;
    if (kind === "conflict" || kind === "retryable") return "retry";
    if (kind === "fatal") return "refused";
    if (kind !== "committed" && kind !== "duplicate") return "retry";
    const proof = isObj(result.proof) ? { ...result.proof, ...result } : result;
    try {
      if (proof.operationId !== commit.operationId) return "retry";
      if (proof.commandRevision !== commit.commandRevision) return "retry";
      if (commit.kind === "command") {
        if (canonical(proof.receipt ?? null) !== canonical(commit.receipt)) return "retry";
        if (proof.fingerprint !== commit.fingerprint) return "retry";
      } else {
        if (proof.tick !== commit.tick) return "retry";
        if (proof.appliedTick !== commit.appliedTick) return "retry";
      }
      if (proof.snapshot !== undefined &&
          canonical(proof.snapshot) !== canonical(commit.snapshot)) return "retry";
    } catch { return "retry"; }
    return "committed"; // exact kind + full proof verified
  }
  async function awaitCommit(fn, commit, retryOnFalse) {
    for (;;) {
      let result, threw = false;
      try { result = await fn(commit); } catch { threw = true; }
      const verdict = threw ? "retry" : classifyHookResult(result, commit);
      if (verdict === "committed") return true;
      if (verdict === "refused" && !retryOnFalse) return false;
      persistencePending = { operationId: commit.operationId,
        kind: commit.kind, appliedTick: commit.appliedTick,
        reason: threw ? "threw" : verdict };
      emit("save:status", { status: "pending", ...persistencePending });
      await new Promise((r) => retryWaiters.push(r));
      persistencePending = null;
    }
  }
  async function runTickAsync() {
    if (systemError) return;
    const batch = queue.splice(0, queue.length);
    const appliedTick = state.tick;
    const commandHook = options.commitCommand ?? options.commitSnapshot;
    for (const entry of batch) {
      const preState = state, preReceipts = new Map(receipts);
      const receipt = applyCommand(entry);
      const commit = deepFreeze({
        operationId: operationId("command", state.worldId, entry.command.id),
        kind: "command", appliedTick, command: clone(entry.command),
        commandRevision: state.commandRevision,
        snapshot: clone(state), receipt: { ...receipt },
        receipts: [{ ...receipt }], fingerprint: entry.fingerprint,
      });
      let committed = true;
      if (typeof commandHook === "function")
        committed = await awaitCommit(commandHook, commit, false);
      if (!committed) {
        state = preState;
        receipts.clear();
        for (const [k, v] of preReceipts) receipts.set(k, v);
        // Definite refusal caches no undurable CONFLICT receipt: exact
        // redispatch retries fresh instead of hitting a false receipt.
        const rejected = receiptFor(entry.command, "rejected", "CONFLICT");
        resolveEntry(entry, rejected);
      } else {
        durableReceipts.add(`${entry.command.worldId}\0${entry.command.id}`);
        lastCommit = commit;
        // Publish only once this command is durable; with no command hook
        // the tick commit is the durability boundary, so hold preview.
        if (typeof commandHook === "function") published = clone(state);
        resolveEntry(entry, receipt);
      }
    }
    if (!runSystems()) { published = clone(state); return; }
    if (typeof options.commitTick === "function") {
      const tickCommit = deepFreeze({
        operationId: operationId("tick", state.worldId, appliedTick + 1),
        kind: "tick", appliedTick, tick: appliedTick + 1,
        commandRevision: state.commandRevision,
        snapshot: { ...clone(state), tick: appliedTick + 1 },
      });
      await awaitCommit(options.commitTick, tickCommit, true);
      lastTickCommit = tickCommit;
    }
    state = { ...state, tick: appliedTick + 1 };
    published = clone(state); // tick durable (or no tick hook): now visible
    emit("state:changed", {});
  }
  let pendingTicks = 0; // scheduled-but-not-yet-durable ticks (bounded)
  function scheduleTicks(steps, prev, alpha) {
    triggerRetry();
    // Bound the backlog: excess scheduled ticks are discarded, never
    // queued unboundedly behind a blocked/ambiguous commit (Son255).
    steps = Math.min(steps, Math.max(0, MAX_PENDING_TICKS - pendingTicks));
    if (steps === 0) return tickChain;
    pendingTicks += steps;
    tickChain = tickChain.then(async () => {
      for (let i = 0; i < steps; i++) {
        try { await runTickAsync(); } finally { pendingTicks--; }
      }
      render(prev, alpha);
    }).catch(() => { /* hook failures held inside; never break chain */ });
    return tickChain;
  }

  // Render callbacks: previous/current immutable snapshots + alpha, in
  // registration order; renderer errors never mutate authoritative state.
  function render(prev, alpha) {
    const current = deepFreeze(clone(hasPersistence ? published : state));
    for (const draw of renderers.values()) {
      try { draw(prev, current, alpha); } catch { /* renderer-owned failure */ }
    }
  }

  // Exact command envelope shape; returns canonical fingerprint or null.
  function commandFingerprint(command) {
    try {
      const idOk = (v) => typeof v === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(v);
      if (!isObj(command) ||
          !Object.keys(command).every((k) => ["id", "worldId", "actorId", "type",
            "payload", "expectedCommandRevision"].includes(k)) ||
          !idOk(command.id) || !idOk(command.worldId) || !idOk(command.actorId) ||
          typeof command.type !== "string" || !/^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/.test(command.type) ||
          !isObj(command.payload) ||
          (command.expectedCommandRevision !== undefined &&
           !whole(command.expectedCommandRevision)))
        return null;
      return canonical(command);
    } catch { return null; }
  }

  // Portable-kernel gate (Son269 P0): every non-core namespace present
  // in the snapshot (v2 world: agriculture) must have its real module
  // registered, or a direct command/tick would silently skip that
  // module's reducers/systems. Returns absent required module ids.
  const missingRequiredModules = () =>
    Object.keys(state.modules).filter((id) => id !== "core" && !modules.has(id));
  // Verified context may carry the trusted server's immutable
  // eventSequence/appliedTick; when present they must be whole numbers
  // and appliedTick must equal the snapshot tick, never a stale tick.
  const contextOk = (context) =>
    (context?.eventSequence === undefined || whole(context.eventSequence)) &&
    (context?.appliedTick === undefined ||
      (whole(context.appliedTick) && context.appliedTick === state.tick));

  const api = {
    manifest,
    registerModule(mod) {
      if (registryFrozen || !mod?.manifest || modules.has(mod.manifest.id))
        throw new Error("CONFLICT");
      modules.set(mod.manifest.id, mod);
      return api;
    },
    // Synchronous register+freeze (no init hooks): the portable-kernel
    // path registers real module reducers (e.g. Will agriculture)
    // without a browser host. Idempotent once frozen.
    prepareModules(mods = []) {
      if (registryFrozen) return api;
      for (const mod of mods) api.registerModule(mod);
      const order = topoSort([...modules.values()].map((m) => m.manifest));
      for (const id of order) modules.get(id).register?.(scopedRegistry(id));
      registryFrozen = true;
      return api;
    },
    // Portable shared kernel (Son263): apply ONE command at tick T
    // against owned state for a verified actor, WITHOUT advancing
    // systems/tick and without any persistence hook or local IDB
    // authority. context must be {actorId, verified:true} from a
    // trusted server session and match command.actorId. Returns
    // {receipt, snapshot, tick, commandRevision, duplicate, receipts}.
    applySharedCommand(command, context) {
      if (queue.length) throw new Error("CONFLICT: queued commands pending");
      const fingerprint = commandFingerprint(command);
      const verifiedContext = Object.freeze({
        actorId: context?.actorId ?? null,
        appliedTick: state.tick,
        eventSequence: context?.eventSequence ?? null });
      if (!fingerprint || context?.verified !== true ||
          context.actorId !== command.actorId ||
          !CHARACTER_IDS.includes(context.actorId) || !contextOk(context)) {
        const receipt = receiptFor(command, "rejected",
          fingerprint ? "UNAUTHORIZED" : "INVALID_PAYLOAD");
        return { receipt, snapshot: clone(state), tick: state.tick,
          commandRevision: state.commandRevision, duplicate: false,
          context: verifiedContext, missingModules: missingRequiredModules(),
          receipts: api.getReceipts() };
      }
      const missingModules = missingRequiredModules();
      if (missingModules.length) {
        const receipt = receiptFor(command, "rejected", "CONFLICT");
        return { receipt, snapshot: clone(state), tick: state.tick,
          commandRevision: state.commandRevision, duplicate: false,
          context: verifiedContext, missingModules,
          receipts: api.getReceipts() };
      }
      const prior = receipts.get(`${command.worldId}\0${command.id}`);
      const receipt = applyCommand({ command: clone(command), fingerprint,
        context: verifiedContext });
      published = clone(state);
      return { receipt, snapshot: clone(state), tick: state.tick,
        commandRevision: state.commandRevision,
        duplicate: !!prior && prior.fingerprint === fingerprint,
        context: verifiedContext, missingModules: [],
        receipts: api.getReceipts() };
    },
    // Portable shared kernel: run systems in deterministic
    // priority/ID order and advance exactly T -> T+1. No queued
    // commands are consumed (apply them first via applySharedCommand).
    advanceTick(context = {}) {
      if (queue.length) throw new Error("CONFLICT: queued commands pending");
      const verifiedContext = Object.freeze({
        appliedTick: state.tick,
        eventSequence: context?.eventSequence ?? null });
      const base = { snapshot: clone(state), tick: state.tick,
        commandRevision: state.commandRevision, context: verifiedContext };
      if (!contextOk(context))
        return { ...base, missingModules: missingRequiredModules(),
          systemError: { code: "UNAUTHORIZED", tick: state.tick,
            message: "verified context appliedTick/eventSequence mismatch" } };
      const missingModules = missingRequiredModules();
      if (missingModules.length)
        return { ...base, missingModules,
          systemError: { code: "CONFLICT", tick: state.tick,
            message: `required module absent: ${missingModules.join(",")}` } };
      if (systemError) return { ...base, missingModules: [], systemError };
      if (!runSystems(verifiedContext)) { published = clone(state);
        return { snapshot: clone(state), tick: state.tick,
          commandRevision: state.commandRevision, context: verifiedContext,
          missingModules: [], systemError }; }
      state = { ...state, tick: state.tick + 1 };
      published = clone(state);
      emit("state:changed", {});
      return { snapshot: clone(state), tick: state.tick,
        commandRevision: state.commandRevision, context: verifiedContext,
        missingModules: [], systemError: null };
    },
    // Discover -> validate/topo -> register -> freeze -> init topo.
    // Init failure rolls back (dispose initialized in reverse, cleanup on throw).
    async init() {
      if (initialized) return api;
      api.prepareModules();
      const order = topoSort([...modules.values()].map((m) => m.manifest));
      const started = [];
      try {
        for (const id of order) { await modules.get(id).init?.(api.context()); started.push(id); }
      } catch (e) {
        for (const id of started.reverse()) { try { await modules.get(id).dispose?.(); } catch {} }
        throw e;
      }
      initialized = true;
      return api;
    },
    async dispose() {
      if (!initialized) return;
      initialized = false;
      const order = topoSort([...modules.values()].map((m) => m.manifest)).reverse();
      for (const id of order) { try { await modules.get(id).dispose?.(); } catch {} }
    },
    context() {
      return Object.freeze({
        getSnapshot: () => api.getSnapshot(),
        dispatch: (c) => api.dispatch(c),
        subscribe: (e, fn) => api.subscribe(e, fn),
        content: Object.freeze({}),
      });
    },
    getSnapshot() { return deepFreeze(clone(hasPersistence ? published : state)); },
    getState() { return api.getSnapshot(); },
    getReceipts() {
      return clone([...receipts.entries()]
        .filter(([k]) => durableReceipts.has(k)).map(([, v]) => v));
    },
    // Last explicit appliedTick commit snapshot (pre-system), or null.
    getCommitSnapshot() { return lastCommit; },
    getTickCommit() { return lastTickCommit; },
    // Ambiguous persistence write awaiting idempotent retry, or null.
    getPersistencePending() { return persistencePending; },
    // Critical system abort that halted tick advancement, or null.
    getSystemError() { return systemError; },
    getPendingTickBacklog() { return pendingTicks; },
    // Trigger any pending-commit retry and await all scheduled ticks.
    async flush() { triggerRetry(); await tickChain; return api.getSnapshot(); },
    whenIdle() { return api.flush(); },
    render(alpha = 0) {
      if (!initialized) return;
      const a = Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 0;
      render(deepFreeze(clone(hasPersistence ? published : state)), a);
    },
    subscribe(event, fn) {
      if (!listeners.has(event) || typeof fn !== "function") return () => {};
      listeners.get(event).add(fn);
      return () => listeners.get(event).delete(fn);
    },
    // Queues FIFO; promise resolves when applied/rejected at next tick start,
    // or immediately for an exact durable-receipt hit / COMMAND_ID_REUSE /
    // malformed command. Shape errors reject without queueing.
    dispatch(command) {
      const fingerprint = commandFingerprint(command);
      if (!fingerprint) {
        const receipt = receiptFor(command, "rejected", "INVALID_PAYLOAD");
        emit("command:rejected", { commandId: command?.id ?? null, errorCode: "INVALID_PAYLOAD" });
        return Promise.resolve(receipt);
      }
      const pending = pendingByKey.get(`${command.worldId}\0${command.id}`);
      if (pending && pending.fingerprint === fingerprint)
        return new Promise((resolve) => pending.resolvers.push(resolve));
      if (pending) {
        const reuse = receiptFor(command, "rejected", "COMMAND_ID_REUSE");
        emit("command:rejected", { commandId: command.id, type: command.type, errorCode: "COMMAND_ID_REUSE" });
        return Promise.resolve(reuse);
      }
      const priorKey = `${command.worldId}\0${command.id}`;
      const prior = durableReceipts.has(priorKey) ? receipts.get(priorKey) : undefined;
      if (prior && prior.fingerprint === fingerprint) return Promise.resolve(prior.receipt);
      if (prior) {
        const reuse = receiptFor(command, "rejected", "COMMAND_ID_REUSE");
        emit("command:rejected", { commandId: command.id, type: command.type, errorCode: "COMMAND_ID_REUSE" });
        return Promise.resolve(reuse);
      }
      return new Promise((resolve) => {
        const entry = { seq: ++queueSeq, command: clone(command), fingerprint,
          resolvers: [resolve] };
        pendingByKey.set(`${command.worldId}\0${command.id}`, entry);
        queue.push(entry);
      });
    },
    // Advance integer ticks, capped per frame; hidden/paused progression off.
    update(dtTicks) {
      if (!initialized || paused || !visible || systemError || !isInt(dtTicks) || dtTicks <= 0)
        return api.getSnapshot();
      const prev = deepFreeze(clone(hasPersistence ? published : state));
      const steps = Math.min(dtTicks, MAX_TICKS_PER_FRAME);
      if (hasPersistence) { scheduleTicks(steps, prev, 0); render(prev, 0); }
      else { for (let i = 0; i < steps; i++) runTick(); render(prev, 0); }
      return api.getSnapshot();
    },
    // Real-time accumulator: at most 5 ticks/frame, excess backlog discarded.
    advanceTime(elapsedMs) {
      if (!initialized || paused || !visible || systemError || !Number.isFinite(elapsedMs) || elapsedMs < 0)
        return api.getSnapshot();
      const prev = deepFreeze(clone(hasPersistence ? published : state));
      accumulatorMs += elapsedMs;
      const steps = Math.min(Math.floor(accumulatorMs / TICK_MS), MAX_TICKS_PER_FRAME);
      accumulatorMs = steps === MAX_TICKS_PER_FRAME ? 0 : accumulatorMs - steps * TICK_MS;
      if (hasPersistence && steps > 0) scheduleTicks(steps, prev, accumulatorMs / TICK_MS);
      else for (let i = 0; i < steps; i++) runTick();
      render(prev, accumulatorMs / TICK_MS);
      return api.getSnapshot();
    },
    setPaused(v) { paused = Boolean(v); if (paused) accumulatorMs = 0; return paused; },
    isPaused: () => paused,
    setVisible(v) { visible = Boolean(v); accumulatorMs = 0; return visible; },
    // storageRevision increases only after a confirmed storage write (CAS).
    confirmStorageWrite(expectedStorageRevision) {
      if (expectedStorageRevision !== state.storageRevision)
        return { ok: false, errorCode: "STALE_REVISION" };
      state = { ...state, storageRevision: state.storageRevision + 1 };
      emit("save:status", { storageRevision: state.storageRevision });
      return { ok: true, storageRevision: state.storageRevision };
    },
    nextRandom() {
      state = { ...state, seed: rngNext(state.seed) };
      return state.seed;
    },
  };
  return api;
}

// --- Portable shared kernel (Son263) -----------------------------------
// Pure snapshot-in/snapshot-out wrappers for a trusted server handler:
// no DOM, IDB, wall clock or duplicate engine. options.modules are the
// real module objects (e.g. Will agriculture) registered synchronously;
// options.receipts restores durable receipts for exact duplicate hits.
// Input snapshot is never mutated.
export function applySharedCommand(snapshot, command, context, options = {}) {
  const core = createCore({ initialState: clone(snapshot),
    receipts: options.receipts ?? [] });
  core.prepareModules(options.modules ?? []);
  return core.applySharedCommand(command, context);
}
export function advanceTick(snapshot, options = {}) {
  const core = createCore({ initialState: clone(snapshot),
    receipts: options.receipts ?? [] });
  core.prepareModules(options.modules ?? []);
  return core.advanceTick(options.context ?? {});
}

// Contract entry point shape: manifest + register/init/dispose.
export function createModule(_ctx = {}) {
  const core = createCore();
  return {
    manifest,
    core,
    register: () => {},
    init: () => core.init(),
    dispose: () => core.dispose(),
  };
}
