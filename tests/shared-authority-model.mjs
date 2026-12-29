// MiniVerse contract v0.2.1 shared-authority REFERENCE model.
// Pin: f7f83fea0b81af23217c3999a51cad3c11b957a5 (contracts/v0.2.1/).
// This models the trusted-server transaction semantics of Shared Farm
// protocol 1 (serialized claim/command admission, lease fencing, clock
// sidecar) so acceptance cases are executable. It is NOT server/RLS/auth
// proof: real DB locks, auth sessions and native IDB remain release gates.
export const SLOT_CHARACTERS = Object.freeze(['ren', 'calla']);
export const LEASE_TTL_MS = 30000;
export const TICK_MS = 50;
export const MAX_TICK_BATCH = 100;
export const GRACE_TICKS = 600;

const clone = (v) => JSON.parse(JSON.stringify(v));
const canonical = (v) => Array.isArray(v) ? `[${v.map(canonical).join(',')}]`
  : v && typeof v === 'object'
    ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`
    : JSON.stringify(v);

export function targetTick(clock, serverNowMs) {
  const until = Math.min(serverNowMs, clock.activeUntilMs);
  return clock.anchorTick + Math.floor(Math.max(0, until - clock.anchorServerTimeMs) / TICK_MS);
}
export function boundedNextTick(currentTick, clock, serverNowMs, batch = MAX_TICK_BATCH) {
  if (!Number.isInteger(batch) || batch < 1 || batch > MAX_TICK_BATCH)
    throw new Error('INVALID_PAYLOAD');
  return Math.max(currentTick, Math.min(currentTick + batch, targetTick(clock, serverNowMs)));
}

export class SharedAuthority {
  constructor({ generation = '1', tick = 246, coins = 240, seeds = 8 } = {}) {
    this.generation = generation;
    this.tick = tick;
    this.commandRevision = 0;
    this.eventSequence = 0;
    this.storageRevision = 0;
    this.slots = [0, 1].map(() => ({ holder: null, epoch: 0n, expiresAt: 0 }));
    this.sessions = new Map();       // playSessionId -> authId (server-issued)
    this.requestReceipts = new Map(); // session\0requestId -> {fingerprint,result}
    this.receipts = new Map();        // session\0commandId -> {fingerprint,result}
    this.lastClientSequence = new Map();
    this.positions = { ren: { x: 5000, z: 5000 }, calla: { x: 6000, z: 5000 } };
    this.targets = {};
    this.coins = coins; this.seeds = seeds; this.maturePlots = new Set(['3,3']);
    this.clock = { anchorTick: tick, anchorServerTimeMs: 1000, running: false,
      activeUntilMs: 1000, simulationVersion: 1 };
    this._queue = Promise.resolve();
    this._sessionCounter = 0;
  }
  // Serialized transaction lock: concurrent callers queue FIFO, exactly
  // like the contract's one-transaction claim/command admission.
  transact(fn) {
    const run = this._queue.then(fn, fn);
    this._queue = run.then(() => {}, () => {});
    return run;
  }
  slotViews(sessionId, now) {
    return this.slots.map((s, slot) => ({
      slot, characterId: SLOT_CHARACTERS[slot],
      available: !(s.holder && now < s.expiresAt),
      ownedByThisSession: s.holder === sessionId && now < s.expiresAt,
    }));
  }
  view(sessionId, now, extra = {}) {
    return { protocolVersion: 1, playSessionId: sessionId,
      worldGeneration: this.generation, serverTimeMs: now,
      slots: this.slotViews(sessionId, now), ...extra };
  }
  openSession(authId, protocolVersion = 1, now = 1000) {
    if (protocolVersion !== 1)
      return { kind: 'fatal', code: 'INCOMPATIBLE_VERSION', protocolVersion };
    const playSessionId = `play-${++this._sessionCounter}`; // opaque, no auth identity
    this.sessions.set(playSessionId, authId);
    return this.view(playSessionId, now, { kind: 'opened' });
  }
  _checkSession(sessionId, generation) {
    if (!this.sessions.has(sessionId)) return 'UNAUTHORIZED';
    if (generation !== this.generation) return 'STALE_WORLD_GENERATION';
    return null;
  }
  claim(sessionId, slot, requestId, now, generation = this.generation) {
    return this.transact(() => {
      const bad = this._checkSession(sessionId, generation);
      if (bad) return this.view(sessionId, now, { kind: 'conflict', code: bad });
      const key = `${sessionId}\0${requestId}`;
      const fingerprint = canonical({ op: 'character/claim', slot });
      const prior = this.requestReceipts.get(key);
      if (prior) {
        if (prior.fingerprint !== fingerprint)
          return this.view(sessionId, now, { kind: 'conflict', code: 'REQUEST_ID_REUSE' });
        return clone(prior.result); // historical replay; caller rechecks ownership
      }
      const s = this.slots[slot], other = this.slots[1 - slot];
      const active = (x) => x.holder && now < x.expiresAt;
      let result;
      if (active(s) && s.holder !== sessionId) {
        result = this.view(sessionId, now, { kind: 'conflict', code: 'CHARACTER_BUSY' });
      } else if (active(other) && other.holder === sessionId) {
        result = this.view(sessionId, now, { kind: 'conflict', code: 'SESSION_ALREADY_CLAIMED' });
      } else if (active(s)) {
        result = this.view(sessionId, now, { kind: 'claimed', slot,
          leaseEpoch: s.epoch.toString(), expiresAtServerMs: s.expiresAt });
      } else {
        s.holder = sessionId; s.epoch += 1n; s.expiresAt = now + LEASE_TTL_MS;
        this._activateClock(now);
        result = this.view(sessionId, now, { kind: 'claimed', slot,
          leaseEpoch: s.epoch.toString(), expiresAtServerMs: s.expiresAt });
      }
      this.requestReceipts.set(key, { fingerprint, result: clone(result) });
      return result;
    });
  }
  _validLease(sessionId, slot, epoch, now) {
    const s = this.slots[slot];
    return s.holder === sessionId && now < s.expiresAt && s.epoch === BigInt(epoch);
  }
  heartbeat(sessionId, slot, epoch, now) {
    return this.transact(() => {
      if (!this._validLease(sessionId, slot, epoch, now))
        return this.view(sessionId, now, { kind: 'conflict', code: 'STALE_LEASE' });
      const s = this.slots[slot];
      s.expiresAt = now + LEASE_TTL_MS;
      this._extendClock(now);
      return this.view(sessionId, now, { kind: 'renewed', slot,
        leaseEpoch: s.epoch.toString(), expiresAtServerMs: s.expiresAt });
    });
  }
  resume(sessionId, slot, epoch, now) {
    return this.transact(() => this._validLease(sessionId, slot, epoch, now)
      ? this.view(sessionId, now, { kind: 'resumed', slot, leaseEpoch: String(epoch),
          expiresAtServerMs: this.slots[slot].expiresAt })
      : this.view(sessionId, now, { kind: 'conflict', code: 'STALE_LEASE' }));
  }
  release(sessionId, slot, epoch, requestId, now) {
    return this.transact(() => {
      const key = `${sessionId}\0${requestId}`;
      const fingerprint = canonical({ op: 'character/release', slot, epoch: String(epoch) });
      const prior = this.requestReceipts.get(key);
      if (prior) return prior.fingerprint === fingerprint ? clone(prior.result)
        : this.view(sessionId, now, { kind: 'conflict', code: 'REQUEST_ID_REUSE' });
      let result;
      if (!this._validLease(sessionId, slot, epoch, now)) {
        result = this.view(sessionId, now, { kind: 'conflict', code: 'STALE_LEASE' });
      } else {
        const s = this.slots[slot];
        s.holder = null; s.epoch += 1n; s.expiresAt = 0; // fence successor
        result = this.view(sessionId, now, { kind: 'released' });
      }
      this.requestReceipts.set(key, { fingerprint, result: clone(result) });
      return result;
    });
  }
  _activateClock(now) {
    // Fresh claim after inactive gap: settle old allowed interval (already
    // bounded by activeUntilMs), re-anchor paused tick; never bridge gap.
    if (!this.clock.running || now >= this.clock.activeUntilMs) {
      this.tick = Math.max(this.tick, targetTick(this.clock, now));
      this.clock = { anchorTick: this.tick, anchorServerTimeMs: now,
        running: true, activeUntilMs: now + LEASE_TTL_MS, simulationVersion: 1 };
    } else this._extendClock(now);
  }
  _extendClock(now) {
    // Heartbeat extends contiguous active interval only to now+30s;
    // disconnect grace therefore <=600 ticks from last accepted heartbeat.
    this.clock.activeUntilMs = Math.max(this.clock.activeUntilMs, now + LEASE_TTL_MS);
    this.clock.running = true;
  }
  advanceClock(now, batch = MAX_TICK_BATCH) {
    const next = boundedNextTick(this.tick, this.clock, now, batch);
    const advanced = next - this.tick;
    this.tick = next;
    if (now >= this.clock.activeUntilMs) this.clock.running = false;
    return advanced;
  }
  command(sessionId, slot, epoch, clientSequence, command, now,
          generation = this.generation) {
    return this.transact(() => {
      const bad = this._checkSession(sessionId, generation);
      if (bad) return { kind: 'conflict', code: bad, protocolVersion: 1,
        worldGeneration: this.generation };
      // Exact retry lookup BEFORE stale sequence/revision/lease checks:
      // expired lease may still read its own historical receipt.
      const key = `${sessionId}\0${command.id}`;
      const fingerprint = canonical(command);
      const prior = this.receipts.get(key);
      if (prior) {
        if (prior.fingerprint !== fingerprint)
          return { kind: 'conflict', code: 'COMMAND_ID_REUSE', protocolVersion: 1,
            worldGeneration: this.generation };
        const dup = clone(prior.result);
        if (dup.kind === 'committed') dup.kind = 'duplicate';
        return dup;
      }
      const fatal = (code) => ({ kind: 'fatal', code, protocolVersion: 1,
        worldGeneration: this.generation });
      const conflict = (code) => ({ kind: 'conflict', code, protocolVersion: 1,
        worldGeneration: this.generation });
      if (!this._validLease(sessionId, slot, epoch, now)) return conflict('STALE_LEASE');
      const lastSeq = this.lastClientSequence.get(sessionId) ?? 0;
      if (!Number.isSafeInteger(clientSequence) || clientSequence <= lastSeq)
        return conflict('STALE_CLIENT_SEQUENCE');
      const actorId = SLOT_CHARACTERS[slot]; // server-derived, never client-trusted
      if (command.actorId !== actorId) return fatal('UNAUTHORIZED'); // actor spoof
      if (command.type === 'core/select-character') return fatal('UNAUTHORIZED');
      if (command.expectedCommandRevision !== undefined &&
          command.expectedCommandRevision !== this.commandRevision)
        return conflict('STALE_REVISION');
      const reject = (code) => {
        const result = conflict(code);
        this.lastClientSequence.set(sessionId, clientSequence);
        this.receipts.set(key, { fingerprint, result: clone(result) });
        return result;
      };
      // Bounded catch-up before admission; never retroactive insertion.
      this.advanceClock(now);
      const p = command.payload || {};
      if (command.type === 'core/move') {
        if (Object.keys(p).sort().join() !== 'x,z' ||
            ![p.x, p.z].every((v) => Number.isInteger(v) && v >= 0 && v <= 12000))
          return fatal('INVALID_PAYLOAD');
        this.targets[actorId] = { x: p.x, z: p.z };
      } else if (command.type === 'agriculture/buy-seeds') {
        const qty = p.quantity ?? 1, cost = 15 * qty;
        if (!Number.isInteger(qty) || qty < 1) return fatal('INVALID_PAYLOAD');
        if (this.coins < cost) return reject('CONFLICT');
        this.coins -= cost; this.seeds += qty;
      } else if (command.type === 'agriculture/harvest') {
        if (!this.maturePlots.has(p.tileId)) return reject('CONFLICT');
        this.maturePlots.delete(p.tileId); this.coins += 40;
      } else return fatal('INVALID_PAYLOAD');
      this.lastClientSequence.set(sessionId, clientSequence);
      this.commandRevision += 1; this.eventSequence += 1; this.storageRevision += 1;
      const result = { kind: 'committed', protocolVersion: 1,
        worldGeneration: this.generation,
        receipt: { commandId: command.id, status: 'accepted',
          appliedTick: this.tick, commandRevision: this.commandRevision },
        eventSequence: this.eventSequence, storageRevision: this.storageRevision };
      this.receipts.set(key, { fingerprint, result: clone(result) });
      return result;
    });
  }
  // Reload identity: durable snapshot/restore keeps epochs, receipts and
  // clock; a restored authority must fence exactly like the original.
  snapshot() {
    return JSON.stringify({ generation: this.generation, tick: this.tick,
      commandRevision: this.commandRevision, eventSequence: this.eventSequence,
      storageRevision: this.storageRevision, coins: this.coins, seeds: this.seeds,
      positions: this.positions, targets: this.targets,
      maturePlots: [...this.maturePlots], clock: this.clock,
      slots: this.slots.map((s) => ({ ...s, epoch: s.epoch.toString() })),
      sessions: [...this.sessions], sessionCounter: this._sessionCounter,
      requestReceipts: [...this.requestReceipts], receipts: [...this.receipts],
      lastClientSequence: [...this.lastClientSequence] });
  }
  static restore(json) {
    const d = JSON.parse(json);
    const a = new SharedAuthority({ generation: d.generation, tick: d.tick,
      coins: d.coins, seeds: d.seeds });
    Object.assign(a, { commandRevision: d.commandRevision,
      eventSequence: d.eventSequence, storageRevision: d.storageRevision,
      positions: d.positions, targets: d.targets, clock: d.clock,
      maturePlots: new Set(d.maturePlots), sessions: new Map(d.sessions),
      _sessionCounter: d.sessionCounter,
      requestReceipts: new Map(d.requestReceipts), receipts: new Map(d.receipts),
      lastClientSequence: new Map(d.lastClientSequence),
      slots: d.slots.map((s) => ({ ...s, epoch: BigInt(s.epoch) })) });
    return a;
  }
}
export function validateSharedWorldShape(world) {
  // Old-client rejection surface: Core1 readers reject Core2 and the
  // shared reader rejects Core1/activeCharacter worlds.
  const core = world?.modules?.core;
  if (!core || core.version !== 2) return 'INCOMPATIBLE_VERSION';
  if ('activeCharacter' in (core.data || {})) return 'INCOMPATIBLE_VERSION';
  const ids = Object.keys(core.data?.positions || {}).sort();
  return ids.join() === 'calla,ren' ? null : 'INVALID_PAYLOAD';
}
