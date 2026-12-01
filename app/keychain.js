// Image to print: turn a picture into a few flat colours, trace them into clean outlines,
// and build a print from it (a base plate that follows the outline, each colour raised on top as its
// own part, and optionally a stroke, a keyring hole and a magnet pocket). Everything runs in the
// browser; the image never leaves it.
// Written from scratch for Shapeyard: k-means colours, flood-fill background, pixel-edge tracing,
// Douglas–Peucker simplifying and Chaikin smoothing.
import * as THREE from 'three';

/* ---------- 1. image -> pixels ---------- */
/** Draw the image at a working size (long side `side` px) and return its pixels. */
export function readImage(img, side = 1000) {
  const s = side / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height);
  const w = Math.max(8, Math.round((img.naturalWidth || img.width) * s)), h = Math.max(8, Math.round((img.naturalHeight || img.height) * s));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, w, h);
  return g.getImageData(0, 0, w, h);
}

const dist2 = (d, i, r, g, b) => { const dr = d[i] - r, dg = d[i + 1] - g, db = d[i + 2] - b; return dr * dr + dg * dg + db * db; };

/** Background pixels: see-through ones, plus (optionally) the colour around the edges, flood-filled inwards. */
function backgroundMask(img, removeBg, tolerance) {
  const { data: d, width: w, height: h } = img, n = w * h, bg = new Uint8Array(n);
  for (let p = 0; p < n; p++) if (d[p * 4 + 3] < 128) bg[p] = 1;
  bg.ref = null; // the removed background colour, if any (used to spot edge-blend colours)
  if (!removeBg) return bg;
  // typical edge colour: the median of the border pixels' channels
  const border = [];
  for (let x = 0; x < w; x++) border.push(x, x + (h - 1) * w);
  for (let y = 0; y < h; y++) border.push(y * w, w - 1 + y * w);
  const solid = border.filter(p => !bg[p]);
  if (!solid.length) return bg;
  const med = k => { const a = solid.map(p => d[p * 4 + k]).sort((x, y) => x - y); return a[a.length >> 1]; };
  const R = med(0), G = med(1), B = med(2), tol2 = tolerance * tolerance;
  bg.ref = [R, G, B];
  const q = new Int32Array(n); let qh = 0, qt = 0;
  for (const p of solid) if (!bg[p] && dist2(d, p * 4, R, G, B) <= tol2) { bg[p] = 1; q[qt++] = p; }
  while (qh < qt) {
    const p = q[qh++], x = p % w, y = (p / w) | 0;
    for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const np = nx + ny * w;
      if (!bg[np] && dist2(d, np * 4, R, G, B) <= tol2) { bg[np] = 1; q[qt++] = np; }
    }
  }
  return bg;
}

/** k-means on the non-background pixels: a small palette and a label per pixel (-1 = background). */
function quantize(img, bg, k) {
  const { data: d, width: w, height: h } = img, n = w * h;
  const fg = []; for (let p = 0; p < n; p++) if (!bg[p]) fg.push(p);
  const labels = new Int16Array(n).fill(-1);
  if (!fg.length) return { labels, palette: [] };
  // sample for speed, seeded so the result is the same every time
  let seed = 12345; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const sample = fg.length > 24000 ? Array.from({ length: 24000 }, () => fg[(rnd() * fg.length) | 0]) : fg;
  const want = Math.max(1, k);
  // look for extra colours: edge blends use up slots and are folded away below, and a real colour
  // (a darker red next to a brighter red) shouldn't lose its slot to them
  k = Math.max(1, Math.min(want * 2 + 2, 16, sample.length));
  // k-means++ start
  const cent = [];
  const first = sample[(rnd() * sample.length) | 0] * 4; cent.push([d[first], d[first + 1], d[first + 2]]);
  const best = new Float64Array(sample.length).fill(Infinity);
  while (cent.length < k) {
    const c = cent[cent.length - 1]; let sum = 0;
    for (let i = 0; i < sample.length; i++) { const v = dist2(d, sample[i] * 4, c[0], c[1], c[2]); if (v < best[i]) best[i] = v; sum += best[i]; }
    if (sum === 0) break;
    let r = rnd() * sum, pick = 0;
    for (let i = 0; i < sample.length; i++) { r -= best[i]; if (r <= 0) { pick = i; break; } }
    const o = sample[pick] * 4; cent.push([d[o], d[o + 1], d[o + 2]]);
  }
  const assign = o => { let bi = 0, bv = Infinity; for (let c = 0; c < cent.length; c++) { const v = dist2(d, o, cent[c][0], cent[c][1], cent[c][2]); if (v < bv) { bv = v; bi = c; } } return bi; };
  for (let it = 0; it < 14; it++) {
    const acc = cent.map(() => [0, 0, 0, 0]);
    for (const p of sample) { const o = p * 4, c = assign(o), a = acc[c]; a[0] += d[o]; a[1] += d[o + 1]; a[2] += d[o + 2]; a[3]++; }
    let moved = 0;
    acc.forEach((a, c) => { if (!a[3]) return; const nc = [a[0] / a[3], a[1] / a[3], a[2] / a[3]]; moved += Math.abs(nc[0] - cent[c][0]) + Math.abs(nc[1] - cent[c][1]) + Math.abs(nc[2] - cent[c][2]); cent[c] = nc; });
    if (moved < 1) break;
  }
  // "up to k colours": fold away colours that barely appear (soft edge pixels) or nearly match another one
  for (;;) {
    const counts = new Array(cent.length).fill(0);
    for (const p of sample) counts[assign(p * 4)]++;
    let drop = -1;
    for (let c = 0; c < cent.length && drop < 0; c++) if (counts[c] < sample.length * 0.004) drop = c;
    for (let a = 0; a < cent.length && drop < 0; a++) for (let b = a + 1; b < cent.length && drop < 0; b++) {
      const dd = (cent[a][0] - cent[b][0]) ** 2 + (cent[a][1] - cent[b][1]) ** 2 + (cent[a][2] - cent[b][2]) ** 2;
      if (dd < 30 * 30) drop = counts[a] < counts[b] ? a : b;
    }
    // a small colour sitting between two others is the blend along their shared edge (e.g. dark red
    // between red and black): fold it in. Real colours (a yellow star, a white dot) don't sit in between.
    const ends = bg.ref ? [...cent, bg.ref] : cent; // the removed background counts as an end too
    // ...but only if it really is a thin band: a colour with solid areas (a dark red sock next to a bright
    // red bow) is a real colour even when it sits between two others
    let solid = null;
    for (let m = 0; m < cent.length && drop < 0; m++) {
      if (counts[m] > sample.length * 0.1) continue;
      if (!solid) {
        const lab = new Int16Array(n).fill(-1); for (const p of fg) lab[p] = assign(p * 4);
        const tot = new Array(cent.length).fill(0), core = new Array(cent.length).fill(0);
        const R = Math.max(2, Math.round(Math.max(w, h) / 400));
        for (let y = R; y < h - R; y++) for (let x = R; x < w - R; x++) {
          const p = x + y * w, l = lab[p]; if (l < 0) continue; tot[l]++;
          let all = true;
          for (let dy = -R; dy <= R && all; dy++) for (let dx = -R; dx <= R; dx++) if (lab[p + dx + dy * w] !== l) { all = false; break; }
          if (all) core[l]++;
        }
        solid = tot.map((t, i) => (t ? core[i] / t : 0));
      }
      if (solid[m] > 0.25) continue;
      for (let a = 0; a < ends.length && drop < 0; a++) for (let b = a + 1; b < ends.length && drop < 0; b++) {
        if (a === m || b === m) continue;
        const A = ends[a], B = ends[b], M = cent[m], ab = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], L = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
        if (L < 60 * 60) continue;
        const t = ((M[0] - A[0]) * ab[0] + (M[1] - A[1]) * ab[1] + (M[2] - A[2]) * ab[2]) / L;
        if (t < 0.12 || t > 0.88) continue;
        // a real colour that's just close to one end (a white dot on a white background) isn't a blend
        // (an edge band has no solid middle at all, so a colour with even a little is kept)
        if (solid[m] > 0.05 && (Math.hypot(M[0] - A[0], M[1] - A[1], M[2] - A[2]) < 40 || Math.hypot(M[0] - B[0], M[1] - B[1], M[2] - B[2]) < 40)) continue;
        const off = Math.hypot(M[0] - A[0] - t * ab[0], M[1] - A[1] - t * ab[1], M[2] - A[2] - t * ab[2]);
        if (off < 28) drop = m;
      }
    }
    if (drop < 0 || cent.length <= 1) break;
    cent.splice(drop, 1);
  }
  // still more than asked for: merge the two closest colours until it fits
  if (cent.length > want) {
    const counts = new Array(cent.length).fill(0);
    for (const p of sample) counts[assign(p * 4)]++;
    while (cent.length > want) {
      let ba = 0, bb = 1, bd = Infinity;
      for (let a = 0; a < cent.length; a++) for (let b = a + 1; b < cent.length; b++) {
        const dd = (cent[a][0] - cent[b][0]) ** 2 + (cent[a][1] - cent[b][1]) ** 2 + (cent[a][2] - cent[b][2]) ** 2;
        if (dd < bd) { bd = dd; ba = a; bb = b; }
      }
      const ca = counts[ba], cb = counts[bb], t = ca + cb || 1;
      cent[ba] = cent[ba].map((v, i) => (v * ca + cent[bb][i] * cb) / t); counts[ba] = ca + cb;
      cent.splice(bb, 1); counts.splice(bb, 1);
    }
  }
  for (const p of fg) labels[p] = assign(p * 4);
  return { labels, palette: cent.map(c => c.map(v => Math.round(v))) };
}

/** Edge pixels that are a blend of the two colours on either side (grey between black and white) can sit
 *  closest to some third colour (red) and leave a hairline of it along the edge. Give each such pixel to
 *  whichever of the two neighbouring colours it's nearer instead. `bgRef` is the removed background colour. */
function fixBlends(img, labels, palette, bgRef, w, h) {
  const d = img.data, end = l => (l < 0 ? bgRef : palette[l]);
  for (let pass = 0; pass < 2; pass++) {
    const src = labels.slice();
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const p = x + y * w, L = src[p];
      if (L < 0) continue;
      const near = new Set();
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const q = src[p + dx + dy * w]; if (q !== L && (q >= 0 || bgRef)) near.add(q); }
      if (near.size < 2) continue;
      const o = p * 4, c = [d[o], d[o + 1], d[o + 2]], own = palette[L];
      const ownD = Math.hypot(c[0] - own[0], c[1] - own[1], c[2] - own[2]);
      let best = null;
      const ns = [...near];
      for (let i = 0; i < ns.length; i++) for (let j = i + 1; j < ns.length; j++) {
        const A = end(ns[i]), B = end(ns[j]); if (!A || !B) continue;
        const ab = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], LL = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2; if (LL < 40 * 40) continue;
        const t = ((c[0] - A[0]) * ab[0] + (c[1] - A[1]) * ab[1] + (c[2] - A[2]) * ab[2]) / LL;
        if (t < 0 || t > 1) continue;
        const off = Math.hypot(c[0] - A[0] - t * ab[0], c[1] - A[1] - t * ab[1], c[2] - A[2] - t * ab[2]);
        if (off < 40 && off < ownD && (!best || off < best.off)) best = { off, to: t < 0.5 ? ns[i] : ns[j] };
      }
      if (best) labels[p] = best.to;
    }
  }
}
/** Fold tiny specks (fewer than minPx pixels) into whatever surrounds them, then one majority smoothing pass. */
function cleanup(labels, w, h, minPx, smooth) {
  const n = w * h;
  if (minPx > 0) {
    for (let pass = 0; pass < 2; pass++) {
      const seen = new Uint8Array(n), stack = new Int32Array(n);
      for (let s = 0; s < n; s++) {
        if (seen[s]) continue;
        const lab = labels[s]; let top = 0, size = 0; stack[top++] = s; seen[s] = 1;
        const comp = [], around = new Map();
        while (top) {
          const p = stack[--top]; comp.push(p); size++;
          const x = p % w, y = (p / w) | 0;
          for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            const np = nx + ny * w;
            if (labels[np] === lab) { if (!seen[np]) { seen[np] = 1; stack[top++] = np; } }
            else around.set(labels[np], (around.get(labels[np]) || 0) + 1);
          }
        }
        if (size < minPx && around.size) {
          let to = lab, most = -1; for (const [l, c] of around) if (c > most) { most = c; to = l; }
          for (const p of comp) labels[p] = to;
        }
      }
    }
  }
  if (smooth) {
    const src = labels.slice();
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const counts = new Map();
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const l = src[x + dx + (y + dy) * w]; counts.set(l, (counts.get(l) || 0) + 1); }
      let best = src[x + y * w], bc = 0; for (const [l, c] of counts) if (c > bc) { bc = c; best = l; }
      if (bc >= 5) labels[x + y * w] = best;
    }
  }
}

/* ---------- 2. tracing ---------- */
/** Outlines of a yes/no mask, along pixel edges (inside always on the right, in image coordinates).
 *  Loops come back in pixel-corner coordinates; once y is flipped, outer edges are clockwise and holes counter-clockwise. */
export function traceMask(mask, w, h) {
  const W = w + 1, out = new Map(); // vertex -> edges starting there
  const add = (x0, y0, x1, y1) => { const k = x0 + y0 * W; const e = { x0, y0, x1, y1, used: false }; (out.get(k) || out.set(k, []).get(k)).push(e); };
  const at = (x, y) => x >= 0 && y >= 0 && x < w && y < h && mask[x + y * w];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!mask[x + y * w]) continue;
    if (!at(x, y - 1)) add(x, y, x + 1, y);
    if (!at(x + 1, y)) add(x + 1, y, x + 1, y + 1);
    if (!at(x, y + 1)) add(x + 1, y + 1, x, y + 1);
    if (!at(x - 1, y)) add(x, y + 1, x, y);
  }
  const loops = [];
  for (const list of out.values()) for (const start of list) {
    if (start.used) continue;
    const pts = []; let e = start;
    while (e && !e.used) {
      e.used = true; pts.push([e.x0, e.y0]);
      const cand = (out.get(e.x1 + e.y1 * W) || []).filter(c => !c.used);
      if (cand.length <= 1) { e = cand[0]; continue; }
      // a corner where two regions touch diagonally: always turn the same way so outlines never cross
      const dx = e.x1 - e.x0, dy = e.y1 - e.y0;
      e = cand.find(c => (c.x1 - c.x0) === -dy && (c.y1 - c.y0) === dx) || cand[0];
    }
    if (pts.length >= 4) loops.push(pts);
  }
  return loops;
}
/** Drop points on straight runs, then Douglas–Peucker to `eps` pixels. */
function simplify(pts, eps) {
  const p = pts.filter((q, i) => {
    const a = pts[(i - 1 + pts.length) % pts.length], b = pts[(i + 1) % pts.length];
    return (q[0] - a[0]) * (b[1] - q[1]) !== (q[1] - a[1]) * (b[0] - q[0]);
  });
  if (p.length < 4 || eps <= 0) return p;
  const keep = new Uint8Array(p.length);
  const dp = (i, j) => {
    let max = 0, idx = -1; const [ax, ay] = p[i], [bx, by] = p[j % p.length], len = Math.hypot(bx - ax, by - ay) || 1;
    for (let k = i + 1; k < j; k++) { const d = Math.abs((bx - ax) * (ay - p[k][1]) - (ax - p[k][0]) * (by - ay)) / len; if (d > max) { max = d; idx = k; } }
    if (max > eps && idx > 0) { keep[idx] = 1; dp(i, idx); dp(idx, j); }
  };
  // split the loop at its two farthest-apart points
  let far = 0, fd = 0; for (let k = 1; k < p.length; k++) { const d = (p[k][0] - p[0][0]) ** 2 + (p[k][1] - p[0][1]) ** 2; if (d > fd) { fd = d; far = k; } }
  keep[0] = keep[far] = 1; dp(0, far); dp(far, p.length);
  const r = p.filter((_, i) => keep[i]);
  return r.length >= 3 ? r : p;
}
/** Split segments longer than `max` so corner rounding stays small: Chaikin cuts a quarter of each edge,
 *  so after simplifying, a corner between two long edges would be cut off by many pixels. */
function densify(p, max, closed) {
  if (!(max > 0) || p.length < 2) return p;
  const q = [], n = closed ? p.length : p.length - 1;
  for (let i = 0; i < n; i++) {
    const a = p[i], b = p[(i + 1) % p.length], parts = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / max);
    q.push(a);
    for (let s = 1; s < parts; s++) q.push([a[0] + (b[0] - a[0]) * s / parts, a[1] + (b[1] - a[1]) * s / parts]);
  }
  if (!closed) q.push(p[p.length - 1]);
  return q;
}
/** Chaikin corner cutting: rounds the pixel corners. */
function smoothLoop(p, iters) {
  for (let it = 0; it < iters; it++) {
    const q = [];
    for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; q.push([a[0] * .75 + b[0] * .25, a[1] * .75 + b[1] * .25], [a[0] * .25 + b[0] * .75, a[1] * .25 + b[1] * .75]); }
    p = q;
  }
  return p;
}
const area = p => { let a = 0; for (let i = 0; i < p.length; i++) { const [x0, y0] = p[i], [x1, y1] = p[(i + 1) % p.length]; a += x0 * y1 - x1 * y0; } return a / 2; };
function inside(pt, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}
/** Loops (pixel corners) -> THREE.Shapes in mm, y up, with holes matched to their outlines. */
function loopsToShapes(loops, toMM, opts) {
  const seg = opts.seg || Math.max(3, opts.simplify * 4);
  return polysToShapes(loops.map(l => smoothLoop(densify(simplify(midsClosed(l), opts.simplify), opts.smooth ? seg : 0, true), opts.smooth ? 2 : 0).map(toMM)), opts.minArea, opts.mirrored);
}
/** Polygons in mm -> THREE.Shapes. `mirrored` (x flipped for face-down) swaps which way outer edges run. */
function polysToShapes(polys, minArea, mirrored = false) {
  polys = polys.filter(p => p.length >= 3);
  const outers = [], holes = [];
  // after flipping y, outer edges run clockwise (negative area) and holes counter-clockwise (the other way round when mirrored)
  for (const p of polys) { const a = area(p) * (mirrored ? -1 : 1); if (Math.abs(a) < minArea) continue; (a < 0 ? outers : holes).push({ p, a: Math.abs(a) }); }
  outers.sort((x, y) => x.a - y.a);
  const shapes = outers.map(o => ({ o, holes: [] }));
  for (const h of holes) {
    const host = shapes.find(s => s.o.a > h.a && inside(h.p[0], s.o.p));
    if (host) host.holes.push(h.p);
  }
  return shapes.map(({ o, holes: hs }) => {
    const s = new THREE.Shape(o.p.map(([x, y]) => new THREE.Vector2(x, y)));
    for (const h of hs) s.holes.push(new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x, y))));
    return s;
  });
}

/* ---------- shared borders: neighbouring colours use exactly the same edge ---------- */
const OUT = -32768, BASE = 1000;
/** The pixel staircase's edge midpoints: they follow the real edge far better than the corners do. */
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
function midsClosed(p) { const q = []; for (let i = 0; i < p.length; i++) q.push(mid(p[i], p[(i + 1) % p.length])); return q; }
function midsOpen(p) { if (p.length < 3) return p.slice(); const q = [p[0]]; for (let i = 0; i < p.length - 1; i++) q.push(mid(p[i], p[i + 1])); q.push(p[p.length - 1]); return q; }
/** Douglas–Peucker on an open line, ends kept. */
function simplifyOpen(pts, eps) {
  if (pts.length <= 2) return pts.slice();
  const p = pts.filter((q, i) => {
    if (i === 0 || i === pts.length - 1) return true;
    const a = pts[i - 1], b = pts[i + 1];
    return (q[0] - a[0]) * (b[1] - q[1]) !== (q[1] - a[1]) * (b[0] - q[0]);
  });
  if (p.length <= 2 || eps <= 0) return p;
  const keep = new Uint8Array(p.length); keep[0] = keep[p.length - 1] = 1;
  const dp = (i, j) => {
    let max = 0, idx = -1; const [ax, ay] = p[i], [bx, by] = p[j], len = Math.hypot(bx - ax, by - ay);
    for (let k = i + 1; k < j; k++) {
      const d = len < 1e-9 ? Math.hypot(p[k][0] - ax, p[k][1] - ay) : Math.abs((bx - ax) * (ay - p[k][1]) - (ax - p[k][0]) * (by - ay)) / len;
      if (d > max) { max = d; idx = k; }
    }
    if (max > eps && idx > 0) { keep[idx] = 1; dp(i, idx); dp(idx, j); }
  };
  dp(0, p.length - 1);
  return p.filter((_, i) => keep[i]);
}
/** Chaikin on an open line, ends kept. */
function chaikinOpen(p, iters) {
  for (let it = 0; it < iters && p.length > 2; it++) {
    const q = [p[0]];
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[i], b = p[i + 1];
      if (i > 0) q.push([a[0] * .75 + b[0] * .25, a[1] * .75 + b[1] * .25]);
      if (i < p.length - 2) q.push([a[0] * .25 + b[0] * .75, a[1] * .25 + b[1] * .75]);
    }
    q.push(p[p.length - 1]); p = q;
  }
  return p;
}
/** Trace regions of one label map so every border between two of them is simplified and smoothed once
 *  and used by both sides: no hairline gaps or overlaps between colours. `regions` is a list of
 *  [key, test(label) -> bool]. Returns Map(key -> loops in grid pixels). */
function traceShared(map, w, h, regions, opts) {
  const W = w + 1, at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h) ? OUT : map[x + y * w];
  const jc = new Map();
  const isJ = (x, y) => {
    const k = x + y * W; let v = jc.get(k);
    if (v === undefined) {
      const a = at(x - 1, y - 1), b = at(x, y - 1), c = at(x - 1, y), d = at(x, y), s = new Set([a, b, c, d]);
      v = s.size >= 3 || (s.size === 2 && a === d && b === c); // three colours meet, or a diagonal touch
      jc.set(k, v);
    }
    return v;
  };
  const vk = q => q[0] + q[1] * W, cache = new Map();
  // longest straight piece before rounding: keeps the rounding of corners to a couple of pixels
  const seg = opts.seg || Math.max(3, opts.simplify * 4);
  const closed = loop => {
    // canonical start (smallest corner) and direction, so the neighbour going the other way gets the same line
    let m = 0; for (let i = 1; i < loop.length; i++) if (vk(loop[i]) < vk(loop[m])) m = i;
    let c = loop.slice(m).concat(loop.slice(0, m));
    const rev = vk(c[1]) > vk(c[c.length - 1]);
    if (rev) c = [c[0], ...c.slice(1).reverse()];
    const key = `C${vk(c[0])}|${c.length}|${vk(c[c.length >> 1])}`;
    let pr = cache.get(key); if (!pr) { pr = smoothLoop(densify(simplify(midsClosed(c), opts.simplify), opts.smooth ? seg : 0, true), opts.smooth ? 2 : 0); cache.set(key, pr); }
    return rev ? pr.slice().reverse() : pr;
  };
  const out = new Map();
  for (const [key, test] of regions) {
    const mask = new Uint8Array(w * h); let any = false;
    for (let i = 0; i < w * h; i++) if (test(map[i])) { mask[i] = 1; any = true; }
    if (!any) continue;
    const loops = [];
    for (const loop of traceMask(mask, w, h)) {
      const n = loop.length, js = [];
      for (let i = 0; i < n; i++) if (isJ(loop[i][0], loop[i][1])) js.push(i);
      if (!js.length) { loops.push(closed(loop)); continue; }
      const pts = [];
      for (let s = 0; s < js.length; s++) {
        const i0 = js[s], i1 = js[(s + 1) % js.length], seg = [];
        // (with a single junction this walks the whole loop and ends back on it, already closed)
        for (let i = i0; ; i = (i + 1) % n) { seg.push(loop[i]); if (i === i1 && seg.length > 1) break; }
        const a = vk(seg[0]), b = vk(seg[seg.length - 1]);
        const rev = a > b || (a === b && seg.length > 2 && vk(seg[1]) > vk(seg[seg.length - 2]));
        const canon = rev ? seg.slice().reverse() : seg;
        const ck = `${vk(canon[0])}|${vk(canon[canon.length - 1])}|${vk(canon[canon.length >> 1])}|${canon.length}`;
        let pr = cache.get(ck);
        if (!pr) { pr = simplifyOpen(midsOpen(canon), opts.simplify); if (opts.smooth) pr = chaikinOpen(densify(pr, seg, false), 2); cache.set(ck, pr); }
        const piece = rev ? pr.slice().reverse() : pr;
        for (let i = 0; i < piece.length - 1; i++) pts.push(piece[i]);
      }
      if (pts.length >= 3) loops.push(pts);
    }
    out.set(key, loops);
  }
  return out;
}

/* ---------- thin lines: make them wide enough to print ---------- */
/** Exact Euclidean distance transform (Felzenszwalb–Huttenlocher): distance from every pixel to the
 *  nearest pixel where feature[p] is set. Gives round growth instead of octagon-shaped steps. */
function edt(feature, w, h) {
  const INF = 1e20, n = w * h, g = new Float64Array(n);
  for (let p = 0; p < n; p++) g[p] = feature[p] ? 0 : INF;
  const m = Math.max(w, h), f = new Float64Array(m), d = new Float64Array(m), v = new Int32Array(m), z = new Float64Array(m + 1);
  const pass = (len) => {
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < len; q++) {
      let s;
      do { const r = v[k]; s = ((f[q] + q * q) - (f[r] + r * r)) / (2 * q - 2 * r); } while (s <= z[k] && --k >= 0);
      k++; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; const r = v[k]; d[q] = (q - r) * (q - r) + f[r]; }
  };
  for (let x = 0; x < w; x++) { for (let y = 0; y < h; y++) f[y] = g[x + y * w]; pass(h); for (let y = 0; y < h; y++) g[x + y * w] = d[y]; }
  for (let y = 0; y < h; y++) { for (let x = 0; x < w; x++) f[x] = g[x + y * w]; pass(w); for (let x = 0; x < w; x++) g[x + y * w] = d[x]; }
  const out = new Float32Array(n); for (let p = 0; p < n; p++) out[p] = Math.sqrt(g[p]); return out;
}
/** Colour areas thinner than 2 × minHalf px (outlines, stitches) grow into the colour next to them, just
 *  enough to reach that width, so the slicer prints them as solid lines. The background is never covered. */
const PENDING = -32000;
/** A thin band of colour l whose colour sits between the two colours on either side of it (dark red between
 *  bright red and black) is the soft edge between them, not a drawn line. */
function isBlendBand(l, around, palette, bgRef) {
  const sides = [...around].filter(([o]) => o !== PENDING).sort((a, b) => b[1] - a[1]);
  const total = sides.reduce((s, [, c]) => s + c, 0);
  if (sides.length < 2 || (sides[0][1] + sides[1][1]) < total * 0.8 || sides[1][1] < total * 0.15) return false;
  const col = o => (o < 0 ? bgRef : palette[o]);
  const A = col(sides[0][0]), B = col(sides[1][0]), M = palette[l];
  if (!A || !B || !M) return false;
  const ab = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], L = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
  if (L < 60 * 60) return false;
  const t = ((M[0] - A[0]) * ab[0] + (M[1] - A[1]) * ab[1] + (M[2] - A[2]) * ab[2]) / L;
  if (t < 0.08 || t > 0.92) return false;
  return Math.hypot(M[0] - A[0] - t * ab[0], M[1] - A[1] - t * ab[1], M[2] - A[2] - t * ab[2]) < 40;
}
function thicken(labels, w, h, minHalf, palette, bgRef) {
  if (!(minHalf > 0.75)) return;
  const n = w * h, ids = [...new Set(labels)].filter(l => l >= 0), plan = [];
  for (const l of ids) {
    const inside = new Uint8Array(n), outside = new Uint8Array(n);
    for (let p = 0; p < n; p++) { if (labels[p] === l) inside[p] = 1; else outside[p] = 1; }
    const dIn = edt(outside, w, h);                       // how deep each pixel sits inside the colour
    const eroded = new Uint8Array(n); for (let p = 0; p < n; p++) eroded[p] = dIn[p] > minHalf ? 1 : 0;
    const dEr = edt(eroded, w, h);
    // thin = the parts a ball of the target width can't reach (morphological opening)
    const thin = new Uint8Array(n), halves = [];
    for (let p = 0; p < n; p++) if (inside[p] && dEr[p] > minHalf) thin[p] = 1;
    // short thin bits sticking out of a thick part are brush flicks and stray hairs, not lines: remove them
    // (growing them would turn them into spikes). Long thin parts, and thin bits on their own, are real lines.
    const seen = new Uint8Array(n), stack = new Int32Array(n), drop = [];
    for (let s = 0; s < n; s++) {
      if (!thin[s] || seen[s]) continue;
      const comp = [], around = new Map(); let top = 0, touches = false, sum = 0; stack[top++] = s; seen[s] = 1;
      while (top) {
        const p = stack[--top]; comp.push(p); sum += dIn[p];
        const x = p % w;
        for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) {
          if (q < 0 || q >= n) continue;
          if (!inside[q]) { const o = labels[q]; if (o !== PENDING) around.set(o, (around.get(o) || 0) + 1); continue; }
          if (thin[q]) { if (!seen[q]) { seen[q] = 1; stack[top++] = q; } } else touches = true;
        }
      }
      const length = comp.length / Math.max(1, 2 * sum / comp.length);
      if ((touches && length < 3 * minHalf) || isBlendBand(l, around, palette, bgRef)) for (const p of comp) { thin[p] = 0; drop.push(p); }
    }
    if (drop.length) {
      for (const p of drop) labels[p] = PENDING; // pending: takes the colour next to it
      let left = drop;
      for (let pass = 0; left.length && pass < 4 * minHalf + 8; pass++) {
        const next = [], set = [];
        for (const p of left) {
          const x = p % w; let to = null;
          for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) if (q >= 0 && q < n && labels[q] !== l && labels[q] !== PENDING) { to = labels[q]; break; }
          if (to === null) next.push(p); else set.push([p, to]);
        }
        for (const [p, to] of set) labels[p] = to;
        left = next;
      }
      for (const p of left) labels[p] = l;
    }
    for (let p = 0; p < n; p++) if (thin[p]) halves.push(dIn[p]);
    if (!halves.length) continue;
    halves.sort((x, y) => x - y);
    const half = halves[Math.floor(halves.length * 0.9)];  // about half the line's width
    const grow = Math.min(minHalf, Math.max(0.5, minHalf - half));
    plan.push({ l, thin, count: halves.length, grow });
  }
  plan.sort((a, b) => b.count - a.count);
  const locked = new Uint8Array(n);
  for (const { l, thin, grow } of plan) {
    const dThin = edt(thin, w, h);
    for (let p = 0; p < n; p++) {
      if (thin[p]) { locked[p] = 1; continue; }
      if (dThin[p] <= grow && labels[p] >= 0 && labels[p] !== l && !locked[p]) { labels[p] = l; locked[p] = 1; }
    }
  }
}
/** Round majority filter: each pixel takes the colour that fills most of a soft circle around it.
 *  Rounds off pixel steps and wobble without the square bias of a 3×3 filter. */
function smoothLabels(labels, w, h, sigma) {
  if (!(sigma >= 0.6)) return;
  const n = w * h, r = Math.ceil(sigma * 2.5), ker = new Float32Array(2 * r + 1);
  for (let i = -r; i <= r; i++) ker[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma));
  const ids = [...new Set(labels)], best = new Float32Array(n).fill(-1), out = labels.slice();
  const tmp = new Float32Array(n), acc = new Float32Array(n);
  for (const l of ids) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0; const row = y * w;
      for (let i = -r; i <= r; i++) { const xx = x + i; if (xx >= 0 && xx < w && labels[row + xx] === l) s += ker[i + r]; }
      tmp[row + x] = s;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0;
      for (let i = -r; i <= r; i++) { const yy = y + i; if (yy >= 0 && yy < h) s += ker[i + r] * tmp[x + yy * w]; }
      acc[x + y * w] = s;
    }
    for (let p = 0; p < n; p++) if (acc[p] > best[p]) { best[p] = acc[p]; out[p] = l; }
  }
  labels.set(out);
}
/* ---------- 3. the whole pipeline ---------- */
/** opts: colors, removeBg, tolerance, specks (px), smoothEdges, simplify (px), smooth, width (mm),
 *  base ('outline' | 'circle' | 'rounded' | 'none'), border, ring ('top' | 'left' | 'right' | 'none'), holeD, skip (Set of palette indexes) */
export function analyze(img, opts) {
  const { width: w, height: h } = img;
  const bg = backgroundMask(img, opts.removeBg, opts.tolerance);
  const { labels, palette } = quantize(img, bg, opts.colors);
  fixBlends(img, labels, palette, bg.ref, w, h);
  // settings were tuned at 480 px: scale them with the working size so they mean the same thing
  const k = Math.max(w, h) / 480;
  cleanup(labels, w, h, Math.round(opts.specks * k * k), opts.smoothEdges);
  if (opts.smoothEdges && k > 1.5) cleanup(labels, w, h, 0, true);
  // art bounds and scale (px -> mm), from everything that isn't background
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (labels[x + y * w] >= 0) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return { labels, palette, empty: true, w, h };
  const mmPerPx = opts.width / Math.max(1, x1 - x0 + 1);
  thicken(labels, w, h, (opts.minLine || 0) / 2 / mmPerPx, palette, bg.ref);
  // about 0.12 mm of rounding: well under the thinnest line, so lines survive
  if (opts.smoothEdges) smoothLabels(labels, w, h, Math.min(0.12 / mmPerPx, Math.max(0.6, (opts.minLine || 0.8) / mmPerPx / 5)));
  return { labels, palette, w, h, box: [x0, y0, x1 + 1, y1 + 1], mmPerPx, scale: k };
}
/** Base plate mask on a padded grid (room for the border and the ring), with the ring hole cut out. */
function baseMask(a, opts) {
  const { labels, w, h, box, mmPerPx } = a;
  const pxS = strokeWidth(opts) / mmPerPx; // the stroke sits around the art, the border around the stroke
  const pxB = Math.max(0, opts.border / mmPerPx) + pxS, holeR = opts.holeD / 2 / mmPerPx, ringR = holeR + Math.max(1.6, opts.border) / mmPerPx;
  const pad = Math.ceil(pxB + ringR * 2.2 + 4), W = w + pad * 2, H = h + pad * 2;
  const m = new Uint8Array(W * H);
  const art = new Uint8Array(W * H);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (labels[x + y * w] >= 0) art[x + pad + (y + pad) * W] = 1;
  const [bx0, by0, bx1, by1] = box.map(v => v + pad), cx = (bx0 + bx1) / 2, cy = (by0 + by1) / 2;
  // exact distance from the art: round growth for the outline base and the stroke
  const dist = opts.base === 'outline' || pxS > 0 ? edt(art, W, H) : null;
  if (opts.base === 'outline') {
    for (let p = 0; p < W * H; p++) if (dist[p] <= pxB + 0.5) m[p] = 1;
  } else if (opts.base === 'circle') {
    let r = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (art[x + y * W]) r = Math.max(r, Math.hypot(x + .5 - cx, y + .5 - cy));
    r += pxB;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (Math.hypot(x + .5 - cx, y + .5 - cy) <= r) m[x + y * W] = 1;
  } else if (opts.base === 'rounded') {
    const rx0 = bx0 - pxB, rx1 = bx1 + pxB, ry0 = by0 - pxB, ry1 = by1 + pxB, rr = Math.min(rx1 - rx0, ry1 - ry0) * 0.18 + pxB;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const px = x + .5, py = y + .5;
      if (px < rx0 || px > rx1 || py < ry0 || py > ry1) continue;
      const qx = Math.max(rx0 + rr - px, 0, px - (rx1 - rr)), qy = Math.max(ry0 + rr - py, 0, py - (ry1 - rr));
      if (qx * qx + qy * qy <= rr * rr) m[x + y * W] = 1;
    }
  }
  const hasBase = opts.base !== 'none';
  // ring tab: a disc just outside the edge, joined to the plate, with the hole in the middle
  let ring = null;
  if (opts.ring !== 'none') {
    const src = hasBase ? m : art;
    let ex = cx, ey = cy, best = Infinity;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (!src[x + y * W]) continue;
      const score = opts.ring === 'top' ? y + Math.abs(x + .5 - cx) * 0.15 : opts.ring === 'left' ? x + Math.abs(y + .5 - cy) * 0.15 : -x + Math.abs(y + .5 - cy) * 0.15;
      if (score < best) { best = score; ex = x + .5; ey = y + .5; }
    }
    const wall = ringR - holeR, off = ringR - wall * 0.5;
    const [ux, uy] = opts.ring === 'top' ? [0, -1] : opts.ring === 'left' ? [-1, 0] : [1, 0];
    const rcx = ex + ux * off, rcy = ey + uy * off;
    ring = { x: rcx, y: rcy, r: ringR, hole: holeR };
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const px = x + .5 - rcx, py = y + .5 - rcy;
      // disc, plus a band back into the plate so it's firmly attached
      const along = px * -ux + py * -uy, across = Math.abs(px * uy - py * ux);
      if (px * px + py * py <= ringR * ringR || (along >= 0 && along <= off + ringR && across <= ringR * 0.85)) m[x + y * W] = 1;
    }
    if (!hasBase) for (let p = 0; p < W * H; p++) if (art[p] || (pxS > 0 && dist[p] <= pxS + 0.5)) m[p] = 0; // ring only: keep it separate from the art
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((x + .5 - rcx) ** 2 + (y + .5 - rcy) ** 2 <= holeR * holeR) m[x + y * W] = 0;
  }
  // stroke: the band around the art, inside the plate (or on its own when there's no base)
  let stroke = null;
  if (pxS > 0) {
    stroke = new Uint8Array(W * H);
    for (let p = 0; p < W * H; p++) if (!art[p] && dist[p] <= pxS + 0.5 && (m[p] || !hasBase)) stroke[p] = 1;
  }
  return { m, W, H, pad, ring, stroke };
}
const strokeWidth = opts => (opts.stroke && opts.strokeW > 0 ? opts.strokeW : 0);
/** Magnet pocket in mm: centre (picture coordinates, y up, from the middle of the picture), radius, and z range
 *  measured from the back of the base. null when off. */
function magnetPocket(opts) {
  if (!opts.magnet || !(opts.magnetD > 0) || !(opts.magnetT > 0)) return null;
  const fit = Math.max(0, opts.magnetFit ?? 0.2);
  const r = (opts.magnetD + fit) / 2, depth = Math.min(opts.magnetT + fit, opts.baseT);
  const floor = opts.magnetHidden ? Math.max(0, (opts.baseT - depth) / 2) : 0;
  return { x: opts.magnetX || 0, y: opts.magnetY || 0, r, z0: floor, z1: floor + depth };
}
/** Height (mm above the bed) to pause at for a hidden magnet: when the pocket is printed but not yet covered. */
export function magnetPauseHeight(opts) {
  const mp = magnetPocket(opts); if (!mp) return 0;
  const faceDown = !!opts.faceDown && opts.base !== 'none';
  return faceDown ? opts.layerH + opts.baseT - mp.z0 : mp.z1;
}
/** Problems with the magnet settings, in plain words (empty when fine). */
export function magnetProblems(a, opts) {
  const mp = magnetPocket(opts);
  if (!mp || a.empty) return [];
  const out = [];
  const skin = 0.4; // keep at least two layers between the pocket and the face
  if (opts.base === 'none') out.push('The magnet needs a base. Pick a base shape.');
  else if (opts.magnetHidden ? mp.z1 - mp.z0 + 2 * skin > opts.baseT + 1e-6 : mp.z1 + skin > opts.baseT + 1e-6)
    out.push(`The base is too thin for that magnet: make it at least ${fmt((mp.z1 - mp.z0) + (opts.magnetHidden ? 2 : 1) * skin)} mm thick.`);
  if (opts.base !== 'none') {
    // the pocket has to sit inside the plate with a little wall all round
    const B = baseMask(a, opts), { mmPerPx, box } = a, cx = (box[0] + box[2]) / 2 + B.pad, cy = (box[1] + box[3]) / 2 + B.pad;
    const px = cx + mp.x / mmPerPx, py = cy - mp.y / mmPerPx, R = (mp.r + 0.8) / mmPerPx;
    let outside = false;
    for (let k = 0; k < 32 && !outside; k++) {
      const x = Math.round(px + Math.cos(k / 16 * Math.PI) * R), y = Math.round(py + Math.sin(k / 16 * Math.PI) * R);
      if (x < 0 || y < 0 || x >= B.W || y >= B.H || !B.m[x + y * B.W]) outside = true;
    }
    if (outside) out.push('The magnet would poke out of the edge. Move it or make the picture bigger.');
  }
  return out;
}
const fmt = v => String(Math.round(v * 10) / 10);
/** Build the keychain parts: [{ name, color, geometry }] in mm, centred on the art, base on z = 0. */
export function buildKeychain(a, opts) {
  if (a.empty) return [];
  const { labels, palette, w, h, box, mmPerPx } = a;
  const cxPx = (box[0] + box[2]) / 2, cyPx = (box[1] + box[3]) / 2;
  const hasBase = opts.base !== 'none', faceDown = !!opts.faceDown && hasBase;
  const sx = faceDown ? -1 : 1; // face down: mirrored so the picture reads right once the keychain is flipped over
  const minArea = Math.max(0.05, (mmPerPx * mmPerPx) * 2);
  const raised = palette.map((_, i) => i).filter(i => !opts.skip?.has(i));
  // one label map on a padded grid: raised colours, the base plate around them (and the ring), outside
  const hasStroke = strokeWidth(opts) > 0;
  const B = hasBase || opts.ring !== 'none' || hasStroke ? baseMask(a, opts) : null;
  const pad = B ? B.pad : 0, W = w + pad * 2, H = h + pad * 2;
  const map = new Int16Array(W * H).fill(OUT);
  if (B && (hasBase || opts.ring !== 'none')) for (let p = 0; p < W * H; p++) if (B.m[p]) map[p] = BASE;
  if (B?.stroke) for (let p = 0; p < W * H; p++) if (B.stroke[p]) map[p] = STROKE;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const l = labels[x + y * w], q = x + pad + (y + pad) * W;
    if (l >= 0 && raised.includes(l) && !(B && !B.m[q] && hasBase)) map[q] = l;
  }
  const regions = raised.map(l => [l, v => v === l]);
  if (hasStroke) regions.push(['stroke', v => v === STROKE]);
  if (hasBase || opts.ring !== 'none') regions.push(['base', v => v !== OUT && (hasBase || v === BASE)]); // the whole plate outline
  if (faceDown) regions.push(['face', v => v === BASE]);  // the plate's face layer around the colours
  const traced = traceShared(map, W, H, regions, { ...opts, simplify: opts.simplify * (a.scale || 1) });
  const toMM = ([x, y]) => [sx * (x - pad - cxPx) * mmPerPx, -(y - pad - cyPx) * mmPerPx];
  const shapesOf = key => polysToShapes((traced.get(key) || []).map(l => l.map(toMM)), minArea, faceDown);
  const extrude = (shapes, depth, z) => { const g = new THREE.ExtrudeGeometry(shapes, { depth, bevelEnabled: false, curveSegments: 1 }); if (z) g.translate(0, 0, z); return g; };
  const parts = [], colourZ = faceDown || !hasBase ? 0 : opts.baseT;
  if (B && (hasBase || opts.ring !== 'none')) {
    const plate = shapesOf('base');
    if (plate.length) {
      let g;
      if (!hasBase) g = extrude(plate, opts.layerH, 0); // ring only: as thick as the colours
      else {
        // the body, in slabs so a magnet pocket can be left open at the back or hidden inside
        const mp = magnetPocket(opts), z0 = faceDown ? opts.layerH : 0, top = z0 + opts.baseT, slabs = [];
        const slab = (shapes, a0, a1) => { if (a1 - a0 > 1e-4) slabs.push(extrude(shapes, a1 - a0, a0)); };
        if (!mp) slab(plate, z0, top);
        else {
          // the back is the bottom when printed face up, and the top when printed face down
          const [p0, p1] = faceDown ? [top - mp.z1, top - mp.z0] : [z0 + mp.z0, z0 + mp.z1];
          const holed = withHole(plate, sx * mp.x, mp.y, mp.r);
          slab(plate, z0, p0); slab(holed, p0, p1); slab(plate, p1, top);
        }
        if (faceDown) { const face = shapesOf('face'); if (face.length) slabs.unshift(extrude(face, opts.layerH, 0)); }
        g = slabs.length === 1 ? slabs[0] : mergeGeo(slabs);
      }
      parts.push({ name: 'Print base', color: opts.baseColor, geometry: g });
    }
  }
  if (hasStroke) {
    const shapes = shapesOf('stroke');
    if (shapes.length) parts.push({ name: 'Print stroke', color: opts.strokeColor || '#111111', geometry: extrude(shapes, opts.layerH, colourZ) });
  }
  raised.forEach(i => {
    const shapes = shapesOf(i);
    if (!shapes.length) return;
    parts.push({
      name: `Print colour ${i + 1}`, color: '#' + palette[i].map(v => v.toString(16).padStart(2, '0')).join(''),
      geometry: extrude(shapes, opts.layerH, colourZ),
    });
  });
  return parts;
}
const STROKE = 1001;
/** Copies of the plate shapes with a round hole (the magnet pocket) added to the shape it sits in. */
function withHole(shapes, x, y, r) {
  const ring = []; for (let k = 0; k < 64; k++) ring.push(new THREE.Vector2(x + Math.cos(k / 32 * Math.PI) * r, y + Math.sin(k / 32 * Math.PI) * r));
  return shapes.map(s => {
    const c = s.clone();
    if (inside([x, y], s.getPoints().map(v => [v.x, v.y]))) c.holes.push(new THREE.Path(ring));
    return c;
  });
}
/** Join extruded pieces into one geometry (all non-indexed, same attributes). */
function mergeGeo(list) {
  const geos = list.map(g => (g.index ? g.toNonIndexed() : g));
  const total = geos.reduce((s, g) => s + g.attributes.position.count, 0), out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const size = geos[0].attributes[name].itemSize, arr = new Float32Array(total * size); let o = 0;
    for (const g of geos) { arr.set(g.attributes[name].array, o); o += g.attributes[name].array.length; }
    out.setAttribute(name, new THREE.BufferAttribute(arr, size));
  }
  return out;
}/** Outline loops in image pixels, for the preview (base outline and ring). */
export function previewOutline(a, opts) {
  const hasStroke = strokeWidth(opts) > 0;
  if (a.empty || (opts.base === 'none' && opts.ring === 'none' && !hasStroke)) return null;
  const { m, W, H, pad, ring, stroke } = baseMask(a, opts);
  const loopsOf = mask => traceMask(mask, W, H).map(l => simplify(l, 0.8).map(([x, y]) => [x - pad, y - pad]));
  const mp = magnetPocket(opts), cx = (a.box[0] + a.box[2]) / 2, cy = (a.box[1] + a.box[3]) / 2;
  return {
    loops: opts.base === 'none' && opts.ring === 'none' ? [] : loopsOf(m),
    stroke: stroke ? loopsOf(stroke) : [],
    ring: ring && { ...ring, x: ring.x - pad, y: ring.y - pad },
    magnet: mp && opts.base !== 'none' ? { x: cx + mp.x / a.mmPerPx, y: cy - mp.y / a.mmPerPx, r: mp.r / a.mmPerPx } : null,
  };
}
// outline helpers shared with lid.js (Make lid)
export { edt, simplify, smoothLoop, densify, midsClosed, inside, loopsToShapes, polysToShapes };
