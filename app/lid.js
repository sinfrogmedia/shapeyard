// Make lid for any shape: read the box's footprint and its cavity from the mesh itself, then build a
// lid plate that follows the outline and a lip that drops into the cavity. Works for hearts, stars,
// letters, rotated or mirrored boxes, groups: anything with a top-down outline.
// The lid is built as ONE closed solid (every edge shared by exactly two faces), so it can be grouped
// with holes and other parts later. Two overlapping solids (plate + lip) print fine but break CSG.
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { traceMask, edt, simplify, smoothLoop, densify, midsClosed } from './keychain.js?v=__BUILD__';

/** Look at a box (world-space triangles, as a flat position array): its footprint, and the cavity near the top.
 *  Returns { x0, y0, res, w, h, foot, cav, cavArea, footArea, top, cx, cy } with masks on a grid of `res` mm. */
export function analyzeBox(pos) {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  const span = Math.max(x1 - x0, y1 - y0);
  const res = Math.max(0.08, span / 1400), pad = 4;
  x0 -= pad * res; y0 -= pad * res;
  const w = Math.ceil((x1 - x0) / res) + pad, h = Math.ceil((y1 - y0) / res) + pad, n = w * h;
  const gx = x => (x - x0) / res, gy = y => (y - y0) / res;

  // footprint: every triangle filled in from above (pixel centres inside the triangle)
  const foot = new Uint8Array(n);
  for (let i = 0; i < pos.length; i += 9) {
    const ax = gx(pos[i]), ay = gy(pos[i + 1]), bx = gx(pos[i + 3]), by = gy(pos[i + 4]), cx = gx(pos[i + 6]), cy = gy(pos[i + 7]);
    const d = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(d) < 1e-9) continue; // seen edge-on (a wall): adds nothing from above
    const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx))), maxX = Math.min(w - 1, Math.ceil(Math.max(ax, bx, cx)));
    const minY = Math.max(0, Math.floor(Math.min(ay, by, cy))), maxY = Math.min(h - 1, Math.ceil(Math.max(ay, by, cy)));
    for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
      const px = x + 0.5, py = y + 0.5;
      const w0 = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / d, w1 = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / d;
      if (w0 >= -1e-6 && w1 >= -1e-6 && w0 + w1 <= 1 + 1e-6) foot[x + y * w] = 1;
    }
  }
  fillHoles(foot, w, h); // a tube's open middle still gets covered by the lid

  // cavity: cut across the walls a little below the rim; inside the walls but not wall = cavity
  const height = z1 - z0, zc = z1 - Math.min(2, Math.max(0.3, height * 0.12));
  const segs = [];
  for (let i = 0; i < pos.length; i += 9) {
    const p = [0, 3, 6].map(k => [pos[i + k], pos[i + k + 1], pos[i + k + 2]]), pts = [];
    for (let k = 0; k < 3; k++) {
      const a = p[k], b = p[(k + 1) % 3];
      if ((a[2] - zc) * (b[2] - zc) < 0) { const t = (zc - a[2]) / (b[2] - a[2]); pts.push([gx(a[0] + (b[0] - a[0]) * t), gy(a[1] + (b[1] - a[1]) * t)]); }
    }
    if (pts.length === 2) segs.push(pts);
  }
  const wall = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    const py = y + 0.5, xs = [];
    for (const [[ax, ay], [bx, by]] of segs) if ((ay - py) * (by - py) < 0) xs.push(ax + (bx - ax) * (py - ay) / (by - ay));
    if (xs.length % 2) continue; // an unclosed cut: skip the row rather than guess
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) for (let x = Math.max(0, Math.ceil(xs[k] - 0.5)); x <= Math.min(w - 1, Math.floor(xs[k + 1] - 0.5)); x++) wall[x + y * w] = 1;
  }
  const outsideWall = reach(wall, w, h), cav = new Uint8Array(n);
  let cavArea = 0, footArea = 0;
  for (let p = 0; p < n; p++) { if (!wall[p] && !outsideWall[p]) { cav[p] = 1; cavArea++; } if (foot[p]) footArea++; }
  // how deep the opening is: the highest upward-facing floor inside it, below the rim
  let floor = -Infinity;
  if (cavArea) for (let i = 0; i < pos.length; i += 9) {
    const ux = pos[i + 3] - pos[i], uy = pos[i + 4] - pos[i + 1], uz = pos[i + 5] - pos[i + 2], vx = pos[i + 6] - pos[i], vy = pos[i + 7] - pos[i + 1], vz = pos[i + 8] - pos[i + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, len = Math.hypot(nx, ny, nz);
    if (!len || nz / len < 0.5) continue;
    const zc = (pos[i + 2] + pos[i + 5] + pos[i + 8]) / 3;
    if (zc >= z1 - 0.01 || zc <= floor) continue;
    const qx = Math.floor(gx((pos[i] + pos[i + 3] + pos[i + 6]) / 3)), qy = Math.floor(gy((pos[i + 1] + pos[i + 4] + pos[i + 7]) / 3));
    if (qx >= 0 && qy >= 0 && qx < w && qy < h && cav[qx + qy * w]) floor = zc;
  }
  const cavDepth = cavArea ? z1 - (floor > -Infinity ? floor : z0) : 0;
  return { x0, y0, res, w, h, foot, cav, cavArea, footArea, cavDepth, top: z1, cx: (x0 + pad * res + x1) / 2, cy: (y0 + pad * res + y1) / 2 };
}

/** Pixels reachable from the edge of the grid without crossing `block`. */
function reach(block, w, h) {
  const out = new Uint8Array(w * h), st = [];
  const push = p => { if (!out[p] && !block[p]) { out[p] = 1; st.push(p); } };
  for (let x = 0; x < w; x++) { push(x); push(x + (h - 1) * w); }
  for (let y = 0; y < h; y++) { push(y * w); push(w - 1 + y * w); }
  while (st.length) {
    const p = st.pop(), x = p % w;
    if (x > 0) push(p - 1); if (x < w - 1) push(p + 1); if (p >= w) push(p - w); if (p < w * (h - 1)) push(p + w);
  }
  return out;
}
function fillHoles(m, w, h) { const out = reach(m, w, h); for (let p = 0; p < w * h; p++) if (!out[p]) m[p] = 1; }
/** Pixels of `m` at least `d` grid units inside it (an exact inward offset). */
function shrink(m, w, h, d) {
  if (d <= 0) return m.slice();
  const outside = new Uint8Array(w * h); for (let p = 0; p < w * h; p++) outside[p] = m[p] ? 0 : 1;
  const dist = edt(outside, w, h), r = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) if (m[p] && dist[p] > d) r[p] = 1;
  return r;
}
const count = m => { let c = 0; for (let p = 0; p < m.length; p++) c += m[p]; return c; };
const signedArea = p => { let s = 0; for (let i = 0; i < p.length; i++) { const [a, b] = p[i], [c, d] = p[(i + 1) % p.length]; s += a * d - c * b; } return s / 2; };
const inPoly = (pt, poly) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) c = !c; } return c; };

/** A mask's regions in mm: [{ outer: [[x,y]...] (counter-clockwise), holes: [[[x,y]...] (clockwise)] }].
 *  `flip` mirrors left-right around `cx` (the lid prints lip-up and is turned over onto the box). */
function regionsOf(mask, A, flip) {
  const loops = traceMask(mask, A.w, A.h).map(l => {
    const p = smoothLoop(densify(simplify(midsClosed(l), 0.7), 6, true), 2);
    const q = p.map(([x, y]) => { const X = A.x0 + x * A.res, Y = A.y0 + y * A.res; return [flip ? 2 * A.cx - X : X, Y]; });
    // drop points sitting on (almost) the same spot: they make zero-area faces
    const out = [];
    for (const pt of q) { const l = out[out.length - 1]; if (!l || Math.hypot(pt[0] - l[0], pt[1] - l[1]) > A.res * 0.05) out.push(pt); }
    while (out.length > 3 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= A.res * 0.05) out.pop();
    return dropCollinear(out);
  }).filter(p => p.length >= 3).map(p => ({ p, a: signedArea(p) })).filter(l => Math.abs(l.a) > A.res * A.res * 4);
  if (!loops.length) return [];
  const sign = Math.sign(loops.reduce((m, l) => (Math.abs(l.a) > Math.abs(m.a) ? l : m)).a);
  const ccw = p => (signedArea(p) < 0 ? p.slice().reverse() : p), cw = p => (signedArea(p) > 0 ? p.slice().reverse() : p);
  const regions = loops.filter(l => Math.sign(l.a) === sign).sort((a, b) => Math.abs(a.a) - Math.abs(b.a)).map(l => ({ outer: ccw(l.p), holes: [], a: Math.abs(l.a) }));
  for (const hl of loops.filter(l => Math.sign(l.a) !== sign)) {
    const host = regions.find(r => r.a > Math.abs(hl.a) && inPoly(hl.p[0], r.outer));
    if (host) host.holes.push(cw(hl.p));
  }
  return regions;
}

/** Remove points lying exactly on the line between their neighbours: the triangulation skips them, which
 *  would leave a crack where a flat face meets a wall that still uses them. */
function dropCollinear(p) {
  let cur = p, changed = true;
  while (changed && cur.length > 3) {
    changed = false;
    const out = [];
    for (let i = 0; i < cur.length; i++) {
      const a = out.length ? out[out.length - 1] : cur[(i - 1 + cur.length) % cur.length], b = cur[i], c = cur[(i + 1) % cur.length];
      const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      if (Math.abs(cross) < 1e-12) { changed = true; continue; }
      out.push(b);
    }
    cur = out;
  }
  return cur;
}

/* ---------- one closed solid out of flat faces and walls ---------- */
function solidBuilder() {
  const pos = [];
  const tri = (a, b, c) => pos.push(...a, ...b, ...c);
  return {
    pos,
    // a flat face at height z: an outline (counter-clockwise) with holes; up = faces +z, else -z
    cap(outer, holes, z, up) {
      const v2 = p => p.map(([x, y]) => new THREE.Vector2(x, y));
      const faces = THREE.ShapeUtils.triangulateShape(v2(outer), holes.map(v2));
      const all = [...outer, ...holes.flat()];
      for (const [i, j, k] of faces) {
        const a = [...all[i], z], b = [...all[j], z], c = [...all[k], z];
        // make it face the right way whatever order the triangulation returned
        const nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        if ((nz > 0) === up) tri(a, b, c); else tri(a, c, b);
      }
    },
    // the walls around a loop from z0 to z1; outlines are counter-clockwise and holes clockwise, so
    // the walls always face away from the solid
    walls(loop, z0, z1) {
      for (let i = 0; i < loop.length; i++) {
        const [ax, ay] = loop[i], [bx, by] = loop[(i + 1) % loop.length];
        tri([ax, ay, z0], [bx, by, z0], [bx, by, z1]);
        tri([ax, ay, z0], [bx, by, z1], [ax, ay, z1]);
      }
    },
  };
}

/** A lip depth that fits an opening this deep: 4 mm, or less with room to spare (0 = flat lid). */
export const lipFor = depth => Math.max(0, Math.min(4, Math.floor((depth - 0.5) * 2) / 2));

/** Build the lid. opts: wall, cl (fit clearance), t (plate), lip (depth, 0 = flat), lw (lip wall).
 *  Returns { geometry, usedCavity } or { error } in plain words. The lid is centred like the box, lip up. */
export function buildLid(A, opts) {
  if (A.footArea < 20) return { error: 'That part is too small to make a lid for.' };
  const px = mm => mm / A.res, t = opts.t, top = t + opts.lip;
  const plate = regionsOf(A.foot, A, true);
  if (!plate.length) return { error: 'Couldn’t find the outline of that part.' };
  // the lip fits the cavity when there is one, otherwise it sits `wall` in from the outside
  const usedCavity = A.cavArea > A.footArea * 0.05;
  if (usedCavity && opts.lip > A.cavDepth - 0.2)
    return { error: `The lip is deeper than the box’s opening (${(Math.round(A.cavDepth * 10) / 10)} mm deep), so the lid couldn’t close. Use a lip of ${lipFor(A.cavDepth)} mm or less.` };
  let lip = [];
  if (opts.lip > 0) {
    // (+1 pixel: tracing and smoothing the outline eat about that much of the clearance)
    const outer = usedCavity ? shrink(A.cav, A.w, A.h, px(opts.cl) + 1) : shrink(A.foot, A.w, A.h, px(opts.wall + opts.cl) + 1);
    if (count(outer) < 20) return { error: 'The box is too small for a lip with those walls. Try a thinner wall or a flat lid (lip depth 0).' };
    const inner = shrink(outer, A.w, A.h, px(opts.lw));
    const ring = new Uint8Array(outer.length); for (let p = 0; p < ring.length; p++) ring[p] = outer[p] && !inner[p] ? 1 : 0;
    // keep a little gap between the lip and the plate's edge, so their outlines never touch
    lip = regionsOf(ring, A, true).filter(r => plate.some(pl => inPoly(r.outer[0], pl.outer)));
  }

  const S = solidBuilder();
  for (const pl of plate) {
    // the plate: bottom face, its edge walls, and its top face around the lip(s)
    S.cap(pl.outer, pl.holes, 0, false);
    S.walls(pl.outer, 0, t); for (const hl of pl.holes) S.walls(hl, 0, t);
    const mine = lip.filter(r => inPoly(r.outer[0], pl.outer));
    S.cap(pl.outer, [...pl.holes, ...mine.map(r => r.outer.slice().reverse())], t, true);
    // inside each lip ring the plate's top shows again
    for (const r of mine) for (const hl of r.holes) S.cap(hl.slice().reverse(), [], t, true);
  }
  for (const r of lip) {
    // the lip: outer and inner walls, and its top
    S.walls(r.outer, t, top); for (const hl of r.holes) S.walls(hl, t, top);
    S.cap(r.outer, r.holes, top, true);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(S.pos, 3));
  g.translate(-A.cx, -A.cy, 0);
  const welded = mergeVertices(g, 1e-5); // shared corners: a proper closed surface
  return { geometry: welded.toNonIndexed(), usedCavity };
}
