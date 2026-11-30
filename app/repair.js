// Mesh repair after CSG: the CSG engine's output looks right but isn't watertight. Where one face's corner
// lands in the middle of a neighbouring face's edge (a "T-junction") the edges don't match up, and it leaves
// zero-area sliver triangles. Slicers report those as errors and show holes (black triangles).
// This welds the corners, drops the slivers and splits faces at T-junctions so every edge is shared by
// exactly two faces. It never moves the surface: only how it's cut into triangles changes.
import * as THREE from 'three';

/** Returns a new non-indexed geometry (positions only; normals are recomputed by the caller's prep()). */
export function repairMesh(geo, eps = 1e-4) {
  const src = (geo.index ? geo.toNonIndexed() : geo).attributes.position.array;
  // 1. weld: one vertex per spot (grid hash with neighbour check, so points just across a cell edge still meet)
  const verts = [], cells = new Map(), inv = 1 / (eps * 4);
  const keyOf = (x, y, z) => `${Math.floor(x * inv)},${Math.floor(y * inv)},${Math.floor(z * inv)}`;
  const vid = (x, y, z) => {
    const cx = Math.floor(x * inv), cy = Math.floor(y * inv), cz = Math.floor(z * inv);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const list = cells.get(`${cx + dx},${cy + dy},${cz + dz}`); if (!list) continue;
      for (const i of list) { const v = verts[i]; if (Math.abs(v[0] - x) <= eps && Math.abs(v[1] - y) <= eps && Math.abs(v[2] - z) <= eps) return i; }
    }
    const i = verts.length; verts.push([x, y, z]);
    const k = keyOf(x, y, z); (cells.get(k) || cells.set(k, []).get(k)).push(i);
    return i;
  };
  let tris = [];
  for (let i = 0; i < src.length; i += 9) tris.push([vid(src[i], src[i + 1], src[i + 2]), vid(src[i + 3], src[i + 4], src[i + 5]), vid(src[i + 6], src[i + 7], src[i + 8])]);

  // 2. drop triangles that collapsed to a line or a point
  const area2 = ([a, b, c]) => {
    const A = verts[a], B = verts[b], C = verts[c];
    const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2], vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
    return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
  };
  tris = tris.filter(t => t[0] !== t[1] && t[1] !== t[2] && t[0] !== t[2] && area2(t) > eps * eps * 0.5);
  tris = cancelDoubles(tris);

  // 3 and 4 repeat until nothing changes: merging tiny edges can uncover new T-junctions
  for (let outer = 0; outer < 4; outer++) {
  let changed = false;
  // 3. split faces at T-junctions: a vertex lying on another triangle's open edge
  for (let pass = 0; pass < 8; pass++) {
    if (pass) tris = cancelDoubles(tris); // splitting can line up new back-to-back pairs
    const count = new Map(), ek = (u, v) => (u < v ? u * 4294967296 + v : v * 4294967296 + u);
    for (const t of tris) for (let e = 0; e < 3; e++) { const k = ek(t[e], t[(e + 1) % 3]); count.set(k, (count.get(k) || 0) + 1); }
    const open = []; // [triangle index, edge index]
    const onOpen = new Set();
    tris.forEach((t, ti) => { for (let e = 0; e < 3; e++) if (count.get(ek(t[e], t[(e + 1) % 3])) === 1) { open.push([ti, e]); onOpen.add(t[e]); onOpen.add(t[(e + 1) % 3]); } });
    if (!open.length) break;
    // spatial hash of the vertices on open edges (only they can be T-junction points)
    let len = 0; for (const [ti, e] of open) { const t = tris[ti], A = verts[t[e]], B = verts[t[(e + 1) % 3]]; len += Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]); }
    const cell = Math.max(eps * 10, len / open.length), grid = new Map();
    const gk = (x, y, z) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
    for (const i of onOpen) { const v = verts[i], k = gk(v[0], v[1], v[2]); (grid.get(k) || grid.set(k, []).get(k)).push(i); }
    const splits = new Map(); // triangle -> [{ e, pts: [[t, vertex]] }]
    for (const [ti, e] of open) {
      const t = tris[ti], u = t[e], v = t[(e + 1) % 3], A = verts[u], B = verts[v];
      const d = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], L2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
      if (L2 < eps * eps) continue;
      const lo = [0, 1, 2].map(k => Math.floor((Math.min(A[k], B[k]) - eps) / cell)), hi = [0, 1, 2].map(k => Math.floor((Math.max(A[k], B[k]) + eps) / cell));
      if ((hi[0] - lo[0] + 1) * (hi[1] - lo[1] + 1) * (hi[2] - lo[2] + 1) > 4096) continue; // absurdly long edge: skip
      const pts = [];
      for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) {
        const list = grid.get(`${x},${y},${z}`); if (!list) continue;
        for (const p of list) {
          if (p === u || p === v) continue;
          const P = verts[p], w = [P[0] - A[0], P[1] - A[1], P[2] - A[2]];
          const s = (w[0] * d[0] + w[1] * d[1] + w[2] * d[2]) / L2;
          if (s <= 1e-6 || s >= 1 - 1e-6) continue;
          const off = Math.hypot(w[0] - s * d[0], w[1] - s * d[1], w[2] - s * d[2]);
          if (off <= eps * 20) pts.push([s, p]); // (corners a hair off the edge count too)
        }
      }
      if (pts.length) (splits.get(ti) || splits.set(ti, []).get(ti)).push({ e, pts: pts.sort((a, b) => a[0] - b[0]) });
    }
    if (!splits.size) break;
    changed = true;
    const next = [];
    tris.forEach((t, ti) => {
      const sp = splits.get(ti);
      if (!sp) { next.push(t); return; }
      // walk the triangle's outline with the extra points on its edges, then fan from a corner that
      // isn't on a split edge (or ear-split the polygon) so no new slivers appear
      const ring = [];
      for (let e = 0; e < 3; e++) { ring.push(t[e]); const s = sp.find(x => x.e === e); if (s) for (const [, p] of s.pts) ring.push(p); }
      fanPolygon(ring, verts, next, area2, eps);
    });
    tris = next;
  }

  tris = cancelDoubles(tris);
  // 4. microscopic edges (a few thousandths of a mm) left where the CSG put two corners almost on top of
  // each other: merge their ends, then tidy again. Repeated a couple of times; never moves anything visibly.
  for (let round = 0; round < 3; round++) {
    const parent = verts.map((_, i) => i), find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
    let merged = 0;
    for (const t of tris) for (let e = 0; e < 3; e++) {
      const a = find(t[e]), b = find(t[(e + 1) % 3]); if (a === b) continue;
      const A = verts[a], B = verts[b];
      if (Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]) < eps * 30) { parent[b] = a; merged++; }
    }
    if (!merged) break;
    changed = true;
    tris = cancelDoubles(tris.map(t => t.map(find)).filter(t => t[0] !== t[1] && t[1] !== t[2] && t[0] !== t[2] && area2(t) > eps * eps * 0.5));
  }
  if (!changed) break;
  }
  const out = new Float32Array(tris.length * 9);
  tris.forEach((t, i) => { for (let k = 0; k < 3; k++) out.set(verts[t[k]], i * 9 + k * 3); });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(out, 3));
  return g;
}

/** Where two faces met flush, the CSG leaves the same triangle twice: back to back (facing opposite ways,
 *  a wall of zero thickness inside the solid) or as an exact copy. Back-to-back pairs both go;
 *  copies keep one. */
function cancelDoubles(tris) {
  const key = t => { const m = Math.min(t[0], t[1], t[2]); const r = m === t[0] ? t : m === t[1] ? [t[1], t[2], t[0]] : [t[2], t[0], t[1]]; return r; };
  const seen = new Map(); // oriented key -> index in out
  const out = [];
  for (const t of tris) {
    const r = key(t), k = r.join(','), kRev = [r[0], r[2], r[1]].join(',');
    if (seen.has(k)) continue;                                     // an exact copy: keep the first
    if (seen.has(kRev)) { out[seen.get(kRev)] = null; seen.delete(kRev); continue; } // back to back: drop both
    seen.set(k, out.length); out.push(t);
  }
  return out.filter(Boolean);
}

/** Triangulate a flat convex-ish polygon made of one triangle's corners plus points on its edges.
 *  Fans from each original corner in turn until every piece has real area. */
function fanPolygon(ring, verts, out, area2, eps) {
  const n = ring.length;
  // try fanning from each vertex; take the first that gives no slivers
  for (let s = 0; s < n; s++) {
    const pieces = [];
    for (let k = 1; k < n - 1; k++) pieces.push([ring[s], ring[(s + k) % n], ring[(s + k + 1) % n]]);
    if (pieces.every(p => area2(p) > eps * eps * 0.5)) { out.push(...pieces); return; }
  }
  // fall back: ear clipping on the ring, skipping collinear corners
  const r = ring.slice();
  let guard = 0;
  while (r.length > 3 && guard++ < 1000) {
    let cut = false;
    for (let i = 0; i < r.length; i++) {
      const a = r[(i - 1 + r.length) % r.length], b = r[i], c = r[(i + 1) % r.length];
      if (area2([a, b, c]) > eps * eps * 0.5) { out.push([a, b, c]); r.splice(i, 1); cut = true; break; }
    }
    if (!cut) return;
  }
  if (r.length === 3 && area2(r) > eps * eps * 0.5) out.push(r);
}
