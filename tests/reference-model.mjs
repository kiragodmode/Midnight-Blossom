// MiniVerse Testing lane — P0 acceptance reference model.
//
// Provenance: contract v0.2 commit 8a91552328f6fa1735d5f31133b998bcceea21c1
// (contracts/v0.2/README.md + schema.mjs, sha256-verified 10/10 by Sable).
// This branch base (07a65c8) predates contracts/v0.2, and the approved scope
// is tests/** + harnesses/Testing.html only, so the normative reference
// functions (canonical, migrateV1, move1, rng, topo) are reproduced here
// verbatim in behaviour and pinned by the acceptance tests. When the branch
// is rebased onto the contract commit, replace these copies with imports
// from ../contracts/v0.2/schema.mjs and re-run; results must not change.
//
// This is a contract/reference model, NOT the integrated runtime. Passing
// here proves the acceptance criteria are executable and self-consistent;
// it does not prove Core/Agriculture/Cloud integration.

export const TICK_MS = 50, GROWTH_TICKS = 240, SUBUNITS = 1000;
export const ERROR_CODES = ['INVALID_PAYLOAD','UNAUTHORIZED','INSUFFICIENT_FUNDS',
  'NOT_READY','STALE_REVISION','CONFLICT','INCOMPATIBLE_VERSION','COMMAND_ID_REUSE'];
export const TILES = [];
for (let z = 3; z <= 5; z++) for (let x = 3; x <= 8; x++) TILES.push(x + ',' + z);

export const canonical = x => {
  if (x === null || typeof x === 'boolean' || typeof x === 'string') return JSON.stringify(x);
  if (typeof x === 'number' && Number.isFinite(x)) return JSON.stringify(x);
  if (Array.isArray(x)) return '[' + x.map(canonical).join(',') + ']';
  if (x && typeof x === 'object' && Object.getPrototypeOf(x) === Object.prototype)
    return '{' + Object.keys(x).sort().map(k => JSON.stringify(k) + ':' + canonical(x[k])).join(',') + '}';
  throw Error('invalid JSON');
};

// Deterministic 64-bit FNV-1a over the canonical form. Equality oracle for
// replay tests only; not a cryptographic hash.
export function hashState(state) {
  const s = canonical(state);
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < s.length; i++) {
    h ^= BigInt(s.charCodeAt(i));
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return h.toString(16).padStart(16, '0');
}

const whole = n => Number.isSafeInteger(n) && n >= 0;
const num = n => Number.isFinite(n) && n >= 0;

export function migrateV1(s, worldId = 'agriculture') {
  if (s?.version !== 1 || ![s.cash, s.seeds, s.wheat, s.harvests].every(whole) ||
      !num(s.tick) || !['Ren', 'Calla'].includes(s.character) ||
      Object.keys(s.plots ?? {}).length !== 18) throw Error('INVALID_LEGACY');
  let positions = {};
  for (const c of ['Ren', 'Calla']) {
    let p = s.positions?.[c];
    if (!p || !num(p.x) || !num(p.y) || p.x > 12 || p.y > 12) throw Error('INVALID_POSITION');
    positions[c] = { x: Math.round(p.x * 1000), z: Math.round(p.y * 1000) };
    if (positions[c].x > 12000 || positions[c].z > 12000) throw Error('OUT_OF_MAP');
  }
  let plots = {};
  for (let z = 3; z <= 5; z++) for (let x = 3; x <= 8; x++) {
    let k = x + ',' + z, p = s.plots[k];
    if (!p || ![null, 'wheat'].includes(p.crop) || typeof p.water !== 'boolean' ||
        !num(p.growth) || p.growth > 12 || (!p.crop && (p.water || p.growth !== 0)))
      throw Error('INVALID_PLOT');
    plots[k] = { cropId: p.crop, watered: p.water,
                 growthTicks: Math.min(240, Math.floor(p.growth * 20)) };
  }
  let tick = Math.floor(s.tick * 20);
  if (!whole(tick)) throw Error('INVALID_TICK');
  return { schemaVersion: 2, worldId, simulationVersion: 1, contentVersion: '0.1.0',
    tick, commandRevision: 0, storageRevision: 0, seed: 1,
    modules: {
      core: { version: 1, data: { activeCharacter: s.character, positions, movementTargets: {} } },
      agriculture: { version: 1, data: {
        inventory: { wheat_seed: s.seeds, wheat: s.wheat },
        economy: { coins: s.cash }, plots, harvests: s.harvests } } } };
}

const isqrt = n => { let lo = 0n, hi = n + 1n;
  while (hi - lo > 1n) { let m = (lo + hi) >> 1n; if (m * m <= n) lo = m; else hi = m; }
  return lo; };
const roundDiv = (n, d) => { let a = n < 0n ? -n : n, q = (2n * a + d) / (2n * d);
  return n < 0n ? -q : q; };

export function move1(p, target) {
  let dx = BigInt(target.x - p.x), dz = BigInt(target.z - p.z), d2 = dx * dx + dz * dz;
  if (d2 <= 135n ** 2n) return { ...target };
  let d = isqrt(d2), clamp = n => Math.max(0, Math.min(12000, n));
  return { x: clamp(p.x + Number(roundDiv(dx * 135n, d))),
           z: clamp(p.z + Number(roundDiv(dz * 135n, d))) };
}

export function rng(s) {
  if (!Number.isInteger(s) || s < 1 || s > 4294967295) throw Error('INVALID_SEED');
  s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return s >>> 0;
}

export function topo(manifests) {
  const m = new Map();
  for (const x of manifests) {
    if (m.has(x.id) || x.apiVersion !== '0.2') throw Error('INVALID_MODULE');
    m.set(x.id, x);
  }
  for (const x of m.values())
    for (const [id, v] of Object.entries(x.dependencies))
      if (!m.has(id) || m.get(id).version !== v) throw Error('DEPENDENCY');
  const out = [], done = new Set();
  while (out.length < m.size) {
    const next = [...m.values()]
      .filter(x => !done.has(x.id) && Object.keys(x.dependencies).every(id => done.has(id)))
      .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)[0];
    if (!next) throw Error('CYCLE');
    out.push(next.id); done.add(next.id);
  }
  return out;
}

// ---- Reference engine: dispatch / receipts / tick -------------------------

export function createWorld(overrides = {}) {
  const plots = {};
  for (const t of TILES) plots[t] = { cropId: null, watered: false, growthTicks: 0 };
  const world = {
    schemaVersion: 2, worldId: 'agriculture', simulationVersion: 1,
    contentVersion: '0.1.0', tick: 0, commandRevision: 0, storageRevision: 0, seed: 1,
    modules: {
      core: { version: 1, data: { activeCharacter: 'Ren',
        positions: { Ren: { x: 6000, z: 6000 }, Calla: { x: 6500, z: 6000 } },
        movementTargets: {} } },
      agriculture: { version: 1, data: {
        inventory: { wheat_seed: 10, wheat: 0 }, economy: { coins: 100 },
        plots, harvests: 0 } } } };
  return Object.assign(world, overrides);
}

const clone = x => JSON.parse(JSON.stringify(x));
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const COMMAND_TYPES = ['core/select-character', 'core/move', 'agriculture/plant',
  'agriculture/water', 'agriculture/harvest', 'agriculture/buy-seeds',
  'agriculture/sell-wheat'];

function validateCommand(cmd) {
  if (!cmd || typeof cmd !== 'object' || Array.isArray(cmd)) return false;
  const keys = Object.keys(cmd).sort().join(',');
  if (!['actorId,id,payload,type,worldId',
        'actorId,expectedCommandRevision,id,payload,type,worldId'].includes(keys)) return false;
  if (!ID_RE.test(cmd.id) || !ID_RE.test(cmd.worldId) || !ID_RE.test(cmd.actorId)) return false;
  if (!COMMAND_TYPES.includes(cmd.type)) return false;
  if ('expectedCommandRevision' in cmd && !whole(cmd.expectedCommandRevision)) return false;
  const p = cmd.payload;
  if (!p || typeof p !== 'object' || Array.isArray(p)) return false;
  const pk = Object.keys(p).sort().join(',');
  switch (cmd.type) {
    case 'core/select-character':
      return pk === 'character' && ['Ren', 'Calla'].includes(p.character);
    case 'core/move':
      return pk === 'x,z' && whole(p.x) && whole(p.z) && p.x <= 12000 && p.z <= 12000;
    case 'agriculture/plant':
      return pk === 'cropId,tileId' && TILES.includes(p.tileId) && p.cropId === 'wheat';
    case 'agriculture/water': case 'agriculture/harvest':
      return pk === 'tileId' && TILES.includes(p.tileId);
    case 'agriculture/buy-seeds':
      return pk === 'quantity' && whole(p.quantity) && p.quantity >= 5 &&
             p.quantity <= 1000000 && p.quantity % 5 === 0;
    case 'agriculture/sell-wheat':
      return pk === 'quantity' && whole(p.quantity) && p.quantity >= 1 && p.quantity <= 1000000;
  }
  return false;
}

// Pure reducer over a cloned world. Returns error code or null on success.
function reduce(world, cmd) {
  const core = world.modules.core.data;
  const ag = world.modules.agriculture.data;
  const p = cmd.payload;
  switch (cmd.type) {
    case 'core/select-character': core.activeCharacter = p.character; return null;
    case 'core/move':
      core.movementTargets[core.activeCharacter] = { x: p.x, z: p.z }; return null;
    case 'agriculture/plant': {
      const plot = ag.plots[p.tileId];
      if (plot.cropId) return 'CONFLICT';
      if (ag.inventory.wheat_seed < 1) return 'INSUFFICIENT_FUNDS';
      ag.inventory.wheat_seed -= 1;
      plot.cropId = 'wheat'; plot.watered = false; plot.growthTicks = 0;
      return null;
    }
    case 'agriculture/water': {
      const plot = ag.plots[p.tileId];
      if (!plot.cropId) return 'NOT_READY';
      plot.watered = true; return null;
    }
    case 'agriculture/harvest': {
      const plot = ag.plots[p.tileId];
      if (!plot.cropId || plot.growthTicks < GROWTH_TICKS) return 'NOT_READY';
      plot.cropId = null; plot.watered = false; plot.growthTicks = 0;
      ag.inventory.wheat += 1; ag.harvests += 1;
      return null;
    }
    case 'agriculture/buy-seeds': {
      const cost = (p.quantity / 5) * 15;
      if (ag.economy.coins < cost) return 'INSUFFICIENT_FUNDS';
      ag.economy.coins -= cost; ag.inventory.wheat_seed += p.quantity;
      return null;
    }
    case 'agriculture/sell-wheat': {
      if (ag.inventory.wheat < p.quantity) return 'INSUFFICIENT_FUNDS';
      ag.inventory.wheat -= p.quantity; ag.economy.coins += p.quantity * 12;
      return null;
    }
  }
  return 'INVALID_PAYLOAD';
}

export class ReferenceEngine {
  constructor(world = createWorld()) {
    this.world = world;
    this.receipts = new Map(); // worldId + '\n' + commandId -> {fingerprint, receipt}
    this.queue = [];
    this.sequence = 0;
  }
  snapshot() { return clone(this.world); }
  hash() { return hashState(this.world); }

  // Queue a command; it is applied at the beginning of the next tick in
  // FIFO sequence order. Returns a promise resolved on apply/reject.
  dispatch(cmd) {
    return new Promise(resolve => {
      this.queue.push({ cmd, resolve, sequence: this.sequence++ });
    });
  }

  applyOne(cmd) {
    const key = cmd && typeof cmd === 'object' ? cmd.worldId + '\n' + cmd.id : null;
    let fingerprint = null;
    try { fingerprint = canonical(cmd); } catch { /* invalid JSON values */ }
    // Idempotency lookup happens before revision checking (contract §3).
    if (key && fingerprint !== null && this.receipts.has(key)) {
      const prior = this.receipts.get(key);
      if (prior.fingerprint === fingerprint) return clone(prior.receipt);
      return this.record(cmd, fingerprint, 'COMMAND_ID_REUSE', false);
    }
    if (fingerprint === null || !validateCommand(cmd) || cmd.worldId !== this.world.worldId)
      return this.record(cmd, fingerprint, 'INVALID_PAYLOAD', true);
    if ('expectedCommandRevision' in cmd &&
        cmd.expectedCommandRevision !== this.world.commandRevision)
      return this.record(cmd, fingerprint, 'STALE_REVISION', true);
    const next = clone(this.world);
    const error = reduce(next, cmd);
    if (error) return this.record(cmd, fingerprint, error, true);
    next.commandRevision += 1;
    this.world = next; // atomic commit of the validated clone
    return this.record(cmd, fingerprint, null, true);
  }

  record(cmd, fingerprint, errorCode, store) {
    const receipt = { commandId: cmd && cmd.id ? String(cmd.id) : 'invalid',
      status: errorCode ? 'rejected' : 'accepted',
      appliedTick: this.world.tick, commandRevision: this.world.commandRevision };
    if (errorCode) receipt.errorCode = errorCode;
    if (store && fingerprint !== null && cmd && ID_RE.test(cmd.id || ''))
      this.receipts.set(cmd.worldId + '\n' + cmd.id,
        { fingerprint, receipt: clone(receipt) });
    return receipt;
  }

  tick() {
    const due = this.queue.splice(0).sort((a, b) => a.sequence - b.sequence);
    const receipts = due.map(({ cmd, resolve }) => {
      const receipt = this.applyOne(cmd);
      resolve(clone(receipt));
      return receipt;
    });
    const core = this.world.modules.core.data;
    for (const c of ['Ren', 'Calla']) {
      const target = core.movementTargets[c];
      if (!target) continue;
      core.positions[c] = move1(core.positions[c], target);
      if (core.positions[c].x === target.x && core.positions[c].z === target.z)
        delete core.movementTargets[c];
    }
    const ag = this.world.modules.agriculture.data;
    for (const t of TILES) {
      const plot = ag.plots[t];
      if (plot.cropId && plot.watered)
        plot.growthTicks = Math.min(GROWTH_TICKS, plot.growthTicks + 1);
    }
    this.world.seed = rng(this.world.seed);
    this.world.tick += 1;
    return receipts;
  }

  runTicks(n) { for (let i = 0; i < n; i++) this.tick(); }
}

// Replay a fixed command schedule under a render-frame accumulator at the
// given FPS. At most 5 ticks/frame; excess backlog is discarded (contract
// §2). Returns the engine after exactly targetTick simulation ticks, so
// hashes are comparable across frame rates.
export function replayAtFps(fps, schedule, targetTick) {
  const engine = new ReferenceEngine();
  const byTick = new Map();
  for (const entry of schedule) {
    if (!byTick.has(entry.tick)) byTick.set(entry.tick, []);
    byTick.get(entry.tick).push(entry.command);
  }
  let accumulatorMs = 0;
  const frameMs = 1000 / fps;
  let guard = 0;
  while (engine.world.tick < targetTick) {
    if (++guard > targetTick * fps + 10000) throw Error('REPLAY_GUARD');
    accumulatorMs += frameMs;
    let ticksThisFrame = 0;
    while (accumulatorMs >= TICK_MS && ticksThisFrame < 5 &&
           engine.world.tick < targetTick) {
      for (const cmd of byTick.get(engine.world.tick) || []) engine.dispatch(cmd);
      engine.tick();
      accumulatorMs -= TICK_MS;
      ticksThisFrame++;
    }
    if (ticksThisFrame === 5 && accumulatorMs >= TICK_MS) accumulatorMs = 0; // discard backlog
  }
  return engine;
}

// ---- Storage / migration transaction model --------------------------------
// Minimal transactional store modelling the contract §4 rules: all keys in
// one transaction commit or none; injected failure (interrupted / quota)
// leaves every prior byte intact; migration marker makes re-runs idempotent;
// the legacy v1 key is never overwritten or deleted.

export class MemoryStore {
  constructor() { this.data = new Map(); this.failNextCommit = null; }
  get(key) { return this.data.has(key) ? this.data.get(key) : null; }
  transact(writes) {
    if (this.failNextCommit) {
      const mode = this.failNextCommit;
      this.failNextCommit = null;
      throw Error(mode === 'quota' ? 'QUOTA_EXCEEDED' : 'TX_INTERRUPTED');
    }
    const staged = new Map(this.data);
    for (const [k, v] of Object.entries(writes)) staged.set(k, v);
    this.data = staged;
  }
}

export function migrateStore(store, legacyKey, rawLegacy, worldId = 'agriculture') {
  const markerKey = 'migration:' + worldId;
  const existing = store.get(markerKey);
  if (existing) return { status: 'already-migrated', world: JSON.parse(store.get('world:' + worldId)) };
  let parsed;
  try { parsed = JSON.parse(rawLegacy); } catch { throw Error('INVALID_LEGACY'); }
  const world = migrateV1(parsed, worldId); // throws on invalid/future data
  store.transact({
    ['backup:' + worldId]: rawLegacy,
    ['world:' + worldId]: JSON.stringify(world),
    [markerKey]: JSON.stringify({ worldId, fromVersion: 1, toVersion: 2,
      legacyKey, legacyBytes: rawLegacy.length }),
    ['receipts:' + worldId]: '[]',
  });
  return { status: 'migrated', world };
}

// ---- Lifecycle / registry model -------------------------------------------

export function bootModules(modules) {
  const order = topo(modules.map(m => m.manifest));
  const byId = new Map(modules.map(m => [m.manifest.id, m]));
  const registered = { commands: new Set(), systems: new Set(),
    namespaces: new Set(), migrations: new Set(), renderers: new Set() };
  const registryFor = id => ({
    registerCommand(type) { claim(registered.commands, type, id); },
    registerSystem(sid) { claim(registered.systems, sid, id); },
    registerStateSchema(ns) { claim(registered.namespaces, ns, id); },
    registerMigration(ns, from, to) { claim(registered.migrations, ns + ':' + from + '>' + to, id); },
    registerRenderer(rid) { claim(registered.renderers, rid, id); },
  });
  function claim(set, key, owner) {
    if (set.has(key)) throw Error('DUPLICATE_REGISTRATION:' + key);
    if (!key.startsWith(owner + '/') && !key.startsWith(owner + ':') && key !== owner)
      throw Error('NAMESPACE_VIOLATION:' + key);
    set.add(key);
  }
  for (const id of order) byId.get(id).register(registryFor(id));
  const initialized = [];
  try {
    for (const id of order) { byId.get(id).init({}); initialized.push(id); }
  } catch (e) {
    for (const id of initialized.reverse()) {
      try { byId.get(id).dispose(); } catch { /* cleanup continues */ }
    }
    throw e;
  }
  return { order, disposeAll() {
    const errors = [];
    for (const id of [...order].reverse()) {
      try { byId.get(id).dispose(); } catch (e) { errors.push(id + ':' + e.message); }
    }
    return errors;
  } };
}

// ---- Coexistence / writer model -------------------------------------------
// CAS storage write + fencing lease + version gate (contract §4/§5).

export class CasStore {
  constructor(world) { this.world = clone(world); this.leaseEpoch = 0; this.leaseOwner = null; }
  acquireLease(owner) {
    this.leaseEpoch += 1;
    this.leaseOwner = owner;
    return this.leaseEpoch;
  }
  write({ owner, epoch, expectedStorageRevision, nextWorld, clientSchemaVersion }) {
    if (clientSchemaVersion < this.world.schemaVersion)
      return { ok: false, errorCode: 'INCOMPATIBLE_VERSION' };
    if (owner !== this.leaseOwner || epoch !== this.leaseEpoch)
      return { ok: false, errorCode: 'CONFLICT' }; // stale fencing epoch
    if (expectedStorageRevision !== this.world.storageRevision)
      return { ok: false, errorCode: 'STALE_REVISION' };
    const stored = clone(nextWorld);
    stored.storageRevision = this.world.storageRevision + 1;
    this.world = stored;
    return { ok: true, storageRevision: stored.storageRevision,
             readbackHash: hashState(stored) };
  }
}
