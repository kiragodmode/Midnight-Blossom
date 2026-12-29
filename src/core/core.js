// MiniVerse Core — module contract v0.2 (Atlas lane: src/core).
// Exact contract: kiragodmode/Midnight-Blossom commit
// 8a91552328f6fa1735d5f31133b998bcceea21c1 contracts/v0.2/ (README, types.d.ts,
// schema.mjs). Deterministic: 20Hz tick, integer subunit movement, xorshift32,
// FIFO command queue applied at tick start, durable-receipt semantics
// (in-memory store here; IndexedDB transaction is the Cloud lane boundary),
// split tick/commandRevision/storageRevision, standard error codes.
// No DOM, network, wall clock or ambient randomness.

export const manifest = Object.freeze({
  id: "core",
  version: "0.2.0",
  apiVersion: "0.2",
  dependencies: Object.freeze({}),
  stateNamespace: "core",
});

export const GRID_SIZE = 12;
export const TILE_W = 64;
export const TILE_H = 32;
export const TICK_MS = 50; // 20 ticks/sec
export const MAX_TICKS_PER_FRAME = 5; // excess real-time backlog discarded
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

export function initialWorld(overrides = {}) {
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
      core: { version: 1, data: {
        activeCharacter: "Ren",
        positions: { Ren: { x: 5000, z: 5000 }, Calla: { x: 6000, z: 5000 } },
        movementTargets: {},
      } },
      agriculture: { version: 1, data: {
        inventory: { wheat_seed: 0, wheat: 0 },
        economy: { coins: 0 },
        plots: {},
        harvests: 0,
      } },
    },
  };
  const merged = { ...base, ...clone(overrides) };
  if (!isInt(merged.tick) || merged.tick < 0 || !isInt(merged.commandRevision) ||
      !isInt(merged.storageRevision) || !Number.isInteger(merged.seed) ||
      merged.seed < 1 || merged.seed > 4294967295)
    throw new Error("INVALID_PAYLOAD");
  return merged;
}

const coreData = (w) => w.modules.core.data;
const withCore = (w, data) => ({ ...w, modules: { ...w.modules, core: { version: 1, data } } });

const builtinCommands = {
  "core/select-character": (world, payload) => {
    if (payload.character !== "Ren" && payload.character !== "Calla")
      return { ok: false, errorCode: "INVALID_PAYLOAD" };
    return { ok: true, data: { ...coreData(world), activeCharacter: payload.character } };
  },
  // Explicit movement target command; authoritative movement runs per tick.
  "core/move-target": (world, payload) => {
    if (!inBoundsSubunits(payload.x, payload.z)) return { ok: false, errorCode: "INVALID_PAYLOAD" };
    const d = coreData(world);
    return { ok: true, data: { ...d,
      movementTargets: { ...d.movementTargets, [d.activeCharacter]: { x: payload.x, z: payload.z } } } };
  },
};

function movementSystem(world) {
  const d = coreData(world);
  const targets = { ...d.movementTargets };
  const positions = { ...d.positions };
  let changed = false;
  for (const who of Object.keys(targets).sort()) {
    const next = moveStep(positions[who], targets[who]);
    positions[who] = next; changed = true;
    if (next.x === targets[who].x && next.z === targets[who].z) delete targets[who];
  }
  return changed ? withCore(world, { ...d, positions, movementTargets: targets }) : world;
}

export function createCore(options = {}) {
  let state = initialWorld(options.initialState);
  let initialized = false, paused = false, visible = true;
  let accumulatorMs = 0, eventSeq = 0, queueSeq = 0;
  const commands = new Map(); // type -> handler(ownedWorld, payload, snapshot)
  const systems = new Map(); // id -> {priority, step}
  const schemas = new Map(), migrations = new Map(), renderers = new Map();
  const modules = new Map([["core", { manifest }]]); // Core itself, for dependency pinning
  const receipts = new Map(); // `${worldId}\0${commandId}` -> {fingerprint, receipt}
  for (const r of options.receipts ?? []) receipts.set(`${r.worldId}\0${r.receipt.commandId}`, r);
  const queue = []; // FIFO {seq, command, fingerprint, resolve}
  const listeners = new Map(EVENTS.map((e) => [e, new Set()]));
  let registryFrozen = false;

  for (const [type, handler] of Object.entries(builtinCommands))
    commands.set(type, (world, payload) => {
      const r = handler(world, payload);
      return r.ok ? { ok: true, state: withCore(world, r.data) } : r;
    });
  systems.set("core/movement", { priority: 0, step: (world) => movementSystem(world) });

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
      registerCommand(type, _schema, handler) {
        guard(type, commands);
        if (typeof handler !== "function") throw new Error("INVALID_PAYLOAD");
        commands.set(type, handler);
      },
      registerSystem(id, priority, step) {
        guard(id, systems);
        if (!isInt(priority) || typeof step !== "function") throw new Error("INVALID_PAYLOAD");
        systems.set(id, { priority, step });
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
      emit("command:rejected", { commandId: command.id, type: command.type, errorCode });
      return receipt;
    };
    if (command.worldId !== state.worldId) return reject("INVALID_PAYLOAD");
    if (command.expectedCommandRevision !== undefined &&
        command.expectedCommandRevision !== state.commandRevision)
      return reject("STALE_REVISION");
    const handler = commands.get(command.type);
    if (!handler) return reject("INVALID_PAYLOAD");
    let result;
    try {
      result = handler(clone(state), deepFreeze(clone(command.payload)), deepFreeze(clone(state)));
    } catch { return reject("CONFLICT"); }
    if (!result || result.ok !== true) {
      const code = ERRORS.includes(result?.errorCode) ? result.errorCode : "CONFLICT";
      return reject(code);
    }
    // Handler returns {ok:true, state} (full world) or {ok:true, data} for its
    // own namespace; Core preserves tick/revisions and commits atomically.
    let next = result.state ?? (result.data !== undefined
      ? { ...state, modules: { ...state.modules,
          [command.type.split("/")[0]]: { version: 1, data: result.data } } }
      : null);
    if (!next || typeof next !== "object" || next.worldId !== state.worldId)
      return reject("CONFLICT");
    state = { ...clone(next), tick: state.tick,
      commandRevision: state.commandRevision + 1, storageRevision: state.storageRevision };
    const receipt = receiptFor(command, "accepted");
    receipts.set(key, { worldId: command.worldId, fingerprint, receipt });
    return receipt;
  }

  function runTick() {
    // FIFO queued commands at tick start, then systems priority asc, ID lex.
    while (queue.length) {
      const entry = queue.shift();
      entry.resolve(applyCommand(entry));
    }
    const ordered = [...systems.entries()]
      .sort((a, b) => a[1].priority - b[1].priority || (a[0] < b[0] ? -1 : 1));
    for (const [, sys] of ordered) {
      const next = sys.step(clone(state), deepFreeze(clone(state)));
      if (next && typeof next === "object")
        state = { ...clone(next), tick: state.tick,
          commandRevision: state.commandRevision, storageRevision: state.storageRevision };
    }
    state = { ...state, tick: state.tick + 1 };
    emit("state:changed", {}); // one state event after commit
  }

  const api = {
    manifest,
    registerModule(mod) {
      if (registryFrozen || !mod?.manifest || modules.has(mod.manifest.id))
        throw new Error("CONFLICT");
      modules.set(mod.manifest.id, mod);
      return api;
    },
    // Discover -> validate/topo -> register -> freeze -> init topo.
    // Init failure rolls back (dispose initialized in reverse, cleanup on throw).
    async init() {
      if (initialized) return api;
      const order = topoSort([...modules.values()].map((m) => m.manifest));
      for (const id of order) modules.get(id).register?.(scopedRegistry(id));
      registryFrozen = true;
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
    getSnapshot() { return deepFreeze(clone(state)); },
    getState() { return api.getSnapshot(); },
    getReceipts() { return clone([...receipts.values()]); },
    subscribe(event, fn) {
      if (!listeners.has(event) || typeof fn !== "function") return () => {};
      listeners.get(event).add(fn);
      return () => listeners.get(event).delete(fn);
    },
    // Queues FIFO; promise resolves when applied/rejected at next tick start,
    // or immediately for an exact durable-receipt hit / COMMAND_ID_REUSE /
    // malformed command. Shape errors reject without queueing.
    dispatch(command) {
      let fingerprint;
      try {
        if (!command || typeof command !== "object" || Array.isArray(command) ||
            typeof command.id !== "string" || !command.id ||
            typeof command.worldId !== "string" || !command.worldId ||
            typeof command.actorId !== "string" || !command.actorId ||
            typeof command.type !== "string" || !command.type.includes("/") ||
            !command.payload || typeof command.payload !== "object" || Array.isArray(command.payload) ||
            (command.expectedCommandRevision !== undefined &&
             (!isInt(command.expectedCommandRevision) || command.expectedCommandRevision < 0)))
          throw new Error("INVALID_PAYLOAD");
        fingerprint = canonical(command);
      } catch {
        const receipt = receiptFor(command, "rejected", "INVALID_PAYLOAD");
        emit("command:rejected", { commandId: command?.id ?? null, errorCode: "INVALID_PAYLOAD" });
        return Promise.resolve(receipt);
      }
      const prior = receipts.get(`${command.worldId}\0${command.id}`);
      if (prior && prior.fingerprint === fingerprint) return Promise.resolve(prior.receipt);
      if (prior) {
        const reuse = receiptFor(command, "rejected", "COMMAND_ID_REUSE");
        emit("command:rejected", { commandId: command.id, type: command.type, errorCode: "COMMAND_ID_REUSE" });
        return Promise.resolve(reuse);
      }
      return new Promise((resolve) =>
        queue.push({ seq: ++queueSeq, command: clone(command), fingerprint, resolve }));
    },
    // Advance integer ticks, capped per frame; hidden/paused progression off.
    update(dtTicks) {
      if (!initialized || paused || !visible || !isInt(dtTicks) || dtTicks <= 0)
        return api.getSnapshot();
      const steps = Math.min(dtTicks, MAX_TICKS_PER_FRAME);
      for (let i = 0; i < steps; i++) runTick();
      return api.getSnapshot();
    },
    // Real-time accumulator: at most 5 ticks/frame, excess backlog discarded.
    advanceTime(elapsedMs) {
      if (!initialized || paused || !visible || !Number.isFinite(elapsedMs) || elapsedMs < 0)
        return api.getSnapshot();
      accumulatorMs += elapsedMs;
      const steps = Math.min(Math.floor(accumulatorMs / TICK_MS), MAX_TICKS_PER_FRAME);
      accumulatorMs = steps === MAX_TICKS_PER_FRAME ? 0 : accumulatorMs - steps * TICK_MS;
      for (let i = 0; i < steps; i++) runTick();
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
