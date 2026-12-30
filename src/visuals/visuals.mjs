// MiniVerse Visuals — contract v0.2.1 pin f7f83fea0b81af23217c3999a51cad3c11b957a5
// (base v0.2 8a915523 preserved). Rendering only: reads immutable
// snapshots, never mutates authoritative state, never consumes PRNG/wall clock
// for simulation. All pure helpers are deterministic and fixture-testable.
export const manifest = Object.freeze({
  id: "visuals", version: "0.2.0", apiVersion: "0.2",
  dependencies: Object.freeze({}),
});
export const TILE_SUBUNITS = 1000, MAP_TILES = 24, MAP_SUBUNITS = 24000;
export const LEGACY_TILES = 12, LEGACY_SUBUNITS = 12000;
// World expansion candidate 1.1 pin (Son311): commit 4f34f7bcba4ddc9514769c33fa9ecf2dae4b5e9b,
// world-layout.mjs sha256 d770799aedba005c99fe35c94ddeca854467bf7f34b3e7d750a5344e5aee4512.
// Candidate only, not live v0.2.1 wire contract; legacy inclusive x/z=12000 seam preserved.
export const WORLD_LAYOUT = Object.freeze({ version: "mv-expansion-candidate-1.1",
  commit: "4f34f7bcba4ddc9514769c33fa9ecf2dae4b5e9b",
  sha256: "d770799aedba005c99fe35c94ddeca854467bf7f34b3e7d750a5344e5aee4512", width: 24, height: 24 });
export const REGIONS = Object.freeze([
  Object.freeze({ id: "starter-farm", label: "Starter Farm", x: 0, z: 0, width: 12, height: 12 }),
  Object.freeze({ id: "pinewood", label: "Pinewood Forest", x: 12, z: 0, width: 12, height: 12 }),
  Object.freeze({ id: "market-village", label: "Market Village", x: 0, z: 12, width: 12, height: 12 }),
  Object.freeze({ id: "silverlake", label: "Silverlake", x: 12, z: 12, width: 12, height: 12 }),
]);
export const FEATURES = Object.freeze([
  ["farm-starter","farm","Starter crop plots",5,4],["forest-timber-north","resource","Timber grove",16,3],
  ["forest-timber-east","resource","Timber grove east",21,4],["forest-forage","resource","Wild berry patch",20,9],
  ["market-stall","service","Market stall",3,16],["tool-workshop","service","Tool workshop",8,16],
  ["seed-nursery","service","Seed nursery",4,21],["lake-dock-west","activity","Fishing dock",16,18],
  ["lake-dock-south","activity","Fishing spot",20,22],["lake-picnic","landmark","Lakeside picnic",22,14],
].map(([id,kind,label,x,z]) => Object.freeze({ id, kind, label, x, z })));
export const validTile = (x,z) => Number.isInteger(x) && Number.isInteger(z) && x>=0 && x<24 && z>=0 && z<24;
export const regionAt = (x,z) => validTile(x,z) ? REGIONS[(z>=12?2:0)+(x>=12?1:0)] : null;
export const legacyPlot = (x,z) => Number.isInteger(x) && Number.isInteger(z) && x>=3 && x<=8 && z>=3 && z<=5;
export function terrainAt(x,z){
  const r=regionAt(x,z); if(!r) return null;
  if(r.id==="starter-farm") return legacyPlot(x,z)?"farm-plot":"starter-ground";
  if((x===12&&z<=12)||(z===12&&x<=12)) return "path"; // legacy inclusive seam
  if(x===6||z===6||x===18||z===18) return "path";
  if(r.id==="silverlake"&&x>=17&&x<=22&&z>=16&&z<=21&&x!==18&&z!==18) return "water";
  if(r.id==="pinewood") return (x+2*z)%5===0?"forest-tree":"forest-floor";
  if(r.id==="market-village") return x>=2&&x<=9&&z>=14&&z<=22?"village-square":"meadow";
  return "shore";
}
export const featureAt = (x,z) => FEATURES.find(f=>f.x===x&&f.z===z) ?? null;
export const WHEAT_READY_TICKS = 240;
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const clampAlpha = (a) => Number.isFinite(a) ? clamp(a, 0, 1) : 0;

// Plant stage is a pure function of agriculture plot state (contract §2:
// wheat grows only planted+watered, clamp 240, ready >=240).
export const CROPS = Object.freeze({ wheat:{ready:240}, corn:{ready:320}, carrot:{ready:180} });
export function plantStage(plot) {
  if (!plot || !CROPS[plot.cropId]) return "empty";
  const ready = CROPS[plot.cropId].ready;
  const g = clamp(Math.floor(Number.isFinite(plot.growthTicks) ? plot.growthTicks : 0), 0, ready);
  if (g >= ready) return "ready";
  if (!plot.watered && g === 0) return "seed";
  if (g < ready*.25) return "sprout";
  if (g < ready*.6) return "growing";
  return "maturing";
}
export const PLANT_STAGES = Object.freeze(["empty", "seed", "sprout", "growing", "maturing", "ready"]);

// Asset manifest: procedural assets only (no private art / cloud refs).
export const ASSET_MANIFEST = Object.freeze({
  version: "0.2.0",
  assets: Object.freeze([
    { id: "terrain.grass", kind: "procedural", palette: ["#90b77a", "#94ba7d", "#8ab478", "#91b97f"] },
    { id: "terrain.soil", kind: "procedural", palette: ["#b18c5f", "#98754e", "#b89666"] },
    { id: "terrain.soil.wet", kind: "procedural", palette: ["#886844", "#6f563b", "#8c6d4a"] },
    { id: "crop.wheat.seed", kind: "procedural", stage: "seed" },
    { id: "crop.wheat.sprout", kind: "procedural", stage: "sprout" },
    { id: "crop.wheat.growing", kind: "procedural", stage: "growing" },
    { id: "crop.wheat.maturing", kind: "procedural", stage: "maturing" },
    { id: "crop.wheat.ready", kind: "procedural", stage: "ready" },
    { id: "character.ren", kind: "procedural", accent: "#576881" },
    { id: "character.calla", kind: "procedural", accent: "#b9709c" },
    { id: "building.cottage", kind: "procedural", accent: "#527a74" },
    { id: "building.barn", kind: "procedural", accent: "#b96356" },
    { id: "crop.corn", kind: "procedural" }, { id: "crop.carrot", kind: "procedural" },
    { id: "tool.workshop", kind: "procedural" }, { id: "zone.forest", kind: "procedural" },
    { id: "zone.village", kind: "procedural" }, { id: "zone.lakeside", kind: "procedural" },
    { id: "ui.minimap", kind: "procedural" },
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
export function makeCamera({ centerX = 12000, centerZ = 12000, zoom = 1, width = 800, height = 600, dpr = 1 } = {}) {
  // Degenerate sizes (0/NaN during orientation/resize) fall back instead of
  // producing a NaN camera whose pickTile could return a NaN tile.
  width = Number.isFinite(width) && width > 0 ? width : 800;
  height = Number.isFinite(height) && height > 0 ? height : 600;
  centerX = Number.isFinite(centerX) ? centerX : 12000;
  centerZ = Number.isFinite(centerZ) ? centerZ : 12000;
  const z = clamp(Number.isFinite(zoom) ? zoom : 1, 0.25, 4);
  const d = clamp(Number.isFinite(dpr) ? dpr : 1, 1, 2); // mobile budget: cap backing store (picking is CSS-px)
  // Fit the 24x24 diamond (mobile compact: whole world, DPR capped): screen width = MAP_TILES*tileW,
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
// screenY) -> frozen {x, z, key:"x,z"} tile coords, or null outside 24x24 (legacy 12x12 subset).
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
  if (!Number.isFinite(tx) || !Number.isFinite(tz)) return null;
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

// Baseline 4eb2cce8 scene layout (owner MiniVerse Agriculture 0.0.1):
// house/barn/silo top row, market stall + crates bottom, fixed trees.
const BUILDINGS = Object.freeze([
  { id: "building.cottage", x: 4650, z: 1350, tx: 3.4, tz: 0.5, w: 2.5, d: 1.7, bkind: "house" },
  { id: "building.barn", x: 7500, z: 1500, tx: 6.4, tz: 0.5, w: 2.2, d: 2.0, bkind: "barn" },
  { id: "building.silo", x: 9100, z: 1700, tx: 9.1, tz: 1.7, bkind: "silo" },
  { id: "building.stall", x: 4600, z: 9200, bkind: "stall" },
  { id: "building.crates", x: 8300, z: 9400, bkind: "crates" },
]);
const BASELINE_TREES = Object.freeze([[.7,1],[1,10.4],[10.5,.7],[11,5.7],[10.8,10.6],[6.7,11],[.8,5.2],[3.3,10.9],[11.2,8.9]]);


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
  let lastDraw = null;
  let bgCache = null; // {w,h,grad} backdrop gradient, rebuilt only on resize
  function resize() {
    const w = canvas.clientWidth || 800, h = canvas.clientHeight || 600;
    cam = makeCamera({ ...cam, width: w, height: h, dpr: opts.dpr ?? (globalThis.devicePixelRatio || 1) });
    canvas.width = Math.round(w * cam.dpr); canvas.height = Math.round(h * cam.dpr);
    if (lastDraw) draw(...lastDraw); // width assignment clears canvas; repaint idle frame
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
  // --- Baseline 4eb2cce8 aesthetic restoration (Son295) ---
  // Drawing primitives ported from owner baseline index.html (poly/line/
  // ellipse/box/shadow/tree/house/silo/crop/person), adapted to the pinned
  // worldToScreen projection: tile coords + height in tiles (y -= h*tileH,
  // exactly baseline z*S with S=tileW/2). No API/seam changes.
  const S = () => cam.tileW / 2;
  function proj(tx, tz, h = 0) { const p = worldToScreen(cam, tx * 1000, tz * 1000); return { x: p.x, y: p.y - h * cam.tileH }; }
  function poly(points, fill, stroke) { ctx.beginPath(); points.forEach((pt, i) => i ? ctx.lineTo(pt.x, pt.y) : ctx.moveTo(pt.x, pt.y)); ctx.closePath(); if (fill) { ctx.fillStyle = fill; ctx.fill(); } if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = .7; ctx.stroke(); } }
  function line(a, b, c, w = 1) { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.strokeStyle = c; ctx.lineWidth = w; ctx.lineCap = "round"; ctx.stroke(); }
  function ellipse(x, y, rx, ry, c) { ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, 7); ctx.fillStyle = c; ctx.fill(); }
  function shadowAt(tx, tz, rx = .4, ry = .2) { const p = proj(tx, tz); ellipse(p.x, p.y, S() * rx, S() * ry, "#324b3745"); }
  function box(x, y, w, d, h, top, sideA, sideB, z = 0) {
    const p = [proj(x, y, z), proj(x + w, y, z), proj(x + w, y + d, z), proj(x, y + d, z)];
    const q = [proj(x, y, z + h), proj(x + w, y, z + h), proj(x + w, y + d, z + h), proj(x, y + d, z + h)];
    const sides = [[0,1],[1,2],[2,3],[3,0]].sort((a, b) => (p[a[0]].y + p[a[1]].y) - (p[b[0]].y + p[b[1]].y));
    for (let j = 2; j < 4; j++) { const [a, b] = sides[j]; poly([p[a], p[b], q[b], q[a]], j === 2 ? sideA : sideB); }
    poly(q, top);
  }
  function drawTree(tx, tz, size = 1) {
    shadowAt(tx, tz, .7 * size, .3 * size);
    box(tx - .07, tz - .07, .14, .14, .67 * size, "#9e7651", "#75543b", "#624735");
    const p = proj(tx, tz, .88 * size), s = S();
    ellipse(p.x - s * .18 * size, p.y, s * .42 * size, s * .45 * size, "#3c7452");
    ellipse(p.x + s * .19 * size, p.y - s * .04 * size, s * .4 * size, s * .41 * size, "#568c5b");
    ellipse(p.x, p.y - s * .25 * size, s * .42 * size, s * .37 * size, "#70a66b");
    ellipse(p.x - s * .08 * size, p.y - s * .37 * size, s * .28 * size, s * .18 * size, "#8bb97b");
  }
  function drawCropTile(tx, tz, stage, phase, cropId = "wheat") {
    if (stage === "empty") return;
    const f = { seed: .08, sprout: .3, growing: .55, maturing: .8, ready: 1 }[stage] ?? 0;
    const gold = stage === "ready" && cropId === "wheat", s = S();
    const leaf = cropId === "corn" ? "#6fa843" : cropId === "carrot" ? "#5d9c4a" : "#4f813d";
    const fruit = cropId === "corn" ? "#f2c94c" : cropId === "carrot" ? "#e07b39" : "#efc66e";
    const sway = reducedMotion ? 0 : Math.sin(phase * Math.PI * 2 + tx) * s * .012;
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      const px = tx + .22 + i * .28, py = tz + .20 + j * .28;
      const base = proj(px, py), tip = proj(px, py, .12 + .28 * f); tip.x += sway;
      line(base, tip, gold ? "#c79848" : leaf, Math.max(1, s * .027));
      if (f > .30) { const k = s * .07 * (.45 + .55 * f);
        ellipse(tip.x - k * .75, tip.y + k * .15, k, .45 * k, gold ? "#ecc46b" : "#79aa4b");
        ellipse(tip.x + k * .75, tip.y - k * .15, k, .45 * k, gold ? "#ffda7e" : "#91bf63"); }
      if (stage === "ready") ellipse(tip.x, tip.y, s * .05, s * .1, fruit);
    }
  }
  function drawCharacter(name, pos, phase, active, label = name) {
    const tx = pos.x / 1000, tz = pos.z / 1000, q = proj(tx, tz), s = S();
    const bob = reducedMotion ? 0 : Math.abs(Math.sin(phase * Math.PI * 2)) * s * .02;
    shadowAt(tx, tz, .29, .16);
    if (active) { ctx.beginPath(); ctx.ellipse(q.x, q.y, s * .35, s * .18, 0, 0, Math.PI * 2);
      ctx.strokeStyle = "#f8f7bf"; ctx.lineWidth = 2; ctx.stroke(); }
    const leg = active && !reducedMotion ? Math.sin(phase * Math.PI * 4) * s * .045 : 0;
    line({ x: q.x - s * .055, y: q.y - s * .22 - bob }, { x: q.x - s * .08 + leg, y: q.y }, "#36424a", s * .085);
    line({ x: q.x + s * .055, y: q.y - s * .22 - bob }, { x: q.x + s * .08 - leg, y: q.y }, "#36424a", s * .085);
    ellipse(q.x, q.y - s * .36 - bob, s * .13, s * .18, name === "Ren" ? "#576881" : "#b9709c");
    ellipse(q.x, q.y - s * .60 - bob, s * .117, s * .126, "#ecc9ad");
    ellipse(q.x, q.y - s * .68 - bob, s * .138, s * .10, name === "Ren" ? "#29353d" : "#7c485f");
    if (name === "Calla") { ellipse(q.x - s * .135, q.y - s * .53 - bob, s * .055, s * .15, "#7c485f");
      ellipse(q.x + s * .133, q.y - s * .53 - bob, s * .055, s * .15, "#7c485f"); }
    ctx.textAlign = "center"; ctx.font = `bold ${Math.max(11, s * .16)}px system-ui`;
    ctx.fillStyle = "#fcfff3"; ctx.shadowColor = "#1b382e"; ctx.shadowBlur = 4;
    ctx.fillText(label, q.x, q.y - s * .89 - bob); ctx.shadowBlur = 0;
  }
  function drawHouse(x, y, w, d, kind) {
    const h = kind === "barn" ? 1.55 : 1.37;
    shadowAt(x + w / 2, y + d / 2, 1.45, .48);
    const wall = kind === "barn" ? "#b96356" : "#f1e6cb", side = kind === "barn" ? "#974a43" : "#cfc0a4";
    box(x, y, w, d, h, wall, side, kind === "barn" ? "#85453f" : "#b8aa90");
    const a = proj(x - .12, y - .12, h), b = proj(x + w + .12, y - .12, h),
      c = proj(x + w + .12, y + d + .12, h), e = proj(x - .12, y + d + .12, h),
      r1 = proj(x + w / 2, y - .12, h + .73), r2 = proj(x + w / 2, y + d + .12, h + .73);
    poly([a, r1, r2, e], kind === "barn" ? "#7b3d3d" : "#527a74");
    poly([r1, b, c, r2], kind === "barn" ? "#a65349" : "#69978c");
    poly([a, b, r1], wall); poly([e, c, r2], side);
    line(r1, r2, "#ffffff50", 1.4);
    for (let k = 0; k < 3; k++) { const px = x + .28 + k * (w - .45) / 3;
      if (kind !== "barn") poly([proj(px, y + d + .015, .6), proj(px + .25, y + d + .015, .6),
        proj(px + .25, y + d + .015, 1.02), proj(px, y + d + .015, 1.02)], "#527e80", "#faf0de"); }
    if (kind === "barn") poly([proj(x + w * .28, y + d + .02, 0), proj(x + w * .72, y + d + .02, 0),
      proj(x + w * .72, y + d + .02, 1.1), proj(x + w * .28, y + d + .02, 1.1)], "#563a35");
    else box(x + .12, y + d - .03, .35, .06, .8, "#b88152", "#a67753", "#80623f");
  }
  function drawSilo(x, y) {
    shadowAt(x, y, .7, .23);
    const p = proj(x, y), q = proj(x, y, 1.9), rx = S() * .42, ry = S() * .19;
    ctx.fillStyle = "#b9c7bd"; ctx.fillRect(q.x - rx, q.y, rx * 2, p.y - q.y);
    ellipse(p.x, p.y, rx, ry, "#a8bbb3"); ellipse(q.x, q.y, rx, ry, "#dae5dd");
    ctx.beginPath(); ctx.ellipse(q.x, q.y, rx, ry * 1.9, 0, Math.PI, 2 * Math.PI);
    ctx.fillStyle = "#8b9c9a"; ctx.fill();
    for (let i = 1; i < 5; i++) { const l = proj(x, y, i * .34);
      ctx.strokeStyle = "#879d95"; ctx.lineWidth = .6;
      ctx.beginPath(); ctx.ellipse(l.x, l.y, rx, ry, 0, 0, Math.PI); ctx.stroke(); }
  }
  function drawStall() {
    box(3.7, 8.6, 1.8, 1.2, .14, "#c8b49a", "#997c64", "#a18a6d");
    for (let i = 0; i < 3; i++) { box(3.85 + i * .48, 8.8, .39, .4, .26, "#d9b076", "#ad824b", "#ad8658");
      for (let j = 0; j < 3; j++) { const p = proj(3.95 + i * .48 + j * .09, 8.96, .47);
        ellipse(p.x, p.y, S() * .05, S() * .05, i === 0 ? "#dfa85f" : i === 1 ? "#db8059" : "#85a96c"); } }
    for (const xx of [3.7, 5.5]) for (const yy of [8.6, 9.8]) box(xx, yy, .065, .065, 1.05, "#98805c", "#7b664c", "#776247");
    box(3.6, 8.5, 2.05, 1.46, .12, "#e6c277", "#a58a56", "#c5a267", 1.05);
    for (let i = 0; i < 4; i++) box(3.65 + i * .5, 8.5, .19, 1.46, .018, "#f2e4be", "#cfb77f", "#cfb77f", 1.17);
  }
  function drawCrates() {
    for (let i = 0; i < 3; i++) { box(7.7 + i * .47, 9.2, .4, .4, .39, "#d3b575", "#9f7e4a", "#ba9659");
      line(proj(7.8 + i * .47, 9.25, .41), proj(8 + i * .47, 9.55, .41), "#e5d4a0", 1); }
  }
  function drawBuilding(b) {
    if (b.bkind === "silo") drawSilo(b.tx, b.tz);
    else if (b.bkind === "stall") drawStall();
    else if (b.bkind === "crates") drawCrates();
    else drawHouse(b.tx, b.tz, b.w, b.d, b.bkind);
  }
  function drawFeature(f, phase) {
    const tx = f.x + .5, tz = f.z + .5, q = proj(tx, tz), s = S();
    shadowAt(tx, tz, .45, .2);
    if (f.id.includes("timber")) { drawTree(tx, tz, 1.25); }
    else if (f.id.includes("forage")) { ellipse(q.x, q.y - s*.18, s*.34, s*.24, "#4e7d4a");
      for (let i=0;i<6;i++) ellipse(q.x + Math.sin(i*2.4)*s*.22, q.y - s*.2 + Math.cos(i*1.7)*s*.1, s*.045, s*.045, "#7a4a8c"); }
    else if (f.id === "market-stall" || f.id === "seed-nursery") {
      box(f.x+.15, f.z+.2, .7, .55, .45, "#f1e6cb", "#cfc0a4", "#b8aa90");
      box(f.x+.05, f.z+.1, .9, .75, .1, f.id==="market-stall"?"#e6c277":"#8fbf6f", "#a58a56", "#c5a267", .5);
    } else if (f.id === "tool-workshop") { // tools: anvil + crossed hammer/wrench glyphs
      box(f.x+.2, f.z+.25, .6, .5, .5, "#9aa5a1", "#6f7a76", "#5d6864");
      line({x:q.x-s*.22,y:q.y-s*.62},{x:q.x+s*.18,y:q.y-s*.3},"#5a4632",Math.max(2,s*.06));
      ellipse(q.x+s*.22, q.y-s*.66, s*.11, s*.07, "#c8cfd2");
      line({x:q.x+s*.22,y:q.y-s*.62},{x:q.x-s*.14,y:q.y-s*.28},"#8a9296",Math.max(2,s*.05));
    } else if (f.id.includes("dock")) {
      box(f.x+.05, f.z+.35, .9, .3, .08, "#b98d5f", "#8a6a45", "#77593a", .06);
      line({x:q.x,y:q.y-s*.55},{x:q.x+s*.3,y:q.y-s*.2},"#5a4632",Math.max(1.5,s*.035));
      line({x:q.x+s*.3,y:q.y-s*.2},{x:q.x+s*.3,y:q.y+s*.05},"#e8f2f0",1);
    } else { // picnic
      box(f.x+.15, f.z+.3, .7, .45, .05, "#d96a6a", "#b55252", "#a34a4a", .03);
      ellipse(q.x, q.y-s*.12, s*.09, s*.06, "#f2d492");
    }
    if (cam.tileW >= 30) { ctx.textAlign="center"; ctx.font=`600 ${Math.max(9,s*.13)}px system-ui`;
      ctx.fillStyle="#fcfff3"; ctx.shadowColor="#1b382e"; ctx.shadowBlur=3;
      ctx.fillText(f.label, q.x, q.y - s*.95); ctx.shadowBlur=0; }
  }
  function drawMinimap(models) {
    const compact = cam.width < 480, size = compact ? 72 : 104, x0 = cam.width - size - 10, y0 = 10, cell = size / 24;
    ctx.fillStyle = "rgba(32,37,31,.88)"; ctx.beginPath(); ctx.roundRect(x0-5, y0-5, size+10, size+22, 10); ctx.fill();
    const zoneColor = { "starter-farm":"#90b77a", "pinewood":"#4e7d4a", "market-village":"#d8c9a3", "silverlake":"#7dacba" };
    for (const r of REGIONS) { ctx.fillStyle = zoneColor[r.id];
      ctx.fillRect(x0 + r.x*cell, y0 + r.z*cell, r.width*cell, r.height*cell); }
    ctx.fillStyle = "#c7b993"; ctx.fillRect(x0+12*cell-1, y0, 2, size); ctx.fillRect(x0, y0+12*cell-1, size, 2); // legacy seam
    for (const f of FEATURES) { ctx.fillStyle = "#fff3b0";
      ctx.fillRect(x0+f.x*cell+cell*.25, y0+f.z*cell+cell*.25, Math.max(2,cell*.5), Math.max(2,cell*.5)); }
    for (const m of models) if (m.position) { ctx.beginPath();
      ctx.arc(x0 + m.position.x/1000*cell, y0 + m.position.z/1000*cell, compact?3:4, 0, Math.PI*2);
      ctx.fillStyle = m.name === "Ren" ? "#576881" : "#b9709c"; ctx.fill();
      ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.2; ctx.stroke(); }
    ctx.fillStyle = "#f3f2e7"; ctx.font = "600 10px system-ui"; ctx.textAlign = "left";
    ctx.fillText("24×24", x0, y0 + size + 13);
  }
  function draw(prev, current, alpha) {
    lastDraw = [prev, current, alpha];
    const cur = normalizeSnapshot(current);
    if (!cur) return;
    const pre = normalizeSnapshot(prev);
    ctx.setTransform(cam.dpr, 0, 0, cam.dpr, 0, 0);
    const phase = animationPhase(cur.tick, alpha, reducedMotion);
    // Baseline backdrop + floating-island base (4eb2cce8 render()).
    if (!bgCache || bgCache.w !== cam.width || bgCache.h !== cam.height) {
      const grad = ctx.createRadialGradient
        ? ctx.createRadialGradient(cam.width * .46, cam.height * .45, 10,
            cam.width * .46, cam.height * .45, Math.max(cam.width, cam.height) * .72)
        : ctx.createLinearGradient(0, 0, 0, cam.height);
      grad?.addColorStop?.(0, "#ecf0dd"); grad?.addColorStop?.(1, "#b5d0c1");
      bgCache = { w: cam.width, h: cam.height, grad };
    }
    const bg = bgCache.grad;
    ctx.fillStyle = bg ?? "#b5d0c1"; ctx.fillRect(0, 0, cam.width, cam.height);
    const corners = [proj(0, 0), proj(24, 0), proj(24, 24), proj(0, 24)];
    const basePts = corners.map(pt => ({ x: pt.x, y: pt.y + S() * .65 }));
    ctx.save(); ctx.shadowColor = "#274a4161"; ctx.shadowBlur = 32; ctx.shadowOffsetY = 18;
    poly(basePts, "#4a7557"); ctx.restore();
    const sidePairs = [[0,1],[1,2],[2,3],[3,0]]
      .sort((a, b) => corners[a[0]].y + corners[a[1]].y - corners[b[0]].y - corners[b[1]].y);
    for (let i = 2; i < 4; i++) { const [a, b] = sidePairs[i];
      poly([corners[a], corners[b], basePts[b], basePts[a]], i === 2 ? "#8b7854" : "#756645");
      line({ x: corners[a].x, y: corners[a].y + S() * .17 },
           { x: corners[b].x, y: corners[b].y + S() * .17 }, "#577650", S() * .15); }
    const plots = cur.modules?.agriculture?.data?.plots ?? {};
    for (let tz = 0; tz < MAP_TILES; tz++) for (let tx = 0; tx < MAP_TILES; tx++) {
      const c = proj(tx + .5, tz + .5);
      if (c.x < -cam.tileW || c.x > cam.width + cam.tileW || c.y < -cam.tileH * 2 || c.y > cam.height + cam.tileH * 2) continue; // mobile cull
      const plot = plots[`${tx},${tz}`], soil = plot && plot.cropId;
      const terrain = terrainAt(tx, tz);
      let color = assetById("terrain.grass").palette[tileVariant(tx, tz)];
      if (terrain === "forest-floor" || terrain === "forest-tree") color = ["#6f9a63","#67915c","#779f68"][tileVariant(tx,tz)];
      else if (terrain === "meadow" || terrain === "shore") color = ["#a8c686","#9fbf7d","#b2cc8d"][tileVariant(tx,tz)];
      else if (terrain === "village-square") color = tileVariant(tx,tz) ? "#d8c9a3" : "#cfbf98";
      else if (terrain === "water") color = "#7dacba";
      else if (terrain === "path") color = tileVariant(tx, tz) ? "#c7b993" : "#cbbb95";
      if (tx < 12 && tz < 12 && (tz === 7 || tx === 2)) color = tileVariant(tx, tz) ? "#c7b993" : "#cbbb95";
      if (tx >= 9 && tx < 12 && tz >= 2 && tz <= 4) color = "#7dacba"; // baseline pond
      if (soil) color = plot.watered ? "#886844" : "#b18c5f";
      poly(tileDiamond(tx, tz), color, cam.tileW >= 28 ? "rgba(50,75,55,.10)" : null);
      if (soil) {
        poly([proj(tx + .075, tz + .075), proj(tx + .925, tz + .075),
              proj(tx + .925, tz + .925), proj(tx + .075, tz + .925)],
             plot.watered ? "#6f563b" : "#98754e");
        for (let j = 0; j < 3; j++)
          line(proj(tx + .17, tz + .23 + j * .25, .012), proj(tx + .85, tz + .23 + j * .25, .012),
               plot.watered ? "#8c6d4a" : "#b89666", Math.max(.5, S() * .025));
      } else if (terrain === "water" || (tx >= 9 && tx < 12 && tz >= 2 && tz <= 4)) {
        const q = proj(tx + .4, tz + .4, .01);
        line({ x: q.x - S() * .18, y: q.y }, { x: q.x + S() * .15, y: q.y }, "#c4e5dd75", 1);
      }
    }
    // Zone labels (compact: skip on very small screens)
    if (cam.width >= 360) for (const r of REGIONS) {
      const q = proj(r.x + r.width / 2, r.z + .6);
      ctx.textAlign = "center"; ctx.font = `700 ${Math.max(10, Math.min(15, cam.width / 42))}px system-ui`;
      ctx.fillStyle = "rgba(252,255,243,.92)"; ctx.shadowColor = "#1b382e"; ctx.shadowBlur = 4;
      ctx.fillText(r.label, q.x, q.y); ctx.shadowBlur = 0;
    }
    const entities = [
      ...BUILDINGS.map(b => ({ ...b, kind: "building" })),
      ...BASELINE_TREES.map(([tx, tz], i) => ({ id: `tree:${i}`, kind: "tree",
        x: tx * 1000, z: tz * 1000, tx, tz, size: .85 + tileVariant(Math.floor(tx), Math.floor(tz)) * .15 })),
      ...Array.from({length:576},(_,i)=>[i%24,Math.floor(i/24)]).filter(([x,z])=>terrainAt(x,z)==="forest-tree")
        .map(([tx,tz])=>({ id:`pine:${tx},${tz}`, kind:"tree", x:tx*1000+500, z:tz*1000+500, tx:tx+.5, tz:tz+.5, size:1.05 })),
      ...FEATURES.filter(f=>f.id!=="farm-starter").map(f=>({ id:`feature:${f.id}`, kind:"feature", feature:f, x:f.x*1000+500, z:f.z*1000+500 })),
      ...Object.entries(plots).filter(([, p]) => p.cropId)
        .map(([key, p]) => { const [tx, tz] = key.split(",").map(Number);
          return { id: `crop:${key}`, kind: "crop", x: tx * 1000 + 500, z: tz * 1000 + 800, plot: p, cropId: p.cropId }; }),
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
      else if (e.kind === "tree") drawTree(e.tx, e.tz, e.size);
      else if (e.kind === "crop") drawCropTile(Math.floor(e.x / 1000), Math.floor(e.z / 1000), plantStage(e.plot), phase, e.cropId);
      else if (e.kind === "feature") drawFeature(e.feature, phase);
      else drawCharacter(e.name, e, phase, e.isLocal, e.label);
    }
    // HUD: day clock + tick (display only)
    const hudW = cam.width < 480 ? 132 : 168;
    ctx.fillStyle = "rgba(32,37,31,.94)"; ctx.beginPath();
    ctx.roundRect(10, 10, hudW, 36, 12); ctx.fill();
    ctx.fillStyle = "#f3f2e7"; ctx.font = `600 ${cam.width < 480 ? 12 : 15}px system-ui`; ctx.textAlign = "left";
    ctx.fillText(`☀ ${dayClock(cur.tick)} · tick ${cur.tick}`, 20, 33);
    drawMinimap(characterRenderModel(cur, opts.localCharacter ?? null, opts.localSessionId ?? null, cur.slots ?? opts.slots ?? null));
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
  if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.z)) return null;
  if (!target || !Number.isFinite(target.x) || !Number.isFinite(target.z))
    return { x: position.x, z: position.z };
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
      : Array.isArray(slots) ? false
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
