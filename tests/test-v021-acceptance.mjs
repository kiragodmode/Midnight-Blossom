// MiniVerse v0.2.1 acceptance pack (Sable Testing lane).
// Contract pin f7f83fea0b81af23217c3999a51cad3c11b957a5, contracts/v0.2.1/.
// Reference-authority cases run anywhere; actual Atlas Core cases run when
// MINIVERSE_CORE_PATH points at the exact lane module (integrated tree:
// ../src/core/core.js). Native IDB / server RLS / auth are NOT RUN here.
import { SharedAuthority, targetTick, boundedNextTick,
  validateSharedWorldShape } from './shared-authority-model.mjs';

let passed = 0, failed = 0; const failures = [];
async function check(name, fn) {
  try { await fn(); passed++; console.log(`PASS ${name}`); }
  catch (e) { failed++; failures.push(name); console.log(`FAIL ${name}: ${e.message}`); }
}
const assert = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };
const eq = (a, b, m) => assert(JSON.stringify(a) === JSON.stringify(b),
  `${m || 'not equal'}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
const cmd = (id, actorId, type, payload, extra = {}) =>
  ({ id, worldId: 'agriculture', actorId, type, payload, ...extra });

await check('dual-claim: 100 concurrent slot-0 claims = one holder', async () => {
  const a = new SharedAuthority();
  const sessions = Array.from({ length: 100 }, (_, i) =>
    a.openSession(`auth-${i}`, 1, 1000).playSessionId);
  const results = await Promise.all(sessions.map((s, i) =>
    a.claim(s, 0, `claim-${i}`, 1000)));
  assert(results.filter((r) => r.kind === 'claimed').length === 1, 'exactly one holder');
  assert(results.filter((r) => r.code === 'CHARACTER_BUSY').length === 99, '99 busy');
  const winner = results.find((r) => r.kind === 'claimed');
  eq(winner.slots.map((s) => s.characterId), ['ren', 'calla'], 'ordered slot views');
  assert(!JSON.stringify(results).includes('auth-'), 'no other session identifiers exposed');
});
await check('dual-claim: distinct slots both succeed; same session + third denied', async () => {
  const a = new SharedAuthority();
  const s1 = a.openSession('a1').playSessionId, s2 = a.openSession('a2').playSessionId;
  const s3 = a.openSession('a3').playSessionId;
  const [r1, r2] = await Promise.all([a.claim(s1, 0, 'c1', 1000), a.claim(s2, 1, 'c2', 1000)]);
  assert(r1.kind === 'claimed' && r2.kind === 'claimed', 'both slots claimed');
  eq((await a.claim(s1, 1, 'c3', 1000)).code, 'CHARACTER_BUSY', 'occupied slot busy');
  const b = new SharedAuthority(); const t1 = b.openSession('b1').playSessionId;
  await b.claim(t1, 0, 'x1', 1000);
  eq((await b.claim(t1, 1, 'x2', 1000)).code, 'SESSION_ALREADY_CLAIMED', 'one slot per session');
  eq((await a.claim(s3, 0, 'c4', 1000)).code, 'CHARACTER_BUSY', 'no third controller');
});
await check('claim request replay historical; altered reuse rejected', async () => {
  const a = new SharedAuthority(); const s = a.openSession('a').playSessionId;
  const first = await a.claim(s, 0, 'req-1', 1000);
  eq(await a.claim(s, 0, 'req-1', 2000), first, 'exact replay');
  eq((await a.claim(s, 1, 'req-1', 2000)).code, 'REQUEST_ID_REUSE', 'altered reuse');
});
await check('actor spoof: mismatch, select-character, payload naming other denied', async () => {
  const a = new SharedAuthority(); const s = a.openSession('a').playSessionId;
  const lease = await a.claim(s, 0, 'c1', 1000);
  const spoof = await a.command(s, 0, lease.leaseEpoch, 1,
    cmd('m1', 'calla', 'core/move', { x: 1, z: 1 }), 1000);
  eq(spoof.code, 'UNAUTHORIZED', 'actor mismatch denied prior to admission');
  assert(!a.targets.calla && !a.targets.ren, 'no mutation from spoof');
  eq((await a.command(s, 0, lease.leaseEpoch, 1,
    cmd('m2', 'ren', 'core/select-character', { character: 'calla' }), 1000)).code,
    'UNAUTHORIZED', 'select-character legacy-only');
  eq((await a.command(s, 0, lease.leaseEpoch, 1,
    cmd('m3', 'ren', 'core/move', { x: 1, z: 1, character: 'calla' }), 1000)).code,
    'INVALID_PAYLOAD', 'payload cannot name another character');
  const ok = await a.command(s, 0, lease.leaseEpoch, 1,
    cmd('m4', 'ren', 'core/move', { x: 2400, z: 7375 }), 1000);
  assert(ok.kind === 'committed' && a.targets.ren.x === 2400 && !a.targets.calla,
    'verified actor only moves');
});
await check('lease epoch: expiry boundary, successor fencing, old release/renew inert', async () => {
  const a = new SharedAuthority();
  const s1 = a.openSession('a1').playSessionId, s2 = a.openSession('a2').playSessionId;
  const l1 = await a.claim(s1, 1, 'c1', 0);
  eq(l1.leaseEpoch, '1', 'first epoch');
  assert((await a.heartbeat(s1, 1, '1', 29999)).kind === 'renewed', 'strict now<expires');
  // heartbeat extended expiry to 59999; at exact boundary reclaim wins
  const l2 = await a.claim(s2, 1, 'c2', 59999);
  assert(l2.kind === 'claimed' && l2.leaseEpoch === '2', 'reclaim increments epoch');
  eq((await a.heartbeat(s1, 1, '1', 59999)).code, 'STALE_LEASE', 'old renew inert');
  eq((await a.release(s1, 1, '1', 'r-old', 59999)).code, 'STALE_LEASE', 'old release inert');
  assert((await a.resume(s2, 1, '2', 60000)).kind === 'resumed', 'successor intact');
  assert((await a.release(s2, 1, '2', 'r1', 61000)).kind === 'released', 'release ok');
  assert((await a.release(s2, 1, '2', 'r1', 62000)).kind === 'released', 'exact repeat idempotent');
  const l3 = await a.claim(s1, 1, 'c3', 62000);
  eq(l3.leaseEpoch, '4', 'release + new claim each increment epoch');
});
await check('clock grace: 49/50ms, 600-tick bound, <=100 batch, no gap catch-up', async () => {
  const clock = { anchorTick: 246, anchorServerTimeMs: 1000, running: true,
    activeUntilMs: 31000, simulationVersion: 1 };
  eq([1000, 1049, 1050, 999999].map((n) => targetTick(clock, n)),
    [246, 246, 247, 846], '49/50ms + grace cap 600 ticks');
  eq(boundedNextTick(246, clock, 999999), 346, 'batch capped at 100');
  eq(boundedNextTick(846, clock, 999999), 846, 'no advance past grace');
  let threw = false; try { boundedNextTick(0, clock, 0, 101); } catch { threw = true; }
  assert(threw, 'batch >100 rejected');
  const a = new SharedAuthority();
  const s = a.openSession('a', 1, 1000).playSessionId;
  await a.claim(s, 0, 'c1', 1000);
  let graceTotal = 0, step;
  while ((step = a.advanceClock(1000 + 30 * 60 * 1000)) > 0) {
    assert(step <= 100, 'each demand batch <=100 ticks'); graceTotal += step;
  }
  eq(graceTotal, 600, 'disconnect grace exactly 600 ticks in bounded batches');
  const tickAfterGrace = a.tick;
  const s2 = a.openSession('b', 1, 2000000).playSessionId;
  await a.claim(s2, 1, 'c2', 2000000); // fresh claim re-anchors, no gap bridge
  eq(a.tick, tickAfterGrace, 'inactive gap not bridged');
  eq(a.advanceClock(1999999), 0, 'server clock regression never reverses tick');
});
await check('old-client rejection: protocol, generation, Core1 world shape', async () => {
  const a = new SharedAuthority();
  eq(a.openSession('old', 0).code, 'INCOMPATIBLE_VERSION', 'old protocol refused');
  const s = a.openSession('a').playSessionId;
  eq((await a.claim(s, 0, 'c1', 1000, '0')).code, 'STALE_WORLD_GENERATION',
    'stale generation refused');
  const core1 = { modules: { core: { version: 1, data: { activeCharacter: 'Ren',
    positions: { Ren: { x: 1, z: 1 }, Calla: { x: 2, z: 2 } } } } } };
  eq(validateSharedWorldShape(core1), 'INCOMPATIBLE_VERSION', 'Core1 rejected by shared reader');
  const core2 = { modules: { core: { version: 2, data: {
    positions: { ren: { x: 1, z: 1 }, calla: { x: 2, z: 2 } }, movementTargets: {} } } } };
  eq(validateSharedWorldShape(core2), null, 'Core2 accepted');
});
await check('concurrent economy: one seed/15-coin and mature-plot races, no negative', async () => {
  const a = new SharedAuthority({ coins: 15, seeds: 0 });
  const s1 = a.openSession('a1').playSessionId, s2 = a.openSession('a2').playSessionId;
  const l1 = await a.claim(s1, 0, 'c1', 1000), l2 = await a.claim(s2, 1, 'c2', 1000);
  const buys = await Promise.all([
    a.command(s1, 0, l1.leaseEpoch, 1, cmd('buy1', 'ren', 'agriculture/buy-seeds', { quantity: 1 }), 1000),
    a.command(s2, 1, l2.leaseEpoch, 1, cmd('buy2', 'calla', 'agriculture/buy-seeds', { quantity: 1 }), 1000)]);
  assert(buys.filter((r) => r.kind === 'committed').length === 1, 'one buy succeeds');
  assert(a.coins === 0 && a.seeds === 1, 'balance exact, never negative');
  const harvests = await Promise.all([
    a.command(s1, 0, l1.leaseEpoch, 2, cmd('h1', 'ren', 'agriculture/harvest', { tileId: '3,3' }), 1000),
    a.command(s2, 1, l2.leaseEpoch, 2, cmd('h2', 'calla', 'agriculture/harvest', { tileId: '3,3' }), 1000)]);
  assert(harvests.filter((r) => r.kind === 'committed').length === 1, 'no double harvest');
});
await check('receipt recovery: duplicate exact, reuse altered, expired reads own receipt', async () => {
  const a = new SharedAuthority(); const s = a.openSession('a').playSessionId;
  const lease = await a.claim(s, 0, 'c1', 1000);
  const body = cmd('cmd1', 'ren', 'core/move', { x: 2400, z: 7375 },
    { expectedCommandRevision: 0 });
  const first = await a.command(s, 0, lease.leaseEpoch, 1, body, 1000);
  const dup = await a.command(s, 0, lease.leaseEpoch, 1, cloneBody(body), 2000);
  assert(dup.kind === 'duplicate' && dup.receipt.commandRevision === 1 &&
    a.commandRevision === 1, 'exact duplicate, applied once');
  eq((await a.command(s, 0, lease.leaseEpoch, 2,
    cmd('cmd1', 'ren', 'core/move', { x: 1, z: 1 }), 2000)).code,
    'COMMAND_ID_REUSE', 'altered fingerprint rejected');
  const afterExpiry = await a.command(s, 0, lease.leaseEpoch, 1, cloneBody(body), 999999);
  assert(afterExpiry.kind === 'duplicate', 'expired lease reads own historical receipt');
  function cloneBody(b) { return JSON.parse(JSON.stringify(b)); }
});
await check('reload-identity: snapshot/restore fences epoch + receipts exactly', async () => {
  const a = new SharedAuthority(); const s = a.openSession('a').playSessionId;
  const lease = await a.claim(s, 0, 'c1', 1000);
  await a.command(s, 0, lease.leaseEpoch, 1,
    cmd('cmd1', 'ren', 'core/move', { x: 10, z: 10 }), 1000);
  const restored = SharedAuthority.restore(a.snapshot());
  eq((await restored.heartbeat(s, 0, '99', 2000)).code, 'STALE_LEASE',
    'wrong epoch fenced after reload');
  assert((await restored.resume(s, 0, lease.leaseEpoch, 2000)).kind === 'resumed',
    'same session/epoch resumes after reload');
  const dup = await restored.command(s, 0, lease.leaseEpoch, 1,
    cmd('cmd1', 'ren', 'core/move', { x: 10, z: 10 }), 2000);
  assert(dup.kind === 'duplicate' && restored.commandRevision === 1,
    'command identity survives reload, no remint/double-apply');
});

// Actual Atlas Core (namespace 2) when available in an integrated tree.
const corePath = process.env.MINIVERSE_CORE_PATH;
if (corePath) {
  const core = await import(corePath);
  await check('actual Core: namespace2 world, Core1 migration, old-shape rejection', async () => {
    assert(core.CHARACTER_IDS.join() === 'ren,calla', 'stable slot IDs');
    const world = core.initialWorld();
    assert(world.modules.core.version === 2 && core.validateWorld(world), 'Core2 world valid');
    assert(!('activeCharacter' in world.modules.core.data), 'no global activeCharacter');
    const migrated = core.migrateCore1To2({ activeCharacter: 'Calla',
      positions: { Ren: { x: 2125, z: 7375 }, Calla: { x: 4235, z: 8100 } },
      movementTargets: { Ren: { x: 2400, z: 7375 }, Calla: { x: 4505, z: 8100 } } });
    eq(migrated.data.positions, { ren: { x: 2125, z: 7375 }, calla: { x: 4235, z: 8100 } },
      'exact Ren->ren Calla->calla mapping');
    eq(migrated.localPreference, 'calla', 'activeCharacter is local preference only');
    assert(!core.validateCoreData({ activeCharacter: 'Ren',
      positions: { Ren: { x: 1, z: 1 }, Calla: { x: 2, z: 2 } }, movementTargets: {} }),
      'Core1 shape rejected by Core2 validator');
  });
  await check('actual Core: select-character forbidden, move actor-scoped', async () => {
    const engine = core.createCore();
    await engine.init();
    const worldId = engine.getState().worldId;
    const selPromise = engine.dispatch({ id: 'sel1', worldId, actorId: 'ren',
      type: 'core/select-character', payload: { character: 'calla' } });
    engine.update(1);
    const sel = await selPromise;
    assert(sel.status === 'rejected' && sel.errorCode === 'UNAUTHORIZED',
      `select-character rejected, got ${JSON.stringify(sel)}`);
    const mvPromise = engine.dispatch({ id: 'mv1', worldId, actorId: 'calla',
      type: 'core/move', payload: { x: 7000, z: 7000 } });
    engine.update(1);
    const mv = await mvPromise;
    assert(mv.status === 'accepted', `move accepted, got ${JSON.stringify(mv)}`);
    const targets = engine.getState().modules.core.data.movementTargets;
    assert(targets.calla?.x === 7000 && !targets.ren, 'only verified actor target set');
  });
} else {
  console.log('NOT RUN actual Core cases (set MINIVERSE_CORE_PATH in integrated tree)');
}
console.log('NOT RUN native IndexedDB, server transaction/RLS/auth, Android/Windows devices');
console.log(`\n${passed} passed, ${failed} failed`);
if (failed) { console.log('Failures:', failures.join('; ')); process.exit(1); }
