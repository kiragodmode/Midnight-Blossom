// MiniVerse Core<->Cloud exact seam acceptance (Testing lane, Sable).
// Pins: Core 1944c6fbb87f6a1420c7970508f9c6f005dd435a (was 2/5 at 547a5c5e),
// Cloud 0ad4578fa97a051509e147bf87b05bd5d479572e (adapter API inspected;
// native IndexedDB not claimed). Normative adapter contract:
// commitCommand({command,receipt,snapshot,expectedLocalRevision}) with the
// EXACT command; commitTick({operationId,snapshot,expectedLocalRevision})
// with opaque operationId /^[A-Za-z0-9_-]{1,64}$/. A FAIL is a seam defect
// (Son exact-seam report 2026-12-29), not a test to relax.
import assert from 'node:assert/strict';
import { createCore } from '../src/core/core.js';
import agriculture, { createInitialState } from '../src/agriculture/index.mjs';
const OPAQUE = /^[A-Za-z0-9_-]{1,64}$/;
let passed = 0; const failures = [];
async function check(name, fn) {
  try { await fn(); passed++; console.log('ok - ' + name); }
  catch (e) { failures.push(name + ': ' + e.message); console.log('FAIL - ' + name + ': ' + e.message); }
}
const command = { id: 'seam1', worldId: 'miniverse-local', actorId: 'owner-local',
  type: 'core/select-character', payload: { character: 'Calla' } };
const seen = {};
const core = createCore({
  commitCommand: async (c) => { seen.command = c; },
  commitTick: async (c) => { seen.tick = c; },
  initialState: { modules: {
    core: { version: 1, data: { activeCharacter: 'Ren',
      positions: { Ren: { x: 5000, z: 5000 }, Calla: { x: 6000, z: 5000 } },
      movementTargets: {} } },
    agriculture: { version: 1, data: createInitialState() },
  } },
});
core.registerModule(agriculture);
await core.init();
const receiptP = core.dispatch(structuredClone(command));
core.update(1);
const receipt = await receiptP;
await core.flush();

await check('receipt accepted only after command commit hook ran', () => {
  assert.equal(receipt.status, 'accepted');
  assert.ok(seen.command, 'commitCommand hook not called');
});
await check('commitCommand payload carries the exact command (adapter requires it)', () => {
  assert.deepEqual(seen.command.command, command);
});
await check('commitCommand operationId is opaque per Cloud contract', () => {
  assert.match(seen.command.operationId, OPAQUE);
});
await check('commitTick operationId is opaque (no INVALID_TICK_COMMIT)', () => {
  assert.ok(seen.tick, 'commitTick hook not called');
  assert.match(seen.tick.operationId, OPAQUE);
});
await check('commitTick snapshot is tick T+1 and visible state advanced once', () => {
  assert.equal(seen.tick.snapshot.tick, 1);
  assert.equal(core.getSnapshot().tick, 1);
});
console.log(`\n${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(' - ' + f);
process.exit(failures.length ? 1 : 0);
