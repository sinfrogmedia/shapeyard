// Shapeyard geometry toolkit: watertight lofting, mesh refinement, shape modifiers
// (taper / twist / lean / slope / narrow), surface textures, and the extra shape builders.
// Everything is Z-up and built at real size in mm unless noted.
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

/* =====================================================================
   Loft: join rings of points into one closed surface.
   rings: arrays of N [x, y, z] points (all the same N), or { point: [x, y, z] } to close an end with a fan.
   closed: also join the last ring back to the first (for shells: up the outside, down the inside).
   Winding is fixed up afterwards so normals face outward.
   ===================================================================== */
export function loft(rings, closed = false) {
  const pos = [], idx = [];
  const ids = rings.map(r => {
    if (r.point) { pos.push(...r.point); return pos.length / 3 - 1; }
    const start = pos.length / 3;
    for (const p of r) pos.push(p[0], p[1], p[2]);
    return Array.from({ length: r.length }, (_, i) => start + i);
  });
  const band = (A, B) => {
    if (typeof A === 'number' && typeof B === 'number') return;
    if (typeof A === 'number') { const n = B.length; for (let i = 0; i < n; i++) idx.push(A, B[(i + 1) % n], B[i]); return; }
    if (typeof B === 'number') { const n = A.length; for (let i = 0; i < n; i++) idx.push(A[i], A[(i + 1) % n], B); return; }
    const n = A.length;
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; idx.push(A[i], A[j], B[j], A[i], B[j], B[i]); }
  };
  for (let k = 0; k + 1 < ids.length; k++) band(ids[k], ids[k + 1]);
  if (closed && ids.length > 2) band(ids[ids.length - 1], ids[0]);
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g = cleanIndexed(g);
  if (signedVolume(g) < 0) flipIndexed(g);
  return g;
}
/** Merge coincident vertices and drop zero-area triangles (from collapsed corners and the like). */
export function cleanIndexed(g) {
  let m = new THREE.BufferGeometry();
  m.setAttribute('position', g.attributes.position.clone());
  if (g.index) m.setIndex(g.index.clone());
  m = mergeVertices(m, 1e-5);
  const a = m.index.array, out = [];
  for (let i = 0; i < a.length; i += 3) if (a[i] !== a[i + 1] && a[i + 1] !== a[i + 2] && a[i] !== a[i + 2]) out.push(a[i], a[i + 1], a[i + 2]);
  m.setIndex(out);
  return m;
}
export function signedVolume(g) {
  const p = g.attributes.position.array, a = g.index ? g.index.array : null, n = a ? a.length : p.length / 3;
  let v = 0;
  for (let i = 0; i < n; i += 3) {
    const i0 = (a ? a[i] : i) * 3, i1 = (a ? a[i + 1] : i + 1) * 3, i2 = (a ? a[i + 2] : i + 2) * 3;
    v += p[i0] * (p[i1 + 1] * p[i2 + 2] - p[i1 + 2] * p[i2 + 1]) - p[i0 + 1] * (p[i1] * p[i2 + 2] - p[i1 + 2] * p[i2]) + p[i0 + 2] * (p[i1] * p[i2 + 1] - p[i1 + 1] * p[i2]);
  }
  return v / 6;
}
function flipIndexed(g) { const a = g.index.array; for (let i = 0; i < a.length; i += 3) { const t = a[i + 1]; a[i + 1] = a[i + 2]; a[i + 2] = t; } g.index.needsUpdate = true; }

/** Ring of N points around the Z axis at height z, radius from r(theta) (or a number), optional x/y squash. */
export function ring(N, z, r, sx = 1, sy = 1, phase = 0) {
  const out = [];
  for (let i = 0; i < N; i++) {
    const t = phase + i / N * TAU, rr = typeof r === 'function' ? r(t) : r;
    out.push([Math.cos(t) * rr * sx, Math.sin(t) * rr * sy, z]);
  }
  return out;
}
/** Radius of a regular n-gon (flat sides on the axes for 4) in direction theta, circumradius R. */
export function polyRadius(n, R, theta, rot = Math.PI / n) {
  const seg = TAU / n, a = ((theta - rot) % seg + seg) % seg - seg / 2;
  return R * Math.cos(Math.PI / n) / Math.cos(a);
}
/** Rounded-rectangle ring (corners: front-right, back-right, back-left, front-left), inset from the edge. */
export function rrectRing(w, d, radii, inset, z, M = 8) {
  const hw = Math.max(0.01, w / 2 - inset), hd = Math.max(0.01, d / 2 - inset), out = [];
  const corners = [[1, -1, -90], [1, 1, 0], [-1, 1, 90], [-1, -1, 180]];
  corners.forEach(([sx, sy, a0], k) => {
    const rr = clamp((radii[k] || 0) - inset, 0, Math.min(hw, hd) - 0.001);
    const cx = sx * (hw - rr), cy = sy * (hd - rr);
    for (let i = 0; i <= M; i++) { const a = (a0 + 90 * i / M) * Math.PI / 180; out.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, z]); }
  });
  return out;
}
/** Solid of revolution from a profile of [r, z] (outer path, bottom to top); ends closed on the axis. */
export function revolve(profile, N = 64, sx = 1, sy = 1) {
  const rings = [{ point: [0, 0, profile[0][1]] }];
  for (const [r, z] of profile) rings.push(ring(N, z, Math.max(r, 1e-4), sx, sy));
  rings.push({ point: [0, 0, profile[profile.length - 1][1]] });
  return loft(rings);
}
/** Ring shell of revolution: a closed loop of [r, z] (no axis points), e.g. a washer or a tube cross-section. */
export function revolveLoop(loop, N = 64) {
  return loft(loop.map(([r, z]) => (typeof r === 'function' ? ring(N, z, r) : ring(N, z, r))), true);
}

/* =====================================================================
   Refinement: split every edge longer than `target` (shared midpoints keep it watertight)
   until none are, or the triangle budget runs out. Returns indexed geometry.
   ===================================================================== */
export function refine(g, target, maxTris = 250000) {
  const ig = cleanIndexed(g);
  const pos = Array.from(ig.attributes.position.array);
  let idx = Array.from(ig.index.array);
  const t2 = target * target;
  for (let pass = 0; pass < 14; pass++) {
    if (idx.length / 3 * 2.2 > maxTris) break;
    const mids = new Map();
    const L2 = (a, b) => { const dx = pos[a * 3] - pos[b * 3], dy = pos[a * 3 + 1] - pos[b * 3 + 1], dz = pos[a * 3 + 2] - pos[b * 3 + 2]; return dx * dx + dy * dy + dz * dz; };
    const mid = (a, b) => {
      const k = a < b ? a * 4194304 + b : b * 4194304 + a;
      let m = mids.get(k);
      if (m === undefined) { m = pos.length / 3; pos.push((pos[a * 3] + pos[b * 3]) / 2, (pos[a * 3 + 1] + pos[b * 3 + 1]) / 2, (pos[a * 3 + 2] + pos[b * 3 + 2]) / 2); mids.set(k, m); }
      return m;
    };
    const out = [];
    let any = false;
    for (let i = 0; i < idx.length; i += 3) {
      let a = idx[i], b = idx[i + 1], c = idx[i + 2];
      let sab = L2(a, b) > t2, sbc = L2(b, c) > t2, sca = L2(c, a) > t2;
      const n = sab + sbc + sca;
      if (!n) { out.push(a, b, c); continue; }
      any = true;
      if (n === 3) { const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a); out.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca); continue; }
      if (n === 1) {
        if (sab) { const m = mid(a, b); out.push(a, m, c, m, b, c); }
        else if (sbc) { const m = mid(b, c); out.push(a, b, m, a, m, c); }
        else { const m = mid(c, a); out.push(a, b, m, b, c, m); }
        continue;
      }
      // two edges split: rotate so the unsplit one is c-a
      if (!sab) [a, b, c] = [b, c, a]; else if (!sbc) [a, b, c] = [c, a, b];
      const mab = mid(a, b), mbc = mid(b, c);
      out.push(mab, b, mbc);
      if (L2(a, mbc) < L2(c, mab)) out.push(a, mab, mbc, a, mbc, c); else out.push(a, mab, c, mab, mbc, c);
    }
    idx = out;
    if (!any) break;
  }
  const r = new THREE.BufferGeometry();
  r.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  r.setIndex(idx);
  return r;
}

/* =====================================================================
   Modifiers (stored in the part's params, so they're saved and undoable).
   They bend the body in its own space: base at z = 0, centred on X/Y, size d = [W, D, H].
   ===================================================================== */
export const MOD_DEFAULTS = {
  m_taperX: 100, m_taperY: 100, m_twist: 0, m_leanX: 0, m_leanY: 0,
  m_slopeEnd: 'none', m_slopeH: 50, m_slopeCurve: 0,
  m_narrowEnd: 'none', m_narrowW: 40, m_narrowStart: 0, m_narrowCurve: 0,
  m_tex: 'none', m_texSpacing: 3, m_texDepth: 0.6, m_texDir: 'in', m_texFaces: 'sides', m_texLay: 'auto',
};
const mv = (p, k) => p?.[k] ?? MOD_DEFAULTS[k];
export function hasShapeMods(p) {
  return mv(p, 'm_taperX') !== 100 || mv(p, 'm_taperY') !== 100 || mv(p, 'm_twist') !== 0 || mv(p, 'm_leanX') !== 0 || mv(p, 'm_leanY') !== 0
    || mv(p, 'm_slopeEnd') !== 'none' || mv(p, 'm_narrowEnd') !== 'none';
}
export const hasTexture = p => mv(p, 'm_tex') !== 'none' && mv(p, 'm_texDepth') > 0;
export const hasMods = p => hasShapeMods(p) || hasTexture(p);

// 0 → straight; > 0 holds the start value longer (bulges); < 0 changes early (draws in)
const ease = (s, c) => c >= 0 ? Math.pow(s, 1 + 3 * c) : 1 - Math.pow(1 - s, 1 - 3 * c);
const endFrac = (end, x, y, W, D) => end === 'back' ? (y + D / 2) / D : end === 'front' ? (D / 2 - y) / D : end === 'right' ? (x + W / 2) / W : (W / 2 - x) / W;

/** Apply taper / twist / lean / slope / narrow, then the surface texture. Returns non-indexed geometry, or null if nothing to do. */
export function applyMods(g, p, d, { round = false } = {}) {
  if (!hasMods(p)) return null;
  const [W, D, H] = d.map(v => Math.max(v, 1e-3));
  const twist = mv(p, 'm_twist');
  let target = Math.max(W, D, H) / 20;
  if (Math.abs(twist) > 1) target /= 1 + Math.abs(twist) / 60;
  if (hasTexture(p)) target = Math.min(target, Math.max(0.25, mv(p, 'm_texSpacing') / 5));
  const r = hasShapeMods(p) || hasTexture(p) ? refine(g, target, hasTexture(p) ? 450000 : 160000) : cleanIndexed(g);
  const P = r.attributes.position.array;
  if (hasShapeMods(p)) {
    const tx = mv(p, 'm_taperX') / 100, ty = mv(p, 'm_taperY') / 100, lx = mv(p, 'm_leanX'), ly = mv(p, 'm_leanY');
    const se = mv(p, 'm_slopeEnd'), sh = clamp(mv(p, 'm_slopeH') / 100, 0, 1), sc = mv(p, 'm_slopeCurve') / 100;
    const ne = mv(p, 'm_narrowEnd'), nw = clamp(mv(p, 'm_narrowW') / 100, 0, 3), ns = clamp(mv(p, 'm_narrowStart') / 100, 0, 0.95), nc = mv(p, 'm_narrowCurve') / 100;
    for (let i = 0; i < P.length; i += 3) {
      let x = P[i], y = P[i + 1], z = P[i + 2];
      const t = clamp(z / H, 0, 1);
      if (ne !== 'none') {
        const s = clamp((endFrac(ne, x, y, W, D) - ns) / (1 - ns), 0, 1), f = 1 + (nw - 1) * ease(s, nc);
        if (ne === 'back' || ne === 'front') x *= f; else y *= f;
      }
      if (se !== 'none') { const s = clamp(endFrac(se, x, y, W, D), 0, 1); z *= 1 + (sh - 1) * ease(s, -sc); }
      const k = clamp(z / H, 0, 1);
      x *= lerp(1, tx, k); y *= lerp(1, ty, k);
      if (twist) { const a = twist * Math.PI / 180 * k, c = Math.cos(a), s = Math.sin(a); [x, y] = [x * c - y * s, x * s + y * c]; }
      x += lx * k; y += ly * k;
      P[i] = x; P[i + 1] = y; P[i + 2] = z;
      void t;
    }
  }
  if (hasTexture(p)) displaceTexture(r, p, d, round);
  let out = r.toNonIndexed();
  out.computeVertexNormals();
  return out;
}

/* --- surface textures --- */
export const TEXTURES = {
  honeycomb: 'Honeycomb', knurl: 'Knurl (diamond)', ribs: 'Vertical ribs', rings: 'Horizontal rings',
  bumps: 'Bumps', waves: 'Waves', bricks: 'Bricks', weave: 'Basket weave', grip: 'Grip lines (diagonal)',
};
function pattern(kind, u, v, S) {
  // returns 0..1: 1 = surface stays, 0 = deepest groove
  const fr = x => x - Math.floor(x);
  switch (kind) {
    case 'honeycomb': {
      // distance to the nearest hex-cell border on a pointy-top hex grid of pitch S
      const qx = u / S, qy = v / (S * Math.sqrt(3) / 2);
      let best = 1e9, second = 1e9;
      const row = Math.floor(qy);
      for (let r = row - 1; r <= row + 2; r++) {
        const off = (r & 1) ? 0.5 : 0, col = Math.floor(qx - off);
        for (let c = col - 1; c <= col + 2; c++) {
          const cx = (c + off) * S, cy = r * S * Math.sqrt(3) / 2, dd = Math.hypot(u - cx, v - cy);
          if (dd < best) { second = best; best = dd; } else if (dd < second) second = dd;
        }
      }
      return clamp((second - best) / (S * 0.18), 0, 1);
    }
    case 'knurl': { const a = fr((u + v) / S), b = fr((u - v) / S); return 1 - Math.max(Math.abs(a - 0.5), Math.abs(b - 0.5)) * 2; }
    case 'ribs': return clamp(Math.abs(Math.sin(Math.PI * u / S)) * 1.6, 0, 1);
    case 'rings': return clamp(Math.abs(Math.sin(Math.PI * v / S)) * 1.6, 0, 1);
    case 'bumps': { const a = fr(u / S) - 0.5, b = fr(v / S) - 0.5, r = Math.hypot(a, b) / 0.38; return 1 - Math.sqrt(Math.max(0, 1 - r * r)); }
    case 'waves': return 0.5 + 0.5 * Math.sin(TAU * u / S + 2.2 * Math.sin(TAU * v / (S * 2)));
    case 'bricks': {
      const row = Math.floor(v / (S / 2)), uu = u / S + (row & 1) * 0.5, gu = Math.abs(fr(uu) - 0.5), gv = Math.abs(fr(v / (S / 2)) - 0.5);
      return gu > 0.44 || gv > 0.38 ? 0 : 1;
    }
    case 'weave': {
      const cu = Math.floor(u / S), cv = Math.floor(v / S), a = fr(u / S), b = fr(v / S);
      return ((cu + cv) & 1) ? Math.sin(Math.PI * a) : Math.sin(Math.PI * b);
    }
    case 'grip': return clamp(Math.abs(Math.sin(Math.PI * (u + v) / S)) * 1.8, 0, 1);
    default: return 1;
  }
}
function displaceTexture(r, p, d, round) {
  const P = r.attributes.position.array, I = r.index.array, nV = P.length / 3;
  const kind = mv(p, 'm_tex'), S = Math.max(0.5, mv(p, 'm_texSpacing')), depth = mv(p, 'm_texDepth');
  const out = mv(p, 'm_texDir') === 'out', faces = mv(p, 'm_texFaces');
  const lay = mv(p, 'm_texLay') === 'auto' ? (round ? 'around' : 'planar') : mv(p, 'm_texLay');
  const [W, D] = d;
  // area-weighted vertex normals + which vertices touch a face we must not texture
  const N = new Float32Array(nV * 3), blocked = new Uint8Array(nV);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < I.length; i += 3) {
    const i0 = I[i], i1 = I[i + 1], i2 = I[i + 2];
    a.fromArray(P, i0 * 3); b.fromArray(P, i1 * 3); c.fromArray(P, i2 * 3);
    n.subVectors(c, b).cross(a.clone().sub(b));
    const len = n.length(); if (len < 1e-12) continue;
    const nz = n.z / len;
    const skip = faces === 'all' ? false : faces === 'sidesTop' ? nz < -0.7 : Math.abs(nz) > 0.7;
    for (const v of [i0, i1, i2]) { N[v * 3] += n.x; N[v * 3 + 1] += n.y; N[v * 3 + 2] += n.z; if (skip) blocked[v] = 1; }
  }
  const Rm = (W + D) / 4;
  for (let v = 0; v < nV; v++) {
    if (blocked[v]) continue;
    const nx = N[v * 3], ny = N[v * 3 + 1], nz = N[v * 3 + 2], l = Math.hypot(nx, ny, nz) || 1;
    const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
    let u, w;
    if (lay === 'around' && Math.abs(nz / l) < 0.7) { u = Math.atan2(y, x) * Rm; w = z; }
    else {
      const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
      if (az >= ax && az >= ay) { u = x; w = y; } else if (ax >= ay) { u = y; w = z; } else { u = x; w = z; }
    }
    const h = pattern(kind, u, w, S);
    const disp = out ? depth * h : -depth * (1 - h);
    P[v * 3] += nx / l * disp; P[v * 3 + 1] += ny / l * disp; P[v * 3 + 2] += nz / l * disp;
  }
  r.attributes.position.needsUpdate = true;
}

/* =====================================================================
   Extra shapes. Each builder gets (params, dims) and returns geometry.
   ===================================================================== */
const SEG = 72;
const tri = x => 1 - Math.abs(2 * (x - Math.floor(x)) - 1); // 0..1..0 triangle wave
const pts2shape = pts => { const s = new THREE.Shape(); pts.forEach(([x, y], i) => i ? s.lineTo(x, y) : s.moveTo(x, y)); s.closePath(); return s; };
const extrudeXZ = (pts, depth = 1, seg = 24) => new THREE.ExtrudeGeometry(pts2shape(pts), { depth, bevelEnabled: false, curveSegments: seg }).rotateX(Math.PI / 2);

export function roundedBox(p, d) {
  const [W, D, H] = d;
  const all = p.radius ?? 3, sep = !!p.separate;
  const radii = sep ? [p.rFR ?? all, p.rBR ?? all, p.rBL ?? all, p.rFL ?? all] : [all, all, all, all];
  const lim = Math.min(W, D) / 2 - 0.01;
  for (let i = 0; i < 4; i++) radii[i] = clamp(radii[i], 0, lim);
  const ft = clamp(p.topFillet ?? 0, 0, Math.min(H / 2, lim) - 0.01), fb = clamp(p.bottomFillet ?? 0, 0, Math.min(H / 2, lim) - 0.01);
  const M = Math.max(2, Math.round(p.smooth ?? 8)), K = Math.max(2, Math.round((p.smooth ?? 8) * 0.75));
  const rings = [{ point: [0, 0, 0] }];
  if (fb > 0) for (let i = 0; i <= K; i++) { const ph = i / K * Math.PI / 2; rings.push(rrectRing(W, D, radii, fb - fb * Math.sin(ph), fb - fb * Math.cos(ph), M)); }
  else rings.push(rrectRing(W, D, radii, 0, 0, M));
  if (ft > 0) for (let i = 0; i <= K; i++) { const th = i / K * Math.PI / 2; rings.push(rrectRing(W, D, radii, ft - ft * Math.cos(th), H - ft + ft * Math.sin(th), M)); }
  else rings.push(rrectRing(W, D, radii, 0, H, M));
  rings.push({ point: [0, 0, H] });
  return loft(rings);
}
export function cove() {
  const pts = [[-0.5, 0], [0.5, 0]];
  for (let i = 0; i <= 24; i++) { const a = -Math.PI / 2 - i / 24 * Math.PI / 2; pts.push([0.5 + Math.cos(a), 1 + Math.sin(a)]); }
  pts.pop(); pts.push([-0.5, 1]);
  return extrudeXZ(pts);
}
export function curvedCone(p) {
  const k = 1 + (p.curve ?? 60) / 25, rt = 0.5 * (p.top ?? 0) / 100, prof = [];
  for (let i = 0; i <= 32; i++) { const t = i / 32; prof.push([rt + (0.5 - rt) * Math.pow(1 - t, k), t]); }
  return revolve(prof, Math.round(p.sides ?? 64));
}
export function roundRoof(p) {
  const n = Math.round(p.segments ?? 32), pts = [];
  for (let i = 0; i <= n; i++) { const a = Math.PI * i / n; pts.push([Math.cos(a) * 0.5, Math.sin(a) * 0.5]); }
  return extrudeXZ(pts);
}
export function sector(p) {
  const ang = clamp(p.angle ?? 90, 5, 359.9) * Math.PI / 180, ri = 0.5 * clamp(p.inner ?? 0, 0, 95) / 100, n = Math.max(8, Math.round(ang / TAU * 96));
  const pts = [];
  for (let i = 0; i <= n; i++) { const a = ang * i / n; pts.push([Math.cos(a) * 0.5, Math.sin(a) * 0.5]); }
  if (ri > 0.001) for (let i = n; i >= 0; i--) { const a = ang * i / n; pts.push([Math.cos(a) * ri, Math.sin(a) * ri]); }
  else pts.push([0, 0]);
  return new THREE.ExtrudeGeometry(pts2shape(pts), { depth: 1, bevelEnabled: false });
}
const SHAPE_SIDES = { circle: 0, triangle: 3, square: 4, pentagon: 5, hexagon: 6, octagon: 8 };
export function loftShape(p) {
  const N = 96, nb = SHAPE_SIDES[p.bottom ?? 'square'], nt = SHAPE_SIDES[p.top ?? 'circle'];
  const ts = (p.topScale ?? 100) / 100, tw = (p.twist ?? 0) * Math.PI / 180, K = 32, rings = [{ point: [0, 0, 0] }];
  const rad = (n, t) => n ? polyRadius(n, 0.5, t) : 0.5;
  for (let k = 0; k <= K; k++) {
    const s = k / K, e = s * s * (3 - 2 * s);
    rings.push(ring(N, s, t => lerp(rad(nb, t), rad(nt, t - tw * s) * ts, e), 1, 1, tw * s * 0));
  }
  rings.push({ point: [0, 0, 1] });
  return loft(rings);
}
export function bentTube(p) {
  const ang = clamp(p.angle ?? 90, 10, 360) * Math.PI / 180, R = Math.max(p.bend ?? 15, (p.diameter ?? 8) / 2 + 0.5);
  const ro = (p.diameter ?? 8) / 2, wall = clamp(p.wall ?? 1.5, 0, ro - 0.2), ri = ro - wall, N = 40;
  const steps = Math.max(8, Math.round(ang / TAU * 96));
  const circleAt = (s, r) => { // circle of radius r around the arc point at fraction s, in the XZ bend plane
    const a = ang * s, cx = R - R * Math.cos(a), cz = R * Math.sin(a);
    const tx = Math.sin(a), tz = Math.cos(a); // tangent; normal in plane = (cos a, -sin a)… use radial (cos(a),0,-sin(a))
    const out = [];
    for (let i = 0; i < N; i++) {
      const t = i / N * TAU, u = Math.cos(t) * r, v = Math.sin(t) * r;
      out.push([cx + u * -Math.cos(a), v, cz + u * Math.sin(a)]);
    }
    void tx; void tz;
    return out;
  };
  const outer = [], inner = [];
  for (let k = 0; k <= steps; k++) outer.push(circleAt(k / steps, ro));
  if (wall <= 0.01 || ri < 0.2) {
    const c0 = circleAt(0, 0)[0], c1 = circleAt(1, 0)[0];
    return loft([{ point: c0 }, ...outer, { point: c1 }]);
  }
  for (let k = steps; k >= 0; k--) inner.push(circleAt(k / steps, ri));
  return loft([...outer, ...inner], true);
}
const VASE_PROFILES = {
  classic: [[0, 0.3], [0.12, 0.42], [0.38, 0.5], [0.68, 0.34], [0.86, 0.26], [1, 0.32]],
  bottle: [[0, 0.44], [0.5, 0.5], [0.66, 0.36], [0.78, 0.17], [1, 0.17]],
  bowl: [[0, 0.28], [0.25, 0.42], [0.6, 0.49], [1, 0.5]],
  cylinder: [[0, 0.5], [1, 0.5]],
  tulip: [[0, 0.26], [0.3, 0.4], [0.6, 0.38], [1, 0.5]],
};
export function vase(p, d) {
  const [W, D, H] = d, wall = clamp(p.wall ?? 1.6, 0.4, Math.min(W, D) / 4), floor = clamp(p.floor ?? 2, 0.4, H / 3);
  const curve = new THREE.SplineCurve((VASE_PROFILES[p.profile] || VASE_PROFILES.classic).map(([t, r]) => new THREE.Vector2(t, r)));
  const flutes = Math.round(p.flutes ?? 0), fd = (p.fluteDepth ?? 1.2), sides = Math.round(p.sides ?? 0), tw = (p.twist ?? 0) * Math.PI / 180;
  const prof = curve.getPoints(200), rAt = t => prof[clamp(Math.round(t * 200), 0, 200)].y * W;
  const shapeR = (base, th, t) => {
    let r = sides >= 3 ? polyRadius(sides, base, th - tw * t) : base;
    if (flutes > 0) r -= fd * tri(flutes * (th - tw * t) / TAU) ;
    return Math.max(r, 0.3);
  };
  const N = Math.max(64, flutes * 8, sides * 12), K = 48, sy = D / W, rings = [{ point: [0, 0, 0] }];
  for (let k = 0; k <= K; k++) { const t = k / K; rings.push(ring(N, t * H, th => shapeR(rAt(t), th, t), 1, sy)); }
  for (let k = K; k >= 0; k--) {
    const t = k / K, z = floor + t * (H - floor);
    rings.push(ring(N, z, th => Math.max(shapeR(rAt(z / H), th, z / H) - wall, 0.2), 1, sy));
  }
  rings.push({ point: [0, 0, floor] });
  return loft(rings);
}
export function plantPot(p, d) {
  const [W, D, H] = d, R = W / 2, sy = D / W;
  const rb = R * clamp(p.bottom ?? 75, 20, 100) / 100, wall = clamp(p.wall ?? 2, 0.6, R / 3), floor = clamp(p.floor ?? 3, 0.6, H / 3);
  const rim = clamp(p.rim ?? 2, 0, R / 4), rimH = clamp(p.rimHeight ?? 6, 0, H / 2), hole = clamp((p.hole ?? 8) / 2, 0, rb - wall - 1);
  const top = R - rim, rAt = z => lerp(rb, top, z / H), N = 96;
  const loop = [];
  loop.push([hole > 0.1 ? hole : 0, 0]);
  loop.push([rb, 0]);
  if (rim > 0 && rimH > 0) { loop.push([rAt(H - rimH), H - rimH]); loop.push([rAt(H - rimH) + rim, H - rimH]); loop.push([top + rim, H]); }
  else loop.push([top, H]);
  loop.push([top - wall, H]);
  loop.push([rAt(floor) - wall, floor]);
  loop.push([hole > 0.1 ? hole : 0, floor]);
  if (hole > 0.1) return loft(loop.map(([r, z]) => ring(N, z, r, 1, sy)), true);
  return loft([{ point: [0, 0, 0] }, ...loop.slice(1, -1).map(([r, z]) => ring(N, z, r, 1, sy)), { point: [0, 0, floor] }]);
}
export function lampshade(p, d) {
  const [W, D, H] = d, R = W / 2, sy = D / W, rt = R * clamp(p.top ?? 60, 10, 100) / 100;
  const pleats = Math.round(p.pleats ?? 24), depth = clamp(p.depth ?? 2, 0, R / 3), wall = clamp(p.wall ?? 1.2, 0.4, 5), N = Math.max(96, pleats * 8), K = 24;
  const rf = (base, th) => base - depth * tri(pleats * th / TAU);
  const rings = [];
  for (let k = 0; k <= K; k++) { const z = k / K * H, b = lerp(R, rt, k / K); rings.push(ring(N, z, th => rf(b, th), 1, sy)); }
  for (let k = K; k >= 0; k--) { const z = k / K * H, b = lerp(R, rt, k / K) - wall; rings.push(ring(N, z, th => Math.max(rf(b, th), 0.3), 1, sy)); }
  return loft(rings, true);
}
export function counterbore(p) {
  const r = (p.screw ?? 3.4) / 2, R = Math.max((p.head ?? 6.5) / 2, r + 0.2), hd = p.headDepth ?? 3.2, L = Math.max(p.length ?? 15, hd + 0.5);
  return revolve([[r, 0], [r, L - hd], [R, L - hd], [R, L]], 48);
}
export function countersink(p) {
  const r = (p.screw ?? 3.4) / 2, R = Math.max((p.head ?? 7) / 2, r + 0.2), L = p.length ?? 15, cs = R - r; // 90° head
  return revolve([[r, 0], [r, Math.max(0.1, L - cs)], [R, L], [R, L + 0.4]], 48);
}
export function teardrop(p) {
  const n = 40, pts = [], tip = Math.SQRT2 * 0.5;
  for (let i = 0; i <= n; i++) { const a = Math.PI / 4 + (i / n) * (Math.PI * 3 / 2) + Math.PI / 2 * 0; pts.push([Math.cos(a + Math.PI / 2) * 0.5, Math.sin(a + Math.PI / 2) * 0.5]); }
  pts.push([0, tip]);
  void p;
  return extrudeXZ(pts);
}
export function port(p, d) {
  const [W, , H] = d, r = Math.min(W, H) / 2 * clamp(p.round ?? 100, 0, 100) / 100;
  // stadium in the XZ plane, through Y
  const g = roundedBox({ radius: r, smooth: 10 }, [W, H, 1]);
  g.rotateX(Math.PI / 2);
  return g;
}
export function insertPocket(p) {
  const r = (p.diameter ?? 4) / 2, L = p.depth ?? 5.7, c = clamp(p.chamfer ?? 0.5, 0, 2);
  return revolve([[r, 0], [r, L - c], [r + c, L], [r + c, L + 0.4]], 48);
}
export function magnetPocket(p) {
  const r = (p.diameter ?? 6) / 2 + (p.clearance ?? 0.15), t = (p.thickness ?? 3) + (p.clearance ?? 0.15);
  return revolve([[r, 0], [r, t]], 64);
}
/* --- threads (60° V profile) --- */
function threadProfile(f) { // f in 0..1 along one pitch → 0 (root) .. 1 (crest), with flats
  const x = f - Math.floor(f);
  if (x < 0.125) return 0;
  if (x < 0.4375) return (x - 0.125) / 0.3125;
  if (x < 0.5625) return 1;
  if (x < 0.875) return 1 - (x - 0.5625) / 0.3125;
  return 0;
}
export function thread(p) {
  const kind = p.kind ?? 'bolt', dm = p.diameter ?? 8, pitch = clamp(p.pitch ?? 1.25, 0.3, 6), depth = 0.6134 * pitch;
  const N = 48, dz = pitch / 12;
  if (kind === 'nut') {
    const H = p.height ?? 6.5, af = p.flats ?? 13, cl = p.clearance ?? 0.2, R = af / 2 / Math.cos(Math.PI / 6);
    const rMaj = dm / 2 + cl, rMin = rMaj - depth;
    const rIn = (th, z) => rMin + depth * (1 - threadProfile(z / pitch - th / TAU));
    const rings = [ring(N, 0, th => polyRadius(6, R, th, 0)), ring(N, H, th => polyRadius(6, R, th, 0))];
    const steps = Math.ceil(H / dz);
    for (let k = steps; k >= 0; k--) { const z = H * k / steps; rings.push(ring(N, z, th => rIn(th, z))); }
    return loft(rings, true);
  }
  const L = p.length ?? 20, rMaj = dm / 2, rMin = rMaj - depth;
  const head = kind === 'bolt' ? (p.headHeight ?? 5.3) : 0, hs = p.headSize ?? 13;
  const rOut = (th, z) => { const zz = z - head, fade = clamp(Math.min(zz, L - zz) / (pitch * 0.75), 0, 1); return rMin + depth * threadProfile(zz / pitch - th / TAU) * fade; };
  const rings = [{ point: [0, 0, 0] }];
  if (head > 0) {
    const hr = th => p.headShape === 'round' ? hs / 2 : polyRadius(6, hs / 2 / Math.cos(Math.PI / 6), th, 0);
    rings.push(ring(N, 0, hr), ring(N, head, hr));
  }
  const steps = Math.ceil(L / dz);
  for (let k = 0; k <= steps; k++) { const z = head + L * k / steps; rings.push(ring(N, z, th => rOut(th, z))); }
  rings.push({ point: [0, 0, head + L] });
  return loft(rings);
}
export function washer(p) {
  const ri = (p.screw ?? 4.2) / 2, ro = Math.max((p.outer ?? 12) / 2, ri + 1), h = p.height ?? 3, cs = Math.min(ro - ri - 0.6, h * 0.9);
  return revolveLoop([[ri, 0], [ro, 0], [ro, h * 0.35], [ri + cs + 0.4, h], [ri + cs, h], [ri, h - cs]]);
}
export function hirth(p) {
  const n = Math.round(p.teeth ?? 24), ro = (p.outer ?? 30) / 2, ri = clamp((p.inner ?? 10) / 2, 0.5, ro - 1), hb = p.base ?? 5, ht = p.toothHeight ?? 2;
  const N = n * 8, zt = th => hb + ht * tri(n * th / TAU + 0.5);
  const top = (r) => { const out = []; for (let i = 0; i < N; i++) { const th = i / N * TAU; out.push([Math.cos(th) * r, Math.sin(th) * r, zt(th)]); } return out; };
  return loft([ring(N, 0, ri), ring(N, 0, ro), top(ro), top(ri)], true);
}
export function gt2Pulley(p) {
  const n = Math.round(p.teeth ?? 20), pd = n * 2 / Math.PI, ro = pd / 2 - 0.254, bw = p.width ?? 7, ft = p.flange ?? 1, fr = ro + (p.flangeSize ?? 1.5);
  const rb = clamp((p.bore ?? 5) / 2, 0.5, ro - 1.5), hub = p.hub ?? 0, hubR = Math.min(fr, ro + 2);
  const N = n * 12, g = 0.55;
  const rt = th => { const u = n * th / TAU, f = u - Math.floor(u) - 0.5; return Math.abs(f) < g / 2 ? ro - 0.75 * Math.sqrt(1 - (f / (g / 2)) ** 2) : ro; };
  const rings = [ring(N, 0, rb)];
  if (hub > 0) { rings.push(ring(N, 0, hubR), ring(N, hub, hubR)); }
  const z0 = hub;
  rings.push(ring(N, z0, fr), ring(N, z0 + ft, fr), ring(N, z0 + ft, rt), ring(N, z0 + ft + bw, rt), ring(N, z0 + ft + bw, fr), ring(N, z0 + 2 * ft + bw, fr), ring(N, z0 + 2 * ft + bw, rb));
  return loft(rings, true);
}
export function dovetail(p) {
  const nar = clamp((p.narrow ?? 60) / 100, 0.1, 1) / 2;
  return extrudeXZ([[-nar, 0], [nar, 0], [0.5, 1], [-0.5, 1]]);
}
export function snapFit(p) {
  const H = p.height ?? 15, t = p.thickness ?? 1.6, hd = p.hookDepth ?? 1.2, hh = p.hookHeight ?? 3, w = p.width ?? 6;
  return extrudeXZ([[0, 0], [t, 0], [t, H - hh], [t + hd, H - hh * 0.6], [t + hd * 0.25, H], [0, H]], w, 4);
}
/** Ruler body: a thin strip (the scale markings are drawn by the app on top). */
export function rulerBody(p, d) { return new THREE.BoxGeometry(d[0], d[1], d[2]).translate(0, 0, d[2] / 2); }

/* --- parts built from several solids (joined by the app's CSG) --- */
export function screwBossParts(p) {
  const ro = (p.outer ?? 8) / 2, rh = clamp((p.hole ?? 3) / 2, 0.3, ro - 0.6), H = p.height ?? 12, n = Math.round(p.ribs ?? 4), rw = p.ribWidth ?? 1.2, rl = p.ribLength ?? 4;
  const solids = [loft([ring(64, 0, rh), ring(64, 0, ro), ring(64, H, ro), ring(64, H, rh)], true)];
  const ribH = H * 0.75;
  for (let i = 0; i < n; i++) {
    // gusset: bottom edge sits a hair above the bed so its base isn't flush with the boss's (CSG hates coplanar faces)
    const g = extrudeXZ([[ro - 0.4, 0.002], [ro + rl, 0.002], [ro - 0.4, ribH]], rw, 2);
    g.translate(0, rw / 2, 0).rotateZ(i / n * TAU + Math.PI / 4);
    solids.push(g);
  }
  return { bodies: [solids] };
}
/** Print-in-place hinge: two separate bodies (leaf A with odd knuckles, leaf B with even knuckles + pin). */
export function hingeParts(p) {
  const L = p.length ?? 40, lw = p.leaf ?? 15, n = Math.max(3, Math.round(p.knuckles ?? 5) | 1), rp = (p.pin ?? 3) / 2, c = p.clearance ?? 0.4;
  const R = rp + c + Math.max(1.2, (p.thickness ?? 2) * 0.8), ri = rp + c, seg = (L - (n - 1) * c) / n;
  const tl = clamp(p.thickness ?? 2, 0.6, R - ri - 0.3); // leaf thickness (kept clear of the pin bore)
  const along = (g) => { g.rotateY(Math.PI / 2); g.translate(0, 0, R); return g; };
  const tube = (x0, x1) => along(loft([ring(48, x0, ri), ring(48, x0, R), ring(48, x1, R), ring(48, x1, ri)], true));
  const rod = (x0, x1, r) => along(revolve([[r, x0], [r, x1]], 48));
  const comb = (sign, own) => { // leaf plate plus tabs reaching under its own knuckles, one outline
    const y0 = sign * (R + c), y1 = sign * (R + lw), yt = sign * R * 0.6, pts = [[-L / 2, y1], [L / 2, y1], [L / 2, y0]];
    for (let k = n - 1; k >= 0; k--) {
      if (!own(k)) continue;
      const x0 = -L / 2 + k * (seg + c) + 0.3, x1 = x0 + seg - 0.6;
      pts.push([x1, y0], [x1, yt], [x0, yt], [x0, y0]);
    }
    pts.push([-L / 2, y0]);
    if (sign < 0) pts.reverse();
    return new THREE.ExtrudeGeometry(pts2shape(pts), { depth: tl, bevelEnabled: false });
  };
  const odd = k => k % 2 === 1, even = k => k % 2 === 0;
  const A = [comb(-1, odd)], B = [comb(1, even)];
  for (let k = 0; k < n; k++) {
    const x0 = -L / 2 + k * (seg + c), x1 = x0 + seg;
    if (odd(k)) A.push(tube(x0, x1)); else B.push(rod(x0, x1, R));
  }
  // the pin ends inside the two end knuckles (both B), so no faces line up exactly
  B.push(rod(-L / 2 + seg / 2, L / 2 - seg / 2, rp));
  return { bodies: [A, B] };
}