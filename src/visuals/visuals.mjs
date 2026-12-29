// MiniVerse Visuals — contract v0.2.1 pin f7f83fea0b81af23217c3999a51cad3c11b957a5
// (base v0.2 8a915523 preserved). Rendering only: reads immutable
// snapshots, never mutates authoritative state, never consumes PRNG/wall clock
// for simulation. All pure helpers are deterministic and fixture-testable.
export const manifest = Object.freeze({
  id: "visuals", version: "0.2.0", apiVersion: "0.2",
  dependencies: Object.freeze({}),
});
export const TILE_SUBUNITS = 1000, MAP_TILES = 12, MAP_SUBUNITS = 12000;
export const WHEAT_READY_TICKS = 240;
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const clampAlpha = (a) => Number.isFinite(a) ? clamp(a, 0, 1) : 0;

// Plant stage is a pure function of agriculture plot state (contract §2:
// wheat grows only planted+watered, clamp 240, ready >=240).
export function plantStage(plot) {
  if (!plot || plot.cropId !== "wheat") return "empty";
  const g = clamp(Math.floor(Number.isFinite(plot.growthTicks) ? plot.growthTicks : 0), 0, WHEAT_READY_TICKS);
  if (g >= WHEAT_READY_TICKS) return "ready";
  if (!plot.watered && g === 0) return "seed";
  if (g < 60) return "sprout";
  if (g < 140) return "growing";
  return "maturing";
}
export const PLANT_STAGES = Object.freeze(["empty", "seed", "sprout", "growing", "maturing", "ready"]);

// Asset manifest: procedural assets only (no private art / cloud refs).
export const ASSET_MANIFEST = Object.freeze({
  version: "0.2.0",
  assets: Object.freeze([
    { id: "terrain.grass", kind: "procedural", palette: ["#7ec850", "#6ab544", "#8fd95e"] },
    { id: "terrain.soil", kind: "procedural", palette: ["#8a5a33", "#754a29", "#9c6b3f"] },
    { id: "terrain.soil.wet", kind: "procedural", palette: ["#5d3d22", "#4c3119", "#6e4a2a"] },
    { id: "crop.wheat.seed", kind: "procedural", stage: "seed" },
    { id: "crop.wheat.sprout", kind: "procedural", stage: "sprout" },
    { id: "crop.wheat.growing", kind: "procedural", stage: "growing" },
    { id: "crop.wheat.maturing", kind: "procedural", stage: "maturing" },
    { id: "crop.wheat.ready", kind: "procedural", stage: "ready" },
    { id: "character.ren", kind: "procedural", accent: "#3b82f6" },
    { id: "character.calla", kind: "procedural", accent: "#ec4899" },
    { id: "building.cottage", kind: "procedural", accent: "#b45309" },
    { id: "building.barn", kind: "procedural", accent: "#991b1b" },
  ].map(Object.freeze)),
});
export function assetById(id) { return ASSET_MANIFEST.assets.find(a => a.id === id) ?? null; }

// Single renderer-owned projection (pinned for Interface/Orin, Son248):
// isometric 2:1, matching Core TILE_W=64/TILE_H=32 ratio. World subunits ->
// screen px; float allowed for camera/interpolation only (contract §2).
//   dx=(x-centerX)/1000, dz=(z-centerZ)/1000 (tile units)
//   sx = width/2  + (dx-dz) * tileW/2
//   sy = height/2 + (dx+dz) * tileH/2,  tileH = tileW/2
// screenToWorld is the exact inverse; pickTile derives from it, so picking
// and rendering can never diverge. Interface must use pickTile/worldToScreen
// from this module rather than re-deriving its own mapping.
export const PROJECTION = Object.freeze({ kind: "isometric", tileRatio: "2:1" });
export function makeCamera({ centerX = 6000, centerZ = 6000, zoom = 1, width = 800, height = 600, dpr = 1 } = {}) {
  const z = clamp(Number.isFinite(zoom) ? zoom : 1, 0.25, 4);
  const d = clamp(Number.isFinite(dpr) ? dpr : 1, 1, 3);
  // Fit the 12x12 diamond: screen width = MAP_TILES*tileW,
  // screen height = MAP_TILES*tileH = MAP_TILES*tileW/2.
  const tileW = Math.min(width / MAP_TILES, (2 * height) / MAP_TILES) * z;
  const tileH = tileW / 2;
  return Object.freeze({ centerX, centerZ, zoom: z, width, height, dpr: d,
    tileW, tileH, scale: tileW / TILE_SUBUNITS });
}
export function worldToScreen(cam, x, z) {
  const dx = (x - cam.centerX) / TILE_SUBUNITS, dz = (z - cam.centerZ) / TILE_SUBUNITS;
  return { x: cam.width / 2 + (dx - dz) * cam.tileW / 2,
           y: cam.height / 2 + (dx + dz) * cam.tileH / 2 };
}
export function screenToWorld(cam, px, py) {
  const a = (px - cam.width / 2) / (cam.tileW / 2);   // dx-dz
  const b = (py - cam.height / 2) / (cam.tileH / 2);  // dx+dz
  return { x: ((a + b) / 2) * TILE_SUBUNITS + cam.centerX,
           z: ((b - a) / 2) * TILE_SUBUNITS + cam.centerZ };
}
// Picking (canonical renderer-owned API, Son253): pickTile(camera, screenX,
// screenY) -> frozen {x, z, key:"x,z"} tile coords, or null outside 12x12.
// Compatibility adapter: pickTile({x,y} screen, camera) — the Interface
// ff4955be call form — is accepted and returns the same result, so a valid
// tap never becomes null from argument order alone. New callers use canonical.
export function pickTile(cam, px, py) {
  if (cam && Number.isFinite(cam.x) && Number.isFinite(cam.y) && px && Number.isFinite(px.tileW)) {
    const screen = cam; cam = px; px = screen.x; py = screen.y;
  }
  if (!cam || !Number.isFinite(px) || !Number.isFinite(py)) return null;
  const w = screenToWorld(cam, px, py);
  const tx = Math.floor(w.x / TILE_SUBUNITS), tz = Math.floor(w.z / TILE_SUBUNITS);
  if (tx < 0 || tz < 0 || tx >= MAP_TILES || tz >= MAP_TILES) return null;
  return Object.freeze({ x: tx, z: tz, key: `${tx},${tz}` });
}
// Z-sort: isometric painter order by depth (x+z), then stable id.
// Pure, no mutation.
export function zSort(entities) {
  return [...entities].sort((a, b) =>
    ((a.x + a.z) - (b.x + b.z)) || String(a.id).localeCompare(String(b.id)));
}
// Animation clock: separate from simulation tick; deterministic from tick+alpha.
// Reduced motion freezes ambient animation (bob/sway = 0).
export function animationPhase(tick, alpha, reducedMotion = false) {
  if (reducedMotion) return 0;
  const t = (Number.isFinite(tick) ? tick : 0) + clampAlpha(alpha);
  return ((t % 40) + 40) % 40 / 40; // 2s loop at 20 ticks/sec
}
export const bobOffset = (phase, reducedMotion = false) =>
  reducedMotion ? 0 : Math.sin(phase * Math.PI * 2) * 2;
// Interpolation between snapshots (positions only; alpha clamped).
export function lerpPosition(prev, curr, alpha) {
  const a = clampAlpha(alpha);
  if (!prev) return { x: curr.x, z: curr.z };
  return { x: prev.x + (curr.x - prev.x) * a, z: prev.z + (curr.z - prev.z) * a };
}
// Day display: 08:00 tick0, 1 world minute / 5 ticks (contract §2).
export function dayClock(tick) {
  const mins = 8 * 60 + Math.floor(Math.max(0, Number.isFinite(tick) ? tick : 0) / 5);
  const h = Math.floor(mins / 60) % 24, m = mins % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}
// Deterministic per-tile variation (hash, never PRNG consumption).
export function tileVariant(tx, tz) {
  let h = (tx * 374761393 + tz * 668265263) >>> 0;
  h = (h ^ (h >> 13)) >>> 0; return h % 3;
}

const BUILDINGS = Object.freeze([
  { id: "building.cottage", x: 1500, z: 1200, w: 1800, d: 1400 },
  { id: "building.barn", x: 9800, z: 1400, w: 2000, d: 1500 },
]);


// Normalize once (Son261 seam fix): draw() accepts either a bare world
// snapshot {tick, modules} or a SyncReport {kind, slots, clock, snapshot}.
// Unwrapping only in characterRenderModel left draw() reading tick/modules
// off the report envelope -> NaN tick HUD and missing crops while avatars
// rendered. Every draw path now consumes this single normalized shape, and
// the report's fresh SlotViews win over any stale opts.slots.
export function normalizeSnapshot(input) {
  if (!input || typeof input !== "object") return null;
  const world = (input.snapshot && typeof input.snapshot === "object") ? input.snapshot : input;
  const clock = input.clock ?? world.clock ?? null;
  const tick = [world.tick, input.tick, clock?.anchorTick].find(Number.isFinite) ?? 0;
  return Object.freeze({ tick, modules: world.modules ?? {},
    slots: input.slots ?? world.slots ?? null, clock, world });
}
export function createRenderer(canvas, opts = {}) {
  const ctx = canvas.getContext("2d");
  let cam = makeCamera({ width: canvas.clientWidth || 800, height: canvas.clientHeight || 600,
    dpr: opts.dpr ?? (globalThis.devicePixelRatio || 1), zoom: opts.zoom ?? 1 });
  let reducedMotion = !!opts.reducedMotion;
  function resize() {
    const w = canvas.clientWidth || 800, h = canvas.clientHeight || 600;
    cam = makeCamera({ ...cam, width: w, height: h, dpr: opts.dpr ?? (globalThis.devicePixelRatio || 1) });
    canvas.width = Math.round(w * cam.dpr); canvas.height = Math.round(h * cam.dpr);
  }
  resize();
  // Isometric tile diamond: corners N/E/S/W of tile (tx,tz).
  function tileDiamond(tx, tz) {
    return [
      worldToScreen(cam, tx * 1000, tz * 1000),
      worldToScreen(cam, (tx + 1) * 1000, tz * 1000),
      worldToScreen(cam, (tx + 1) * 1000, (tz + 1) * 1000),
      worldToScreen(cam, tx * 1000, (tz + 1) * 1000),
    ];
  }
  function drawCrop(cx, cy, s, stage, phase) {
    if (stage === "empty") return;
    const sway = reducedMotion ? 0 : Math.sin(phase * Math.PI * 2 + cx * 0.01) * s * 0.03;
    const heights = { seed: .08, sprout: .22, growing: .45, maturing: .65, ready: .8 };
    const colors = { seed: "#d6c48a", sprout: "#57a639", growing: "#4c9a2a", maturing: "#a8b545", ready: "#e3b505" };
    ctx.strokeStyle = colors[stage]; ctx.lineWidth = Math.max(1.5, s * 0.045); ctx.lineCap = "round";
    for (const off of [-0.22, 0, 0.22]) {
      ctx.beginPath(); ctx.moveTo(cx + off * s, cy);
      ctx.quadraticCurveTo(cx + off * s + sway, cy - s * heights[stage] * .6,
        cx + off * s + sway * 1.6, cy - s * heights[stage]); ctx.stroke();
      if (stage === "ready" || stage === "maturing") {
        ctx.fillStyle = colors[stage];
        ctx.beginPath(); ctx.ellipse(cx + off * s + sway * 1.6, cy - s * heights[stage], s * .07, s * .13, .4, 0, 7); ctx.fill();
      }
    }
  }
  function drawCharacter(name, pos, phase, active, label = name) {
    const p = worldToScreen(cam, pos.x, pos.z), s = cam.tileW;
    const bob = bobOffset(phase, reducedMotion) * cam.scale * 8;
    const accent = name === "Ren" ? "#3b82f6" : "#ec4899";
    ctx.fillStyle = "rgba(0,0,0,.22)"; ctx.beginPath();
    ctx.ellipse(p.x, p.y, s * .22, s * .09, 0, 0, 7); ctx.fill();
    ctx.fillStyle = accent; // body
    ctx.beginPath(); ctx.roundRect(p.x - s * .17, p.y - s * .52 + bob, s * .34, s * .44, s * .14); ctx.fill();
    ctx.fillStyle = "#f2c9a0"; ctx.beginPath(); // head
    ctx.arc(p.x, p.y - s * .66 + bob, s * .17, 0, 7); ctx.fill();
    ctx.fillStyle = name === "Ren" ? "#1f2937" : "#7c2d12"; // hair
    ctx.beginPath(); ctx.arc(p.x, p.y - s * .72 + bob, s * .175, Math.PI, 0); ctx.fill();
    if (active) { ctx.strokeStyle = "#fbbf24"; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.ellipse(p.x, p.y, s * .3, s * .13, 0, 0, 7); ctx.stroke(); }
    ctx.fillStyle = "#111827"; ctx.font = `600 ${Math.max(11, s * .2)}px system-ui`;
    ctx.textAlign = "center"; ctx.fillText(label, p.x, p.y - s * .92 + bob);
  }
  function drawBuilding(b) {
    // Anchor at the building's ground-center in iso space; footprint spans
    // b.w subunits east-west on screen, height is illustrative only.
    const c = worldToScreen(cam, b.x, b.z);
    const w = (b.w / TILE_SUBUNITS) * cam.tileW * .8, h = w * .62, roof = h * .55;
    const a = { x: c.x - w / 2, y: c.y - h };
    ctx.fillStyle = "rgba(0,0,0,.2)"; ctx.fillRect(a.x + 4, a.y + h - 4, w, 8);
    ctx.fillStyle = "#f5e6c8"; ctx.fillRect(a.x, a.y + roof * .5, w, h - roof * .5);
    ctx.fillStyle = assetById(b.id).accent; ctx.beginPath();
    ctx.moveTo(a.x - w * .06, a.y + roof * .55); ctx.lineTo(a.x + w / 2, a.y - roof * .45);
    ctx.lineTo(a.x + w * 1.06, a.y + roof * .55); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#78350f"; ctx.fillRect(a.x + w * .42, a.y + h * .55, w * .16, h * .45);
    ctx.fillStyle = "#fde68a"; ctx.fillRect(a.x + w * .14, a.y + h * .5, w * .15, h * .18);
    ctx.fillRect(a.x + w * .71, a.y + h * .5, w * .15, h * .18);
  }
  function draw(prev, current, alpha) {
    const cur = normalizeSnapshot(current);
    if (!cur) return;
    const pre = normalizeSnapshot(prev);
    ctx.setTransform(cam.dpr, 0, 0, cam.dpr, 0, 0);
    const phase = animationPhase(cur.tick, alpha, reducedMotion);
    const grad = ctx.createLinearGradient(0, 0, 0, cam.height);
    grad.addColorStop(0, "#aee2ff"); grad.addColorStop(.35, "#d9f2c2"); grad.addColorStop(1, "#7ec850");
    ctx.fillStyle = grad; ctx.fillRect(0, 0, cam.width, cam.height);
    const plots = cur.modules?.agriculture?.data?.plots ?? {};
    for (let tz = 0; tz < MAP_TILES; tz++) for (let tx = 0; tx < MAP_TILES; tx++) {
      const d = tileDiamond(tx, tz), plot = plots[`${tx},${tz}`];
      const soil = plot && plot.cropId;
      const pal = assetById(soil ? (plot.watered ? "terrain.soil.wet" : "terrain.soil") : "terrain.grass").palette;
      ctx.fillStyle = pal[tileVariant(tx, tz)];
      ctx.beginPath(); ctx.moveTo(d[0].x, d[0].y);
      for (const p of d.slice(1)) ctx.lineTo(p.x, p.y);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = "rgba(0,0,0,.08)"; ctx.lineWidth = 1; ctx.stroke();
      if (soil) { ctx.strokeStyle = "rgba(0,0,0,.18)";
        for (let i = 1; i < 4; i++) { const t = i / 4;
          ctx.beginPath();
          ctx.moveTo(d[3].x + (d[0].x - d[3].x) * t, d[3].y + (d[0].y - d[3].y) * t);
          ctx.lineTo(d[2].x + (d[1].x - d[2].x) * t, d[2].y + (d[1].y - d[2].y) * t);
          ctx.stroke(); } }
    }
    const entities = [
      ...BUILDINGS.map(b => ({ ...b, kind: "building" })),
      ...Object.entries(plots).filter(([, p]) => p.cropId)
        .map(([key, p]) => { const [tx, tz] = key.split(",").map(Number);
          return { id: `crop:${key}`, kind: "crop", x: tx * 1000 + 500, z: tz * 1000 + 800, plot: p }; }),
      ...characterRenderModel(cur, opts.localCharacter ?? null, opts.localSessionId ?? null, cur.slots ?? opts.slots ?? null)
        .filter(model => model.position)
        .map(model => {
          const prevPos = pre?.modules?.core?.data?.positions?.[model.id]
            ?? pre?.modules?.core?.data?.positions?.[model.name];
          // Confirmed-target interpolation (v0.2.1): alpha is the fractional
          // tick since the confirmed snapshot; movement is capped at the
          // authoritative 135 subunits/tick and never overshoots the target.
          const pos = model.movementTarget
            ? interpolateConfirmed(model.position, model.movementTarget, clampAlpha(alpha))
            : lerpPosition(prevPos, model.position, alpha);
          return { id: `character:${model.id}`, kind: "character", name: model.name,
            label: model.label, isLocal: model.isLocal, isRemote: model.isRemote, ...pos };
        }),
    ];
    for (const e of zSort(entities)) {
      if (e.kind === "building") drawBuilding(e);
      else if (e.kind === "crop") { const p = worldToScreen(cam, e.x, e.z);
        drawCrop(p.x, p.y, cam.tileW, plantStage(e.plot), phase); }
      else drawCharacter(e.name, e, phase, e.isLocal, e.label);
    }
    // HUD: day clock + tick (display only)
    ctx.fillStyle = "rgba(17,24,39,.72)"; ctx.beginPath();
    ctx.roundRect(12, 12, 168, 40, 12); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.font = "600 15px system-ui"; ctx.textAlign = "left";
    ctx.fillText(`☀ ${dayClock(cur.tick)}  ·  tick ${cur.tick}`, 24, 37);
  }
  return { draw, resize, pick: (px, py) => pickTile(cam, px, py),
    setReducedMotion: v => { reducedMotion = !!v; },
    setZoom: z => { cam = makeCamera({ ...cam, zoom: z }); },
    get camera() { return cam; } };
}

// Module lifecycle (contract §1): register renderer only, own namespace.
// Renderer ID must start with "visuals/" (Core scoped-registry guard);
// state event is Core's "state:changed" (one event after commit).
// Dual-character rendering model (contract v0.2.1 pin f7f83fea, Son258 REV7):
// exactly two ordered slots — slot0 characterId "ren", slot1 "calla" — with
// SlotViews [{slot, characterId, available, ownedByThisSession}] carried on
// every ControlView/SyncResult. Core2 positions/movementTargets are indexed
// by lowercase CharacterId and both positions always exist. Rendering only:
// claim authority lives server-side; the opponent session id is never exposed,
// so own/remote comes solely from ownedByThisSession/available. Legacy v0.2
// snapshots (Ren/Calla positions, characterClaims, activeCharacter) still work.
export const CHARACTERS = Object.freeze([
  Object.freeze({ slot: 0, id: "ren", name: "Ren" }),
  Object.freeze({ slot: 1, id: "calla", name: "Calla" }),
]);
export const TICK_MS = 50; // authoritative 20 Hz
export const MOVE_SUBUNITS_PER_TICK = 135;
// Confirmed clock -> tick at a server time (display interpolation only).
// Frozen when not running or past activeUntilMs; never advances simulation.
export function confirmedTickAt(clock, serverTimeMs) {
  if (!clock || !Number.isFinite(clock.anchorTick) || !Number.isFinite(serverTimeMs)) return null;
  if (!clock.running) return clock.anchorTick;
  const end = Number.isFinite(clock.activeUntilMs) ? Math.min(serverTimeMs, clock.activeUntilMs) : serverTimeMs;
  return clock.anchorTick + Math.max(0, Math.floor((end - clock.anchorServerTimeMs) / TICK_MS));
}
// Move from a confirmed position toward its confirmed target, capped at the
// authoritative speed; fractional ticks allowed for render-rate interpolation.
export function interpolateConfirmed(position, target, ticksElapsed = 0) {
  if (!position) return null;
  if (!target) return { x: position.x, z: position.z };
  const dx = target.x - position.x, dz = target.z - position.z;
  const dist = Math.hypot(dx, dz);
  const budget = MOVE_SUBUNITS_PER_TICK * Math.max(0, Number.isFinite(ticksElapsed) ? ticksElapsed : 0);
  if (dist === 0 || budget >= dist) return { x: target.x, z: target.z };
  const f = budget / dist;
  return { x: position.x + dx * f, z: position.z + dz * f };
}
const frozenPos = p => (p && Number.isFinite(p.x) && Number.isFinite(p.z))
  ? Object.freeze({ x: clamp(p.x, 0, MAP_SUBUNITS), z: clamp(p.z, 0, MAP_SUBUNITS) }) : null;
export function characterRenderModel(snapshot, localCharacter = null, localSessionId = null, slotsOverride = null) {
  const world = snapshot?.snapshot ?? snapshot; // SyncReport unwrap
  const core = world?.modules?.core?.data ?? {};
  const positions = core.positions ?? {}, targets = core.movementTargets ?? {};
  const claims = core.characterClaims ?? core.sessions ?? {};
  const slots = snapshot?.slots ?? world?.slots ?? slotsOverride ?? core.slots ?? null; // fresh report SlotViews beat stale override (Son261)
  const localId = localCharacter ? String(localCharacter).toLowerCase() : null;
  return Object.freeze(CHARACTERS.map(({ slot, id, name }) => {
    const view = Array.isArray(slots)
      ? slots.find(v => v && v.slot === slot && v.characterId === id) ?? null : null;
    const claimedBy = claims[name] ?? claims[id] ?? null;
    const isLocal = view ? view.ownedByThisSession === true
      : localId ? id === localId
      : (localSessionId && claimedBy ? claimedBy === localSessionId
        : name === core.activeCharacter || id === core.activeCharacter);
    const available = view ? view.available === true : !claimedBy;
    const isRemote = view ? (!available && !isLocal) : (!!claimedBy && !isLocal);
    return Object.freeze({ slot, id, name, claimedBy: view ? null : claimedBy,
      position: frozenPos(positions[id] ?? positions[name]),
      movementTarget: frozenPos(targets[id] ?? targets[name]),
      isLocal, isRemote, available,
      label: isLocal ? `${name} (You)` : isRemote ? `${name} (Remote)` : name });
  }));
}
export const RENDERER_ID = "visuals/main";
export const STATE_EVENT = "state:changed";
export function createVisualsModule(canvas, opts = {}) {
  let renderer = null, unsubscribe = null, onResize = null, lastSnapshot = null;
  return {
    manifest,
    register(registry) {
      registry.registerRenderer(RENDERER_ID, (prev, current, alpha) => {
        lastSnapshot = current;
        renderer?.draw(prev, current, clampAlpha(alpha));
      });
    },
    async init(context) {
      renderer = createRenderer(canvas, opts);
      onResize = () => renderer.resize();
      globalThis.addEventListener?.("resize", onResize);
      unsubscribe = context?.subscribe?.(STATE_EVENT, () => {
        const current = context.getSnapshot();
        renderer?.draw(lastSnapshot, current, 1);
        lastSnapshot = current;
      }) ?? null;
      lastSnapshot = context.getSnapshot();
      renderer.draw(null, lastSnapshot, 1);
    },
    async dispose() {
      unsubscribe?.(); unsubscribe = null;
      if (onResize) globalThis.removeEventListener?.("resize", onResize);
      onResize = null; renderer = null; lastSnapshot = null;
    },
    get renderer() { return renderer; },
  };
}
export default createVisualsModule;
