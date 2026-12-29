// MiniVerse async-persistence acceptance (Testing lane, Sable).
// Run from an integrated tree: node tests/test-async-persistence-acceptance.mjs
// Pins first exercised 2026-12-29: Core 1944c6fbb87f6a1420c7970508f9c6f005dd435a (opaque operationIds, exact command)
// (async fix for Son250 P0), Cloud 0ad4578fa97a051509e147bf87b05bd5d479572e
// (adapter API inspected; hook payloads asserted here, native IDB not claimed).
// Normative: no receipt before its command commit is durable; per-command
// commits in FIFO order at tick T; commitTick awaited before tick T+1 is
// visible; ambiguous throw retries the SAME operationId; definite false
// rolls back only that command. Exit 1 while any case fails.
import assert from 'node:assert/strict';
import { createCore } from '../src/core/core.js';
import agriculture, { createInitialState } from '../src/agriculture/index.mjs';

let passed = 0; const failures = [];
async function check(name, fn) {
  try { await fn(); passed++; console.log('ok - ' + name); }
  catch (e) { failures.push(name + ': ' + e.message); console.log('FAIL - ' + name + ': ' + e.message); }
}
const cmd = (id, character) => ({ id, worldId: 'miniverse-local', actorId: 'owner-local',
  type: 'core/select-character', payload: { character } });
const tick = () => new Promise((r) => setImmediate(r));
async function boot(hooks) {
  const core = createCore({ ...hooks, initialState: { modules: {
    core: { version: 1, data: { activeCharacter: 'Ren',
      positions: { Ren: { x: 5000, z: 5000 }, Calla: { x: 6000, z: 5000 } },
      movementTargets: {} } },
    agriculture: { version: 1, data: createInitialState() },
  } } });
  core.registerModule(agriculture);
  await core.init();
  return core;
}

await check('delayed commitCommand: receipt + tick held until durable, tick commit after', async () => {
  const order = []; let release;
  const gate = new Promise((r) => { release = r; });
  const core = await boot({
    commitCommand: async (c) => { order.push('cmd:' + c.operationId); await gate; },
    commitTick: async (c) => { order.push('tick:' + c.operationId); },
  });
  let resolved = false;
  const p = core.dispatch(cmd('d1', 'Calla')).then((r) => { resolved = true; return r; });
  core.update(1);
  await tick(); await tick();
  assert.equal(resolved, false, 'receipt resolved before durability');
  assert.equal(core.getSnapshot().tick, 0);
  release();
  const receipt = await p;
  await core.flush();
  assert.equal(receipt.status, 'accepted');
  assert.equal(receipt.appliedTick, 0);
  assert.equal(order.length, 2); assert.match(order[0], /^cmd:[A-Za-z0-9_-]{1,64}$/); assert.match(order[1], /^tick:[A-Za-z0-9_-]{1,64}$/);
  assert.equal(core.getSnapshot().tick, 1);
});

await check('multi-command FIFO: per-command commits rev1 then rev2 at T, then tick T+1', async () => {
  const commits = [];
  const core = await boot({
    commitCommand: async (c) => { commits.push(['cmd', c.commandRevision, c.appliedTick,
      c.snapshot.commandRevision, c.receipt.commandId]); },
    commitTick: async (c) => { commits.push(['tick', c.commandRevision, c.tick]); },
  });
  const p1 = core.dispatch(cmd('m1', 'Calla'));
  const p2 = core.dispatch(cmd('m2', 'Ren'));
  core.update(1);
  const [r1, r2] = await Promise.all([p1, p2]);
  await core.flush();
  assert.equal(r1.status, 'accepted'); assert.equal(r2.status, 'accepted');
  assert.deepEqual(commits, [['cmd', 1, 0, 1, 'm1'], ['cmd', 2, 0, 2, 'm2'], ['tick', 2, 1]]);
  assert.equal(core.getSnapshot().modules.core.data.activeCharacter, 'Ren');
});

await check('commitCommand false on 2nd: only it rolls back CONFLICT, 1st stands', async () => {
  const core = await boot({
    commitCommand: async (c) => c.receipt.commandId !== 'f2',
    commitTick: async () => {},
  });
  const p1 = core.dispatch(cmd('f1', 'Calla'));
  const p2 = core.dispatch(cmd('f2', 'Ren'));
  core.update(1);
  const [r1, r2] = await Promise.all([p1, p2]);
  await core.flush();
  assert.equal(r1.status, 'accepted');
  assert.equal(r2.status, 'rejected'); assert.equal(r2.errorCode, 'CONFLICT');
  assert.equal(core.getSnapshot().modules.core.data.activeCharacter, 'Calla');
  assert.equal(core.getSnapshot().tick, 1);
});

await check('ambiguous throw: receipt pending, flush retries SAME operationId, applied once', async () => {
  const seen = []; let calls = 0;
  const core = await boot({
    commitCommand: async (c) => { seen.push(c.operationId); if (++calls === 1) throw new Error('IDB_ABORT'); },
    commitTick: async () => {},
  });
  let resolved = false;
  const p = core.dispatch(cmd('a1', 'Calla')).then((r) => { resolved = true; return r; });
  core.update(1);
  await tick(); await tick();
  assert.equal(resolved, false);
  assert.match(core.getPersistencePending()?.operationId ?? '', /^[A-Za-z0-9_-]{1,64}$/);
  await core.flush();
  const receipt = await p;
  assert.equal(receipt.status, 'accepted');
  assert.equal(seen.length, 2); assert.equal(seen[1], seen[0]); assert.match(seen[0], /^[A-Za-z0-9_-]{1,64}$/);
  assert.equal(core.getSnapshot().commandRevision, 1);
});

await check('commitTick false once: tick invisible until retry with same operationId succeeds', async () => {
  const seen = []; let calls = 0;
  const core = await boot({
    commitCommand: async () => {},
    commitTick: async (c) => { seen.push(c.operationId); return ++calls > 1; },
  });
  const p = core.dispatch(cmd('t1', 'Calla'));
  core.update(1);
  await p; await tick(); await tick();
  assert.equal(core.getSnapshot().tick, 0, 'tick visible before durable commitTick');
  await core.flush();
  assert.equal(core.getSnapshot().tick, 1);
  assert.equal(seen.length, 2); assert.equal(seen[1], seen[0]); assert.match(seen[0], /^[A-Za-z0-9_-]{1,64}$/);
});

await check('duplicate dispatch while gated: one commit, identical receipt', async () => {
  let commits = 0; let release;
  const gate = new Promise((r) => { release = r; });
  const core = await boot({
    commitCommand: async () => { commits++; await gate; },
    commitTick: async () => {},
  });
  const c = cmd('dup1', 'Calla');
  const p1 = core.dispatch(c);
  const p2 = core.dispatch({ ...c, payload: { ...c.payload } });
  core.update(1);
  await tick();
  release();
  const [r1, r2] = await Promise.all([p1, p2]);
  await core.flush();
  assert.deepEqual(r2, r1);
  assert.equal(commits, 1);
  assert.equal(core.getSnapshot().commandRevision, 1);
});

await check('concurrent update() calls serialize: hooks never overlap, ticks 1 then 2', async () => {
  let active = 0, maxActive = 0; const tickOps = [];
  const slow = async (c) => { active++; maxActive = Math.max(maxActive, active);
    await new Promise((r) => setTimeout(r, 5)); active--; if (c.kind === 'tick') tickOps.push(c.operationId); };
  const core = await boot({ commitCommand: slow, commitTick: slow });
  const p = core.dispatch(cmd('s1', 'Calla'));
  core.update(1); core.update(1);
  await p; await core.flush();
  assert.equal(maxActive, 1);
  assert.equal(tickOps.length, 2); assert.notEqual(tickOps[1], tickOps[0]); for (const id of tickOps) assert.match(id, /^[A-Za-z0-9_-]{1,64}$/);
  assert.equal(core.getSnapshot().tick, 2);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(' - ' + f);
process.exit(failures.length ? 1 : 0);
