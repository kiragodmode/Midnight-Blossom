// MiniVerse Interface lane — Contract v0.2.1 @f7f83fea0b81af23217c3999a51cad3c11b957a5
// (base v0.2 @8a91552328f6fa1735d5f31133b998bcceea21c1 preserved)
// Interface translates input to commands; it owns no authoritative state,
// registers no commands/systems, and never mutates another namespace.
// Assumptions where contract is silent are documented in README.md.
export const CONTRACT_COMMIT = "f7f83fea0b81af23217c3999a51cad3c11b957a5";
export const BASE_CONTRACT_COMMIT = "8a91552328f6fa1735d5f31133b998bcceea21c1";
export const CONTRACT_VERSION = "0.2.1"; export const SHARED_PROTOCOL = 1;
export const manifest = Object.freeze({
  id: "interface", version: "0.2.0", apiVersion: "0.2",
  dependencies: Object.freeze({}), // Core version pin pending Son integration pin
});

export const ERROR_MESSAGES = Object.freeze({
  INVALID_PAYLOAD: "That action isn't valid here.",
  UNAUTHORIZED: "You don't have permission for that.",
  INSUFFICIENT_FUNDS: "Not enough coins.",
  NOT_READY: "Not ready yet — wait for it to finish growing.",
  STALE_REVISION: "The world changed — refreshed, please retry.",
  CONFLICT: "That conflicts with the current state.",
  INCOMPATIBLE_VERSION: "Version mismatch — update before playing.",
  COMMAND_ID_REUSE: "Duplicate action blocked; original kept.",
});
export const errorMessage = (code) => ERROR_MESSAGES[code] ?? "Action rejected.";

// --- Command construction + receipt state machine -------------------------
// Collision-resistant opaque IDs (Son UI P0): a module reload must never
// reissue an ID a persisted receipt already holds (old counter gave ui-1).
export function createCommandId(prefix = "ui") {
  // Son259: arbitrary prefix could violate opaque 1-64 ID bound/regex.
  if (typeof prefix !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,15}$/.test(prefix))
    throw new TypeError("command ID prefix must be 1-16 chars [A-Za-z0-9_-]");
  const c = globalThis.crypto;
  if (c?.randomUUID) return `${prefix}-${c.randomUUID()}`;
  if (c?.getRandomValues) {
    const b = c.getRandomValues(new Uint8Array(16));
    return `${prefix}-` + [...b].map(x => x.toString(16).padStart(2, "0")).join("");
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,10)}-${Math.random().toString(36).slice(2,10)}`.slice(0,64);
}
function deepFreeze(v) {
  if (v && typeof v === "object") { for (const k of Object.keys(v)) deepFreeze(v[k]); Object.freeze(v); }
  return v;
}
function deepCopy(v) {
  if (typeof structuredClone === "function") return structuredClone(v);
  return JSON.parse(JSON.stringify(v));
}
// Son265 strict identifiers: opaque IDs are bounded token strings (no
// spaces/control/unicode tricks); decimal generations/epochs are canonical
// BigInt strings (no sign/leading-zero/decimal-point/hex, bounded length).
const isOpaqueId = v => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(v);
const isDecimal = v => typeof v === "string" && /^(0|[1-9][0-9]{0,18})$/.test(v) &&
  BigInt(v) <= 9223372036854775807n;
// Canonical fingerprint: all input fields, sorted object keys, JSON
// primitives (contract README). Used to verify a result echoes THIS command.
export function commandFingerprint(command) {
  const canon = v => Array.isArray(v) ? v.map(canon)
    : v && typeof v === "object"
      ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canon(v[k])])) : v;
  return JSON.stringify(canon(command));
}
const isPlainPayload = v => typeof v === "object" && v !== null && !Array.isArray(v) &&
  Object.values(v).every(x => x === null || ["string","boolean"].includes(typeof x) ||
    (typeof x === "number" && Number.isFinite(x)) ||
    (typeof x === "object" && isPlainPayload(x)) ||
    (Array.isArray(x) && x.every(y => y === null || ["string","boolean"].includes(typeof y) ||
      (typeof y === "number" && Number.isFinite(y)))));
export function buildCommand({ worldId, actorId, type, payload, expectedCommandRevision, id }) {
  if (!isOpaqueId(worldId) || !isOpaqueId(actorId) ||
      typeof type !== "string" || !/^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/.test(type) ||
      !isPlainPayload(payload))
    throw new TypeError("command requires opaque worldId/actorId, namespaced type, plain payload object");
  if (id !== undefined && !isOpaqueId(id))
    throw new TypeError("command id must be opaque 1-64 chars");
  if (expectedCommandRevision !== undefined &&
      (!Number.isSafeInteger(expectedCommandRevision) || expectedCommandRevision < 0))
    throw new TypeError("expectedCommandRevision must be a safe integer >= 0");
  // Deep copy + freeze: later mutation of the caller's payload must not
  // change retry intent (Son UI P0: x1000 -> 9999 mutation).
  const cmd = { id: id ?? createCommandId(), worldId, actorId, type, payload: deepFreeze(deepCopy(payload)) };
  if (expectedCommandRevision !== undefined) cmd.expectedCommandRevision = expectedCommandRevision;
  return Object.freeze(cmd);
}
// Pending until receipt resolves (contract: resolve on applied/rejected, not queued).
// Retry reuses the SAME command object (same ID + payload), never a new ID.
// Pending-retry retention across reload: the exact command (ID + frozen
// payload) is persisted before dispatch and cleared only on a resolved
// receipt; an unknown outcome keeps it so a reload retries the SAME action.
export const PENDING_RETRY_KEY = "miniverse.interface.pendingRetry.v1";
// Son259: namespace pending retries per account/world/generation/play
// session so one session can never load, clear, or replay another's exact
// envelope. No namespace keeps the legacy key (single-session harness).
export function pendingRetryNamespace(ns) {
  if (ns == null) return PENDING_RETRY_KEY;
  const parts = typeof ns === "string" ? [ns]
    : [ns.accountId, ns.worldId, ns.worldGeneration, ns.playSessionId];
  if (parts.some(p => typeof p !== "string" || !p || p.length > 128))
    throw new TypeError("pending namespace requires accountId/worldId/worldGeneration/playSessionId strings");
  return PENDING_RETRY_KEY + ":" + parts.map(encodeURIComponent).join(":");
}
export function createPendingRetryStore(storage, namespace = null) {
  const store = storage ?? (() => { try { return globalThis.localStorage ?? null; } catch { return null; } })();
  const baseKey = pendingRetryNamespace(namespace);
  const keyFor = id => `${baseKey}:${encodeURIComponent(id)}`;
  const readIndex = () => { try { const v = JSON.parse(store?.getItem(baseKey) ?? "[]");
    return Array.isArray(v) ? v.filter(x => isOpaqueId(x)) : []; } catch { return []; } };
  const writeIndex = ids => { store?.setItem(baseKey, JSON.stringify(ids)); };
  const validInner = c => isOpaqueId(c?.id) && isOpaqueId(c?.worldId) &&
    isOpaqueId(c?.actorId) && typeof c?.type === "string" &&
    /^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/.test(c.type) && isPlainPayload(c.payload) &&
    (c.expectedCommandRevision === undefined ||
      (Number.isSafeInteger(c.expectedCommandRevision) && c.expectedCommandRevision >= 0));
  const parse = raw => { try { const cmd = JSON.parse(raw);
    // Son261: outbox keeps the FULL frozen world/command envelope (fence +
    // sequence) keyed by inner command ID for exact reload retry.
    // Son265: a stored envelope re-validates strictly (opaque IDs, canonical
    // decimal generation/epoch, ren/calla actor, normative type) or it is
    // never replayed.
    if (cmd?.op === "world/command") {
      const inner = cmd.command;
      if (cmd.protocolVersion !== 1 || !isOpaqueId(cmd.playSessionId) ||
          !isDecimal(cmd.worldGeneration) || !isDecimal(cmd.leaseEpoch) ||
          !Number.isSafeInteger(cmd.clientSequence) || cmd.clientSequence < 0 ||
          !validInner(inner) || !["ren","calla"].includes(inner.actorId) ||
          !SHARED_COMMAND_TYPES.includes(inner.type)) return null;
      return deepFreeze(cmd);
    }
    if (!validInner(cmd)) return null;
    return deepFreeze(cmd); } catch { return null; } };
  const innerId = c => c?.op === "world/command" ? c.command?.id : c?.id;
  return Object.freeze({
    // Per-command keys + index: a second pending action never overwrites the first.
    // Son265: save reports success/failure with readback verification.
    // A quota/serialization failure returns false so dispatch HOLDS and
    // never sends an action with no durable pending record.
    save(command) { try { const id = innerId(command);
      if (!isOpaqueId(id) || !store) return false;
      store.setItem(keyFor(id), JSON.stringify(command));
      const ids = readIndex(); if (!ids.includes(id)) writeIndex([...ids, id]);
      const back = parse(store.getItem(keyFor(id)) ?? "null");
      return !!back && innerId(back) === id &&
        commandFingerprint(back) === commandFingerprint(command);
    } catch { return false; } },
    load(id) { try {
      if (id) return parse(store?.getItem(keyFor(id)) ?? "null");
      for (const x of readIndex()) { const c = parse(store?.getItem(keyFor(x)) ?? "null"); if (c) return c; }
      return null; } catch { return null; } },
    loadAll() { const self = this; return readIndex().map(id => self.load(id)).filter(Boolean); },
    clear(id) { try {
      if (id) { store?.removeItem(keyFor(id)); writeIndex(readIndex().filter(x => x !== id)); }
      else { for (const x of readIndex()) store?.removeItem(keyFor(x)); writeIndex([]); } } catch {} },
  });
}
// Son267/Son268: exact pinned v0.2.1 command-result.schema.json validation
// for shared world/command envelopes (additionalProperties:false). A result
// missing protocolVersion/worldGeneration/receipt metadata, a legacy bare
// receipt (no kind), or missing eventSequence/storageRevision is NOT a
// resolution: pending is retained, phase unknown. Legacy bare receipts are
// accepted only on the explicit non-envelope Core1 path below.
const SHARED_RESULT_CODES = Object.freeze({
  conflict: Object.freeze(["CHARACTER_BUSY","SESSION_ALREADY_CLAIMED","STALE_LEASE",
    "STALE_WORLD_GENERATION","COMMAND_ID_REUSE","STALE_CLIENT_SEQUENCE",
    "REQUEST_ID_REUSE","STALE_REVISION"]),
  retryable: Object.freeze(["TEMPORARY_UNAVAILABLE","TRANSACTION_ABORTED","TIMEOUT","AUTHORITY_BUSY"]),
  fatal: Object.freeze(["UNAUTHORIZED","INCOMPATIBLE_VERSION","INVALID_PAYLOAD","WORLD_HELD"]),
});
const RECEIPT_ERROR_CODES = Object.freeze(["INVALID_PAYLOAD","UNAUTHORIZED",
  "INSUFFICIENT_FUNDS","NOT_READY","STALE_REVISION","CONFLICT",
  "INCOMPATIBLE_VERSION","COMMAND_ID_REUSE"]);
const isSafeCount = v => Number.isSafeInteger(v) && v >= 0;
const exactKeys = (obj, required, optional = []) => {
  const keys = Object.keys(obj);
  return required.every(k => keys.includes(k)) &&
    keys.every(k => required.includes(k) || optional.includes(k));
};
export function validateSharedCommandResult(result, envelope) {
  if (!result || typeof result !== "object" || Array.isArray(result)) return false;
  if (result.protocolVersion !== 1 || !isDecimal(result.worldGeneration) ||
      result.worldGeneration !== envelope?.worldGeneration) return false;
  if (result.kind === "committed" || result.kind === "duplicate") {
    if (!exactKeys(result, ["kind","protocolVersion","worldGeneration","receipt",
        "eventSequence","storageRevision"]) ||
        !isSafeCount(result.eventSequence) || !isSafeCount(result.storageRevision))
      return false;
    const r = result.receipt;
    if (!r || typeof r !== "object" || Array.isArray(r) ||
        !exactKeys(r, ["commandId","status","appliedTick","commandRevision"], ["errorCode"]) ||
        r.commandId !== envelope.command?.id ||
        !["accepted","rejected"].includes(r.status) ||
        !isSafeCount(r.appliedTick) || !isSafeCount(r.commandRevision)) return false;
    return r.status === "rejected"
      ? RECEIPT_ERROR_CODES.includes(r.errorCode)
      : r.errorCode === undefined;
  }
  const codes = SHARED_RESULT_CODES[result.kind];
  return !!codes && exactKeys(result, ["kind","protocolVersion","worldGeneration","code"]) &&
    codes.includes(result.code);
}
export async function dispatchWithReceipt(ctx, command, onState = () => {}, pendingStore = null) {
  const isEnvelope = command?.op === "world/command";
  const inner = isEnvelope ? command.command : command;
  const commandId = inner?.id;
  const unknown = (result, message) => {
    const state = { phase: "unknown", commandId, result,
      retry: () => dispatchWithReceipt(ctx, command, onState, pendingStore), message };
    onState(state); return state;
  };
  // Son265 quota hold: no durable pending record -> NO send. The exact
  // command stays with the caller for retry; nothing reaches the network.
  if (pendingStore && pendingStore.save(command) !== true) {
    const state = { phase: "held", commandId,
      retry: () => dispatchWithReceipt(ctx, command, onState, pendingStore),
      message: "Could not save the pending action locally — held, not sent." };
    onState(state); return state;
  }
  onState({ phase: "pending", commandId });
  try {
    const result = await ctx.dispatch(command);
    // Son265 strict response validation BEFORE any clear: a fake
    // {kind:"committed"} with no receipt, a mismatched commandId, wrong
    // generation, or a foreign fingerprint is unknown and RETAINED.
    if (!result || typeof result !== "object" || Array.isArray(result))
      return unknown(result, "Outcome unknown — action kept, safe to retry.");
    if (isEnvelope) {
      // Shared path: exact schema or unknown+retained; never clear on a
      // malformed/legacy-shaped response (Son267 three cases).
      if (!validateSharedCommandResult(result, command))
        return unknown(result, "Outcome unknown — action kept, safe to retry.");
      if (result.kind === "retryable") {
        const state = { phase: "retryable", commandId, result,
          retry: () => dispatchWithReceipt(ctx, command, onState, pendingStore),
          message: "Server busy — action kept, safe to retry." };
        onState(state); return state;
      }
      if (result.kind === "conflict" || result.kind === "fatal") {
        // Schema-valid terminal non-commit: this exact envelope will never
        // commit as-is, so resolve as rejected and clear pending.
        const state = { phase: "rejected", commandId, result,
          errorCode: result.code, message: errorMessage(result.code) };
        pendingStore?.clear(commandId); onState(state); return state;
      }
      const receipt = result.receipt;
      const state = receipt.status === "accepted"
        ? { phase: "accepted", commandId, receipt, result }
        : { phase: "rejected", commandId, receipt, result,
            errorCode: receipt.errorCode, message: errorMessage(receipt.errorCode) };
      pendingStore?.clear(commandId); onState(state); return state;
    }
    const kind = result.kind; // legacy Core1 path only
    if (kind !== undefined &&
        !["committed","duplicate","conflict","retryable","fatal"].includes(kind))
      return unknown(result, "Outcome unknown — action kept, safe to retry.");
    if (result.protocolVersion !== undefined && result.protocolVersion !== 1)
      return unknown(result, "Outcome unknown — action kept, safe to retry.");
    if (result.worldGeneration !== undefined &&
        (!isDecimal(result.worldGeneration) ||
         (isEnvelope && result.worldGeneration !== command.worldGeneration)))
      return unknown(result, "Outcome unknown — action kept, safe to retry.");
    const fp = result.fingerprint ?? result.commandFingerprint ??
      result.receipt?.fingerprint ?? result.receipt?.commandFingerprint;
    if (fp !== undefined && fp !== commandFingerprint(inner) &&
        fp !== commandFingerprint(command))
      return unknown(result, "Outcome unknown — action kept, safe to retry.");
    if (kind === "retryable") {
      const state = { phase: "retryable", commandId, result,
        retry: () => dispatchWithReceipt(ctx, command, onState, pendingStore),
        message: "Server busy — action kept, safe to retry." };
      onState(state); return state;
    }
    const receipt = result.receipt ?? (kind === undefined ? result : null);
    const receiptOk = receipt && typeof receipt === "object" &&
      receipt.commandId === commandId &&
      ["accepted","rejected"].includes(receipt.status) &&
      (receipt.appliedTick === undefined ||
        (Number.isSafeInteger(receipt.appliedTick) && receipt.appliedTick >= 0)) &&
      (receipt.commandRevision === undefined ||
        (Number.isSafeInteger(receipt.commandRevision) && receipt.commandRevision >= 0)) &&
      (receipt.errorCode === undefined || receipt.errorCode in ERROR_MESSAGES) &&
      !(receipt.status === "accepted" && receipt.errorCode !== undefined);
    if (!receiptOk)
      return unknown(result, "Outcome unknown — action kept, safe to retry.");
    // Son261 P0: branch on receipt.status — outer committed/duplicate with a
    // rejected receipt is REJECTED, never displayed accepted. Conflict/fatal
    // kinds can never display accepted either.
    const accepted = receipt.status === "accepted" &&
      (kind === undefined || kind === "committed" || kind === "duplicate");
    const state = accepted
      ? { phase: "accepted", commandId, receipt, result }
      : { phase: "rejected", commandId, receipt, result,
          errorCode: receipt.errorCode ?? result.code,
          message: errorMessage(receipt.errorCode ?? result.code) };
    pendingStore?.clear(commandId); // exact resolved receipt only
    onState(state); return state;
  } catch (err) {
    return unknown(undefined, "Connection lost — outcome unknown, safe to retry.");
  }
}
// --- Input translation -----------------------------------------------------
export const GESTURE = Object.freeze({ tapMaxMs: 250, tapMaxPx: 10, dragMinPx: 24 });
export function classifyGesture({ durationMs, distancePx, pointers = 1, scaleDelta = 0 }) {
  if (pointers >= 2) return Math.abs(scaleDelta) > 0.05 ? "pinch" : "two-finger";
  if (durationMs <= GESTURE.tapMaxMs && distancePx <= GESTURE.tapMaxPx) return "tap";
  if (distancePx >= GESTURE.dragMinPx) return "drag";
  return "press";
}
const KEYS = { ArrowUp:[0,-1], KeyW:[0,-1], ArrowDown:[0,1], KeyS:[0,1],
               ArrowLeft:[-1,0], KeyA:[-1,0], ArrowRight:[1,0], KeyD:[1,0] };
export function keyToMoveTarget(code, position, stepSubunits = 1000) {
  const d = KEYS[code]; if (!d || !position) return null;
  const clamp = (v) => Math.max(0, Math.min(12000, v));
  return { x: clamp(position.x + d[0]*stepSubunits), z: clamp(position.z + d[1]*stepSubunits) };
}
// --- Selection / Move affordance (Son296 productive lane, slice11) --------
// Pure display/intent model only: Interface never moves authoritative state.
// Tap once previews a destination, tap the same tile again confirms Move;
// tapping elsewhere re-selects, so a stray tap can never dispatch a move.
function validTile(t){return !!t&&Number.isFinite(t.x)&&Number.isFinite(t.z)
  &&t.x>=0&&t.x<=12000&&t.z>=0&&t.z<=12000;}
export function selectionIntent({gesture,tile,selected=null}={}){
  if(gesture!=="tap")return Object.freeze({kind:"none",selected:validTile(selected)?Object.freeze({x:selected.x,z:selected.z}):null});
  if(!validTile(tile))return Object.freeze({kind:"invalid",reason:"outside",
    selected:validTile(selected)?Object.freeze({x:selected.x,z:selected.z}):null,
    hint:"That spot is outside the island — tap a tile to preview a move."});
  const t=Object.freeze({x:tile.x,z:tile.z});
  if(validTile(selected)&&selected.x===t.x&&selected.z===t.z)
    return Object.freeze({kind:"confirm-move",selected:t,payload:Object.freeze({x:t.x,z:t.z})});
  return Object.freeze({kind:"select",selected:t,hint:"Tap again to move here, or tap another tile."});
}
export function moveControlModel({online=true,playing=false,pending=false,selected=null,actor=null}={}){
  const sel=validTile(selected)?Object.freeze({x:selected.x,z:selected.z}):null;
  const base={selected:sel,canCancelSelection:!!sel};
  if(!online)return Object.freeze({...base,state:"offline",canMove:false,confirmLabel:"Move here",
    hint:"Offline — reconnect to move."});
  if(!playing)return Object.freeze({...base,state:"no-lease",canMove:false,confirmLabel:"Move here",
    hint:"Choose Ren or Calla first."});
  if(pending)return Object.freeze({...base,state:"pending",canMove:false,confirmLabel:"Moving…",
    hint:"Waiting for the last action to confirm…"});
  if(!sel)return Object.freeze({...base,state:"idle",canMove:false,confirmLabel:"Move here",
    hint:"Tap a tile to preview where to go."});
  if(validTile(actor)&&actor.x===sel.x&&actor.z===sel.z)
    return Object.freeze({...base,state:"already-here",canMove:false,confirmLabel:"Move here",
      hint:"Already here — tap another tile."});
  return Object.freeze({...base,state:"ready",canMove:true,confirmLabel:"Move here",
    hint:"Tap the highlighted tile again, or press Move here."});
}
// --- Pending-command affordance (boost 2026-12-30, slice12) ---------------
// Pure display model for dispatchWithReceipt phases. Invariants: while a
// command is pending/unknown/retryable/held, new dispatch is blocked (no
// duplicate send from double-tap), retry reuses the exact same command ID,
// and no cancel is offered once sent (outcome may already be committed).
// Only terminal accepted/rejected re-enable controls. Unknown phase fails
// closed. ariaLive lets mobile/screen-reader users hear state changes.
const PENDING_LABELS = Object.freeze({
  "core/move":"Move","agriculture/plant":"Plant","agriculture/water":"Water",
  "agriculture/harvest":"Harvest","agriculture/buy-seeds":"Buy seeds",
  "agriculture/sell-wheat":"Sell wheat"});
export function pendingCommandModel({phase="idle",commandType=null,commandId=null,online=true}={}){
  const label=PENDING_LABELS[commandType]??"Action";
  const id=typeof commandId==="string"&&commandId?commandId:null;
  const mk=(o)=>Object.freeze({commandId:id,label,canDispatch:false,canRetry:false,
    canCancel:false,ariaLive:"polite",...o});
  switch(phase){
    case "idle": return mk({state:"idle",canDispatch:true,banner:"",ariaLive:"off"});
    case "pending": return mk({state:"pending",banner:`${label} sent — confirming…`,
      hint:"Please wait; tapping again won't send it twice."});
    case "unknown": return mk({state:"unknown",canRetry:online,
      banner:`${label} outcome unknown — kept, safe to retry.`,
      hint:online?"Retry sends the exact same action, not a new one."
        :"Offline — reconnect, then retry the exact same action."});
    case "retryable": return mk({state:"retryable",canRetry:online,
      banner:`Server busy — ${label.toLowerCase()} kept, safe to retry.`,
      hint:online?"Retry sends the exact same action, not a new one."
        :"Offline — reconnect, then retry the exact same action."});
    case "held": return mk({state:"held",canRetry:true,ariaLive:"assertive",
      banner:`${label} held — not sent.`,
      hint:"Could not save locally; retry when storage is available."});
    case "accepted": return mk({state:"accepted",canDispatch:true,
      banner:`${label} confirmed.`,hint:""});
    case "rejected": return mk({state:"rejected",canDispatch:true,ariaLive:"assertive",
      banner:`${label} was not accepted.`,hint:"Nothing changed; you can try again."});
    default: return mk({state:"unknown-phase",ariaLive:"assertive",
      banner:"Checking last action…",hint:"Controls pause until this resolves."});
  }
}
// Command-type catalog is not pinned in v0.2 types; these names are the
// Interface proposal for Son/Core/Agriculture to ratify (see README).
export const COMMAND_TYPES = Object.freeze({
  move: "core/move", selectCharacter: "core/select-character",
  plant: "agriculture/plant", water: "agriculture/water",
  harvest: "agriculture/harvest", buySeeds: "agriculture/buy-seeds", sellWheat: "agriculture/sell-wheat",
});

// --- Accessibility / settings (contract silent; defensive defaults) -------
export const DEFAULT_SETTINGS = Object.freeze({
  reducedMotion: false, highContrast: false, textScale: 1, touchTargetPx: 48, sound: true,
});
export function validateSettings(input = {}) {
  const s = { ...DEFAULT_SETTINGS };
  for (const k of ["reducedMotion","highContrast","sound"])
    if (typeof input[k] === "boolean") s[k] = input[k];
  if (Number.isFinite(input.textScale)) s.textScale = Math.max(0.8, Math.min(1.6, input.textScale));
  if (Number.isFinite(input.touchTargetPx)) s.touchTargetPx = Math.max(40, Math.min(72, Math.round(input.touchTargetPx)));
  return Object.freeze(s);
}

// --- HUD model (pure; snapshot is ReadonlyDeep World) ----------------------
export const ITEM_META = Object.freeze({ // HUD display metadata; contract has none
  wheat_seed: { label: "Wheat seeds", icon: "seed" },
  wheat: { label: "Wheat", icon: "wheat" }, coins: { label: "Coins", icon: "coin" },
});
export function clockLabel(tick) { // 08:00 at tick 0, 1 world-minute / 5 ticks
  const mins = 8*60 + Math.floor(Math.max(0, tick) / 5);
  return `${String(Math.floor(mins/60)%24).padStart(2,"0")}:${String(mins%60).padStart(2,"0")}`;
}
export function hudModel(snapshot, actorId = null) {
  const ag = snapshot?.modules?.agriculture?.data;
  const core = snapshot?.modules?.core?.data;
  return Object.freeze({
    // Core2 has no activeCharacter/global actor: caller passes its leased slot.
    character: actorId ?? core?.activeCharacter ?? null,
    characters: Object.freeze(Object.keys(core?.positions ?? {})),
    coins: ag?.economy?.coins ?? null,
    inventory: Object.freeze(Object.entries(ag?.inventory ?? {}).map(([id, count]) =>
      Object.freeze({ id, count, ...(ITEM_META[id] ?? { label: id, icon: "item" }) }))),
    clock: clockLabel(snapshot?.tick ?? 0), tick: snapshot?.tick ?? 0,
  });
}

// --- Save/sync + version gates: never green when held ----------------------
export function saveSyncModel({ dirty=false, pending=false, conflict=false, held=false, lastError=null } = {}) {
  if (conflict) return { status:"conflict", tone:"red",   label:"Save conflict — held, not overwritten" };
  if (held)     return { status:"held",     tone:"amber", label:"Save held — not synced" };
  if (lastError)return { status:"error",    tone:"red",   label:`Save failed: ${lastError}` };
  if (pending)  return { status:"syncing",  tone:"amber", label:"Syncing…" };
  if (dirty)    return { status:"dirty",    tone:"amber", label:"Unsaved changes" };
  return { status:"clean", tone:"green", label:"Saved" };
}
export function versionGate(snapshot) { // fail-visible, never silently proceed
  if (!snapshot) return { ok:false, message:"No world loaded." };
  if (snapshot.schemaVersion !== 2)
    return { ok:false, message:`Incompatible save version ${snapshot.schemaVersion} — read-only, update required.` };
  return { ok:true, message:"" };
}


// --- Picking: renderer-owned projection pin (Vesper146 @dbd0f680) ----------
// Interface must NOT re-derive projection math. It delegates to the Visuals
// exports (PROJECTION, makeCamera, worldToScreen, screenToWorld, pickTile)
// injected at integration; missing/invalid projection fails visibly.
export const PROJECTION_PIN = Object.freeze({
  owner: "visuals", commit: "dbd0f68095ae6b6d81b1bcc72cdcc47e9c5c7be1",
  kind: "isometric-2:1", exports: Object.freeze(["PROJECTION","makeCamera","worldToScreen","screenToWorld","pickTile"]),
});
export function createPicker(projection) {
  const missing = PROJECTION_PIN.exports.filter(k =>
    k === "PROJECTION" ? !projection?.[k] : typeof projection?.[k] !== "function");
  if (missing.length) throw new Error(`Visuals projection pin unavailable (missing ${missing.join(", ")}); picking disabled, not approximated.`);
  return Object.freeze({
    pin: PROJECTION_PIN,
    makeCamera: (...a) => projection.makeCamera(...a),
    worldToScreen: (...a) => projection.worldToScreen(...a),
    screenToWorld: (...a) => projection.screenToWorld(...a),
    pickTile: (...a) => projection.pickTile(...a),
    // Canonical Vesper146 API: pickTile(camera, screenX, screenY) -> frozen
    // {x,z,key} | null. Tap -> tile -> move payload (subunits), null outside.
    tapToMovePayload(screen, camera, bounds) {
      const sx = screen?.x ?? screen?.sx, sy = screen?.y ?? screen?.sy;
      if (!camera || !Number.isFinite(sx) || !Number.isFinite(sy)) return null; // picker/null: no guess
      const tile = projection.pickTile(camera, sx, sy);
      if (!tile || !Number.isFinite(tile.x) || !Number.isFinite(tile.z)) return null;
      if (bounds && (tile.x < bounds.minX || tile.x > bounds.maxX || tile.z < bounds.minZ || tile.z > bounds.maxZ)) return null;
      // x,z only: extra tile field is invalid if passed through to core/move.
      return Object.freeze({ x: Math.round(tile.x * 1000), z: Math.round(tile.z * 1000) });
    },
  });
}

// --- Login character selector (REV7, pinned v0.2.1 SlotViews @f7f83fea)
// Two slots only (ren/calla). Availability is server/lease truth injected by
// the caller; Interface never decides ownership. Busy slot is shown disabled,
// own slot resumes, offline is read-only, a pending receipt blocks selection.
// Device-local preference is a hint only, never authority.
export const CHARACTER_SLOTS = Object.freeze([
  Object.freeze({ id: "ren", label: "Ren" }),
  Object.freeze({ id: "calla", label: "Calla" }),
]);
export function slotViewsToStatus(slots) {
  // Pinned v0.2.1 SlotViews: [{slot:0,characterId:"ren",available,ownedByThisSession},
  // {slot:1,characterId:"calla",...}] exactly, ordered. Anything else fails closed.
  if (!Array.isArray(slots)) return slots ?? {};
  const ok = slots.length === 2 && slots.every((v, i) =>
    v && v.slot === i && v.characterId === CHARACTER_SLOTS[i].id &&
    typeof v.available === "boolean" && typeof v.ownedByThisSession === "boolean" &&
    !(v.available && v.ownedByThisSession)) && // owned lease is never "available"
    slots.filter(v => v.ownedByThisSession).length <= 1; // Son265: one session, at most one owned slot
  if (!ok) return {};
  return Object.fromEntries(slots.map(v => [v.characterId,
    { status: v.ownedByThisSession ? "mine" : v.available ? "available" : "busy" }]));
}
export function characterSelectorModel({ slots = {}, online = true, pendingReceipt = false, preferredId = null } = {}) {
  const byId = slotViewsToStatus(slots);
  const options = CHARACTER_SLOTS.map(({ id, label }, slot) => {
    const status = byId[id]?.status ?? "unknown"; // available | busy | mine | unknown
    let selectable = false, state, note;
    if (!online) { state = "offline"; note = "Offline — read-only, reconnect to play."; }
    else if (pendingReceipt) { state = "pending"; note = "Waiting for the last action to confirm…"; }
    else if (status === "available") { state = "available"; selectable = true; note = "Available — tap to play."; }
    else if (status === "mine") { state = "resume"; selectable = true; note = "Your session — tap to resume."; }
    else if (status === "busy") { state = "busy"; note = "In use on another device."; }
    else { state = "unknown"; note = "Checking availability…"; }
    return Object.freeze({ id, slot, label, status, state, selectable, note,
      preferred: preferredId === id }); // hint only; never overrides status
  });
  // Pinned v0.2.1: selector shows only available slots (own valid lease is
  // Resume). Busy/unknown slots are not shown as options; allOptions keeps
  // full state for banner/diagnostics, never for display as a choice.
  const shown = options.filter(o => o.selectable);
  return Object.freeze({
    options: Object.freeze(shown),
    allOptions: Object.freeze(options),
    banner: !online ? "Offline — read-only." : pendingReceipt ? "Confirming last action…"
      : shown.length ? "" : "Both characters are in use right now.",
    anySelectable: shown.length > 0,
  });
}
export const CHARACTER_PREFERENCE_KEY = "miniverse.interface.preferredCharacter.v1";
export function createCharacterPreferenceStore(storage) {
  const store = storage ?? (() => { try { return globalThis.localStorage ?? null; } catch { return null; } })();
  return Object.freeze({
    save(id) { if (CHARACTER_SLOTS.some(c => c.id === id)) { try { store?.setItem(CHARACTER_PREFERENCE_KEY, id); } catch {} } },
    load() { try { const v = store?.getItem(CHARACTER_PREFERENCE_KEY);
      return CHARACTER_SLOTS.some(c => c.id === v) ? v : null; } catch { return null; } },
  });
}

// --- Shared protocol envelopes (pinned v0.2.1 fixtures @f7f83fea) ----------
// Normative SharedType only; core/select-character is legacy-only, forbidden
// for shared gameplay. IDs opaque 1-64 chars, generated once, exact retry.
export const SHARED_COMMAND_TYPES = Object.freeze([
  "core/move","agriculture/plant","agriculture/water","agriculture/harvest",
  "agriculture/buy-seeds","agriculture/sell-wheat"]);
function requireSession({ playSessionId, worldGeneration }) {
  if (!isOpaqueId(playSessionId) || !isDecimal(worldGeneration))
    throw new TypeError("session requires playSessionId and decimal worldGeneration");
}
export function buildClaimRequest({ playSessionId, worldGeneration, slot, requestId } = {}) {
  requireSession({ playSessionId, worldGeneration });
  if (slot !== 0 && slot !== 1) throw new TypeError("claim slot must be 0 or 1");
  const id = requestId ?? createCommandId("claim");
  if (!isOpaqueId(id)) throw new TypeError("requestId must be opaque 1-64 chars");
  return Object.freeze({ op: "character/claim", protocolVersion: 1,
    playSessionId, worldGeneration, slot, requestId: id });
}
export function buildWorldCommand({ playSessionId, worldGeneration, leaseEpoch,
    clientSequence, command } = {}) {
  requireSession({ playSessionId, worldGeneration });
  if (!isDecimal(leaseEpoch)) throw new TypeError("leaseEpoch must be decimal string");
  if (!Number.isSafeInteger(clientSequence) || clientSequence < 0)
    throw new TypeError("clientSequence must be a safe integer >= 0");
  if (!command || !isOpaqueId(command.id) || !isOpaqueId(command.worldId) ||
      !CHARACTER_SLOTS.some(c => c.id === command.actorId) ||
      !SHARED_COMMAND_TYPES.includes(command.type) ||
      !isPlainPayload(command.payload) ||
      (command.expectedCommandRevision !== undefined &&
        (!Number.isSafeInteger(command.expectedCommandRevision) || command.expectedCommandRevision < 0)))
    throw new TypeError("shared command requires ren/calla actor and normative SharedType");
  const cmd = { id: command.id, worldId: command.worldId, actorId: command.actorId,
    type: command.type, payload: deepFreeze(deepCopy(command.payload)) };
  if (command.expectedCommandRevision !== undefined)
    cmd.expectedCommandRevision = command.expectedCommandRevision;
  return deepFreeze({ op: "world/command", protocolVersion: 1, playSessionId,
    worldGeneration, leaseEpoch, clientSequence, command: cmd });
}

// --- Protocol session UI model (Son260 SharedFarm1: Orin protocol UI) -----
// Pure display state only; server/lease truth is injected, never decided
// here. Unknown/expired/denied states fail closed (canPlay=false) and say
// so visibly; only an explicit granted lease for ren/calla can play.
export function protocolSessionModel({ claimState = "idle", actorId = null,
    leaseEpoch = null, online = true, pendingReceipt = false } = {}) {
  const actorOk = CHARACTER_SLOTS.some(c => c.id === actorId);
  const epochOk = isDecimal(leaseEpoch);
  let phase, banner, canPlay = false, canClaim = false;
  if (!online) { phase = "offline"; banner = "Offline — read-only, reconnect to play."; }
  else if (claimState === "pending") { phase = "claiming"; banner = "Claiming your character…"; }
  else if (claimState === "granted" && actorOk && epochOk) {
    phase = "playing"; canPlay = !pendingReceipt;
    banner = pendingReceipt ? "Confirming last action…" : "";
  }
  else if (claimState === "granted") { phase = "invalid"; banner = "Session details incomplete — please rejoin."; canClaim = true; }
  else if (claimState === "denied") { phase = "denied"; banner = "That character is in use right now."; canClaim = true; }
  else if (claimState === "expired") { phase = "expired"; banner = "Session expired — choose a character to rejoin."; canClaim = true; }
  else if (claimState === "idle") { phase = "choosing"; banner = ""; canClaim = !pendingReceipt; }
  else { phase = "unknown"; banner = "Checking session…"; }
  return Object.freeze({ phase, banner, canPlay, canClaim,
    actorId: phase === "playing" ? actorId : null,
    leaseEpoch: phase === "playing" ? leaseEpoch : null });
}

// --- Module lifecycle --------------------------------------------------------
let ctx = null, unsubscribe = null;
export function register(_registry) { /* stateless: owns no commands/systems/namespaces */ }
export async function init(context) {
  ctx = context;
  const gate = versionGate(ctx.getSnapshot());
  if (!gate.ok) throw new Error(gate.message); // fail boot visibly, no mutation
  try { unsubscribe = ctx.subscribe("state:changed", () => {}); } catch { unsubscribe = null; }
}
export async function dispose() { unsubscribe?.(); unsubscribe = null; ctx = null; }
export default { manifest, register, init, dispose };
