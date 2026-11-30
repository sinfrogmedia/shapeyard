// Make lid for any shape: read the box's footprint and its cavity from the mesh itself, then build a
// lid plate that follows the outline and a lip that drops into the cavity. Works for hearts, stars,
// letters, rotated or mirrored boxes, groups: anything with a top-down outline.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { traceMask, edt, simplify, smoothLoop, densify, midsClosed } from './keychain.js?v=__BUILD__';

/** Look at a box (world-space triangles, as a flat position array): its footprint, and the cavity near the top.
 *  Returns { x0, y0, res, w, h, foot, cav, cavArea, footArea, top } with masks on a grid of `res` mm. */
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
  return { x0, y0, res, w, h, foot, cav, cavArea, footArea, top: z1, cx: (x0 + pad * res + x1) / 2, cy: (y0 + pad * res + y1) / 2 };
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

/** Masks -> THREE.Shapes in mm. Loops winding like the biggest one are outlines, the rest are holes.
 *  `flip` mirrors left-right around `cx` (the lid prints lip-up and is turned over onto the box). */
function shapesOf(mask, A, flip) {
  const loops = traceMask(mask, A.w, A.h).map(l => {
    const p = smoothLoop(densify(simplify(midsClosed(l), 0.7), 6, true), 2);
    return p.map(([x, y]) => { const X = A.x0 + x * A.res, Y = A.y0 + y * A.res; return [flip ? 2 * A.cx - X : X, Y]; });
  }).filter(p => p.length >= 3);
  const area = p => { let s = 0; for (let i = 0; i < p.length; i++) { const [a, b] = p[i], [c, d] = p[(i + 1) % p.length]; s += a * d - c * b; } return s / 2; };
  const withArea = loops.map(p => ({ p, a: area(p) })).filter(l => Math.abs(l.a) > A.res * A.res * 4);
  if (!withArea.length) return [];
  const sign = Math.sign(withArea.reduce((m, l) => (Math.abs(l.a) > Math.abs(m.a) ? l : m)).a);
  const outers = withArea.filter(l => Math.sign(l.a) === sign).sort((a, b) => Math.abs(a.a) - Math.abs(b.a));
  const holes = withArea.filter(l => Math.sign(l.a) !== sign);
  const inPoly = (pt, poly) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) c = !c; } return c; };
  const shapes = outers.map(o => ({ o, s: new THREE.Shape(o.p.map(([x, y]) => new THREE.Vector2(x, y))) }));
  for (const hl of holes) {
    const host = shapes.find(s => Math.abs(s.o.a) > Math.abs(hl.a) && inPoly(hl.p[0], s.o.p));
    if (host) host.s.holes.push(new THREE.Path(hl.p.map(([x, y]) => new THREE.Vector2(x, y))));
  }
  return shapes.map(s => s.s);
}

/** Build the lid. opts: wall, cl (fit clearance), t (plate), lip (depth, 0 = flat), lw (lip wall).
 *  Returns { geometry, usedCavity } or { error } in plain words. The lid is centred like the box, lip up. */
export function buildLid(A, opts) {
  if (A.footArea < 20) return { error: 'That part is too small to make a lid for.' };
  const px = mm => mm / A.res;
  const parts = [];
  const plate = shapesOf(A.foot, A, true);
  if (!plate.length) return { error: 'Couldn’t find the outline of that part.' };
  parts.push(new THREE.ExtrudeGeometry(plate, { depth: opts.t, bevelEnabled: false, curveSegments: 1 }));
  // the lip fits the cavity when there is one, otherwise it sits `wall` in from the outside
  const usedCavity = A.cavArea > A.footArea * 0.05;
  if (opts.lip > 0) {
    // (+1 pixel: tracing and smoothing the outline eat about that much of the clearance)
    const outer = usedCavity ? shrink(A.cav, A.w, A.h, px(opts.cl) + 1) : shrink(A.foot, A.w, A.h, px(opts.wall + opts.cl) + 1);
    const inner = shrink(outer, A.w, A.h, px(opts.lw));
    if (count(outer) < 20) return { error: 'The box is too small for a lip with those walls. Try a thinner wall or a flat lid (lip depth 0).' };
    const ring = new Uint8Array(outer.length); for (let p = 0; p < ring.length; p++) ring[p] = outer[p] && !inner[p] ? 1 : 0;
    const lipShapes = shapesOf(ring, A, true);
    if (lipShapes.length) {
      const g = new THREE.ExtrudeGeometry(lipShapes, { depth: opts.lip, bevelEnabled: false, curveSegments: 1 });
      g.translate(0, 0, opts.t - 0.01); // a hair into the plate so they print as one piece
      parts.push(g);
    }
  }
  const geometry = parts.length > 1 ? mergeGeometries(parts.map(g => g.toNonIndexed())) : parts[0].toNonIndexed();
  geometry.translate(-A.cx, -A.cy, 0);
  return { geometry, usedCavity };
}
