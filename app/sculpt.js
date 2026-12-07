/* Sculpt mode: shape a lump of digital clay with brushes (in the spirit of Nomad Sculpt), then print it.
   The clay is one triangle mesh in millimetres, Z up (it may hold several separate pieces until they are merged).
   Brushes move the vertices under the cursor; Remesh / Merge rebuild the surface from voxels so it stays even
   and comes out as one closed solid for printing. */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { MeshBVH, INTERSECTED, NOT_INTERSECTED } from 'three-mesh-bvh';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tick = () => new Promise(r => setTimeout(r, 30)); // let "Working…" show before a long job

/* ---------------- brushes, shapes, looks ---------------- */
const BRUSHES = {
  clay:    { label: 'Clay',    key: 'c', hint: 'Builds up clay in soft layers (Ctrl: carve it away)' },
  draw:    { label: 'Draw',    key: 'd', hint: 'Pushes the surface out along the stroke (Ctrl: push in)' },
  inflate: { label: 'Inflate', key: 'i', hint: 'Puffs the surface up like a balloon (Ctrl: shrink)' },
  smooth:  { label: 'Smooth',  key: 's', hint: 'Evens out bumps (hold Shift with any brush)' },
  flatten: { label: 'Flatten', key: 't', hint: 'Presses the surface flat' },
  crease:  { label: 'Crease',  key: 'e', hint: 'Cuts a sharp groove (Ctrl: a sharp ridge)' },
  pinch:   { label: 'Pinch',   key: 'p', hint: 'Pulls the surface together into a sharp edge' },
  grab:    { label: 'Grab',    key: 'g', hint: 'Drags a whole area of clay along with the cursor' },
  mask:    { label: 'Mask',    key: 'm', hint: 'Paints a mask: masked clay (darker) is protected (Ctrl: unmask)' },
  move:    { label: 'Pieces',  key: 'v', hint: 'Click a piece of clay, then drag the handles to move, turn or resize it' },
};
const SHAPES = { sphere: 'Ball', cube: 'Block', cylinder: 'Cylinder', torus: 'Ring', capsule: 'Capsule' };
const MATS = { clay: 'Clay (lit)', wax: 'Red wax', plaster: 'White plaster', jade: 'Jade', chrome: 'Chrome' };
const GIZMO = { translate: 'Move', rotate: 'Turn', scale: 'Size' };
const CLAY = 0xd8a27a;

const opt = { brush: 'clay', radius: 60, strength: 0.5, sym: true, dig: false, detail: 100, pSize: true, pStr: true, mat: 'clay', cut: 1 };
const KEEP = ['brush', 'radius', 'strength', 'sym', 'detail', 'pSize', 'pStr', 'mat', 'cut'];
try { const s = JSON.parse(localStorage.getItem('shapeyard.sculpt.opts') || '{}'); KEEP.forEach(k => { if (k in s) opt[k] = s[k]; }); } catch { }
if (!BRUSHES[opt.brush]) opt.brush = 'clay';
if (!MATS[opt.mat]) opt.mat = 'clay';
const saveOpts = () => { try { localStorage.setItem('shapeyard.sculpt.opts', JSON.stringify(Object.fromEntries(KEEP.map(k => [k, opt[k]])))); } catch { } };

/* ---------------- the clay mesh ---------------- */
let H = null, root = null, started = false;
let renderer, scene, camera, orbit, view, canvas, mesh, grid, rings = [], needs = true;
let gizmo = null, proxy = null, cutPlane = null, adjEl = null;
let geo = null, bvh = null, pos = null, nrm = null, col = null, idx = null, mask = null, nV = 0, nF = 0;
let fn = null;                                    // face normals (area weighted)
let vfStart, vfList, nbStart, nbList;             // vertex -> faces, vertex -> neighbour vertices
let selMark = new Uint8Array(0);                  // 1 = part of the selected piece
let piece = null;                                 // the selected piece: { verts, orig, start }
let stamp = null, stampN = 0;
const bump = () => { if (++stampN > 4e9) { stamp.fill(0); stampN = 1; } return stampN; };
const range = (a, b) => Uint32Array.from({ length: b - a }, (_, i) => a + i);

function setMesh(positions, index, maskArr) {
  piece = null; gizmo?.detach();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  bvh = new MeshBVH(g, { maxLeafTris: 8 }); // note: this reorders the index in place
  g.boundsTree = bvh;
  pos = positions; idx = g.index.array; nV = pos.length / 3; nF = idx.length / 3;
  nrm = new Float32Array(nV * 3); col = new Float32Array(nV * 3);
  mask = maskArr && maskArr.length === nV ? maskArr : new Float32Array(nV);
  selMark = new Uint8Array(nV);
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage));
  fn = new Float32Array(nF * 3);
  stamp = new Uint32Array(nV); stampN = 0;
  buildAdjacency();
  computeAllNormals();
  for (let v = 0; v < nV; v++) paintMask(v);
  if (geo) geo.dispose();
  geo = g;
  if (mesh) { mesh.geometry = geo; placeGrid(); }
  needs = true;
}

function buildAdjacency() {
  const cnt = new Uint32Array(nV + 1);
  for (let i = 0; i < idx.length; i++) cnt[idx[i] + 1]++;
  for (let v = 0; v < nV; v++) cnt[v + 1] += cnt[v];
  vfStart = cnt; vfList = new Uint32Array(idx.length);
  const fill = vfStart.slice(0, nV);
  for (let f = 0; f < nF; f++) for (let k = 0; k < 3; k++) { const v = idx[f * 3 + k]; vfList[fill[v]++] = f; }
  // neighbours: the other corners of each face around a vertex, without repeats
  const seen = new Int32Array(nV).fill(-1), tmp = [];
  nbStart = new Uint32Array(nV + 1);
  for (let v = 0; v < nV; v++) {
    nbStart[v] = tmp.length;
    for (let j = vfStart[v]; j < vfStart[v + 1]; j++) {
      const f = vfList[j];
      for (let k = 0; k < 3; k++) { const u = idx[f * 3 + k]; if (u !== v && seen[u] !== v) { seen[u] = v; tmp.push(u); } }
    }
  }
  nbStart[nV] = tmp.length; nbList = Uint32Array.from(tmp);
}

function faceNormal(f) {
  const a = idx[f * 3] * 3, b = idx[f * 3 + 1] * 3, c = idx[f * 3 + 2] * 3;
  const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
  const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
  fn[f * 3] = uy * vz - uz * vy; fn[f * 3 + 1] = uz * vx - ux * vz; fn[f * 3 + 2] = ux * vy - uy * vx;
}
function vertexNormal(v) {
  let x = 0, y = 0, z = 0;
  for (let j = vfStart[v]; j < vfStart[v + 1]; j++) { const f = vfList[j] * 3; x += fn[f]; y += fn[f + 1]; z += fn[f + 2]; }
  const l = Math.hypot(x, y, z) || 1;
  nrm[v * 3] = x / l; nrm[v * 3 + 1] = y / l; nrm[v * 3 + 2] = z / l;
}
function computeAllNormals() { for (let f = 0; f < nF; f++) faceNormal(f); for (let v = 0; v < nV; v++) vertexNormal(v); }
/** Fresh normals around the vertices a stroke moved. */
function updateNormals(verts) {
  ensureFStamp();
  const s1 = bump(), faces = [];
  for (const v of verts) for (let j = vfStart[v]; j < vfStart[v + 1]; j++) { const f = vfList[j]; if (fStamp[f] !== s1) { fStamp[f] = s1; faces.push(f); faceNormal(f); } }
  const s2 = bump();
  for (const f of faces) for (let k = 0; k < 3; k++) { const v = idx[f * 3 + k]; if (stamp[v] !== s2) { stamp[v] = s2; vertexNormal(v); } }
}
let fStamp = new Uint32Array(1);
function ensureFStamp() { if (fStamp.length < nF) fStamp = new Uint32Array(nF); }
/** Vertex colour: masked clay is darker, the selected piece is tinted blue. */
function paintMask(v) {
  const k = 1 - 0.55 * mask[v];
  if (selMark[v]) { col[v * 3] = k * 0.72; col[v * 3 + 1] = k * 0.9; col[v * 3 + 2] = k * 1.3; }
  else { col[v * 3] = k; col[v * 3 + 1] = k; col[v * 3 + 2] = k; }
}
function geoChanged(colours) {
  geo.attributes.position.needsUpdate = true; geo.attributes.normal.needsUpdate = true;
  if (colours) geo.attributes.color.needsUpdate = true;
  bvh.refit(); needs = true;
}
function avgEdge() {
  let s = 0, n = 0; const step = Math.max(1, Math.floor(nF / 4000));
  for (let f = 0; f < nF; f += step) { const a = idx[f * 3] * 3, b = idx[f * 3 + 1] * 3; s += Math.hypot(pos[a] - pos[b], pos[a + 1] - pos[b + 1], pos[a + 2] - pos[b + 2]); n++; }
  return n ? s / n : 1;
}
/** All the vertices joined to v (one separate piece of clay). */
function componentOf(v0) {
  const s = bump(), list = [v0]; stamp[v0] = s;
  for (let i = 0; i < list.length; i++) {
    const v = list[i];
    for (let j = nbStart[v]; j < nbStart[v + 1]; j++) { const u = nbList[j]; if (stamp[u] !== s) { stamp[u] = s; list.push(u); } }
  }
  return Uint32Array.from(list);
}
function countPieces() {
  const s = bump(); let n = 0;
  for (let v0 = 0; v0 < nV; v0++) {
    if (stamp[v0] === s || nbStart[v0] === nbStart[v0 + 1]) continue;
    n++; const list = [v0]; stamp[v0] = s;
    while (list.length) { const v = list.pop(); for (let j = nbStart[v]; j < nbStart[v + 1]; j++) { const u = nbList[j]; if (stamp[u] !== s) { stamp[u] = s; list.push(u); } } }
  }
  return n;
}

/* ---------------- starting shapes ---------------- */
function shapeGeometry(kind, r) {
  let g;
  if (kind === 'cube') g = new THREE.BoxGeometry(r * 1.6, r * 1.6, r * 1.6);
  else if (kind === 'cylinder') { g = new THREE.CylinderGeometry(r * 0.8, r * 0.8, r * 1.76, 64, 1); g.rotateX(Math.PI / 2); }
  else if (kind === 'torus') g = new THREE.TorusGeometry(r * 0.72, r * 0.32, 32, 96);
  else if (kind === 'capsule') { g = new THREE.CapsuleGeometry(r * 0.6, r * 0.96, 16, 48); g.rotateX(Math.PI / 2); }
  else g = new THREE.IcosahedronGeometry(r, kind === 'sphere-fine' ? 40 : 24);
  for (const k of Object.keys(g.attributes)) if (k !== 'position') g.deleteAttribute(k);
  return mergeVertices(g.index ? g.toNonIndexed() : g, 1e-4);
}
function startShape(kind) {
  if (kind === 'sphere') useGeometry(shapeGeometry('sphere-fine', 25), false); // a ball is already even
  else useGeometry(shapeGeometry(kind, 25), true);                           // the others are rebuilt as clay
}
/** Any triangle geometry becomes the clay (centred over the middle, standing on the floor). */
function useGeometry(g, rebuild = true) {
  for (const k of Object.keys(g.attributes)) if (k !== 'position') g.deleteAttribute(k);
  g = mergeVertices(g.index ? g.toNonIndexed() : g, 1e-4);
  g.computeBoundingBox();
  const b = g.boundingBox, c = b.getCenter(new THREE.Vector3());
  g.translate(-c.x, -c.y, -b.min.z);
  setMesh(new Float32Array(g.attributes.position.array), new Uint32Array(g.index.array));
  if (rebuild) remesh(opt.detail, false); // even triangles everywhere, closed up
  undoStack.length = 0; redoStack.length = 0;
  fit(); markChanged(); renderPanel(); status();
}

/* ---------------- voxels -> surface nets ---------------- */
/** A new even surface for whatever src encloses, on a grid of h mm (one point per cell). Overlapping pieces
    come out joined (inside = inside any of them). Below cutZ everything is cut away. */
function voxelize(src, bb, h, cutZ = null) {
  const size = bb.getSize(new THREE.Vector3()), pad = 3;
  const nx = Math.ceil(size.x / h) + 2 * pad + 1, ny = Math.ceil(size.y / h) + 2 * pad + 1, nz = Math.ceil(size.z / h) + 2 * pad + 1;
  const ox = bb.min.x - pad * h, oy = bb.min.y - pad * h, oz = bb.min.z - pad * h, o0 = [ox, oy, oz];
  const N = nx * ny * nz, at = (x, y, z) => x + nx * (y + ny * z);
  const votes = new Uint8Array(N);
  const ray = new THREE.Ray(), jit = h * 0.0137;
  // which grid points are inside: cast rays along each axis and add up the surfaces crossed (going in +1, out -1);
  // 2 of the 3 axes must agree, which copes with small holes in imported meshes
  const cast = (axis) => {
    const [A, B, C] = axis === 0 ? [ny, nz, nx] : axis === 1 ? [nx, nz, ny] : [nx, ny, nz];
    ray.direction.set(axis === 0 ? 1 : 0, axis === 1 ? 1 : 0, axis === 2 ? 1 : 0);
    for (let i = 0; i < A; i++) for (let j = 0; j < B; j++) {
      if (axis === 0) ray.origin.set(ox - h, oy + i * h + jit, oz + j * h + jit * 0.7);
      else if (axis === 1) ray.origin.set(ox + i * h + jit, oy - h, oz + j * h + jit * 0.7);
      else ray.origin.set(ox + i * h + jit, oy + j * h + jit * 0.7, oz - h);
      const hits = src.raycast(ray, THREE.DoubleSide);
      if (!hits.length) continue;
      const ev = hits.map(x => [x.point.getComponent(axis), x.face.normal.getComponent(axis) < 0 ? 1 : -1]).sort((a, b) => a[0] - b[0]);
      let w = 0, hi = 0;
      for (let k = 0; k < C; k++) {
        const t = o0[axis] + k * h;
        while (hi < ev.length && ev[hi][0] <= t) { w += ev[hi][1]; hi++; }
        if (w !== 0) votes[axis === 0 ? at(k, i, j) : axis === 1 ? at(i, k, j) : at(i, j, k)]++;
      }
    }
  };
  cast(0); cast(1); cast(2);
  let f = new Float32Array(N);
  const layer = nx * ny, kCut = cutZ == null ? -1 : Math.ceil((cutZ - oz) / h);
  for (let i = 0; i < N; i++) f[i] = votes[i] >= 2 && Math.floor(i / layer) >= kCut ? 1 : 0;
  // soften the blocks so the surface comes out smooth
  const blur = (src) => {
    const dst = new Float32Array(N), tmp = new Float32Array(N);
    const pass = (a, b, step, lim, coord) => {
      for (let i = 0; i < N; i++) {
        const c = coord(i), l = c > 0 ? a[i - step] : a[i], r = c < lim - 1 ? a[i + step] : a[i];
        b[i] = (l + 2 * a[i] + r) * 0.25;
      }
    };
    pass(src, tmp, 1, nx, i => i % nx);
    pass(tmp, dst, nx, ny, i => Math.floor(i / nx) % ny);
    pass(dst, tmp, layer, nz, i => Math.floor(i / layer));
    return tmp;
  };
  f = blur(blur(f));
  // surface nets: one vertex per cell the surface passes through, one quad per crossed grid edge
  const ISO = 0.5, cellV = new Int32Array(N).fill(-1), P = [];
  const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const corner = new Float32Array(8);
  for (let z = 0; z < nz - 1; z++) for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
    let m = 0;
    for (let k = 0; k < 8; k++) { const v = f[at(x + (k & 1), y + ((k >> 1) & 1), z + ((k >> 2) & 1))]; corner[k] = v; if (v > ISO) m |= 1 << k; }
    if (m === 0 || m === 255) continue;
    let sx = 0, sy = 0, sz = 0, n = 0;
    for (const [a, b] of EDGES) {
      const va = corner[a], vb = corner[b];
      if ((va > ISO) === (vb > ISO)) continue;
      const t = (ISO - va) / (vb - va);
      sx += (a & 1) + (((b & 1) - (a & 1)) * t); sy += ((a >> 1) & 1) + ((((b >> 1) & 1) - ((a >> 1) & 1)) * t); sz += ((a >> 2) & 1) + ((((b >> 2) & 1) - ((a >> 2) & 1)) * t); n++;
    }
    cellV[at(x, y, z)] = P.length / 3;
    P.push(ox + (x + sx / n) * h, oy + (y + sy / n) * h, oz + (z + sz / n) * h);
  }
  const T = [];
  const quad = (a, b, c, d, flip) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) T.push(a, c, b, a, d, c); else T.push(a, b, c, a, c, d);
  };
  for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
    const inA = f[at(x, y, z)] > ISO;
    if (inA !== (f[at(x + 1, y, z)] > ISO)) quad(cellV[at(x, y - 1, z - 1)], cellV[at(x, y, z - 1)], cellV[at(x, y, z)], cellV[at(x, y - 1, z)], !inA);
    if (inA !== (f[at(x, y + 1, z)] > ISO)) quad(cellV[at(x - 1, y, z - 1)], cellV[at(x - 1, y, z)], cellV[at(x, y, z)], cellV[at(x, y, z - 1)], !inA);
    if (inA !== (f[at(x, y, z + 1)] > ISO)) quad(cellV[at(x - 1, y - 1, z)], cellV[at(x, y - 1, z)], cellV[at(x, y, z)], cellV[at(x - 1, y, z)], !inA);
  }
  return T.length ? { P: Float32Array.from(P), T: Uint32Array.from(T) } : null;
}
/** Put vertices [from, to) back on src's surface (the voxels decide the new triangles, not the shape),
    carrying the mask over. With a cut, points on the cut face stay flat on it. */
function projectOnto(src, from, to, h, oldMask = null, cutZ = null) {
  const tgt = { point: new THREE.Vector3(), faceIndex: 0, distance: 0 }, p = new THREE.Vector3(), oi = src.geometry.index.array;
  for (let v = from; v < to; v++) {
    if (cutZ != null && pos[v * 3 + 2] < cutZ + h * 0.75 && nrm[v * 3 + 2] < -0.6) { pos[v * 3 + 2] = cutZ; continue; }
    p.fromArray(pos, v * 3);
    if (!src.closestPointToPoint(p, tgt, 0, h * 2)) continue;
    pos[v * 3] = tgt.point.x; pos[v * 3 + 1] = tgt.point.y; pos[v * 3 + 2] = cutZ != null ? Math.max(cutZ, tgt.point.z) : tgt.point.z;
    if (oldMask) { const fi = tgt.faceIndex * 3; mask[v] = Math.max(oldMask[oi[fi]], oldMask[oi[fi + 1]], oldMask[oi[fi + 2]]); paintMask(v); }
  }
}
/** Rebuild the whole clay on an h mm grid: even triangles, pieces joined, optionally cut flat at cutZ. */
function rebuild(h, undoable = true, cutZ = null) {
  geo.computeBoundingBox();
  const bb = geo.boundingBox.clone(), big = Math.max(...bb.getSize(new THREE.Vector3()).toArray()) || 1;
  h = Math.min(big / 32, Math.max(big / 220, h));
  if (cutZ != null) bb.min.z = Math.max(bb.min.z, cutZ - h);
  const vox = voxelize(bvh, bb, h, cutZ);
  if (!vox) { H?.toast('Nothing left to rebuild there', 'warn'); return false; }
  if (undoable) pushUndo(true);
  const oldMask = mask.some(x => x > 0) ? mask : null, oldBvh = bvh;
  setMesh(vox.P, vox.T);
  relaxRange(1, 0, nV); // spread the new points evenly first
  projectOnto(oldBvh, 0, nV, h, oldMask, cutZ);
  // a clean rim: anything within half a cell of the cut lies on it; then stand the flat bottom on the bed
  if (cutZ != null) for (let v = 0; v < nV; v++) { if (pos[v * 3 + 2] < cutZ + h * 0.5) pos[v * 3 + 2] = cutZ; pos[v * 3 + 2] -= cutZ; }
  computeAllNormals(); geoChanged(true); placeGrid();
  if (undoable) { markChanged(); status(); }
  return true;
}
function remesh(res, undoable = true) {
  const s = sizeNow();
  return rebuild(Math.max(s.x, s.y, s.z) / Math.min(220, Math.max(32, res)), undoable);
}
/** Gentle smoothing passes over vertices [from, to) (Taubin: smooths without shrinking). */
function relaxRange(iter, from = 0, to = nV) {
  const tmp = new Float32Array((to - from) * 3);
  const step = (lam) => {
    for (let v = from; v < to; v++) {
      const a = nbStart[v], b = nbStart[v + 1], o = (v - from) * 3;
      if (a === b) { tmp[o] = pos[v * 3]; tmp[o + 1] = pos[v * 3 + 1]; tmp[o + 2] = pos[v * 3 + 2]; continue; }
      let x = 0, y = 0, z = 0; for (let j = a; j < b; j++) { const u = nbList[j] * 3; x += pos[u]; y += pos[u + 1]; z += pos[u + 2]; }
      const n = b - a, k = lam * (1 - mask[v]);
      tmp[o] = pos[v * 3] + (x / n - pos[v * 3]) * k; tmp[o + 1] = pos[v * 3 + 1] + (y / n - pos[v * 3 + 1]) * k; tmp[o + 2] = pos[v * 3 + 2] + (z / n - pos[v * 3 + 2]) * k;
    }
    pos.set(tmp, from * 3);
  };
  for (let i = 0; i < iter; i++) { step(0.5); step(-0.53); }
  computeAllNormals(); geoChanged(false);
}

/* ---------------- pieces ---------------- */
/** A new shape as its own piece, set on top of the clay at the middle (so mirror work stays even). */
function addPiece(kind) {
  const s = sizeNow(), r = Math.max(4, Math.max(s.x, s.y, s.z) * 0.22);
  const g = shapeGeometry(kind, r);
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  g.translate(0, (bb.min.y + bb.max.y) / 2, bb.max.z);
  g.boundsTree = new MeshBVH(g);
  g.computeBoundingBox();
  const h = Math.min(r / 6, Math.max(r / 60, avgEdge()));
  const vox = voxelize(g.boundsTree, g.boundingBox, h);
  if (!vox) return;
  pushUndo(true);
  const n0 = nV, np = new Float32Array(pos.length + vox.P.length), ni = new Uint32Array(idx.length + vox.T.length), nm = new Float32Array(np.length / 3);
  np.set(pos); np.set(vox.P, pos.length);
  ni.set(idx); for (let i = 0; i < vox.T.length; i++) ni[idx.length + i] = vox.T[i] + n0;
  nm.set(mask);
  setMesh(np, ni, nm);
  relaxRange(1, n0, nV);
  projectOnto(g.boundsTree, n0, nV, h);
  computeAllNormals(); geoChanged(true); placeGrid();
  if (opt.brush !== 'move') { opt.brush = 'move'; saveOpts(); }
  selectPiece(range(n0, nV));
  markChanged(); status();
  H.toast(`${SHAPES[kind]} added: drag the handles to place it, then Merge`);
}
function pieceBox(verts) { const b = new THREE.Box3(), p = new THREE.Vector3(); for (const v of verts) b.expandByPoint(p.fromArray(pos, v * 3)); return b; }
function selectPiece(verts) {
  deselect(true);
  if (!gizmo) return;
  pieceBox(verts).getCenter(proxy.position);
  proxy.quaternion.identity(); proxy.scale.set(1, 1, 1); proxy.updateMatrixWorld(true);
  piece = { verts, orig: null, start: null };
  for (const v of verts) { selMark[v] = 1; paintMask(v); }
  geo.attributes.color.needsUpdate = true;
  gizmo.attach(proxy); needs = true; requestAnimationFrame(() => { needs = true; }); // the handles settle on the frame after
  renderPanel();
}
function deselect(quiet) {
  if (!piece) return;
  for (const v of piece.verts) { selMark[v] = 0; paintMask(v); }
  geo.attributes.color.needsUpdate = true;
  piece = null; gizmo?.detach(); needs = true;
  if (!quiet) renderPanel();
}
const M4 = new THREE.Matrix4(), V3 = new THREE.Vector3();
function movePiece() {
  if (!piece?.orig) return;
  proxy.updateMatrixWorld(true); M4.multiplyMatrices(proxy.matrixWorld, piece.start);
  const vs = piece.verts, o = piece.orig;
  for (let i = 0; i < vs.length; i++) { V3.fromArray(o, i * 3).applyMatrix4(M4); const v = vs[i] * 3; pos[v] = V3.x; pos[v + 1] = V3.y; pos[v + 2] = V3.z; }
  updateNormals(vs); geoChanged(false);
}
/** Duplicate the selected piece beside it, or mirror it to the other side (left/right). */
function copyPiece(mirrorX) {
  if (!piece) return;
  const vs = piece.verts, n0 = nV, map = new Int32Array(nV).fill(-1);
  vs.forEach((v, i) => { map[v] = n0 + i; });
  const b = pieceBox(vs), shift = mirrorX ? 0 : (b.max.x - b.min.x) * 0.6 + 2;
  if (mirrorX && Math.abs(b.min.x + b.max.x) / 2 < (b.max.x - b.min.x) * 0.25) H.toast('This piece sits on the middle line, so its mirror copy lands on top of it', 'warn');
  pushUndo(true);
  const np = new Float32Array((n0 + vs.length) * 3), nm = new Float32Array(n0 + vs.length);
  np.set(pos); nm.set(mask);
  vs.forEach((v, i) => { const o = (n0 + i) * 3; np[o] = mirrorX ? -pos[v * 3] : pos[v * 3] + shift; np[o + 1] = pos[v * 3 + 1]; np[o + 2] = pos[v * 3 + 2]; nm[n0 + i] = mask[v]; });
  const faces = [];
  for (let f = 0; f < nF; f++) {
    const a = map[idx[f * 3]]; if (a < 0) continue;
    const bb = map[idx[f * 3 + 1]], c = map[idx[f * 3 + 2]];
    if (mirrorX) faces.push(a, c, bb); else faces.push(a, bb, c); // a mirror turns the triangles inside out, so flip them back
  }
  const ni = new Uint32Array(idx.length + faces.length); ni.set(idx); ni.set(faces, idx.length);
  setMesh(np, ni, nm);
  selectPiece(range(n0, nV));
  markChanged(); status();
}
function deletePiece() {
  if (!piece) return;
  if (piece.verts.length >= nV) return H.toast("That's the only piece: use Start over to replace it", 'warn');
  pushUndo(true);
  const keep = new Int32Array(nV).fill(-1); let n = 0;
  for (let v = 0; v < nV; v++) if (!selMark[v]) keep[v] = n++;
  const np = new Float32Array(n * 3), nm = new Float32Array(n), faces = [];
  for (let v = 0; v < nV; v++) if (keep[v] >= 0) { np.set(pos.subarray(v * 3, v * 3 + 3), keep[v] * 3); nm[keep[v]] = mask[v]; }
  for (let f = 0; f < nF; f++) { const a = keep[idx[f * 3]], b = keep[idx[f * 3 + 1]], c = keep[idx[f * 3 + 2]]; if (a >= 0 && b >= 0 && c >= 0) faces.push(a, b, c); }
  setMesh(np, Uint32Array.from(faces), nm);
  placeGrid(); markChanged(); status(); renderPanel();
}

/* ---------------- brush strokes ---------------- */
const sphere = new THREE.Sphere();
/** Vertices within R of c (and their distances). */
function gather(c, R) {
  sphere.center.copy(c); sphere.radius = R;
  const out = [], s = bump(), r2 = R * R;
  bvh.shapecast({
    intersectsBounds: box => (sphere.intersectsBox(box) ? INTERSECTED : NOT_INTERSECTED),
    intersectsTriangle: (tri, ti) => {
      for (let k = 0; k < 3; k++) {
        const v = idx[ti * 3 + k]; if (stamp[v] === s) continue; stamp[v] = s;
        const dx = pos[v * 3] - c.x, dy = pos[v * 3 + 1] - c.y, dz = pos[v * 3 + 2] - c.z, d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < r2) out.push(v, Math.sqrt(d2));
      }
      return false;
    },
  });
  return out;
}
const falloff = t => { const x = 1 - t; return x <= 0 ? 0 : x * x * (3 - 2 * x); };
const tmpV = new THREE.Vector3(), N = new THREE.Vector3(), C = new THREE.Vector3();

/** One dab of the brush at c (radius R). Returns the vertices it moved. */
function dab(brush, c, R, strength, sign) {
  const g = gather(c, R); if (!g.length) return [];
  const verts = [], w = [];
  N.set(0, 0, 0); C.set(0, 0, 0); let ws = 0;
  for (let i = 0; i < g.length; i += 2) {
    const v = g[i], k = falloff(g[i + 1] / R) * (brush === 'mask' ? 1 : 1 - mask[v]);
    verts.push(v); w.push(k);
    N.x += nrm[v * 3] * k; N.y += nrm[v * 3 + 1] * k; N.z += nrm[v * 3 + 2] * k;
    C.x += pos[v * 3] * k; C.y += pos[v * 3 + 1] * k; C.z += pos[v * 3 + 2] * k; ws += k;
  }
  if (ws <= 0) return [];
  N.normalize(); C.multiplyScalar(1 / ws);
  const amt = R * 0.08 * strength;
  switch (brush) {
    case 'draw':
      for (let i = 0; i < verts.length; i++) { const v = verts[i] * 3, d = amt * w[i] * sign; pos[v] += N.x * d; pos[v + 1] += N.y * d; pos[v + 2] += N.z * d; }
      break;
    case 'inflate':
      for (let i = 0; i < verts.length; i++) { const v = verts[i] * 3, d = amt * 0.8 * w[i] * sign; pos[v] += nrm[v] * d; pos[v + 1] += nrm[v + 1] * d; pos[v + 2] += nrm[v + 2] * d; }
      break;
    case 'clay': case 'flatten': {
      // move toward a plane: for clay it floats a little above (or below, digging) the surface
      const off = brush === 'clay' ? sign * R * 0.2 * Math.min(1, strength + 0.2) : 0;
      const px = C.x + N.x * off, py = C.y + N.y * off, pz = C.z + N.z * off, k0 = Math.min(1, strength * 0.6);
      for (let i = 0; i < verts.length; i++) {
        const v = verts[i] * 3, d = (pos[v] - px) * N.x + (pos[v + 1] - py) * N.y + (pos[v + 2] - pz) * N.z;
        if (brush === 'clay' && (sign > 0 ? d > 0 : d < 0)) continue; // only fill up to the plane
        const k = d * w[i] * k0; pos[v] -= N.x * k; pos[v + 1] -= N.y * k; pos[v + 2] -= N.z * k;
      }
      break;
    }
    case 'smooth': smoothVerts(verts, w, Math.min(1, strength * 0.9)); break;
    case 'crease': case 'pinch': {
      const pull = brush === 'crease' ? 0.22 : 0.35, push = brush === 'crease' ? -amt * 0.7 * sign : 0;
      for (let i = 0; i < verts.length; i++) {
        const v = verts[i] * 3;
        let tx = c.x - pos[v], ty = c.y - pos[v + 1], tz = c.z - pos[v + 2];
        const dn = tx * N.x + ty * N.y + tz * N.z; tx -= N.x * dn; ty -= N.y * dn; tz -= N.z * dn; // along the surface only
        const k = w[i] * pull * strength;
        pos[v] += tx * k + N.x * push * w[i]; pos[v + 1] += ty * k + N.y * push * w[i]; pos[v + 2] += tz * k + N.z * push * w[i];
      }
      break;
    }
    case 'mask':
      for (let i = 0; i < verts.length; i++) { const v = verts[i]; mask[v] = Math.min(1, Math.max(0, mask[v] + sign * w[i] * strength * 0.6)); paintMask(v); }
      break;
  }
  return verts;
}
function smoothVerts(verts, w, k0) {
  const out = new Float32Array(verts.length * 3);
  for (let i = 0; i < verts.length; i++) {
    const v = verts[i], a = nbStart[v], b = nbStart[v + 1];
    let x = 0, y = 0, z = 0; for (let j = a; j < b; j++) { const u = nbList[j] * 3; x += pos[u]; y += pos[u + 1]; z += pos[u + 2]; }
    const n = Math.max(1, b - a), k = w[i] * k0;
    out[i * 3] = pos[v * 3] + (x / n - pos[v * 3]) * k; out[i * 3 + 1] = pos[v * 3 + 1] + (y / n - pos[v * 3 + 1]) * k; out[i * 3 + 2] = pos[v * 3 + 2] + (z / n - pos[v * 3 + 2]) * k;
  }
  for (let i = 0; i < verts.length; i++) pos.set(out.subarray(i * 3, i * 3 + 3), verts[i] * 3);
}

/* ---------------- undo ---------------- */
const undoStack = [], redoStack = [];
function snapshot(topo) { return topo ? { pos: pos.slice(), idx: idx.slice(), mask: mask.slice(), topo: true } : { pos: pos.slice(), mask: mask.slice() }; }
function pushUndo(topo) { undoStack.push(snapshot(topo)); if (undoStack.length > 30) undoStack.shift(); redoStack.length = 0; }
function restore(s) {
  deselect(true);
  if (s.topo || s.pos.length !== pos.length) setMesh(s.pos.slice(), s.idx.slice(), s.mask.slice());
  else { pos.set(s.pos); mask.set(s.mask); for (let v = 0; v < nV; v++) paintMask(v); computeAllNormals(); geoChanged(true); }
  placeGrid();
}
function undo() { const s = undoStack.pop(); if (!s) return; redoStack.push(snapshot(s.topo || s.pos.length !== pos.length)); restore(s); markChanged(); status(); }
function redo() { const s = redoStack.pop(); if (!s) return; undoStack.push(snapshot(s.topo || s.pos.length !== pos.length)); restore(s); markChanged(); status(); }

/* ---------------- pointer ---------------- */
const raycaster = new THREE.Raycaster(), ndc = new THREE.Vector2();
raycaster.firstHitOnly = true;
function pick(x, y) {
  const r = canvas.getBoundingClientRect();
  ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  return bvh.raycastFirst(raycaster.ray, THREE.DoubleSide);
}
/** The brush radius in mm at a point (the brush size is set in screen pixels, like Nomad). */
function worldRadius(p) {
  const d = camera.position.distanceTo(p), hpx = canvas.clientHeight || 600;
  return opt.radius * (2 * d * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / hpx;
}
/** Pen pressure (0..1); a mouse or finger always counts as full pressure. */
const pressureOf = e => (e.pointerType === 'pen' && e.pressure > 0 ? Math.min(1, e.pressure) : 1);
let stroke = null;
const mirror = v => tmpV.set(-v.x, v.y, v.z);
function strokeBrush(e) { return e.shiftKey ? 'smooth' : opt.brush; }
function strokeSign(e) { return (e.ctrlKey || e.metaKey || opt.dig) ? -1 : 1; }

function startStroke(e, hit) {
  const brush = strokeBrush(e), R = worldRadius(hit.point), p = pressureOf(e);
  pushUndo(false);
  stroke = { brush, sign: strokeSign(e), R, lastX: e.clientX, lastY: e.clientY, lastP: p, moved: new Set() };
  if (brush === 'grab') {
    const take = (c) => { const g = gather(c, R), list = []; for (let i = 0; i < g.length; i += 2) { const v = g[i]; list.push(v, falloff(g[i + 1] / R) * (1 - mask[v]), pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]); } return list; };
    stroke.start = hit.point.clone();
    stroke.plane = new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()), hit.point);
    stroke.sets = [take(hit.point)];
    if (opt.sym && Math.abs(hit.point.x) > R * 0.05) stroke.sets.push(take(mirror(hit.point).clone()));
  } else applyAt(hit, p);
}
function applyAt(hit, p) {
  const s = stroke;
  const R = s.R * (opt.pSize ? 0.2 + 0.8 * p : 1), st = opt.strength * (opt.pStr ? p : 1);
  const moved = dab(s.brush, hit.point, R, st, s.sign);
  moved.forEach(v => s.moved.add(v));
  if (opt.sym) { const m = mirror(hit.point).clone(); if (Math.abs(hit.point.x) > R * 0.02 || s.brush === 'mask') dab(s.brush, m, R, st, s.sign).forEach(v => s.moved.add(v)); }
}
function moveStroke(e) {
  const s = stroke;
  if (s.brush === 'grab') {
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const q = raycaster.ray.intersectPlane(s.plane, new THREE.Vector3()); if (!q) return;
    const d = q.sub(s.start), touched = [];
    s.sets.forEach((list, si) => {
      const dx = si ? -d.x : d.x;
      for (let i = 0; i < list.length; i += 5) {
        const v = list[i], k = list[i + 1];
        pos[v * 3] = list[i + 2] + dx * k; pos[v * 3 + 1] = list[i + 3] + d.y * k; pos[v * 3 + 2] = list[i + 4] + d.z * k;
        touched.push(v);
      }
    });
    updateNormals(touched); geoChanged(false); return;
  }
  // dabs along the path, about a quarter of the brush apart (pen pressure blends between them)
  const dx = e.clientX - s.lastX, dy = e.clientY - s.lastY, dist = Math.hypot(dx, dy), p1 = pressureOf(e);
  const spacing = Math.max(2, opt.radius * 0.22);
  if (dist < spacing) return;
  const steps = Math.floor(dist / spacing);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps, hit = pick(s.lastX + dx * t, s.lastY + dy * t); if (!hit) continue;
    s.R = worldRadius(hit.point);
    applyAt(hit, s.lastP + (p1 - s.lastP) * t);
  }
  s.lastX = e.clientX; s.lastY = e.clientY; s.lastP = p1;
  updateNormals(s.moved); geoChanged(s.brush === 'mask');
}
function endStroke() {
  if (!stroke) return;
  if (stroke.brush === 'grab') { const all = []; stroke.sets.forEach(l => { for (let i = 0; i < l.length; i += 5) all.push(l[i]); }); updateNormals(all); }
  stroke = null;
  geoChanged(true); placeGrid(); markChanged(); status();
}

/* hold F (size) or Shift+F (strength) and move the mouse, like Blender; let go of F to keep it, Esc to undo it */
let adj = null, lastMouse = null;
function startAdjust(kind) {
  const r = canvas.getBoundingClientRect();
  const at = hoverQ && lastMouse ? hoverQ : [r.left + r.width / 2, r.top + r.height / 2];
  adj = { kind, x0: lastMouse ? lastMouse[0] : at[0], v0: opt[kind], at };
  showAdjust();
}
function moveAdjust(x) {
  const dx = x - adj.x0;
  if (adj.kind === 'radius') opt.radius = Math.round(Math.max(8, Math.min(300, adj.v0 + dx)));
  else opt.strength = Math.round(Math.max(0.02, Math.min(1, adj.v0 + dx / 300)) * 100) / 100;
  showAdjust();
}
function endAdjust(keep) {
  if (!adj) return;
  if (!keep) opt[adj.kind] = adj.v0;
  adj = null; adjEl.hidden = true; saveOpts(); syncSliders();
  if (hoverQ) hoverAt(...hoverQ);
}
function showAdjust() {
  const r = view.getBoundingClientRect();
  adjEl.hidden = false; adjEl.style.left = adj.at[0] - r.left + 'px'; adjEl.style.top = adj.at[1] - r.top + 'px';
  adjEl.textContent = adj.kind === 'radius' ? `Size ${opt.radius}` : `Strength ${Math.round(opt.strength * 100)}`;
  syncSliders(); hoverAt(...adj.at, true);
}
function syncSliders() {
  for (const k of ['radius', 'strength']) {
    const el = $(`#sculptSettings [data-o="${k}"]`); if (!el) continue;
    el.value = opt[k]; const out = el.parentElement.querySelector('output'); if (out) out.textContent = k === 'strength' ? Math.round(opt[k] * 100) : opt[k];
  }
}

function bindPointer() {
  // capture phase: decide before OrbitControls sees the press (on the clay = sculpt, elsewhere = turn the view)
  view.addEventListener('pointerdown', e => {
    if (adj) { e.preventDefault(); e.stopPropagation(); endAdjust(true); return; }
    if (e.button !== 0 || e.target !== canvas) return;
    if (opt.brush === 'move') {
      if (gizmo.axis) return; // on a handle: the gizmo takes it
      const hit = bvh && pick(e.clientX, e.clientY);
      if (!hit) return;
      e.preventDefault(); e.stopPropagation();
      selectPiece(componentOf(hit.face.a));
      return;
    }
    const hit = bvh && pick(e.clientX, e.clientY);
    if (!hit) { orbit.enabled = true; return; }
    orbit.enabled = false;
    e.preventDefault(); e.stopPropagation();
    try { canvas.setPointerCapture(e.pointerId); } catch { }
    startStroke(e, hit); updateNormals(stroke.moved); geoChanged(stroke.brush === 'mask');
  }, true);
  canvas.addEventListener('pointermove', e => {
    lastMouse = [e.clientX, e.clientY];
    if (adj) return;
    if (stroke) moveStroke(e);
    hoverAt(e.clientX, e.clientY);
  });
  window.addEventListener('pointermove', e => { if (adj) { lastMouse ??= [e.clientX, e.clientY]; moveAdjust(e.clientX); } });
  const up = e => { if (stroke) { endStroke(); try { canvas.releasePointerCapture(e.pointerId); } catch { } } if (!gizmo?.dragging) orbit.enabled = true; };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('pointerleave', () => { if (!stroke && !adj) { rings.forEach(r => (r.visible = false)); hoverQ = null; } needs = true; });
  canvas.addEventListener('contextmenu', e => e.preventDefault());
}
let hoverQ = null;
function hoverAt(x, y, fixed) {
  if (!fixed) hoverQ = [x, y];
  hoverAt.q = [x, y];
  if (hoverAt.raf) return;
  hoverAt.raf = requestAnimationFrame(() => {
    hoverAt.raf = 0; if (!hoverAt.q || !bvh) return;
    rings.forEach(r => (r.visible = false)); needs = true;
    if (opt.brush === 'move' && !adj) return;
    const hit = pick(...hoverAt.q);
    if (!hit) return;
    const R = stroke ? stroke.R : worldRadius(hit.point), v = hit.face, n = new THREE.Vector3(0, 0, 1);
    if (v) n.set(nrm[v.a * 3] + nrm[v.b * 3] + nrm[v.c * 3], nrm[v.a * 3 + 1] + nrm[v.b * 3 + 1] + nrm[v.c * 3 + 1], nrm[v.a * 3 + 2] + nrm[v.b * 3 + 2] + nrm[v.c * 3 + 2]).normalize();
    const put = (r, p, nn) => { r.visible = true; r.position.copy(p).addScaledVector(nn, R * 0.02); r.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), nn); r.scale.setScalar(R); };
    put(rings[0], hit.point, n);
    if (opt.sym) put(rings[1], mirror(hit.point).clone(), new THREE.Vector3(-n.x, n.y, n.z));
  });
}

/* ---------------- looks (matcaps are painted here, no picture files) ---------------- */
const MATCAP = {
  wax:     { base: [0.72, 0.13, 0.1], amb: 0.2, kd: 0.85, ks: 0.5, shin: 36, rim: [0.32, 0.07, 0.05] },
  plaster: { base: [0.92, 0.9, 0.86], amb: 0.26, kd: 0.78, ks: 0.05, shin: 8, rim: [0.08, 0.1, 0.14] },
  jade:    { base: [0.24, 0.56, 0.4], amb: 0.24, kd: 0.72, ks: 0.6, shin: 60, rim: [0.22, 0.5, 0.36] },
};
function matcapTexture(kind) {
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d'), img = g.createImageData(S, S), d = img.data;
  const L = new THREE.Vector3(-0.45, 0.6, 0.66).normalize(), Hv = L.clone().add(new THREE.Vector3(0, 0, 1)).normalize(), m = MATCAP[kind];
  const out = x => Math.round(Math.pow(Math.min(1, Math.max(0, x)), 1 / 2.2) * 255);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let nx = ((x + 0.5) / S) * 2 - 1, ny = 1 - ((y + 0.5) / S) * 2; const r = Math.hypot(nx, ny); if (r > 0.999) { nx *= 0.999 / r; ny *= 0.999 / r; }
    const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
    const spec = s => Math.pow(Math.max(0, nx * Hv.x + ny * Hv.y + nz * Hv.z), s);
    let R, G, B;
    if (kind === 'chrome') {
      const up = 2 * nz * ny; // which way the reflected view ray points: sky above, ground below
      if (up > 0) { const t = Math.pow(1 - up, 4); R = 0.5 + 0.48 * t; G = 0.58 + 0.4 * t; B = 0.72 + 0.28 * t; }
      else { const t = Math.min(1, -up * 2.5); R = 0.36 - 0.28 * t; G = 0.3 - 0.23 * t; B = 0.25 - 0.19 * t; }
      const sp = spec(90) * 1.2; R += sp; G += sp; B += sp;
    } else {
      const diff = Math.max(0, nx * L.x + ny * L.y + nz * L.z), sp = spec(m.shin) * m.ks, rim = Math.pow(1 - nz, 3);
      R = m.base[0] * (m.amb + m.kd * diff) + sp + m.rim[0] * rim;
      G = m.base[1] * (m.amb + m.kd * diff) + sp + m.rim[1] * rim;
      B = m.base[2] * (m.amb + m.kd * diff) + sp + m.rim[2] * rim;
    }
    const o = (y * S + x) * 4; d[o] = out(R); d[o + 1] = out(G); d[o + 2] = out(B); d[o + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
const matCache = {};
function material(k) {
  return matCache[k] ??= k === 'clay'
    ? new THREE.MeshStandardMaterial({ color: CLAY, vertexColors: true, roughness: 0.62, metalness: 0.02 })
    : new THREE.MeshMatcapMaterial({ matcap: matcapTexture(k), vertexColors: true });
}
function applyMaterial() { if (mesh) { mesh.material = material(opt.mat); needs = true; } }

/* ---------------- view ---------------- */
function initView() {
  view = $('#sculptView'); canvas = $('#sculptCanvas');
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  scene = new THREE.Scene(); scene.background = new THREE.Color(0x1d3961);
  camera = new THREE.PerspectiveCamera(35, 1, 0.5, 5000); camera.up.set(0, 0, 1); camera.position.set(80, -140, 110);
  scene.add(camera);
  scene.add(new THREE.HemisphereLight(0xfff4e6, 0x2a3550, 0.55));
  const head = new THREE.DirectionalLight(0xffffff, 2.6); head.position.set(-0.6, 0.8, 0.6); camera.add(head); // a light that follows the view
  const rim = new THREE.DirectionalLight(0x9ed8ff, 0.6); rim.position.set(1, -0.5, -0.6); camera.add(rim);
  grid = new THREE.GridHelper(200, 40, 0x4a6a9a, 0x2a4a76); grid.rotation.x = Math.PI / 2; scene.add(grid);
  mesh = new THREE.Mesh(new THREE.BufferGeometry(), material(opt.mat));
  scene.add(mesh);
  if (geo) { mesh.geometry = geo; placeGrid(); }
  const ringGeo = new THREE.RingGeometry(0.96, 1, 64);
  for (let i = 0; i < 2; i++) {
    const r = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: i ? 0x9ed8ff : 0xffffff, transparent: true, opacity: i ? 0.55 : 0.9, depthTest: false, side: THREE.DoubleSide }));
    r.renderOrder = 10; r.visible = false; scene.add(r); rings.push(r);
  }
  cutPlane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0xff6b5b, transparent: true, opacity: 0.38, side: THREE.DoubleSide, depthWrite: false }));
  cutPlane.visible = false; scene.add(cutPlane);
  orbit = new OrbitControls(camera, canvas); orbit.enableDamping = true; orbit.dampingFactor = 0.15;
  orbit.addEventListener('change', () => { needs = true; });
  // the handles for moving, turning and resizing a piece
  proxy = new THREE.Object3D(); scene.add(proxy);
  gizmo = new TransformControls(camera, canvas); gizmo.setSize(0.9);
  scene.add(gizmo.getHelper());
  gizmo.addEventListener('dragging-changed', e => { orbit.enabled = !e.value; });
  gizmo.addEventListener('change', () => { needs = true; });
  gizmo.addEventListener('mouseDown', () => {
    if (!piece) return;
    pushUndo(false);
    proxy.updateMatrixWorld(true); piece.start = proxy.matrixWorld.clone().invert();
    piece.orig = new Float32Array(piece.verts.length * 3);
    piece.verts.forEach((v, i) => piece.orig.set(pos.subarray(v * 3, v * 3 + 3), i * 3));
  });
  gizmo.addEventListener('objectChange', movePiece);
  gizmo.addEventListener('mouseUp', () => { if (!piece?.orig) return; piece.orig = null; computeAllNormals(); geoChanged(false); placeGrid(); markChanged(); status(); });
  adjEl = document.createElement('div'); adjEl.className = 'scadj'; adjEl.hidden = true; view.append(adjEl);
  const fitBtn = document.createElement('button'); fitBtn.type = 'button'; fitBtn.className = 'btn small'; fitBtn.id = 'sculptFit'; fitBtn.textContent = 'Fit'; fitBtn.title = 'Fit the sculpt in view (Home)';
  fitBtn.onclick = () => fit(); view.append(fitBtn);
  bindPointer();
  const loop = () => {
    requestAnimationFrame(loop);
    if (!root || root.hidden) return;
    const moved = orbit.update(), w = view.clientWidth, h = view.clientHeight;
    if (canvas.width !== Math.floor(w * renderer.getPixelRatio()) || canvas.height !== Math.floor(h * renderer.getPixelRatio())) { renderer.setSize(w, h, false); camera.aspect = w / Math.max(h, 1); camera.updateProjectionMatrix(); needs = true; }
    if (!needs && !moved) return; needs = false; renderer.render(scene, camera);
  };
  loop();
}
function placeGrid() {
  if (!grid || !geo) return;
  geo.computeBoundingBox(); grid.position.z = geo.boundingBox.min.z - 0.01; needs = true;
}
function fit() {
  if (!geo || !camera) return;
  geo.computeBoundingBox(); geo.computeBoundingSphere();
  const c = geo.boundingSphere.center, r = Math.max(geo.boundingSphere.radius, 5);
  const dir = new THREE.Vector3(0.35, -0.85, 0.45).normalize();
  const w = view.clientWidth || 1, h = view.clientHeight || 1, vf = camera.fov * Math.PI / 180;
  const half = Math.min(vf, 2 * Math.atan(Math.tan(vf / 2) * w / h)) / 2; // the narrower of the two view angles
  orbit.target.copy(c); camera.position.copy(c).addScaledVector(dir, r / Math.sin(half) * 1.5); camera.lookAt(c); needs = true;
}
/** The red preview of where Make the bottom flat will cut. */
function showCut(on) {
  if (!cutPlane || !geo) return;
  if (on) {
    geo.computeBoundingBox(); const b = geo.boundingBox, s = b.getSize(new THREE.Vector3()), c = b.getCenter(new THREE.Vector3());
    cutPlane.scale.set(s.x * 1.3 + 6, s.y * 1.3 + 6, 1); cutPlane.position.set(c.x, c.y, b.min.z + opt.cut);
  }
  cutPlane.visible = on; needs = true;
}

/* ---------------- panel ---------------- */
function renderPanel() {
  const box = $('#sculptSettings'); if (!box) return;
  const b = BRUSHES[opt.brush], moving = opt.brush === 'move', gm = gizmo?.mode || 'translate', dis = piece ? '' : 'disabled';
  box.innerHTML = `
    <div class="scbrushes">${Object.entries(BRUSHES).map(([k, x]) => `<button type="button" class="btn small ${k === opt.brush ? 'on' : ''}" data-brush="${k}" title="${esc(x.hint)} (${x.key.toUpperCase()})">${x.label}</button>`).join('')}</div>
    <p class="muted small schint">${esc(b.hint)}</p>
    <label class="ckf"><span>Size <output>${opt.radius}</output></span><input type="range" data-o="radius" min="8" max="300" step="1" value="${opt.radius}"></label>
    <label class="ckf"><span>Strength <output>${Math.round(opt.strength * 100)}</output></span><input type="range" data-o="strength" min="0.02" max="1" step="0.01" value="${opt.strength}"></label>
    <label class="ckf chk"><input type="checkbox" data-o="sym" ${opt.sym ? 'checked' : ''}><span>Mirror left and right (X)</span></label>
    <label class="ckf chk"><input type="checkbox" data-o="dig" ${opt.dig ? 'checked' : ''}><span>Dig in instead of adding (or hold Ctrl)</span></label>
    <div class="ckdefaults"><button type="button" class="btn small" data-act="undo" title="Undo (Ctrl+Z)" ${undoStack.length ? '' : 'disabled'}>Undo</button><button type="button" class="btn small" data-act="redo" title="Redo (Ctrl+Y)" ${redoStack.length ? '' : 'disabled'}>Redo</button>
      <button type="button" class="btn small" data-act="unmask" title="Clear the mask everywhere">Clear mask</button><button type="button" class="btn small" data-act="invmask" title="Swap masked and unmasked clay">Invert mask</button></div>
    <details class="cksec" ${moving ? 'open' : ''}><summary>Pieces</summary>
      <p class="muted small">Add a shape as its own piece (an arm, an ear, a nose), put it in place, then Merge to join it to the clay.</p>
      <div class="scstart">${Object.entries(SHAPES).map(([k, l]) => `<button type="button" class="btn small" data-add="${k}" title="Add a ${l.toLowerCase()} on top of the clay">+ ${l}</button>`).join('')}</div>
      ${moving ? `<div class="scstart">${Object.entries(GIZMO).map(([k, l]) => `<button type="button" class="btn small ${k === gm ? 'on' : ''}" data-gmode="${k}">${l}</button>`).join('')}</div>
      <div class="scstart"><button type="button" class="btn small" data-act="dup" ${dis} title="A copy beside it">Duplicate</button><button type="button" class="btn small" data-act="mirror" ${dis} title="A mirrored copy on the other side (left/right)">Mirror copy</button><button type="button" class="btn small" data-act="delpiece" ${dis} title="Delete the piece (Delete)">Delete</button></div>
      <p class="muted small">${piece ? 'The blue piece is selected. Esc lets go of it.' : 'Click a piece of clay to pick it.'}</p>` : ''}
      <button type="button" class="btn small accent" data-act="merge" title="Join overlapping pieces into one solid (rebuilds the surface)">Merge pieces</button>
    </details>
    <details class="cksec"><summary>Brush and pen</summary>
      <label class="ckf chk"><input type="checkbox" data-o="pSize" ${opt.pSize ? 'checked' : ''}><span>Pen pressure changes the size</span></label>
      <label class="ckf chk"><input type="checkbox" data-o="pStr" ${opt.pStr ? 'checked' : ''}><span>Pen pressure changes the strength</span></label>
      <p class="muted small">Hold F and move the mouse to change the size, Shift+F for the strength. Let go of F to keep it, Esc to put it back.</p>
    </details>
    <details class="cksec"><summary>Remesh</summary>
      <p class="muted small">Rebuilds the clay with even triangles. Use it when the surface gets stretched or thin, and before printing.</p>
      <label class="ckf"><span>Detail <output>${opt.detail}</output></span><input type="range" data-o="detail" min="48" max="220" step="4" value="${opt.detail}"></label>
      <button type="button" class="btn small accent" data-act="remesh">Remesh now</button>
    </details>
    <details class="cksec"><summary>Look</summary>
      <label class="ckf"><span>Material</span><select data-o="mat">${Object.entries(MATS).map(([k, l]) => `<option value="${k}" ${k === opt.mat ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <p class="muted small">Only changes how the clay looks here, to see the shape better. Exports aren't affected.</p>
    </details>
    <details class="cksec"><summary>Size for printing</summary>
      <label class="ckf"><span>Height (mm)</span><input type="number" data-act-input="height" min="2" max="500" step="1" value="${sizeNow().z.toFixed(1)}" class="scnum"></label>
      <p class="muted small">Scales the whole sculpt evenly.</p>
      <label class="ckf"><span>Cut off the bottom (mm)</span><input type="number" data-o="cut" min="0.2" max="200" step="0.2" value="${opt.cut}" class="scnum"></label>
      <button type="button" class="btn small" data-act="flat" title="Slice the bottom off flat (shown in red) so it sits on the bed">Make the bottom flat</button>
    </details>
    <details class="cksec"><summary>Start over</summary>
      <p class="muted small">Replaces the clay (Undo won't bring it back, so export first if you want to keep it).</p>
      <div class="scstart">${Object.entries(SHAPES).map(([k, l]) => `<button type="button" class="btn small" data-start="${k}">${l}</button>`).join('')}</div>
      <div class="scstart"><button type="button" class="btn small" data-act="fromDesign" title="Make clay from one of your Shapes designs">From a Shapes design…</button>
        <button type="button" class="btn small" data-act="import" title="Load an STL or OBJ file as clay">Import STL/OBJ…</button></div>
    </details>
    <p class="muted small sckeys">Drag on the clay to sculpt, drag around it to turn the view. Right-drag pans, the wheel zooms.
      Shift: smooth. Ctrl: dig. F / Shift+F: size / strength. X: mirror. Home: fit. Letters pick brushes.</p>`;
  $$('[data-brush]', box).forEach(el => el.onclick = () => setBrush(el.dataset.brush));
  $$('[data-o]', box).forEach(el => {
    const k = el.dataset.o;
    el.addEventListener('input', () => {
      opt[k] = el.type === 'checkbox' ? el.checked : el.tagName === 'SELECT' ? el.value : +el.value;
      const out = el.parentElement.querySelector('output'); if (out) out.textContent = k === 'strength' ? Math.round(opt[k] * 100) : el.value;
      saveOpts();
      if (k === 'sym' && hoverQ) hoverAt(...hoverQ);
      if (k === 'mat') applyMaterial();
      if (k === 'cut') showCut(true);
    });
    el.addEventListener('keydown', e => e.stopPropagation());
  });
  const cutIn = $('[data-o="cut"]', box), cutRow = cutIn.closest('details');
  cutIn.addEventListener('focus', () => showCut(true)); cutIn.addEventListener('blur', () => showCut(false));
  $('[data-act="flat"]', box).addEventListener('mouseenter', () => showCut(true));
  $('[data-act="flat"]', box).addEventListener('mouseleave', () => { if (document.activeElement !== cutIn) showCut(false); });
  cutRow.addEventListener('toggle', () => { if (!cutRow.open) showCut(false); });
  $$('[data-act]', box).forEach(el => el.onclick = () => act(el.dataset.act));
  $$('[data-add]', box).forEach(el => el.onclick = async () => { setStatus('Adding a piece…'); await tick(); addPiece(el.dataset.add); });
  $$('[data-gmode]', box).forEach(el => el.onclick = () => { gizmo?.setMode(el.dataset.gmode); renderPanel(); });
  $$('[data-start]', box).forEach(el => el.onclick = () => { startShape(el.dataset.start); H.toast(`New clay: ${SHAPES[el.dataset.start].toLowerCase()}`); });
  const hIn = $('[data-act-input="height"]', box);
  hIn.addEventListener('keydown', e => e.stopPropagation());
  hIn.addEventListener('change', () => setHeight(+hIn.value));
}
function setBrush(k) {
  if (!BRUSHES[k]) return;
  if (k !== 'move') deselect(true);
  opt.brush = k; saveOpts(); renderPanel();
  if (hoverQ) hoverAt(...hoverQ);
}
function sizeNow() { if (!geo) return new THREE.Vector3(); geo.computeBoundingBox(); return geo.boundingBox.getSize(new THREE.Vector3()); }
function setHeight(hmm) {
  const z = sizeNow().z; if (!(hmm > 0) || !z) return;
  deselect(true); pushUndo(false);
  const k = hmm / z; for (let i = 0; i < pos.length; i++) pos[i] *= k;
  computeAllNormals(); geoChanged(false); placeGrid(); fit(); markChanged(); status();
}
async function act(a) {
  if (a === 'undo') undo();
  else if (a === 'redo') redo();
  else if (a === 'unmask' || a === 'invmask') {
    pushUndo(false);
    for (let v = 0; v < nV; v++) { mask[v] = a === 'unmask' ? 0 : 1 - mask[v]; paintMask(v); }
    geoChanged(true); markChanged();
  }
  else if (a === 'remesh' || a === 'merge') {
    const before = countPieces();
    setStatus(a === 'merge' ? 'Merging…' : 'Remeshing…'); await tick();
    const t0 = performance.now(), ok = a === 'merge' ? rebuild(avgEdge()) : remesh(opt.detail);
    if (ok) {
      const after = countPieces();
      H.toast(a === 'merge' ? (after < before ? `Merged: ${before} pieces → ${after}` : after > 1 ? `Still ${after} pieces: move them so they overlap, then Merge` : 'All one piece')
        : `Remeshed: ${nF.toLocaleString()} triangles in ${Math.round(performance.now() - t0)} ms`, after > 1 && a === 'merge' ? 'warn' : undefined);
    }
  }
  else if (a === 'flat') {
    const s = sizeNow(); if (!(opt.cut > 0) || opt.cut >= s.z - 0.5) return H.toast('The cut has to leave some of the sculpt', 'warn');
    deselect(true); showCut(false); setStatus('Cutting the bottom flat…'); await tick();
    geo.computeBoundingBox();
    if (rebuild(avgEdge(), true, geo.boundingBox.min.z + opt.cut)) { fit(); H.toast(`Bottom cut flat: ${opt.cut} mm off`); }
  }
  else if (a === 'dup') copyPiece(false);
  else if (a === 'mirror') copyPiece(true);
  else if (a === 'delpiece') deletePiece();
  else if (a === 'import') $('#sculptFile').click();
  else if (a === 'fromDesign') H.pickShapesDesign?.();
  renderPanel(); status();
}
function setStatus(t, bad) { const el = $('#sculptStatus'); if (el) { el.textContent = t; el.classList.toggle('bad', !!bad); } }
function status() {
  if (!geo) return;
  const s = sizeNow(), n = countPieces();
  setStatus(`${s.x.toFixed(1)} × ${s.y.toFixed(1)} × ${s.z.toFixed(1)} mm · ${nF.toLocaleString()} triangles${n > 1 ? ` · ${n} pieces (Merge to join them)` : ''}`);
  const hIn = $('[data-act-input="height"]'); if (hIn && document.activeElement !== hIn) hIn.value = s.z.toFixed(1);
  const u = $('#sculptSettings [data-act="undo"]'), r = $('#sculptSettings [data-act="redo"]');
  if (u) u.disabled = !undoStack.length; if (r) r.disabled = !redoStack.length;
}

function bindKeys() {
  window.addEventListener('keydown', e => {
    if (!root || root.hidden) return;
    if (e.target.closest?.('input, textarea, select, [contenteditable]')) return;
    if (!$('#modal')?.classList.contains('hidden') || $('#dialog:not(.hidden)')) return;
    const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (k === 'escape') { if (adj) endAdjust(false); else deselect(); return; }
    if (adj) return;
    if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); renderPanel(); return; }
    if (mod && k === 'y') { e.preventDefault(); redo(); renderPanel(); return; }
    if (mod || e.altKey) return;
    if ((k === 'delete' || k === 'backspace') && piece) { e.preventDefault(); deletePiece(); return; }
    if (k === 'home' || k === '.') { fit(); return; }
    if (k === 'f') { if (!e.repeat && !stroke) startAdjust(e.shiftKey ? 'strength' : 'radius'); return; }
    if (k === '[' || k === ']') { opt.radius = Math.max(8, Math.min(300, Math.round(opt.radius * (k === ']' ? 1.15 : 1 / 1.15)))); saveOpts(); syncSliders(); if (hoverQ) hoverAt(...hoverQ); return; }
    if (k === 'x') { opt.sym = !opt.sym; saveOpts(); renderPanel(); H.toast(opt.sym ? 'Mirror on' : 'Mirror off'); if (hoverQ) hoverAt(...hoverQ); return; }
    const b = Object.entries(BRUSHES).find(([, x]) => x.key === k);
    if (b) setBrush(b[0]);
  });
  window.addEventListener('keyup', e => {
    if (adj && e.key.toLowerCase() === 'f') endAdjust(true);
    if (e.key === 'Shift' || e.key === 'Control') needs = true;
  });
  window.addEventListener('blur', () => endAdjust(true));
}
function bindFile() {
  const file = $('#sculptFile');
  file.onchange = async () => {
    const f = file.files[0]; file.value = ''; if (!f) return;
    try {
      const buf = await f.arrayBuffer();
      let g;
      if (/\.obj$/i.test(f.name)) {
        const obj = new OBJLoader().parse(new TextDecoder().decode(buf)), list = [];
        obj.updateMatrixWorld(true);
        obj.traverse(m => { if (m.isMesh) { const x = m.geometry.clone(); x.applyMatrix4(m.matrixWorld); for (const k of Object.keys(x.attributes)) if (k !== 'position') x.deleteAttribute(k); list.push(x.index ? x.toNonIndexed() : x); } });
        if (!list.length) throw new Error('no meshes in that file');
        const total = list.reduce((s, x) => s + x.attributes.position.array.length, 0), arr = new Float32Array(total); let o = 0;
        list.forEach(x => { arr.set(x.attributes.position.array, o); o += x.attributes.position.array.length; });
        g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      } else g = new STLLoader().parse(buf);
      setStatus('Turning it into clay…'); await tick();
      startFrom(g); H.toast(`“${f.name}” is clay now`);
    } catch (err) { console.error(err); H.toast('Could not read that file: ' + err.message, 'error'); }
  };
}

/* ---------------- saving ---------------- */
// The design keeps the clay compactly: positions as 16-bit steps across its box, the triangle list as steps, the mask; gzipped.
let doc = null, touched = false, encTimer = 0, docToken = 0;
function markChanged() { touched = true; clearTimeout(encTimer); encTimer = setTimeout(() => encode().then(() => H?.onChange?.()).catch(e => console.error(e)), 400); }
async function encode() {
  if (!geo) return;
  geo.computeBoundingBox();
  const b = geo.boundingBox, mn = b.min.toArray(), sz = b.getSize(new THREE.Vector3()).toArray().map(x => x || 1);
  const q = new Uint16Array(nV * 3);
  for (let v = 0; v < nV; v++) for (let k = 0; k < 3; k++) q[v * 3 + k] = Math.round(((pos[v * 3 + k] - mn[k]) / sz[k]) * 65535);
  const m = new Uint8Array(nV); let anyMask = false;
  for (let v = 0; v < nV; v++) { m[v] = Math.round(mask[v] * 255); if (m[v]) anyMask = true; }
  const dix = new Int32Array(idx.length); for (let i = 0, prev = 0; i < idx.length; i++) { dix[i] = idx[i] - prev; prev = idx[i]; } // small steps pack much tighter
  const parts = [q, dix]; if (anyMask) parts.push(m);
  const data = await toB64(await gz(new Blob(parts.map(p => p.buffer))));
  doc = { v: 2, min: mn, size: sz, nV, nF, mask: anyMask, gz: !!window.CompressionStream, data };
}
async function gz(blob) { if (!window.CompressionStream) return blob; return await new Response(blob.stream().pipeThrough(new CompressionStream('gzip'))).blob(); }
async function ungz(blob, on) { if (!on) return blob; return await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).blob(); }
const toB64 = blob => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.onerror = rej; fr.readAsDataURL(blob); });
function fromB64(s) { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
async function decode(d) {
  const buf = await (await ungz(new Blob([fromB64(d.data)]), d.gz)).arrayBuffer();
  const q = new Uint16Array(buf, 0, d.nV * 3), ix = new Uint32Array(buf.slice(d.nV * 6, d.nV * 6 + d.nF * 12));
  if (d.v >= 2) { const s = new Int32Array(ix.buffer); for (let i = 0, prev = 0; i < s.length; i++) { prev += s[i]; ix[i] = prev; } } // v2 keeps index steps
  const p = new Float32Array(d.nV * 3);
  for (let v = 0; v < d.nV; v++) for (let k = 0; k < 3; k++) p[v * 3 + k] = d.min[k] + (q[v * 3 + k] / 65535) * d.size[k];
  let m = null;
  if (d.mask) { const mb = new Uint8Array(buf, d.nV * 6 + d.nF * 12, d.nV); m = new Float32Array(d.nV); for (let v = 0; v < d.nV; v++) m[v] = mb[v] / 255; }
  return { p, ix, m };
}

/* ---------------- what main.js uses ---------------- */
export function init(hooks) { H = hooks; }
/** What the design keeps (null until the clay has been touched, so an untouched new project isn't saved). */
export function getDoc() { return touched ? doc : null; }
export async function setDoc(d) {
  const my = ++docToken;
  touched = !!d; doc = d || null; undoStack.length = 0; redoStack.length = 0;
  clearTimeout(encTimer);
  if (d?.data) {
    try {
      const { p, ix, m } = await decode(d);
      if (my !== docToken) return;
      setMesh(p, ix, m);
    } catch (e) { console.error(e); H?.toast('Could not read the sculpt in this design', 'error'); if (my === docToken) defaultClay(); }
  } else defaultClay();
  if (started) { fit(); renderPanel(); status(); }
}
function defaultClay() {
  const g = shapeGeometry('sphere-fine', 25);
  g.translate(0, 0, 25);
  setMesh(new Float32Array(g.attributes.position.array), new Uint32Array(g.index.array));
}
/** Clay made from another shape (a Shapes design, an imported file). */
export function startFrom(g) {
  docToken++;
  if (!geo) defaultClay();
  useGeometry(g, true); status();
}
export function show() {
  root = $('#sculptPane'); root.hidden = false;
  if (!started) { started = true; initView(); bindKeys(); bindFile(); if (!geo) defaultClay(); mesh.geometry = geo; renderPanel(); fit(); }
  placeGrid(); status(); needs = true;
}
export function hide() { endAdjust(true); deselect(true); if (root) root.hidden = true; rings.forEach(r => (r.visible = false)); showCut(false); }
export function thumbCanvas() {
  if (!renderer) return null;
  const gh = gizmo?.getHelper(), was = gh?.visible;
  rings.forEach(r => (r.visible = false)); if (gh) gh.visible = false; if (cutPlane) cutPlane.visible = false;
  renderer.render(scene, camera);
  if (gh) gh.visible = was;
  return renderer.domElement;
}
export const partCount = () => (touched ? 1 : 0);
/** The sculpt for the Export menu: one part, standing on z = 0. */
export async function exportParts() {
  if (!geo) return [];
  if (countPieces() > 1) H?.toast('The sculpt still has separate pieces: Merge them first for a single clean solid', 'warn');
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos.slice(), 3)); g.setIndex(new THREE.BufferAttribute(idx.slice(), 1));
  g.computeBoundingBox(); g.translate(0, 0, -g.boundingBox.min.z);
  return [{ name: 'Sculpt', geo: g, hex: '#D8A27A' }];
}
