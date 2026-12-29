// MiniVerse P0 acceptance pack (Testing lane, Sable).
// Run: node tests/test-p0-acceptance.mjs
// Contract basis: v0.2 commit 8a91552328f6fa1735d5f31133b998bcceea21c1.
// Reference-model proof only — see tests/README.md for what this does and
// does not establish about the integrated runtime.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {
  ReferenceEngine, MemoryStore, CasStore, bootModules, canonical, createWorld,
  hashState, migrateStore, migrateV1, move1, replayAtFps, rng, topo,
} from './reference-model.mjs';

let passed = 0;
const failures = [];
function check(name, fn) {
  try { fn(); passed++; console.log('ok - ' + name); }
  catch (e) { failures.push(name + ': ' + e.message); console.log('FAIL - ' + name + ': ' + e.message); }
}
const cmd = (id, type, payload, extra = {}) =>
  ({ id, worldId: 'agriculture', actorId: 'owner-local', type, payload, ...extra });
const readFixture = n => fs.readFileSync(new URL('./' + n, import.meta.url), 'utf8');

// --- Deterministic replay at 30/60/120 FPS ---------------------------------
const schedule = [
  { tick: 0, command: cmd('r-plant', 'agriculture/plant', { tileId: '3,3', cropId: 'wheat' }) },
  { tick: 0, command: cmd('r-water', 'agriculture/water', { tileId: '3,3' }) },
  { tick: 1, command: cmd('r-move', 'core/move', { x: 9000, z: 3000 }) },
  { tick: 2, command: cmd('r-buy', 'agriculture/buy-seeds', { quantity: 5 }) },
  { tick: 250, command: cmd('r-harvest', 'agriculture/harvest', { tileId: '3,3' }) },
  { tick: 251, command: cmd('r-sell', 'agriculture/sell-wheat', { quantity: 1 }) },
  { tick: 252, command: cmd('r-select', 'core/select-character', { character: 'Calla' }) },
  { tick: 253, command: cmd('r-move2', 'core/move', { x: 100, z: 11900 }) },
];
check('replay hash equal at 30/60/120 FPS after same tick (300)', () => {
  const hashes = [30, 60, 120].map(fps => replayAtFps(fps, schedule, 300).hash());
  assert.equal(hashes[0], hashes[1]);
  assert.equal(hashes[1], hashes[2]);
  const world = replayAtFps(60, schedule, 300).world;
  assert.equal(world.tick, 300);
  assert.equal(world.modules.agriculture.data.harvests, 1);
  assert.equal(world.modules.agriculture.data.economy.coins, 100 - 15 + 12);
  assert.equal(world.commandRevision, schedule.length);
});
check('replay is repeatable and seed advances deterministically', () => {
  const a = replayAtFps(60, schedule, 300), b = replayAtFps(60, schedule, 300);
  assert.equal(a.hash(), b.hash());
  let seed = 1; for (let i = 0; i < 300; i++) seed = rng(seed);
  assert.equal(a.world.seed, seed);
});
check('growth: watered wheat ready exactly at 240 ticks, unwatered never grows', () => {
  const e = new ReferenceEngine();
  e.dispatch(cmd('g-plant', 'agriculture/plant', { tileId: '4,4', cropId: 'wheat' }));
  e.dispatch(cmd('g-plant2', 'agriculture/plant', { tileId: '5,4', cropId: 'wheat' }));
  e.dispatch(cmd('g-water', 'agriculture/water', { tileId: '4,4' }));
  e.runTicks(239);
  assert.equal(e.world.modules.agriculture.data.plots['4,4'].growthTicks, 239);
  const early = e.applyOne(cmd('g-early', 'agriculture/harvest', { tileId: '4,4' }));
  assert.equal(early.errorCode, 'NOT_READY');
  e.tick();
  assert.equal(e.world.modules.agriculture.data.plots['4,4'].growthTicks, 240);
  assert.equal(e.world.modules.agriculture.data.plots['5,4'].growthTicks, 0);
  const ok = e.applyOne(cmd('g-harvest', 'agriculture/harvest', { tileId: '4,4' }));
  assert.equal(ok.status, 'accepted');
});
check('integer movement reference vectors', () => {
  assert.deepEqual(move1({ x: 0, z: 0 }, { x: 1000, z: 1000 }), { x: 95, z: 95 });
  assert.deepEqual(move1({ x: 200, z: 100 }, { x: 100, z: 100 }), { x: 100, z: 100 });
  assert.deepEqual(move1({ x: 1000, z: 1000 }, { x: 0, z: 0 }), { x: 905, z: 905 });
});

// --- Idempotency, duplicate/stale, rollback --------------------------------
check('duplicate purchase returns exact receipt, charges once', () => {
  const e = new ReferenceEngine();
  const buy = cmd('dup-buy', 'agriculture/buy-seeds', { quantity: 5 });
  const first = e.applyOne(buy);
  const second = e.applyOne(cloneCmd(buy));
  assert.deepEqual(second, first);
  assert.equal(e.world.modules.agriculture.data.economy.coins, 85);
  assert.equal(e.world.commandRevision, 1);
});
check('duplicate harvest does not double-credit', () => {
  const e = new ReferenceEngine();
  const ag = e.world.modules.agriculture.data;
  ag.plots['3,3'] = { cropId: 'wheat', watered: true, growthTicks: 240 };
  const harvest = cmd('dup-harvest', 'agriculture/harvest', { tileId: '3,3' });
  e.applyOne(harvest); e.applyOne(cloneCmd(harvest));
  const after = e.world.modules.agriculture.data;
  assert.equal(after.inventory.wheat, 1);
  assert.equal(after.harvests, 1);
});
check('same ID different payload -> COMMAND_ID_REUSE, original receipt intact', () => {
  const e = new ReferenceEngine();
  const first = e.applyOne(cmd('reuse', 'agriculture/buy-seeds', { quantity: 5 }));
  const reuse = e.applyOne(cmd('reuse', 'agriculture/buy-seeds', { quantity: 10 }));
  assert.equal(reuse.status, 'rejected');
  assert.equal(reuse.errorCode, 'COMMAND_ID_REUSE');
  assert.equal(e.world.modules.agriculture.data.economy.coins, 85);
  assert.deepEqual(e.applyOne(cmd('reuse', 'agriculture/buy-seeds', { quantity: 5 })), first);
});
check('stale expected revision rejected, no state/revision change; retry same ID+payload returns stored receipt', () => {
  const e = new ReferenceEngine();
  const before = e.hash();
  const stale = cmd('stale-1', 'agriculture/buy-seeds', { quantity: 5 },
    { expectedCommandRevision: 7 });
  const receipt = e.applyOne(stale);
  assert.equal(receipt.errorCode, 'STALE_REVISION');
  assert.equal(e.hash(), before);
  assert.equal(e.world.commandRevision, 0);
  assert.deepEqual(e.applyOne(cloneCmd(stale)), receipt);
});
check('rejected command rolls back fully (insufficient funds / invalid payload)', () => {
  const e = new ReferenceEngine();
  const before = e.hash();
  assert.equal(e.applyOne(cmd('poor', 'agriculture/buy-seeds', { quantity: 1000 })).errorCode,
    'INSUFFICIENT_FUNDS');
  assert.equal(e.applyOne(cmd('bad', 'agriculture/buy-seeds', { quantity: 3 })).errorCode,
    'INVALID_PAYLOAD');
  assert.equal(e.applyOne(cmd('bad2', 'core/move', { x: 1.5, z: 0 })).errorCode, 'INVALID_PAYLOAD');
  assert.equal(e.applyOne(cmd('bad3', 'agriculture/harvest', { tileId: '99,99' })).errorCode,
    'INVALID_PAYLOAD');
  assert.equal(e.hash(), before);
  assert.equal(e.world.commandRevision, 0);
});
check('FIFO queue: commands apply at tick start in sequence order', () => {
  const e = new ReferenceEngine();
  e.dispatch(cmd('fifo-1', 'agriculture/buy-seeds', { quantity: 5 },
    { expectedCommandRevision: 0 }));
  e.dispatch(cmd('fifo-2', 'agriculture/buy-seeds', { quantity: 5 },
    { expectedCommandRevision: 1 }));
  assert.equal(e.world.commandRevision, 0); // not applied while merely queued
  const receipts = e.tick();
  assert.equal(receipts[0].status, 'accepted');
  assert.equal(receipts[1].status, 'accepted');
  assert.equal(e.world.modules.agriculture.data.economy.coins, 70);
});
function cloneCmd(c) { return JSON.parse(JSON.stringify(c)); }

// --- Migration: fixture, interrupted/quota, idempotency, invalid -----------
check('migration fixture exact + legacy raw bytes preserved + backup hash', () => {
  const raw = readFixture('fixture-legacy-v1.json');
  const expected = JSON.parse(readFixture('fixture-expected-v2.json'));
  const store = new MemoryStore();
  store.data.set('legacy-save', raw);
  const result = migrateStore(store, 'legacy-save', raw);
  assert.equal(result.status, 'migrated');
  assert.deepEqual(result.world, expected);
  assert.equal(store.get('legacy-save'), raw);          // never overwritten
  assert.equal(store.get('backup:agriculture'), raw);   // exact backup
  const digest = crypto.createHash('sha256').update(raw).digest('hex');
  assert.match(digest, /^[0-9a-f]{64}$/);
  const again = migrateStore(store, 'legacy-save', raw);
  assert.equal(again.status, 'already-migrated');
  assert.deepEqual(again.world, expected);
});
check('interrupted migration transaction commits nothing, retry succeeds', () => {
  const raw = readFixture('fixture-legacy-v1.json');
  const store = new MemoryStore();
  store.data.set('legacy-save', raw);
  store.failNextCommit = 'interrupted';
  assert.throws(() => migrateStore(store, 'legacy-save', raw), /TX_INTERRUPTED/);
  assert.equal(store.get('world:agriculture'), null);
  assert.equal(store.get('migration:agriculture'), null);
  assert.equal(store.get('legacy-save'), raw);
  assert.equal(migrateStore(store, 'legacy-save', raw).status, 'migrated');
});
check('quota failure is fail-closed, legacy intact, no partial v2', () => {
  const raw = readFixture('fixture-legacy-v1.json');
  const store = new MemoryStore();
  store.data.set('legacy-save', raw);
  store.failNextCommit = 'quota';
  assert.throws(() => migrateStore(store, 'legacy-save', raw), /QUOTA_EXCEEDED/);
  assert.equal(store.get('world:agriculture'), null);
  assert.equal(store.get('backup:agriculture'), null);
  assert.equal(store.get('legacy-save'), raw);
});
check('invalid/future legacy data rejected, never treated as missing', () => {
  const raw = readFixture('fixture-legacy-v1.json');
  const old = JSON.parse(raw);
  for (const bad of [{ ...old, version: 2 }, { ...old, version: 99 },
                     { ...old, cash: -1 }, { ...old, seeds: 0.1 }]) {
    assert.throws(() => migrateV1(bad));
    const store = new MemoryStore();
    assert.throws(() => migrateStore(store, 'legacy-save', JSON.stringify(bad)));
    assert.equal(store.get('world:agriculture'), null);
  }
  assert.throws(() => migrateStore(new MemoryStore(), 'k', '{not json'));
});

// --- Registry / lifecycle ----------------------------------------------------
const manifest = (id, dependencies = {}) =>
  ({ id, version: '1', apiVersion: '0.2', dependencies });
check('topology stable across 100 seeded permutations', () => {
  const mods = [manifest('core'), manifest('agriculture', { core: '1' }),
    manifest('interface', { core: '1', agriculture: '1' }),
    manifest('visuals', { core: '1' }), manifest('cloud', { core: '1' }),
    manifest('testing', { core: '1' })];
  const order = ['core', 'agriculture', 'cloud', 'interface', 'testing', 'visuals'];
  let seed = 1;
  for (let j = 0; j < 100; j++) {
    const list = [...mods];
    for (let i = list.length - 1; i > 0; i--) {
      seed = rng(seed); const k = seed % (i + 1);
      [list[i], list[k]] = [list[k], list[i]];
    }
    assert.deepEqual(topo(list), order);
  }
  assert.throws(() => topo([...mods, mods[0]]));
  assert.throws(() => topo(mods.slice(1)));
  assert.throws(() => topo([manifest('core', { core: '1' })]));
});
check('duplicate registration and namespace violation fail boot', () => {
  const mod = (id, register) => ({ manifest: manifest(id, id === 'core' ? {} : { core: '1' }),
    register, init() {}, dispose() {} });
  assert.throws(() => bootModules([
    mod('core', r => r.registerCommand('core/move')),
    mod('agriculture', r => r.registerCommand('core/move')),
  ]));
  assert.throws(() => bootModules([
    mod('core', () => {}),
    mod('agriculture', r => r.registerStateSchema('core')),
  ]));
});
check('init failure rolls back initialized modules in reverse; dispose cleans up on throw', () => {
  const events = [];
  const mod = (id, deps, failInit, failDispose) => ({
    manifest: manifest(id, deps),
    register() {},
    init() { events.push('init:' + id); if (failInit) throw Error('init boom'); },
    dispose() { events.push('dispose:' + id); if (failDispose) throw Error('dispose boom'); },
  });
  assert.throws(() => bootModules([
    mod('core', {}, false, false),
    mod('agriculture', { core: '1' }, false, true),
    mod('cloud', { core: '1' }, true, false),
  ]), /init boom/);
  assert.deepEqual(events,
    ['init:core', 'init:agriculture', 'init:cloud', 'dispose:agriculture', 'dispose:core']);
  events.length = 0;
  const booted = bootModules([
    mod('core', {}, false, false),
    mod('agriculture', { core: '1' }, false, true),
  ]);
  const errors = booted.disposeAll();
  assert.deepEqual(events.slice(-2), ['dispose:agriculture', 'dispose:core']);
  assert.equal(errors.length, 1);
});

// --- Coexistence: CAS, fencing, version gate --------------------------------
check('CAS write increments storageRevision once; stale writer rejected', () => {
  const store = new CasStore(createWorld());
  const epoch = store.acquireLease('tab-a');
  const next = createWorld(); next.tick = 10;
  const ok = store.write({ owner: 'tab-a', epoch, expectedStorageRevision: 0,
    nextWorld: next, clientSchemaVersion: 2 });
  assert.equal(ok.ok, true);
  assert.equal(ok.storageRevision, 1);
  assert.equal(ok.readbackHash, hashState(store.world));
  const stale = store.write({ owner: 'tab-a', epoch, expectedStorageRevision: 0,
    nextWorld: next, clientSchemaVersion: 2 });
  assert.deepEqual(stale, { ok: false, errorCode: 'STALE_REVISION' });
});
check('second writer fencing: stale lease epoch cannot write', () => {
  const store = new CasStore(createWorld());
  const epochA = store.acquireLease('tab-a');
  const epochB = store.acquireLease('tab-b');
  assert.ok(epochB > epochA);
  const stale = store.write({ owner: 'tab-a', epoch: epochA,
    expectedStorageRevision: 0, nextWorld: createWorld(), clientSchemaVersion: 2 });
  assert.deepEqual(stale, { ok: false, errorCode: 'CONFLICT' });
  const ok = store.write({ owner: 'tab-b', epoch: epochB,
    expectedStorageRevision: 0, nextWorld: createWorld(), clientSchemaVersion: 2 });
  assert.equal(ok.ok, true);
});
check('old client refused write to newer schema (coexistence gate)', () => {
  const world = createWorld(); world.schemaVersion = 3;
  const store = new CasStore(world);
  const epoch = store.acquireLease('old-client');
  const refused = store.write({ owner: 'old-client', epoch,
    expectedStorageRevision: 0, nextWorld: createWorld(), clientSchemaVersion: 2 });
  assert.deepEqual(refused, { ok: false, errorCode: 'INCOMPATIBLE_VERSION' });
  assert.equal(store.world.schemaVersion, 3);
});
check('canonical fingerprint: key order irrelevant, NaN rejected', () => {
  assert.equal(canonical({ z: 2, a: { c: 0, b: 1 } }), '{"a":{"b":1,"c":0},"z":2}');
  assert.throws(() => canonical(NaN));
  assert.throws(() => canonical({ x: undefined }));
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log(failures.join('\n')); process.exit(1); }
console.log('PASS P0 acceptance pack (reference model): replay 30/60/120, ' +
  'duplicate/stale/reuse/rollback, migration interrupted/quota/idempotent, ' +
  'registry lifecycle, CAS/fencing/coexistence.');
