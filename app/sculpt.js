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
  paint:   { label: 'Paint',   key: 'b', hint: 'Paints the chosen colour on the clay, for multi-colour prints (Ctrl: back to the clay colour)' },
  lasso:   { label: 'Lasso',   key: 'l', hint: 'Draw round an area to mask it, paint it, cut it away or keep only it (Alt+drag turns the view)' },
  move:    { label: 'Pieces',  key: 'v', hint: 'Click a piece of clay, then drag the handles to move, turn or resize it' },
};
const SHAPES = { sphere: 'Ball', cube: 'Block', cylinder: 'Cylinder', torus: 'Ring', capsule: 'Capsule' };
const MATS = { clay: 'Clay (lit)', wax: 'Red wax', plaster: 'White plaster', jade: 'Jade', chrome: 'Chrome' };
const GIZMO = { translate: 'Move', rotate: 'Turn', scale: 'Size' };
const LASSO = { mask: 'Mask', paint: 'Paint', cut: 'Cut away', keep: 'Keep only' };
const PAL0 = ['#D8A27A', '#F4F1EA', '#2B2B2B', '#C8202E', '#1F5FBF', '#2E9E4F', '#F2C318', '#E87AA4']; // [0] is the clay itself

const opt = { brush: 'clay', radius: 60, strength: 0.5, sym: true, symY: false, symZ: false, radial: 1, dig: false, detail: 100, pSize: true, pStr: true, mat: 'clay', cut: 1, fall: 'smooth', stamp: 'none', stampSize: 1, wall: 2, drain: 5,
  colour: 1, lasso: 'mask', dyn: false, dynDetail: 10, reduce: 50, minWall: 1, shell: 2 };
const KEEP = ['brush', 'radius', 'strength', 'sym', 'symY', 'symZ', 'radial', 'detail', 'pSize', 'pStr', 'mat', 'cut', 'fall', 'stamp', 'stampSize', 'wall', 'drain', 'colour', 'lasso', 'dyn', 'dynDetail', 'reduce', 'minWall', 'shell'];
try { const s = JSON.parse(localStorage.getItem('shapeyard.sculpt.opts') || '{}'); KEEP.forEach(k => { if (k in s) opt[k] = s[k]; }); } catch { }
if (!BRUSHES[opt.brush]) opt.brush = 'clay';
if (!MATS[opt.mat]) opt.mat = 'clay';
if (!LASSO[opt.lasso]) opt.lasso = 'mask';
opt.radial = Math.max(1, Math.min(16, opt.radial | 0 || 1)); opt.colour = Math.max(1, Math.min(7, opt.colour | 0 || 1));
const saveOpts = () => { try { localStorage.setItem('shapeyard.sculpt.opts', JSON.stringify(Object.fromEntries(KEEP.map(k => [k, opt[k]])))); } catch { } };

/* ---------------- the clay mesh ---------------- */
let H = null, root = null, started = false;
let renderer, scene, camera, orbit, view, canvas, mesh, grid, rings = [], needs = true;
let gizmo = null, proxy = null, cutPlane = null, adjEl = null;
let geo = null, bvh = null, pos = null, nrm = null, col = null, idx = null, mask = null, nV = 0, nF = 0;
let paint = null;                                 // per vertex: 0 = the clay colour, 1..7 = a palette colour
let pal = PAL0.slice(), palRGB = [];              // the design's colours (linear RGB for the vertex colours)
let check = null;                                 // print check overlay per vertex: 0 fine, 1 overhang, 2 thin wall
function setPalette(p) {
  pal = PAL0.map((d, i) => (/^#[0-9a-f]{6}$/i.test(p?.[i] || '') ? p[i].toUpperCase() : d));
  palRGB = pal.map(h => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; });
}
setPalette(null);
let fn = null;                                    // face normals (area weighted)
let vfStart, vfList, nbStart, nbList;             // vertex -> faces, vertex -> neighbour vertices
let selMark = new Uint8Array(0);                  // 1 = part of the selected piece
let piece = null;                                 // the selected piece: { verts, orig, start }
let stamp = null, stampN = 0;
const bump = () => { if (++stampN > 4e9) { stamp.fill(0); stampN = 1; } return stampN; };
const range = (a, b) => Uint32Array.from({ length: b - a }, (_, i) => a + i);

let bvhF = 0; // faces [0, bvhF) are in the search tree; later ones were added by "Add detail" during a stroke
function setMesh(positions, index, maskArr, paintArr) {
  piece = null; gizmo?.detach(); check = null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  bvh = new MeshBVH(g, { maxLeafTris: 8 }); // note: this reorders the index in place
  g.boundsTree = bvh; bvhF = index.length / 3;
  pos = positions; idx = g.index.array; nV = pos.length / 3; nF = idx.length / 3;
  nrm = new Float32Array(nV * 3); col = new Float32Array(nV * 3);
  mask = maskArr && maskArr.length === nV ? maskArr : new Float32Array(nV);
  paint = paintArr && paintArr.length === nV ? paintArr : new Uint8Array(nV);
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

/** Bigger arrays after "Add detail" split some triangles (the old ones keep their place, new ones are added at the
    end). Building the search tree again takes long on big clay, so it's only refitted here: the new triangles are
    searched one by one (see gather and pick) until the stroke ends and fullBuild runs. */
function growMesh(positions, index, maskArr, paintArr) {
  pos = positions; idx = index; nV = pos.length / 3; nF = idx.length / 3;
  nrm = new Float32Array(nV * 3); col = new Float32Array(nV * 3); mask = maskArr; paint = paintArr;
  const sel = selMark; selMark = new Uint8Array(nV); selMark.set(sel.subarray(0, Math.min(sel.length, nV)));
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  fn = new Float32Array(nF * 3);
  stamp = new Uint32Array(nV); stampN = 0;
  buildAdjacency(); computeAllNormals();
  for (let v = 0; v < nV; v++) paintMask(v);
  bvh.refit(); needs = true;
}
/** A fresh search tree, once the stroke that added detail is over. */
function fullBuild() { if (bvhF < nF) { setMesh(pos, idx, mask, paint); placeGrid(); } }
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
/** Vertex colour: the painted colour (or the clay's), darker where masked, tinted blue on the selected piece;
    while the print check shows, overhangs are red and thin walls yellow. */
const CHECK_RGB = [null, [0.9, 0.05, 0.03], [1, 0.7, 0.02]];
function paintMask(v) {
  const p = paint[v], c = check?.[v] ? CHECK_RGB[check[v]] : p || opt.mat === 'clay' ? palRGB[p] : null;
  let r = c ? c[0] : 1, g = c ? c[1] : 1, b = c ? c[2] : 1;
  const k = 1 - 0.55 * mask[v];
  if (selMark[v]) { r *= 0.72; g *= 0.9; b = Math.min(1, b * 1.3 + 0.15); }
  col[v * 3] = r * k; col[v * 3 + 1] = g * k; col[v * 3 + 2] = b * k;
}
function repaintAll() { if (!geo) return; for (let v = 0; v < nV; v++) paintMask(v); geo.attributes.color.needsUpdate = true; needs = true; }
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
/** How many separate pieces of clay there are (the inside wall of a sealed hollow doesn't count: it faces inward). */
function countPieces() {
  const comp = new Int32Array(nV).fill(-1); let n = 0;
  for (let v0 = 0; v0 < nV; v0++) {
    if (comp[v0] >= 0 || nbStart[v0] === nbStart[v0 + 1]) continue;
    const list = [v0]; comp[v0] = n;
    while (list.length) { const v = list.pop(); for (let j = nbStart[v]; j < nbStart[v + 1]; j++) { const u = nbList[j]; if (comp[u] < 0) { comp[u] = n; list.push(u); } } }
    n++;
  }
  if (n < 2) return n;
  const vol = new Float64Array(n);
  for (let f = 0; f < nF; f++) {
    const a = idx[f * 3] * 3, b = idx[f * 3 + 1] * 3, c = idx[f * 3 + 2] * 3;
    vol[comp[idx[f * 3]]] += pos[a] * (pos[b + 1] * pos[c + 2] - pos[b + 2] * pos[c + 1]) - pos[a + 1] * (pos[b] * pos[c + 2] - pos[b + 2] * pos[c]) + pos[a + 2] * (pos[b] * pos[c + 1] - pos[b + 1] * pos[c]);
  }
  return vol.filter(x => x > 0).length;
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
function voxelize(src, bb, h, cutZ = null) { return surfaceNets(occupancy(src, bb, h, cutZ)); }
/** Which points of an h mm grid around bb are inside src (1) or outside (0). */
function occupancy(src, bb, h, cutZ = null) {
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
  return { f, nx, ny, nz, ox, oy, oz, h };
}
/** The surface between the inside and outside points of a grid: one vertex per cell it crosses. */
function surfaceNets(G) {
  const { nx, ny, nz, ox, oy, oz, h } = G, N = nx * ny * nz, layer = nx * ny, at = (x, y, z) => x + nx * (y + ny * z);
  let f = G.f;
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
function projectOnto(src, from, to, h, old = null, cutZ = null, pinned = null) {
  const tgt = { point: new THREE.Vector3(), faceIndex: 0, distance: 0 }, p = new THREE.Vector3(), oi = src.geometry.index.array, op = src.geometry.attributes.position.array;
  const carry = (v, far) => { // the mask and paint of the nearest old surface (for points out of reach: of the nearest old point)
    if (!old) return;
    if (far) { p.fromArray(pos, v * 3); if (!src.closestPointToPoint(p, tgt)) return; }
    const fi = tgt.faceIndex * 3;
    if (old.mask) mask[v] = Math.max(old.mask[oi[fi]], old.mask[oi[fi + 1]], old.mask[oi[fi + 2]]);
    if (old.paint) { // the colour of the closest corner, so painted borders stay crisp
      let best = oi[fi], bd = Infinity;
      for (let k = 0; k < 3; k++) { const u = oi[fi + k], d = (op[u * 3] - tgt.point.x) ** 2 + (op[u * 3 + 1] - tgt.point.y) ** 2 + (op[u * 3 + 2] - tgt.point.z) ** 2; if (d < bd) { bd = d; best = u; } }
      paint[v] = old.paint[best];
    }
    paintMask(v);
  };
  for (let v = from; v < to; v++) {
    if (pinned?.[v]) { if (old) carry(v, true); continue; } // already placed (on a lasso cut)
    if (cutZ != null && pos[v * 3 + 2] < cutZ + h * 0.75 && nrm[v * 3 + 2] < -0.6) { pos[v * 3 + 2] = cutZ; carry(v, true); continue; }
    p.fromArray(pos, v * 3);
    if (!src.closestPointToPoint(p, tgt, 0, h * 2) || tgt.point.distanceTo(p) > h * 2) { if (old?.paint) carry(v, true); continue; } // too far: a new surface (like a hollow's inside wall)
    pos[v * 3] = tgt.point.x; pos[v * 3 + 1] = tgt.point.y; pos[v * 3 + 2] = cutZ != null ? Math.max(cutZ, tgt.point.z) : tgt.point.z;
    carry(v, false);
  }
}
/** What projectOnto should carry over from the clay as it is now (null if there's no mask and no paint). */
function oldLooks() {
  const m = mask.some(x => x > 0) ? mask : null, pt = paint.some(x => x > 0) ? paint : null;
  return m || pt ? { mask: m, paint: pt } : null;
}
/** Rebuild the whole clay on an h mm grid: even triangles, pieces joined, optionally cut flat at cutZ. */
function rebuild(h, undoable = true, cutZ = null, carve = null, post = null) {
  geo.computeBoundingBox();
  const bb = geo.boundingBox.clone(), big = Math.max(...bb.getSize(new THREE.Vector3()).toArray()) || 1;
  h = Math.min(big / 32, Math.max(big / 220, h));
  if (cutZ != null) bb.min.z = Math.max(bb.min.z, cutZ - h);
  const G = occupancy(bvh, bb, h, cutZ);
  if (carve) carve(G);
  const vox = surfaceNets(G);
  if (!vox) { H?.toast('Nothing left to rebuild there', 'warn'); return false; }
  if (undoable) pushUndo(true);
  const old = oldLooks(), oldBvh = bvh;
  setMesh(vox.P, vox.T);
  relaxRange(1, 0, nV); // spread the new points evenly first
  const pinned = post?.(h, oldBvh) || null; // a lasso cut puts its new face on the lasso walls first
  projectOnto(oldBvh, 0, nV, h, old, cutZ, pinned);
  // a clean rim: anything within half a cell of the cut lies on it; then stand the flat bottom on the bed
  if (cutZ != null) for (let v = 0; v < nV; v++) { if (pos[v * 3 + 2] < cutZ + h * 0.5) pos[v * 3 + 2] = cutZ; pos[v * 3 + 2] -= cutZ; }
  computeAllNormals(); geoChanged(true); placeGrid();
  if (undoable) { markChanged(); status(); }
  return true;
}
/** Squared distance (in cells) from every point of the grid to the nearest outside point
    (exact, Felzenszwalb & Huttenlocher, one axis at a time). */
function distanceToOutside(G) {
  const { f, nx, ny, nz } = G, N = nx * ny * nz, INF = 1e20, d = new Float64Array(N);
  for (let i = 0; i < N; i++) d[i] = f[i] > 0.5 ? INF : 0;
  const n0 = Math.max(nx, ny, nz), g = new Float64Array(n0), out = new Float64Array(n0), v = new Int32Array(n0), z = new Float64Array(n0 + 1);
  const line = (n) => {
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < n; q++) {
      let s = ((g[q] + q * q) - (g[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) { k--; s = ((g[q] + q * q) - (g[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      k++; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; out[q] = (q - v[k]) * (q - v[k]) + g[v[k]]; }
  };
  const axis = (n, count, start, step) => {
    for (let c = 0; c < count; c++) {
      const s0 = start(c);
      for (let q = 0; q < n; q++) g[q] = d[s0 + q * step];
      line(n);
      for (let q = 0; q < n; q++) d[s0 + q * step] = out[q];
    }
  };
  const layer = nx * ny;
  axis(nx, ny * nz, c => c * nx, 1);                                          // along x: one line per (y, z)
  axis(ny, nx * nz, c => (c % nx) + Math.floor(c / nx) * layer, nx);           // along y: one line per (x, z)
  axis(nz, layer, c => c, layer);                                              // along z: one line per (x, y)
  return d;
}
/** Hollow the clay out, leaving walls `wall` mm thick, with an optional drain hole straight down from the cavity. */
function hollow(wall, holeD) {
  deselect(true);
  geo.computeBoundingBox();
  const bb = geo.boundingBox.clone(), big = Math.max(...bb.getSize(new THREE.Vector3()).toArray()) || 1;
  const h = Math.max(big / 200, Math.min(avgEdge(), wall / 2.5));
  if (wall / h < 1.5) { H.toast(`Walls that thin need a smaller sculpt: try at least ${(h * 1.5).toFixed(1)} mm`, 'warn'); return false; }
  const G = occupancy(bvh, bb, h), { f, nx, ny, nz } = G, N = nx * ny * nz, layer = nx * ny;
  const d2 = distanceToOutside(G), w2 = (wall / h) ** 2, cav = new Uint8Array(N);
  let solid = 0, hollowed = 0;
  for (let i = 0; i < N; i++) if (f[i] > 0.5) { solid++; if (d2[i] > w2) { cav[i] = 1; hollowed++; } }
  if (!hollowed) { H.toast('Nothing to hollow: the sculpt is thinner than two walls', 'warn'); return false; }
  for (let i = 0; i < N; i++) if (cav[i]) f[i] = 0;
  let holeOk = false;
  if (holeD > 0) {
    // the lowest layer of the cavity; the hole starts under the cavity cell nearest its middle and runs down out of the clay
    let zc = -1; for (let i = 0; i < N && zc < 0; i++) if (cav[i]) zc = Math.floor(i / layer);
    let sx = 0, sy = 0, n = 0;
    for (let i = zc * layer; i < (zc + 1) * layer; i++) if (cav[i]) { sx += i % nx; sy += Math.floor((i % layer) / nx); n++; }
    let bx = 0, by = 0, bd = Infinity; const mx = sx / n, my = sy / n;
    for (let i = zc * layer; i < (zc + 1) * layer; i++) if (cav[i]) { const x = i % nx, y = Math.floor((i % layer) / nx), dd = (x - mx) ** 2 + (y - my) ** 2; if (dd < bd) { bd = dd; bx = x; by = y; } }
    const r = Math.max(1, holeD / 2 / h), r2 = r * r;
    for (let z = 0; z <= zc; z++) for (let y = Math.floor(by - r); y <= Math.ceil(by + r); y++) for (let x = Math.floor(bx - r); x <= Math.ceil(bx + r); x++) {
      if (x < 0 || y < 0 || x >= nx || y >= ny || (x - bx) ** 2 + (y - by) ** 2 > r2) continue;
      f[x + nx * (y + ny * z)] = 0;
    }
    holeOk = true;
  }
  const vox = surfaceNets(G);
  if (!vox) return false;
  pushUndo(true);
  const old = oldLooks(), oldBvh = bvh;
  setMesh(vox.P, vox.T);
  relaxRange(1, 0, nV);
  projectOnto(oldBvh, 0, nV, Math.min(h, wall * 0.3), old); // the outside goes back on the shape; the inside walls are new (out of reach)
  computeAllNormals(); geoChanged(true); placeGrid(); markChanged(); status();
  H.toast(`Hollowed: walls ${wall} mm${holeOk ? `, ${holeD} mm drain hole underneath` : ''}. About ${Math.round(hollowed / solid * 100)}% less material`);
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
  const n0 = nV, np = new Float32Array(pos.length + vox.P.length), ni = new Uint32Array(idx.length + vox.T.length), nm = new Float32Array(np.length / 3), npt = new Uint8Array(np.length / 3);
  np.set(pos); np.set(vox.P, pos.length);
  ni.set(idx); for (let i = 0; i < vox.T.length; i++) ni[idx.length + i] = vox.T[i] + n0;
  nm.set(mask); npt.set(paint);
  setMesh(np, ni, nm, npt);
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
  const np = new Float32Array((n0 + vs.length) * 3), nm = new Float32Array(n0 + vs.length), npt = new Uint8Array(n0 + vs.length);
  np.set(pos); nm.set(mask); npt.set(paint);
  vs.forEach((v, i) => { const o = (n0 + i) * 3; np[o] = mirrorX ? -pos[v * 3] : pos[v * 3] + shift; np[o + 1] = pos[v * 3 + 1]; np[o + 2] = pos[v * 3 + 2]; nm[n0 + i] = mask[v]; npt[n0 + i] = paint[v]; });
  const faces = [];
  for (let f = 0; f < nF; f++) {
    const a = map[idx[f * 3]]; if (a < 0) continue;
    const bb = map[idx[f * 3 + 1]], c = map[idx[f * 3 + 2]];
    if (mirrorX) faces.push(a, c, bb); else faces.push(a, bb, c); // a mirror turns the triangles inside out, so flip them back
  }
  const ni = new Uint32Array(idx.length + faces.length); ni.set(idx); ni.set(faces, idx.length);
  setMesh(np, ni, nm, npt);
  selectPiece(range(n0, nV));
  markChanged(); status();
}
function deletePiece() {
  if (!piece) return;
  if (piece.verts.length >= nV) return H.toast("That's the only piece: use Start over to replace it", 'warn');
  pushUndo(true);
  const keep = new Int32Array(nV).fill(-1); let n = 0;
  for (let v = 0; v < nV; v++) if (!selMark[v]) keep[v] = n++;
  const np = new Float32Array(n * 3), nm = new Float32Array(n), npt = new Uint8Array(n), faces = [];
  for (let v = 0; v < nV; v++) if (keep[v] >= 0) { np.set(pos.subarray(v * 3, v * 3 + 3), keep[v] * 3); nm[keep[v]] = mask[v]; npt[keep[v]] = paint[v]; }
  for (let f = 0; f < nF; f++) { const a = keep[idx[f * 3]], b = keep[idx[f * 3 + 1]], c = keep[idx[f * 3 + 2]]; if (a >= 0 && b >= 0 && c >= 0) faces.push(a, b, c); }
  setMesh(np, Uint32Array.from(faces), nm, npt);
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
  for (let f = bvhF; f < nF; f++) for (let k = 0; k < 3; k++) { // triangles added since the tree was built
    const v = idx[f * 3 + k]; if (stamp[v] === s) continue; stamp[v] = s;
    const dx = pos[v * 3] - c.x, dy = pos[v * 3 + 1] - c.y, dz = pos[v * 3 + 2] - c.z, d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < r2) out.push(v, Math.sqrt(d2));
  }
  return out;
}
/* brush edges: how the strength fades from the middle (t = 0) to the rim (t = 1) */
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const FALLOFFS = {
  smooth: { label: 'Smooth', f: t => { const x = 1 - t; return x <= 0 ? 0 : x * x * (3 - 2 * x); } },
  round:  { label: 'Round',  f: t => Math.sqrt(Math.max(0, 1 - t * t)) },
  sharp:  { label: 'Sharp',  f: t => Math.pow(Math.max(0, 1 - t), 3) },
  flat:   { label: 'Flat',   f: t => 1 - sstep(0.75, 1, t) },
};
const falloff = t => (FALLOFFS[opt.fall] || FALLOFFS.smooth).f(t);

/* stamps: patterns (height 0..1 over a tile of 1 x 1) pressed in by Clay, Draw, Inflate, Flatten and Mask */
const fract = x => x - Math.floor(x);
const hash2 = (x, y) => fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453);
function vnoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const STAMPS = {
  none:   { label: 'None' },
  scales: { label: 'Scales', f: (x, y) => { // rows of overlapping round scales, each row over the one below
    for (let r = Math.floor(y); r >= Math.floor(y) - 1; r--) {
      const off = (r & 1) * 0.5, cx = Math.round(x - 0.5 - off) + 0.5 + off, dx = (x - cx) / 0.6, dy = (y - r) / 1.15, q = 1 - dx * dx - dy * dy;
      if (q > 0 && y >= r) return Math.sqrt(q);
    }
    return 0;
  } },
  skin:   { label: 'Skin pores', f: (x, y) => { // the skin rises a little, the pores stay down
    const ix = Math.floor(x), iy = Math.floor(y); let d = 9;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const px = ix + i + hash2(ix + i, iy + j), py = iy + j + hash2(iy + j + 7.3, ix + i + 1.9); d = Math.min(d, Math.hypot(x - px, y - py)); }
    return sstep(0.04, 0.24, d) * (0.8 + 0.2 * vnoise(x * 3, y * 3));
  } },
  fabric: { label: 'Fabric', f: (x, y) => { // a basket weave: threads go over and under
    const cx = fract(x), cy = fract(y), even = (Math.floor(x) + Math.floor(y)) & 1;
    return even ? Math.sin(Math.PI * cy) * (0.55 + 0.45 * Math.sin(Math.PI * cx)) : Math.sin(Math.PI * cx) * (0.55 + 0.45 * Math.sin(Math.PI * cy));
  } },
  rock:   { label: 'Rock', f: (x, y) => { // ridged noise
    let s = 0, a = 0.5, k = 1; for (let o = 0; o < 4; o++) { s += a * vnoise(x * k, y * k); a *= 0.5; k *= 2.1; }
    const r = 1 - Math.abs(2 * s / 0.9375 - 1); return r * r;
  } },
  rivets: { label: 'Rivets', f: (x, y) => { const d = Math.hypot(fract(x) - 0.5, fract(y) - 0.5); return Math.sqrt(Math.max(0, 1 - (d / 0.28) ** 2)); } },
  bricks: { label: 'Bricks', f: (x, y) => { // the bricks rise, the mortar lines stay down
    const by = y * 2, row = Math.floor(by), fx = fract(x + (row & 1) * 0.5), fy = fract(by);
    return sstep(0.02, 0.08, Math.min(fx, 1 - fx, fy * 0.5, (1 - fy) * 0.5));
  } },
};
const STAMPABLE = new Set(['clay', 'draw', 'inflate', 'flatten', 'mask', 'paint']);
const LOOKS = new Set(['mask', 'paint']); // brushes that change colours, not the shape
/** The stamp's height under vertex v for this stroke (the pattern stays put on the clay from dab to dab).
    For a symmetry copy, the vertex is first taken back to where the original dab is. */
function stampAt(v, op) {
  const fr = stroke?.frame; if (!fr) return 1;
  let x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
  if (op) { const zz = z - midZ, X = op[0] * x + op[3] * y + op[6] * zz, Y = op[1] * x + op[4] * y + op[7] * zz; z = op[2] * x + op[5] * y + op[8] * zz + midZ; x = X; y = Y; }
  return fr.fn((x * fr.T.x + y * fr.T.y + z * fr.T.z) / fr.sc, (x * fr.B.x + y * fr.B.y + z * fr.B.z) / fr.sc);
}

/* symmetry: every dab is copied by mirrors in X (left/right), Y (front/back) and Z (top/bottom, about the middle
   height of the clay) and by radial copies around the up axis. Each copy is a 3 x 3 matrix (row by row). */
let midZ = 0;
function symOps() {
  const out = [], seen = new Set(), n = Math.max(1, opt.radial | 0);
  for (let k = 0; k < n; k++) {
    const a = 2 * Math.PI * k / n, c = Math.cos(a), s = Math.sin(a);
    for (const sx of opt.sym ? [1, -1] : [1]) for (const sy of opt.symY ? [1, -1] : [1]) for (const sz of opt.symZ ? [1, -1] : [1]) {
      const m = [c * sx, -s * sy, 0, s * sx, c * sy, 0, 0, 0, sz], key = m.map(x => Math.round(x * 1e4)).join();
      if (seen.has(key)) continue; seen.add(key);
      if (k === 0 && sx === 1 && sy === 1 && sz === 1) continue; // the dab itself
      out.push(m);
    }
  }
  return out;
}
const opPoint = (m, p, out = new THREE.Vector3()) => { const x = p.x, y = p.y, z = p.z - midZ; return out.set(m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z + midZ); };
const opDir = (m, p, out = new THREE.Vector3()) => out.set(m[0] * p.x + m[1] * p.y + m[2] * p.z, m[3] * p.x + m[4] * p.y + m[5] * p.z, m[6] * p.x + m[7] * p.y + m[8] * p.z);
const tmpV = new THREE.Vector3(), N = new THREE.Vector3(), C = new THREE.Vector3();

/** One dab of the brush at c (radius R). Returns the vertices it moved. */
function dab(brush, c, R, strength, sign, op = null) {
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
  if (stroke?.frame && STAMPABLE.has(brush)) for (let i = 0; i < verts.length; i++) w[i] *= stampAt(verts[i], op); // press the stamp in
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
    case 'paint': { // a colour is all or nothing per point, so the border sits where the brush is a third strong
      const cc = sign > 0 ? opt.colour : 0;
      for (let i = 0; i < verts.length; i++) { const v = verts[i]; if (w[i] > 0.33 && paint[v] !== cc) { paint[v] = cc; paintMask(v); } }
      break;
    }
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
function snapshot(topo) { const s = { pos: pos.slice(), mask: mask.slice(), paint: paint.slice() }; if (topo) { s.idx = idx.slice(); s.topo = true; } return s; }
// at most 30 steps, and at most about 600 MB of copies (detailed clay with "Add detail" on keeps a full copy per stroke)
const snapBytes = s => s.pos.byteLength + s.mask.byteLength + s.paint.byteLength + (s.idx ? s.idx.byteLength : 0);
function pushUndo(topo) {
  undoStack.push(snapshot(topo)); redoStack.length = 0;
  let total = undoStack.reduce((t, s) => t + snapBytes(s), 0);
  while (undoStack.length > 1 && (undoStack.length > 30 || total > 6e8)) total -= snapBytes(undoStack.shift());
}
function restore(s) {
  deselect(true);
  if (s.topo || s.pos.length !== pos.length) setMesh(s.pos.slice(), s.idx.slice(), s.mask.slice(), s.paint.slice());
  else { check = null; pos.set(s.pos); mask.set(s.mask); paint.set(s.paint); for (let v = 0; v < nV; v++) paintMask(v); computeAllNormals(); geoChanged(true); }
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
  let hit = bvh.raycastFirst(raycaster.ray, THREE.DoubleSide);
  for (let f = bvhF; f < nF; f++) { // triangles added since the tree was built
    const a = idx[f * 3], b = idx[f * 3 + 1], c = idx[f * 3 + 2];
    triA.fromArray(pos, a * 3); triB.fromArray(pos, b * 3); triC.fromArray(pos, c * 3);
    const p = raycaster.ray.intersectTriangle(triA, triB, triC, false, triP);
    if (!p) continue;
    const d = raycaster.ray.origin.distanceTo(p);
    if (!hit || d < hit.distance) hit = { point: p.clone(), distance: d, face: { a, b, c }, faceIndex: f };
  }
  return hit;
}
const triA = new THREE.Vector3(), triB = new THREE.Vector3(), triC = new THREE.Vector3(), triP = new THREE.Vector3();
/** The brush radius in mm at a point (the brush size is set in screen pixels, like Nomad). */
function worldRadius(p) {
  const d = camera.position.distanceTo(p), hpx = canvas.clientHeight || 600;
  return opt.radius * (2 * d * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / hpx;
}
/** Pen pressure (0..1); a mouse or finger always counts as full pressure. */
const pressureOf = e => (e.pointerType === 'pen' && e.pressure > 0 ? Math.min(1, e.pressure) : 1);
let stroke = null;
function strokeBrush(e) { return e.shiftKey ? 'smooth' : opt.brush; }
function strokeSign(e) { return (e.ctrlKey || e.metaKey || opt.dig) ? -1 : 1; }
const DYN = new Set(['clay', 'draw', 'inflate', 'flatten', 'crease', 'pinch']); // brushes that add detail as they go

function startStroke(e, hit) {
  const brush = strokeBrush(e), R = worldRadius(hit.point), p = pressureOf(e), dyn = opt.dyn && DYN.has(brush);
  if (check) { hideCheck(); renderPanel(); } // the check overlay is out of date once the clay changes
  pushUndo(dyn); // adding detail changes the triangles, so undo keeps them too
  stroke = { brush, sign: strokeSign(e), R, lastX: e.clientX, lastY: e.clientY, lastP: p, moved: new Set(), ops: symOps(), dyn, lastRefine: 0 };
  const st = STAMPS[opt.stamp];
  if (st?.f && STAMPABLE.has(brush)) {
    // the stamp is laid on the side of the model the stroke starts on (top, front or side), on a fixed grid, so
    // strokes next to each other line up; one tile is about half the brush across
    const f = hit.face, n = new THREE.Vector3(0, 0, 1);
    if (f) n.set(nrm[f.a * 3] + nrm[f.b * 3] + nrm[f.c * 3], nrm[f.a * 3 + 1] + nrm[f.b * 3 + 1] + nrm[f.c * 3 + 1], nrm[f.a * 3 + 2] + nrm[f.b * 3 + 2] + nrm[f.c * 3 + 2]);
    const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
    const [T, B] = az >= ax && az >= ay ? [[1, 0, 0], [0, 1, 0]] : ax >= ay ? [[0, 1, 0], [0, 0, 1]] : [[1, 0, 0], [0, 0, 1]];
    stroke.frame = { fn: st.f, T: new THREE.Vector3(...T), B: new THREE.Vector3(...B), sc: Math.max(0.2, R * 0.45 * opt.stampSize) };
  }
  if (brush === 'grab') {
    const take = (c) => { const g = gather(c, R), list = []; for (let i = 0; i < g.length; i += 2) { const v = g[i]; list.push(v, falloff(g[i + 1] / R) * (1 - mask[v]), pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]); } return list; };
    stroke.start = hit.point.clone();
    stroke.plane = new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()), hit.point);
    stroke.sets = [[null, take(hit.point)]];
    for (const m of stroke.ops) { const c2 = opPoint(m, hit.point); if (c2.distanceTo(hit.point) > R * 0.1) stroke.sets.push([m, take(c2)]); }
  } else {
    if (dyn) refineAt([hit.point], R);
    applyAt(hit, p);
  }
}
/** The dab and its symmetry copies. */
function applyAt(hit, p) {
  const s = stroke, add = v => s.moved.add(v);
  const R = s.R * (opt.pSize ? 0.2 + 0.8 * p : 1), st = opt.strength * (opt.pStr ? p : 1);
  dab(s.brush, hit.point, R, st, s.sign).forEach(add);
  for (const m of s.ops) {
    const c2 = opPoint(m, hit.point);
    if (c2.distanceTo(hit.point) > R * 0.04 || LOOKS.has(s.brush)) dab(s.brush, c2, R, st, s.sign, m).forEach(add); // on the mirror plane the dab covers both sides already
  }
}
/** Detail where the brush is about to go (and at its symmetry copies). */
function refineAt(points, R) {
  const all = [];
  for (const p of points) { all.push(p); for (const m of stroke.ops) all.push(opPoint(m, p)); }
  refine(all, R, Math.max((2 * R) / opt.dynDetail, 0.02));
}
function moveStroke(e) {
  const s = stroke;
  if (s.brush === 'grab') {
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const q = raycaster.ray.intersectPlane(s.plane, new THREE.Vector3()); if (!q) return;
    const d = q.sub(s.start), touched = [], dm = new THREE.Vector3();
    for (const [m, list] of s.sets) {
      const dd = m ? opDir(m, d, dm) : d;
      for (let i = 0; i < list.length; i += 5) {
        const v = list[i], k = list[i + 1];
        pos[v * 3] = list[i + 2] + dd.x * k; pos[v * 3 + 1] = list[i + 3] + dd.y * k; pos[v * 3 + 2] = list[i + 4] + dd.z * k;
        touched.push(v);
      }
    }
    updateNormals(touched); geoChanged(false); return;
  }
  // dabs along the path, about a quarter of the brush apart (pen pressure blends between them)
  const dx = e.clientX - s.lastX, dy = e.clientY - s.lastY, dist = Math.hypot(dx, dy), p1 = pressureOf(e);
  const spacing = Math.max(2, opt.radius * 0.22);
  if (dist < spacing) return;
  const steps = Math.floor(dist / spacing), hits = [];
  for (let i = 1; i <= steps; i++) { const t = i / steps, hit = pick(s.lastX + dx * t, s.lastY + dy * t); if (hit) hits.push([hit.point, s.lastP + (p1 - s.lastP) * t]); }
  if (s.dyn && hits.length && performance.now() - s.lastRefine > Math.max(70, nF / 5000)) { // each refine rebuilds the search tree, so not every move (less often on big clay)
    refineAt(hits.map(h => h[0]), Math.max(...hits.map(h => worldRadius(h[0]))));
    s.lastRefine = performance.now();
  }
  for (const [point, pr] of hits) { s.R = worldRadius(point); applyAt({ point }, pr); }
  s.lastX = e.clientX; s.lastY = e.clientY; s.lastP = p1;
  updateNormals(s.moved); geoChanged(LOOKS.has(s.brush));
}
function endStroke() {
  if (!stroke) return;
  if (stroke.brush === 'grab') { const all = []; stroke.sets.forEach(([, l]) => { for (let i = 0; i < l.length; i += 5) all.push(l[i]); }); updateNormals(all); }
  stroke = null;
  fullBuild();
  geoChanged(true); placeGrid(); markChanged(); status();
}

/* ---------------- detail where you brush (dynamic topology) ---------------- */
// Before the dabs, edges under the brush longer than L are split in two (longest first, the new point lifted onto
// the curve of the surface), so the brush always has enough points to shape. It only adds: Remesh evens it out.
const MAX_TRIS = 1500000;
class Heap { // the largest key first
  constructor() { this.k = []; this.v = []; }
  get size() { return this.k.length; }
  push(key, val) {
    const k = this.k, v = this.v; let i = k.length; k.push(key); v.push(val);
    while (i > 0) { const p = (i - 1) >> 1; if (k[p] >= key) break; k[i] = k[p]; v[i] = v[p]; i = p; }
    k[i] = key; v[i] = val;
  }
  pop() {
    const k = this.k, v = this.v, top = v[0], lk = k.pop(), lv = v.pop(), n = k.length;
    if (n) {
      let i = 0;
      for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && k[c + 1] > k[c]) c++; if (k[c] <= lk) break; k[i] = k[c]; v[i] = v[c]; i = c; }
      k[i] = lk; v[i] = lv;
    }
    return top;
  }
}
function refine(centres, R, L) {
  if (nF >= MAX_TRIS) {
    if (!refine.warned) { refine.warned = true; H?.toast('The clay is at its detail limit (1.5 million triangles): Remesh or Reduce it to add more', 'warn'); }
    return false;
  }
  const R2 = (R * 1.15) ** 2, L2 = L * L;
  const near = (x, y, z) => { for (const c of centres) if ((x - c.x) ** 2 + (y - c.y) ** 2 + (z - c.z) ** 2 < R2) return true; return false; };
  const P = [], NN = [], M = [], PT = [], NF = [], vf = new Map();
  let nv = nV, nf = nF;
  const px = (v, k) => (v < nV ? pos[v * 3 + k] : P[(v - nV) * 3 + k]);
  const nx = (v, k) => (v < nV ? nrm[v * 3 + k] : NN[(v - nV) * 3 + k]);
  const fv = (f, k) => (f < nF ? idx[f * 3 + k] : NF[(f - nF) * 3 + k]);
  const setFv = (f, k, v) => { if (f < nF) idx[f * 3 + k] = v; else NF[(f - nF) * 3 + k] = v; };
  const facesOf = v => { let l = vf.get(v); if (!l) { l = v < nV ? Array.from(vfList.subarray(vfStart[v], vfStart[v + 1])) : []; vf.set(v, l); } return l; };
  const len2 = (a, b) => (px(a, 0) - px(b, 0)) ** 2 + (px(a, 1) - px(b, 1)) ** 2 + (px(a, 2) - px(b, 2)) ** 2;
  const heap = new Heap(), KEY = 4194304;
  const offer = (a, b) => {
    const l = len2(a, b);
    if (l > L2 && near((px(a, 0) + px(b, 0)) / 2, (px(a, 1) + px(b, 1)) / 2, (px(a, 2) + px(b, 2)) / 2)) heap.push(l, a < b ? a * KEY + b : b * KEY + a);
  };
  const seen = new Set();
  for (const c of centres) {
    const g = gather(c, R * 1.15);
    for (let i = 0; i < g.length; i += 2) {
      const v = g[i];
      for (let j = vfStart[v]; j < vfStart[v + 1]; j++) {
        const f = vfList[j];
        for (let k = 0; k < 3; k++) { const a = idx[f * 3 + k], b = idx[f * 3 + (k + 1) % 3], key = a < b ? a * KEY + b : b * KEY + a; if (!seen.has(key)) { seen.add(key); offer(a, b); } }
      }
    }
  }
  if (!heap.size) return false;
  let splits = 0;
  while (heap.size && splits < 30000 && nf < MAX_TRIS) {
    const key = heap.pop(), a = Math.floor(key / KEY), b = key % KEY;
    if (len2(a, b) <= L2) continue;
    // the two faces on the edge: f1 runs a -> b (third corner c), f2 runs b -> a (third corner d)
    let f1 = -1, f2 = -1, c = -1, d = -1, i1 = -1, i2 = -1, n = 0;
    for (const f of facesOf(a)) {
      let ia = -1, ib = -1;
      for (let k = 0; k < 3; k++) { const u = fv(f, k); if (u === a) ia = k; else if (u === b) ib = k; }
      if (ib < 0 || ia < 0) continue;
      n++;
      if ((ia + 1) % 3 === ib) { f1 = f; i1 = ib; c = fv(f, (ib + 1) % 3); } else { f2 = f; i2 = ia; d = fv(f, (ia + 1) % 3); }
    }
    if (n !== 2 || f1 < 0 || f2 < 0) continue; // not a plain edge between two faces: leave it
    // the new point: the middle of the edge, lifted by the bend of the normals (exact on a sphere)
    const ex = px(b, 0) - px(a, 0), ey = px(b, 1) - px(a, 1), ez = px(b, 2) - px(a, 2);
    let mx = nx(a, 0) + nx(b, 0), my = nx(a, 1) + nx(b, 1), mz = nx(a, 2) + nx(b, 2); const ml = Math.hypot(mx, my, mz) || 1; mx /= ml; my /= ml; mz /= ml;
    const lift = (ex * (nx(b, 0) - nx(a, 0)) + ey * (nx(b, 1) - nx(a, 1)) + ez * (nx(b, 2) - nx(a, 2))) / 8;
    const m = nv++;
    P.push((px(a, 0) + px(b, 0)) / 2 + mx * lift, (px(a, 1) + px(b, 1)) / 2 + my * lift, (px(a, 2) + px(b, 2)) / 2 + mz * lift);
    NN.push(mx, my, mz);
    M.push(((a < nV ? mask[a] : M[a - nV]) + (b < nV ? mask[b] : M[b - nV])) / 2);
    PT.push(a < nV ? paint[a] : PT[a - nV]);
    setFv(f1, i1, m); const g1 = nf++; NF.push(m, b, c);
    setFv(f2, i2, m); const g2 = nf++; NF.push(m, a, d);
    const fa = facesOf(a), fb = facesOf(b);
    fa.splice(fa.indexOf(f2), 1, g2); fb.splice(fb.indexOf(f1), 1, g1);
    facesOf(c).push(g1); facesOf(d).push(g2); vf.set(m, [f1, g1, f2, g2]);
    offer(a, m); offer(m, b); offer(c, m); offer(d, m);
    splits++;
  }
  if (!splits) return false;
  const np = new Float32Array(nv * 3), ni = new Uint32Array(nf * 3), nm = new Float32Array(nv), npt = new Uint8Array(nv);
  np.set(pos); np.set(P, nV * 3); ni.set(idx); ni.set(NF, nF * 3); nm.set(mask); nm.set(M, nV); npt.set(paint); npt.set(PT, nV);
  if (nf - bvhF > Math.max(20000, bvhF * 0.05)) setMesh(np, ni, nm, npt); // many new triangles: a fresh search tree now
  else growMesh(np, ni, nm, npt);
  return true;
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
    if (opt.brush === 'lasso') {
      if (e.altKey) { orbit.enabled = true; return; } // Alt+drag turns the view
      e.preventDefault(); e.stopPropagation(); orbit.enabled = false;
      try { canvas.setPointerCapture(e.pointerId); } catch { }
      lasso = { pts: [[e.clientX, e.clientY]], sign: strokeSign(e) };
      drawLasso();
      return;
    }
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
    startStroke(e, hit); updateNormals(stroke.moved); geoChanged(LOOKS.has(stroke.brush));
  }, true);
  canvas.addEventListener('pointermove', e => {
    lastMouse = [e.clientX, e.clientY];
    if (adj) return;
    if (lasso) { const l = lasso.pts.at(-1); if (Math.hypot(e.clientX - l[0], e.clientY - l[1]) > 3) { lasso.pts.push([e.clientX, e.clientY]); drawLasso(); } return; }
    if (stroke) moveStroke(e);
    hoverAt(e.clientX, e.clientY);
  });
  window.addEventListener('pointermove', e => { if (adj) { lastMouse ??= [e.clientX, e.clientY]; moveAdjust(e.clientX); } });
  const up = e => {
    if (lasso) { const l = lasso; lasso = null; drawLasso(); try { canvas.releasePointerCapture(e.pointerId); } catch { } if (e.type === 'pointerup') finishLasso(l); }
    if (stroke) { endStroke(); try { canvas.releasePointerCapture(e.pointerId); } catch { } }
    if (!gizmo?.dragging) orbit.enabled = true;
  };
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
    if ((opt.brush === 'move' || opt.brush === 'lasso') && !adj) return;
    const hit = pick(...hoverAt.q);
    if (!hit) return;
    const R = stroke ? stroke.R : worldRadius(hit.point), v = hit.face, n = new THREE.Vector3(0, 0, 1);
    if (v) n.set(nrm[v.a * 3] + nrm[v.b * 3] + nrm[v.c * 3], nrm[v.a * 3 + 1] + nrm[v.b * 3 + 1] + nrm[v.c * 3 + 1], nrm[v.a * 3 + 2] + nrm[v.b * 3 + 2] + nrm[v.c * 3 + 2]).normalize();
    const put = (r, p, nn) => { r.visible = true; r.position.copy(p).addScaledVector(nn, R * 0.02); r.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), nn); r.scale.setScalar(R); };
    put(ring(0), hit.point, n);
    symOps().forEach((m, i) => put(ring(i + 1), opPoint(m, hit.point), opDir(m, n)));
  });
}
/** Brush ring i (0 is the brush, the others its symmetry copies), made when first needed. */
let ringGeo = null;
function ring(i) {
  while (rings.length <= i) {
    ringGeo ??= new THREE.RingGeometry(0.96, 1, 64);
    const first = !rings.length, r = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: first ? 0xffffff : 0x9ed8ff, transparent: true, opacity: first ? 0.9 : 0.55, depthTest: false, side: THREE.DoubleSide }));
    r.renderOrder = 10; r.visible = false; scene.add(r); rings.push(r);
  }
  return rings[i];
}

/* ---------------- lasso ---------------- */
let lasso = null, lassoEl = null, refEl = null;
function drawLasso() {
  if (!lassoEl) return;
  const w = view.clientWidth, h = view.clientHeight;
  if (lassoEl.width !== w || lassoEl.height !== h) { lassoEl.width = w; lassoEl.height = h; }
  const g = lassoEl.getContext('2d'); g.clearRect(0, 0, w, h);
  if (!lasso || lasso.pts.length < 2) return;
  const r = view.getBoundingClientRect();
  g.beginPath(); lasso.pts.forEach(([x, y], i) => (i ? g.lineTo(x - r.left, y - r.top) : g.moveTo(x - r.left, y - r.top))); g.closePath();
  g.fillStyle = lasso.sign < 0 || opt.lasso === 'cut' ? 'rgba(255,120,100,.2)' : 'rgba(158,216,255,.2)'; g.fill();
  g.setLineDash([6, 4]); g.lineWidth = 1.5; g.strokeStyle = '#fff'; g.stroke();
}
/** For points in 3D: is it inside the lasso on screen (or, with symmetry on, is one of its copies)? Goes right through the clay. */
function lassoTest(pts) {
  const r = canvas.getBoundingClientRect(), S = 0.5, w = Math.max(1, Math.round(r.width * S)), h = Math.max(1, Math.round(r.height * S));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo((x - r.left) * S, (y - r.top) * S) : g.moveTo((x - r.left) * S, (y - r.top) * S))); g.closePath(); g.fill();
  const img = g.getImageData(0, 0, w, h).data;
  camera.updateMatrixWorld();
  const m = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements, ops = symOps(), q = new THREE.Vector3(), p = new THREE.Vector3();
  const one = (x, y, z) => {
    const cw = m[3] * x + m[7] * y + m[11] * z + m[15]; if (cw <= 1e-6) return false;
    const sx = ((m[0] * x + m[4] * y + m[8] * z + m[12]) / cw * 0.5 + 0.5) * w, sy = (0.5 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / cw * 0.5) * h;
    if (sx < 0 || sy < 0 || sx >= w || sy >= h) return false;
    return img[((sy | 0) * w + (sx | 0)) * 4 + 3] > 127;
  };
  return (x, y, z) => {
    if (one(x, y, z)) return true;
    for (const op of ops) { opPoint(op, p.set(x, y, z), q); if (one(q.x, q.y, q.z)) return true; } // the copies form a group, so this covers them all
    return false;
  };
}
/** After a lasso cut: points of the new cut face lie flat on the lasso's walls (each wall is the plane through the
    eye and one side of the lasso), so the cut comes out clean instead of stepped like the voxels. */
function lassoWalls(pts) {
  const r = canvas.getBoundingClientRect(), eye = camera.position.clone(), n = pts.length;
  camera.updateMatrixWorld();
  const m = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements;
  const dir = ([x, y]) => new THREE.Vector3(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1, 0.5).unproject(camera).sub(eye).normalize();
  const D = pts.map(dir), segs = [];
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n], nn = new THREE.Vector3().crossVectors(D[i], D[(i + 1) % n]);
    if (nn.lengthSq() < 1e-14) continue;
    segs.push({ ax: a[0], ay: a[1], bx: b[0], by: b[1], n: nn.normalize() });
  }
  const screen = (x, y, z, out) => {
    const cw = m[3] * x + m[7] * y + m[11] * z + m[15]; if (cw <= 1e-6) return false;
    out[0] = r.left + ((m[0] * x + m[4] * y + m[8] * z + m[12]) / cw * 0.5 + 0.5) * r.width;
    out[1] = r.top + (0.5 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / cw * 0.5) * r.height;
    return true;
  };
  return (h, src) => {
    const ops = [null, ...symOps()], p = new THREE.Vector3(), q = new THREE.Vector3(), s = [0, 0], pinned = new Uint8Array(nV);
    const nw = new THREE.Vector3(), nf = new THREE.Vector3(), tgt = { point: new THREE.Vector3(), faceIndex: 0, distance: 0 };
    for (let v = 0; v < nV; v++) {
      p.fromArray(pos, v * 3);
      let bestD = Infinity, bestOp = null, bestN = null;
      for (const op of ops) {
        if (op) opPoint(op, p, q); else q.copy(p);
        if (!screen(q.x, q.y, q.z, s)) continue;
        let near = null, nd = Infinity; // the side of the lasso nearest on screen
        for (const g of segs) {
          const vx = g.bx - g.ax, vy = g.by - g.ay, t = Math.max(0, Math.min(1, ((s[0] - g.ax) * vx + (s[1] - g.ay) * vy) / (vx * vx + vy * vy || 1)));
          const dd = (g.ax + vx * t - s[0]) ** 2 + (g.ay + vy * t - s[1]) ** 2; if (dd < nd) { nd = dd; near = g; }
        }
        if (!near) continue;
        const d = (q.x - eye.x) * near.n.x + (q.y - eye.y) * near.n.y + (q.z - eye.z) * near.n.z;
        if (Math.abs(d) < Math.abs(bestD)) { bestD = d; bestOp = op; bestN = near.n; }
      }
      if (!(Math.abs(bestD) < h * 1.2)) continue;
      // the wall as a plane in the clay's own space: nw . p + cw = 0 (for a symmetry copy M: nw = M^T n,
      // as the copies are rotations and mirrors about (0, 0, midZ))
      const o = bestOp, n = bestN;
      if (o) nw.set(o[0] * n.x + o[3] * n.y + o[6] * n.z, o[1] * n.x + o[4] * n.y + o[7] * n.z, o[2] * n.x + o[5] * n.y + o[8] * n.z); else nw.copy(n);
      const cw = o ? -nw.z * midZ + (n.x * -eye.x + n.y * -eye.y + n.z * (midZ - eye.z)) : -(n.x * eye.x + n.y * eye.y + n.z * eye.z);
      const onWall = () => p.addScaledVector(nw, -(nw.x * p.x + nw.y * p.y + nw.z * p.z + cw));
      onWall();
      // on the rim the point belongs on the old surface too: go back and forth to where the two meet
      // (and a point of the wall never sticks out past the old surface): the nearest point of the line where the
      // wall plane meets the old surface's tangent plane, a few times over for curved surfaces
      if (src) for (let k = 0; k < 3 && src.closestPointToPoint(p, tgt, 0, h * 2); k++) {
        const d = tgt.point.distanceTo(p); if (d > h * 2 || d < 1e-5) break;
        const oi = src.geometry.index.array, op = src.geometry.attributes.position.array, f = tgt.faceIndex * 3, a = oi[f] * 3, b = oi[f + 1] * 3, c = oi[f + 2] * 3;
        const ux = op[b] - op[a], uy = op[b + 1] - op[a + 1], uz = op[b + 2] - op[a + 2], vx = op[c] - op[a], vy = op[c + 1] - op[a + 1], vz = op[c + 2] - op[a + 2];
        nf.set(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx).normalize();
        const outside = (p.x - tgt.point.x) * nf.x + (p.y - tgt.point.y) * nf.y + (p.z - tgt.point.z) * nf.z > 0;
        if (!outside && d > h * 0.8) break; // a point of the cut face, inside the clay: it stays on the wall
        const cc = nw.dot(nf), det = 1 - cc * cc;
        if (det < 1e-4) { p.copy(tgt.point); break; } // the wall runs along the surface here
        const r1 = nw.x * p.x + nw.y * p.y + nw.z * p.z + cw, r2 = nf.x * (p.x - tgt.point.x) + nf.y * (p.y - tgt.point.y) + nf.z * (p.z - tgt.point.z);
        const al = (r1 - cc * r2) / det, be = (r2 - cc * r1) / det;
        p.addScaledVector(nw, -al).addScaledVector(nf, -be);
      }
      pos[v * 3] = p.x; pos[v * 3 + 1] = p.y; pos[v * 3 + 2] = p.z; pinned[v] = 1;
    }
    return pinned;
  };
}
async function finishLasso(l) {
  let area = 0; const P = l.pts;
  for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; area += a[0] * b[1] - b[0] * a[1]; }
  if (P.length < 3 || Math.abs(area) / 2 < 40) return; // a click, not a lasso
  const inside = lassoTest(P), mode = opt.lasso;
  let any = 0;
  const hit = new Uint8Array(nV);
  for (let v = 0; v < nV; v++) if (inside(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2])) { hit[v] = 1; any++; }
  if (!any) return H.toast("The lasso didn't catch any clay", 'warn');
  if (mode === 'mask' || mode === 'paint') {
    pushUndo(false); hideCheck();
    const cc = l.sign > 0 ? opt.colour : 0;
    for (let v = 0; v < nV; v++) {
      if (!hit[v]) continue;
      if (mode === 'mask') mask[v] = l.sign > 0 ? 1 : 0;
      else if (mask[v] < 0.5) paint[v] = cc; // masked clay keeps its colour
      paintMask(v);
    }
    geoChanged(true); markChanged(); renderPanel(); status();
    return;
  }
  const keep = mode === 'keep';
  if (!keep && any === nV) return H.toast('That would cut away all the clay', 'warn');
  if (keep && any === nV) return H.toast('All the clay is inside the lasso already', 'warn');
  deselect(true);
  const walls = lassoWalls(P);
  setStatus(keep ? 'Keeping the part inside…' : 'Cutting…'); await tick();
  const ok = rebuild(avgEdge(), true, null, G => {
    const { f, nx, ny, nz, ox, oy, oz, h } = G;
    for (let z = 0, i = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++, i++) if (f[i] && inside(ox + x * h, oy + y * h, oz + z * h) !== keep) f[i] = 0;
  }, walls);
  if (ok) H.toast(keep ? 'Kept only the part inside the lasso' : 'Cut away the part inside the lasso');
  renderPanel(); status();
}

/* ---------------- reduce: fewer triangles where the surface is plain (quadric error edge collapse) ---------------- */
/** Keep about keepFrac of the triangles. Painted borders stay where they are and masked clay keeps all its detail. */
function reduce(keepFrac) {
  const target = Math.max(500, Math.round(nF * keepFrac));
  if (target >= nF) return 0;
  const V = nV, P = Float64Array.from(pos), Q = new Float64Array(V * 10), dead = new Uint8Array(V), ver = new Uint32Array(V);
  const F = Uint32Array.from(idx), fdead = new Uint8Array(nF), vf = new Array(V), lock = new Uint8Array(V);
  for (let v = 0; v < V; v++) { vf[v] = Array.from(vfList.subarray(vfStart[v], vfStart[v + 1])); if (mask[v] > 0.5) lock[v] = 1; }
  for (let f = 0; f < nF; f++) {
    const a = F[f * 3] * 3, b = F[f * 3 + 1] * 3, c = F[f * 3 + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz); if (!l) continue;
    nx /= l; ny /= l; nz /= l; const d = -(nx * P[a] + ny * P[a + 1] + nz * P[a + 2]), w = l / 2;
    const q = [nx * nx, nx * ny, nx * nz, nx * d, ny * ny, ny * nz, ny * d, nz * nz, nz * d, d * d];
    for (const v of [a / 3, b / 3, c / 3]) for (let k = 0; k < 10; k++) Q[v * 10 + k] += q[k] * w;
  }
  const q = new Float64Array(10), X = [0, 0, 0];
  const err = (x, y, z) => q[0] * x * x + 2 * q[1] * x * y + 2 * q[2] * x * z + 2 * q[3] * x + q[4] * y * y + 2 * q[5] * y * z + 2 * q[6] * y + q[7] * z * z + 2 * q[8] * z + q[9];
  const cost = (a, b) => { // the best place for the joined point and how far off the old planes it is
    for (let k = 0; k < 10; k++) q[k] = Q[a * 10 + k] + Q[b * 10 + k];
    const det = q[0] * (q[4] * q[7] - q[5] * q[5]) - q[1] * (q[1] * q[7] - q[5] * q[2]) + q[2] * (q[1] * q[5] - q[4] * q[2]);
    const tr = (q[0] + q[4] + q[7]) / 3;
    if (Math.abs(det) > 1e-6 * tr * tr * tr) { // a clear corner to snap to (flat or creased areas fall through)
      const bx = -q[3], by = -q[6], bz = -q[8];
      X[0] = (bx * (q[4] * q[7] - q[5] * q[5]) - q[1] * (by * q[7] - q[5] * bz) + q[2] * (by * q[5] - q[4] * bz)) / det;
      X[1] = (q[0] * (by * q[7] - q[5] * bz) - bx * (q[1] * q[7] - q[5] * q[2]) + q[2] * (q[1] * bz - by * q[2])) / det;
      X[2] = (q[0] * (q[4] * bz - by * q[5]) - q[1] * (q[1] * bz - by * q[2]) + bx * (q[1] * q[5] - q[4] * q[2])) / det;
      // don't let it fly off: stay near the edge
      const mx = (P[a * 3] + P[b * 3]) / 2, my = (P[a * 3 + 1] + P[b * 3 + 1]) / 2, mz = (P[a * 3 + 2] + P[b * 3 + 2]) / 2;
      const el = Math.hypot(P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1], P[a * 3 + 2] - P[b * 3 + 2]);
      if (Math.hypot(X[0] - mx, X[1] - my, X[2] - mz) <= el) return Math.max(0, err(X[0], X[1], X[2]));
    }
    let best = Infinity;
    for (const t of [0, 0.5, 1]) {
      const x = P[a * 3] + (P[b * 3] - P[a * 3]) * t, y = P[a * 3 + 1] + (P[b * 3 + 1] - P[a * 3 + 1]) * t, z = P[a * 3 + 2] + (P[b * 3 + 2] - P[a * 3 + 2]) * t, e = err(x, y, z);
      if (e < best) { best = e; X[0] = x; X[1] = y; X[2] = z; }
    }
    return Math.max(0, best);
  };
  const heap = new Heap(), EA = [], EB = [], EVA = [], EVB = [];
  const push = (a, b) => {
    if (lock[a] || lock[b] || paint[a] !== paint[b]) return; // painted borders and masked clay stay as they are
    const e = EA.length; EA.push(a); EB.push(b); EVA.push(ver[a]); EVB.push(ver[b]);
    heap.push(-cost(a, b), e);
  };
  for (let f = 0; f < nF; f++) for (let k = 0; k < 3; k++) { const a = F[f * 3 + k], b = F[f * 3 + (k + 1) % 3]; if (a < b) push(a, b); }
  const nbrs = v => { const s = new Set(); for (const f of vf[v]) for (let k = 0; k < 3; k++) { const u = F[f * 3 + k]; if (u !== v) s.add(u); } return s; };
  const fnorm = (f, sub, x, y, z, out) => { // the face's normal, with vertex `sub` moved to (x, y, z)
    const p = k => { const u = F[f * 3 + k]; return u === sub ? [x, y, z] : [P[u * 3], P[u * 3 + 1], P[u * 3 + 2]]; };
    const A = p(0), B = p(1), Cc = p(2), ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2], vx = Cc[0] - A[0], vy = Cc[1] - A[1], vz = Cc[2] - A[2];
    out[0] = uy * vz - uz * vy; out[1] = uz * vx - ux * vz; out[2] = ux * vy - uy * vx; return out;
  };
  const n0 = [0, 0, 0], n1 = [0, 0, 0];
  const flips = (v, other, x, y, z) => {
    for (const f of vf[v]) {
      let both = false; for (let k = 0; k < 3; k++) if (F[f * 3 + k] === other) both = true;
      if (both) continue;
      fnorm(f, -1, 0, 0, 0, n0); fnorm(f, v, x, y, z, n1);
      const d = n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2], l = Math.hypot(...n0) * Math.hypot(...n1);
      if (!l || d < 0.2 * l) return true; // the face would turn over (or turn sharply)
    }
    return false;
  };
  let alive = nF;
  while (alive > target && heap.size) {
    const e = heap.pop(), a = EA[e], b = EB[e];
    if (dead[a] || dead[b] || ver[a] !== EVA[e] || ver[b] !== EVB[e]) continue;
    const na = nbrs(a), nb = nbrs(b); let common = 0; for (const u of na) if (nb.has(u)) common++;
    if (common !== 2 || na.size < 3 || nb.size < 3) continue; // joining would pinch the surface
    cost(a, b); const x = X[0], y = X[1], z = X[2];
    if (flips(a, b, x, y, z) || flips(b, a, x, y, z)) continue;
    // join a into b
    P[b * 3] = x; P[b * 3 + 1] = y; P[b * 3 + 2] = z;
    for (let k = 0; k < 10; k++) Q[b * 10 + k] += Q[a * 10 + k];
    dead[a] = 1; ver[b]++;
    const keepB = [];
    for (const f of vf[b]) { let hasA = false; for (let k = 0; k < 3; k++) if (F[f * 3 + k] === a) hasA = true; if (!hasA) keepB.push(f); }
    for (const f of vf[a]) {
      let hasB = false; for (let k = 0; k < 3; k++) if (F[f * 3 + k] === b) hasB = true;
      if (hasB) { // this face disappears
        fdead[f] = 1; alive--;
        for (let k = 0; k < 3; k++) { const u = F[f * 3 + k]; if (u !== a && u !== b) { const l = vf[u], i = l.indexOf(f); if (i >= 0) l.splice(i, 1); } }
      } else { for (let k = 0; k < 3; k++) if (F[f * 3 + k] === a) F[f * 3 + k] = b; keepB.push(f); }
    }
    vf[b] = keepB; vf[a] = null;
    for (const u of nbrs(b)) push(Math.min(u, b), Math.max(u, b));
  }
  // compact
  const map = new Int32Array(V).fill(-1); let n = 0;
  const faces = [];
  for (let f = 0; f < nF; f++) if (!fdead[f]) for (let k = 0; k < 3; k++) { const u = F[f * 3 + k]; if (map[u] < 0) map[u] = n++; faces.push(map[u]); }
  const np = new Float32Array(n * 3), nm = new Float32Array(n), npt = new Uint8Array(n);
  for (let v = 0; v < V; v++) if (map[v] >= 0) { const o = map[v]; np[o * 3] = P[v * 3]; np[o * 3 + 1] = P[v * 3 + 1]; np[o * 3 + 2] = P[v * 3 + 2]; nm[o] = mask[v]; npt[o] = paint[v]; }
  const before = nF;
  pushUndo(true);
  setMesh(np, Uint32Array.from(faces), nm, npt);
  placeGrid(); markChanged();
  return before - nF;
}

/* ---------------- print check ---------------- */
/** Marks overhangs (facing down more than 45 degrees, away from the bed) red and walls thinner than minWall yellow. */
function printCheck(minWall) {
  deselect(true);
  check = new Uint8Array(nV);
  geo.computeBoundingBox();
  const z0 = geo.boundingBox.min.z, ray = new THREE.Ray(), eps = Math.max(0.01, minWall * 0.02);
  let over = 0, thin = 0;
  for (let v = 0; v < nV; v++) {
    const nx = nrm[v * 3], ny = nrm[v * 3 + 1], nz = nrm[v * 3 + 2];
    if (nz < -0.7072 && pos[v * 3 + 2] > z0 + 0.6) { check[v] = 1; over++; }
    // straight in through the clay: how far to the other side?
    ray.origin.set(pos[v * 3] - nx * eps, pos[v * 3 + 1] - ny * eps, pos[v * 3 + 2] - nz * eps); ray.direction.set(-nx, -ny, -nz);
    const hit = bvh.raycastFirst(ray, THREE.DoubleSide, 0, minWall);
    if (hit && hit.distance + eps < minWall) { check[v] = 2; thin++; }
  }
  repaintAll();
  return { over: over / nV, thin: thin / nV };
}
function hideCheck() { if (!check) return; check = null; repaintAll(); }

/* ---------------- shell from the mask ---------------- */
/** A new piece: a skin t mm thick over the masked clay (armour, clothes, a helmet). It starts a little inside the
    clay so it joins on when merged. */
function shellFromMask(t) {
  const sel = []; for (let v = 0; v < nV; v++) if (mask[v] > 0.5) sel.push(v);
  if (!sel.length) { H.toast('Mask an area first: the shell is made over the masked clay', 'warn'); return false; }
  deselect(true);
  const bb = new THREE.Box3(), p = new THREE.Vector3();
  for (const v of sel) bb.expandByPoint(p.fromArray(pos, v * 3));
  const s0 = sizeNow(), big = Math.max(s0.x, s0.y, s0.z) || 1;
  let h = Math.max(big / 300, Math.min(avgEdge(), t / 3));
  bb.expandByScalar(t + 4 * h);
  const size = bb.getSize(new THREE.Vector3());
  while ((size.x / h) * (size.y / h) * (size.z / h) > 3e7) h *= 1.25; // keep the grid to a sensible size
  const nx = Math.ceil(size.x / h) + 1, ny = Math.ceil(size.y / h) + 1, nz = Math.ceil(size.z / h) + 1, N = nx * ny * nz;
  const ox = bb.min.x, oy = bb.min.y, oz = bb.min.z, f = new Float32Array(N), cand = new Uint8Array(N), rr = Math.ceil((t + 2 * h) / h);
  for (const v of sel) {
    const gx = Math.round((pos[v * 3] - ox) / h), gy = Math.round((pos[v * 3 + 1] - oy) / h), gz = Math.round((pos[v * 3 + 2] - oz) / h);
    for (let z = Math.max(1, gz - rr); z <= Math.min(nz - 2, gz + rr); z++) for (let y = Math.max(1, gy - rr); y <= Math.min(ny - 2, gy + rr); y++) for (let x = Math.max(1, gx - rr); x <= Math.min(nx - 2, gx + rr); x++) cand[x + nx * (y + ny * z)] = 1;
  }
  const tgt = { point: new THREE.Vector3(), faceIndex: 0, distance: 0 };
  for (let i = 0; i < N; i++) {
    if (!cand[i]) continue;
    const x = i % nx, y = Math.floor(i / nx) % ny, z = Math.floor(i / (nx * ny));
    p.set(ox + x * h, oy + y * h, oz + z * h);
    if (!bvh.closestPointToPoint(p, tgt, 0, t + 2 * h)) continue;
    const fi = tgt.faceIndex, a = idx[fi * 3], b = idx[fi * 3 + 1], c = idx[fi * 3 + 2];
    if (mask[a] + mask[b] + mask[c] < 1.5) continue; // only over the masked clay
    const d = tgt.point.distanceTo(p), out = (p.x - tgt.point.x) * fn[fi * 3] + (p.y - tgt.point.y) * fn[fi * 3 + 1] + (p.z - tgt.point.z) * fn[fi * 3 + 2] >= 0;
    const sd = out ? d : -d;
    if (sd > -h * 0.8 && sd < t) f[i] = 1;
  }
  const vox = surfaceNets({ f, nx, ny, nz, ox, oy, oz, h });
  if (!vox) { H.toast('The masked area is too small for a shell that thick', 'warn'); return false; }
  pushUndo(true);
  const n0 = nV, np = new Float32Array(pos.length + vox.P.length), ni = new Uint32Array(idx.length + vox.T.length), nm = new Float32Array(np.length / 3), npt = new Uint8Array(np.length / 3);
  np.set(pos); np.set(vox.P, pos.length);
  ni.set(idx); for (let i = 0; i < vox.T.length; i++) ni[idx.length + i] = vox.T[i] + n0;
  nm.set(mask); npt.set(paint);
  setMesh(np, ni, nm, npt);
  relaxRange(2, n0, nV);
  computeAllNormals(); geoChanged(true); placeGrid();
  if (opt.brush !== 'move') { opt.brush = 'move'; saveOpts(); }
  selectPiece(range(n0, nV));
  markChanged(); status();
  return true;
}

/* ---------------- your own stamp, from a picture ---------------- */
let picStamp = null; // { S, d: heights 0..1, S x S }
function loadPicStamp(url, store) {
  const img = new Image();
  img.onload = () => {
    const S = 128, c = document.createElement('canvas'); c.width = c.height = S;
    const g = c.getContext('2d', { willReadFrequently: true }), k = Math.max(S / img.width, S / img.height); // fill the square, cropping the longer side
    g.fillStyle = '#000'; g.fillRect(0, 0, S, S);
    g.drawImage(img, (S - img.width * k) / 2, (S - img.height * k) / 2, img.width * k, img.height * k);
    const px = g.getImageData(0, 0, S, S).data, d = new Float32Array(S * S);
    for (let i = 0; i < S * S; i++) d[i] = (0.2126 * px[i * 4] + 0.7152 * px[i * 4 + 1] + 0.0722 * px[i * 4 + 2]) / 255;
    picStamp = { S, d };
    if (store) try { localStorage.setItem('shapeyard.sculpt.stamp', c.toDataURL('image/png')); } catch { H?.toast('The picture is in use, but too big to remember for next time', 'warn'); }
    drawStampPreview();
  };
  img.onerror = () => H?.toast('Could not read that picture', 'error');
  img.src = url;
}
STAMPS.picture = { label: 'Your picture…', f: (x, y) => { // light parts of the picture are pressed in the most; it tiles
  if (!picStamp) return 1;
  const { S, d } = picStamp, u = fract(x) * S - 0.5, v = (1 - fract(y)) * S - 0.5, i0 = Math.floor(u), j0 = Math.floor(v), fu = u - i0, fv = v - j0;
  const at = (i, j) => d[((j % S + S) % S) * S + ((i % S + S) % S)];
  return (at(i0, j0) * (1 - fu) + at(i0 + 1, j0) * fu) * (1 - fv) + (at(i0, j0 + 1) * (1 - fu) + at(i0 + 1, j0 + 1) * fu) * fv;
} };
try { const u = localStorage.getItem('shapeyard.sculpt.stamp'); if (u) loadPicStamp(u, false); } catch { }
/** Ask for a file (resolves with it, or null). */
function pickFile(accept) {
  return new Promise(res => {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = accept;
    inp.onchange = () => res(inp.files[0] || null); inp.oncancel = () => res(null);
    inp.click();
  });
}
const readURL = f => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(f); });

/* ---------------- reference picture ---------------- */
// A photo shown over or behind the clay to work from. It's kept in the design (as a JPEG of at most 1280 px).
let ref = null; // { src, op, size, x, y, front }
async function loadRef(file) {
  const url = await readURL(file);
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
  const k = Math.min(1, 1280 / Math.max(img.width, img.height)), c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
  ref = { src: c.toDataURL('image/jpeg', 0.85), op: 0.5, size: 80, x: 0, y: 0, front: true };
  showRef(); markChanged();
}
function showRef() {
  if (!refEl) return;
  if (!ref) { refEl.hidden = true; refEl.removeAttribute('src'); if (scene) scene.background = new THREE.Color(0x1d3961); needs = true; return; }
  if (refEl.getAttribute('src') !== ref.src) refEl.src = ref.src;
  refEl.hidden = false;
  refEl.style.opacity = ref.op;
  refEl.style.height = ref.size + '%';
  refEl.style.transform = `translate(calc(-50% + ${ref.x}%), calc(-50% + ${ref.y}%))`;
  refEl.classList.toggle('front', !!ref.front);
  if (scene) scene.background = ref.front ? new THREE.Color(0x1d3961) : null; // behind: the view shows through the clear canvas
  needs = true;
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
    ? new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.62, metalness: 0.02 }) // the colours are in the vertices
    : new THREE.MeshMatcapMaterial({ matcap: matcapTexture(k), vertexColors: true });
}
function applyMaterial() { if (mesh) { mesh.material = material(opt.mat); repaintAll(); } }

/* ---------------- view ---------------- */
function initView() {
  view = $('#sculptView'); canvas = $('#sculptCanvas');
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true, alpha: true }); // see-through when the reference picture is behind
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
  ring(1);
  lassoEl = document.createElement('canvas'); lassoEl.className = 'sclasso'; view.append(lassoEl);
  refEl = document.createElement('img'); refEl.className = 'scref'; refEl.alt = ''; refEl.hidden = true; view.prepend(refEl);
  showRef();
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
  midZ = (geo.boundingBox.min.z + geo.boundingBox.max.z) / 2; // the top/bottom mirror's middle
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
  const b = BRUSHES[opt.brush], moving = opt.brush === 'move', isLasso = opt.brush === 'lasso', gm = gizmo?.mode || 'translate', dis = piece ? '' : 'disabled';
  const showPal = opt.brush === 'paint' || (isLasso && opt.lasso === 'paint');
  const details = $$('details', box), wasOpen = new Set(details.filter(d => d.open).map(d => d.querySelector('summary').textContent)); // keep open sections open
  const chk = (k, label, title = '') => `<label class="ckf chk" ${title ? `title="${esc(title)}"` : ''}><input type="checkbox" data-o="${k}" ${opt[k] ? 'checked' : ''}><span>${label}</span></label>`;
  const slider = (k, label, min, max, step, shown = opt[k]) => `<label class="ckf"><span>${label} <output>${shown}</output></span><input type="range" data-o="${k}" min="${min}" max="${max}" step="${step}" value="${opt[k]}"></label>`;
  const num = (k, label, min, max, step, title = '') => `<label class="ckf"><span>${label}</span><input type="number" data-o="${k}" min="${min}" max="${max}" step="${step}" value="${opt[k]}" class="scnum" ${title ? `title="${esc(title)}"` : ''}></label>`;
  box.innerHTML = `
    <div class="scbrushes">${Object.entries(BRUSHES).map(([k, x]) => `<button type="button" class="btn small ${k === opt.brush ? 'on' : ''}" data-brush="${k}" title="${esc(x.hint)} (${x.key.toUpperCase()})">${x.label}</button>`).join('')}</div>
    <p class="muted small schint">${esc(b.hint)}</p>
    ${isLasso ? `<div class="scstart">${Object.entries(LASSO).map(([k, l]) => `<button type="button" class="btn small ${k === opt.lasso ? 'on' : ''}" data-lasso="${k}">${l}</button>`).join('')}</div>
      <p class="muted small">${opt.lasso === 'mask' ? 'Draw round clay to mask it. Ctrl+draw unmasks.' : opt.lasso === 'paint' ? 'Draw round clay to paint it in the chosen colour. Ctrl+draw puts the clay colour back.' : opt.lasso === 'cut' ? 'Draw round the part to cut away. It leaves a closed surface.' : 'Draw round the part to keep: everything outside is cut away.'} The lasso goes right through the clay, and the mirror settings apply to it.</p>`
    : `${slider('radius', 'Size', 8, 300, 1)}${slider('strength', 'Strength', 0.02, 1, 0.01, Math.round(opt.strength * 100))}`}
    ${showPal ? `<div class="scpal">${pal.map((h, i) => i ? `<button type="button" class="scsw ${i === opt.colour ? 'on' : ''}" data-col="${i}" style="background:${h}" title="Colour ${i} (key ${i})"></button>` : '').join('')}</div>
      <div class="scpalrow"><label class="ckf"><span>This colour</span><input type="color" data-pal="${opt.colour}" value="${pal[opt.colour].toLowerCase()}"></label>
      <label class="ckf"><span>Clay colour</span><input type="color" data-pal="0" value="${pal[0].toLowerCase()}"></label></div>
      <button type="button" class="btn small" data-act="clearPaint" title="Back to the clay colour everywhere">Clear paint</button>
      <p class="muted small">Painted colours export as a multi-colour 3MF: each colour becomes a filament. Masked clay isn't painted.</p>` : ''}
    <div class="scsym"><span class="muted small">Mirror</span>${chk('sym', 'X', 'Left and right (X key)')}${chk('symY', 'Y', 'Front and back')}${chk('symZ', 'Z', 'Top and bottom, about the middle height')}
      <label class="ckf" title="Copies around the middle, like petals (1 = off)"><span>Radial</span><input type="number" data-o="radial" min="1" max="16" step="1" value="${opt.radial}" class="scnum"></label></div>
    ${chk('dig', 'Dig in instead of adding (or hold Ctrl)')}
    ${chk('dyn', 'Add detail where you brush', 'Splits the triangles under the brush as you sculpt, so small brushes get fine detail without a Remesh')}
    ${opt.dyn ? slider('dynDetail', 'Brush detail', 4, 24, 1) : ''}
    <div class="ckdefaults"><button type="button" class="btn small" data-act="undo" title="Undo (Ctrl+Z)" ${undoStack.length ? '' : 'disabled'}>Undo</button><button type="button" class="btn small" data-act="redo" title="Redo (Ctrl+Y)" ${redoStack.length ? '' : 'disabled'}>Redo</button>
      <button type="button" class="btn small" data-act="unmask" title="Clear the mask everywhere">Clear mask</button><button type="button" class="btn small" data-act="invmask" title="Swap masked and unmasked clay">Invert mask</button></div>
    <details class="cksec" ${moving ? 'open' : ''}><summary>Pieces</summary>
      <p class="muted small">Add a shape as its own piece (an arm, an ear, a nose), put it in place, then Merge to join it to the clay.</p>
      <div class="scstart">${Object.entries(SHAPES).map(([k, l]) => `<button type="button" class="btn small" data-add="${k}" title="Add a ${l.toLowerCase()} on top of the clay">+ ${l}</button>`).join('')}</div>
      ${moving ? `<div class="scstart">${Object.entries(GIZMO).map(([k, l]) => `<button type="button" class="btn small ${k === gm ? 'on' : ''}" data-gmode="${k}">${l}</button>`).join('')}</div>
      <div class="scstart"><button type="button" class="btn small" data-act="dup" ${dis} title="A copy beside it">Duplicate</button><button type="button" class="btn small" data-act="mirror" ${dis} title="A mirrored copy on the other side (left/right)">Mirror copy</button><button type="button" class="btn small" data-act="delpiece" ${dis} title="Delete the piece (Delete)">Delete</button></div>
      <p class="muted small">${piece ? 'The blue piece is selected. Esc lets go of it.' : 'Click a piece of clay to pick it.'}</p>` : ''}
      <button type="button" class="btn small accent" data-act="merge" title="Join overlapping pieces into one solid (rebuilds the surface)">Merge pieces</button>
      <div class="schollow">${num('shell', 'Shell (mm)', 0.4, 20, 0.2)}<button type="button" class="btn small" data-act="shell" title="A new piece: a skin of this thickness over the masked clay">Shell from the mask</button></div>
      <p class="muted small">Mask an area (with Mask or the Lasso), then make a shell over it: armour, clothes, a helmet.</p>
    </details>
    <details class="cksec" ${opt.stamp !== 'none' ? 'open' : ''}><summary>Brush, stamps and pen</summary>
      <label class="ckf"><span>Brush edge</span><select data-o="fall">${Object.entries(FALLOFFS).map(([k, x]) => `<option value="${k}" ${k === opt.fall ? 'selected' : ''}>${x.label}</option>`).join('')}</select></label>
      <div class="scstamp"><label class="ckf"><span>Stamp</span><select data-o="stamp">${Object.entries(STAMPS).map(([k, x]) => `<option value="${k}" ${k === opt.stamp ? 'selected' : ''}>${x.label}</option>`).join('')}</select></label><canvas class="scstampview" width="64" height="64" title="The stamp: light parts are pressed in the most"></canvas></div>
      ${opt.stamp === 'picture' ? `<button type="button" class="btn small" data-act="stampPic" title="Any picture: light parts are pressed in the most. It repeats like tiles.">${picStamp ? 'Another picture…' : 'Choose a picture…'}</button>` : ''}
      ${slider('stampSize', 'Stamp size', 0.25, 3, 0.05)}
      <p class="muted small">Clay, Draw, Inflate, Flatten, Mask and Paint press the stamp's pattern in. Ctrl presses it in the other way. Fine stamps need fine clay: Remesh with more detail first.</p>
      ${chk('pSize', 'Pen pressure changes the size')}${chk('pStr', 'Pen pressure changes the strength')}
      <p class="muted small">Hold F and move the mouse to change the size, Shift+F for the strength. Let go of F to keep it, Esc to put it back.</p>
    </details>
    <details class="cksec"><summary>Remesh and reduce</summary>
      <p class="muted small">Remesh rebuilds the clay with even triangles. Use it when the surface gets stretched or thin, and before printing.</p>
      ${slider('detail', 'Detail', 48, 220, 4)}
      <button type="button" class="btn small accent" data-act="remesh">Remesh now</button>
      <p class="muted small">Reduce takes triangles away where the surface is plain and keeps them where there's detail: smaller files, quicker slicing. Masked clay and painted borders are left alone.</p>
      ${slider('reduce', 'Keep (% of triangles)', 10, 90, 5)}
      <button type="button" class="btn small" data-act="reduce">Reduce</button>
    </details>
    <details class="cksec"><summary>Look</summary>
      <label class="ckf"><span>Material</span><select data-o="mat">${Object.entries(MATS).map(([k, l]) => `<option value="${k}" ${k === opt.mat ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <p class="muted small">Only changes how the clay looks here, to see the shape better. Exports aren't affected.</p>
      <div class="scstart"><button type="button" class="btn small" data-act="refLoad" title="A photo to work from, shown over or behind the clay">${ref ? 'Another reference picture…' : 'Reference picture…'}</button>${ref ? '<button type="button" class="btn small" data-act="refDel">Remove it</button>' : ''}</div>
      ${ref ? `<label class="ckf"><span>See-through <output>${Math.round(ref.op * 100)}</output></span><input type="range" data-ref="op" min="0.1" max="1" step="0.05" value="${ref.op}"></label>
        <label class="ckf"><span>Size <output>${ref.size}</output></span><input type="range" data-ref="size" min="10" max="200" step="1" value="${ref.size}"></label>
        <label class="ckf"><span>Across <output>${ref.x}</output></span><input type="range" data-ref="x" min="-100" max="100" step="1" value="${ref.x}"></label>
        <label class="ckf"><span>Up and down <output>${ref.y}</output></span><input type="range" data-ref="y" min="-100" max="100" step="1" value="${ref.y}"></label>
        <label class="ckf chk"><input type="checkbox" data-ref="front" ${ref.front ? 'checked' : ''}><span>Over the clay (off: behind it)</span></label>
        <p class="muted small">The picture stays still while you turn the clay. It's saved in the design.</p>` : ''}
    </details>
    <details class="cksec"><summary>Size for printing</summary>
      <label class="ckf"><span>Height (mm)</span><input type="number" data-act-input="height" min="2" max="500" step="1" value="${sizeNow().z.toFixed(1)}" class="scnum"></label>
      <p class="muted small">Scales the whole sculpt evenly.</p>
      ${num('cut', 'Cut off the bottom (mm)', 0.2, 200, 0.2)}
      <button type="button" class="btn small" data-act="flat" title="Slice the bottom off flat (shown in red) so it sits on the bed">Make the bottom flat</button>
      <div class="schollow">${num('wall', 'Wall (mm)', 0.8, 20, 0.2)}${num('drain', 'Drain hole (mm)', 0, 40, 0.5, '0 for no hole')}</div>
      <button type="button" class="btn small" data-act="hollow" title="Leave walls of this thickness and empty the inside, to save material">Hollow it out</button>
      <p class="muted small">Hollowing saves filament or resin on big sculpts. The drain hole goes straight down from the hollow, so resin can drain and air can escape. Do it last: it rebuilds the surface.</p>
      <div class="schollow">${num('minWall', 'Thinnest wall (mm)', 0.2, 10, 0.1, 'Walls thinner than this are marked')}<button type="button" class="btn small" data-act="${check ? 'checkOff' : 'check'}">${check ? 'Hide the check' : 'Check for problems'}</button></div>
      <p class="muted small">Red: overhangs steeper than 45°, which need supports. Yellow: walls thinner than the thinnest wall.</p>
    </details>
    <details class="cksec"><summary>Start over</summary>
      <p class="muted small">Replaces the clay (Undo won't bring it back, so export first if you want to keep it).</p>
      <div class="scstart">${Object.entries(SHAPES).map(([k, l]) => `<button type="button" class="btn small" data-start="${k}">${l}</button>`).join('')}</div>
      <div class="scstart"><button type="button" class="btn small" data-act="fromDesign" title="Make clay from one of your Shapes designs">From a Shapes design…</button>
        <button type="button" class="btn small" data-act="import" title="Load an STL or OBJ file as clay">Import STL/OBJ…</button></div>
    </details>
    <p class="muted small sckeys">Drag on the clay to sculpt, drag around it to turn the view. Right-drag pans, the wheel zooms.
      Shift: smooth. Ctrl: dig. F / Shift+F: size / strength. X: mirror. 1–7: paint colour. Home: fit. Letters pick brushes.</p>`;
  $$('[data-brush]', box).forEach(el => el.onclick = () => setBrush(el.dataset.brush));
  $$('[data-lasso]', box).forEach(el => el.onclick = () => { opt.lasso = el.dataset.lasso; saveOpts(); renderPanel(); });
  $$('[data-col]', box).forEach(el => el.onclick = () => setColour(+el.dataset.col));
  $$('[data-pal]', box).forEach(el => {
    el.addEventListener('input', () => { const p = pal.slice(); p[+el.dataset.pal] = el.value.toUpperCase(); setPalette(p); repaintAll(); });
    el.addEventListener('change', () => { markChanged(); renderPanel(); });
  });
  $$('[data-ref]', box).forEach(el => {
    const k = el.dataset.ref;
    el.addEventListener('input', () => {
      if (!ref) return;
      ref[k] = el.type === 'checkbox' ? el.checked : +el.value;
      const out = el.parentElement.querySelector('output'); if (out) out.textContent = k === 'op' ? Math.round(ref.op * 100) : el.value;
      showRef();
    });
    el.addEventListener('change', () => markChanged());
  });
  $$('[data-o]', box).forEach(el => {
    const k = el.dataset.o;
    el.addEventListener('input', () => {
      let v = el.type === 'checkbox' ? el.checked : el.tagName === 'SELECT' ? el.value : +el.value;
      if (k === 'radial') { v = Math.max(1, Math.min(16, Math.round(v) || 1)); if (String(v) !== el.value && el.value !== '') el.value = v; }
      opt[k] = v;
      const out = el.parentElement.querySelector('output'); if (out) out.textContent = k === 'strength' ? Math.round(opt[k] * 100) : el.value;
      saveOpts();
      if (['sym', 'symY', 'symZ', 'radial'].includes(k) && hoverQ) hoverAt(...hoverQ);
      if (k === 'mat') applyMaterial();
      if (k === 'cut') showCut(true);
      if (k === 'stamp' || k === 'stampSize') drawStampPreview();
      if (k === 'dyn') renderPanel();
      if (k === 'stamp') { renderPanel(); if (v === 'picture' && !picStamp) act('stampPic'); }
    });
    el.addEventListener('keydown', e => e.stopPropagation());
  });
  $$('details', box).forEach(d => { if (wasOpen.has(d.querySelector('summary').textContent)) d.open = true; });
  drawStampPreview();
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
function setColour(i) {
  opt.colour = Math.max(1, Math.min(7, i)); saveOpts();
  if (opt.brush !== 'paint' && !(opt.brush === 'lasso' && opt.lasso === 'paint')) setBrush('paint'); else renderPanel();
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
  else if (a === 'hollow') {
    if (!(opt.wall > 0)) return H.toast('Set a wall thickness first', 'warn');
    setStatus('Hollowing…'); await tick();
    hollow(opt.wall, Math.max(0, opt.drain || 0));
  }
  else if (a === 'reduce') {
    setStatus('Reducing…'); await tick();
    const before = nF, t0 = performance.now(), gone = reduce(opt.reduce / 100);
    if (gone > 0) H.toast(`Reduced: ${before.toLocaleString()} → ${nF.toLocaleString()} triangles in ${Math.round(performance.now() - t0)} ms`);
    else H.toast('Nothing more to take away here', 'warn');
  }
  else if (a === 'check') {
    if (!(opt.minWall > 0)) return H.toast('Set the thinnest wall first', 'warn');
    setStatus('Checking…'); await tick();
    const r = printCheck(opt.minWall), pc = x => (x > 0 && x < 0.005 ? 'under 1%' : Math.round(x * 100) + '%');
    H.toast(r.over + r.thin === 0 ? 'No problems found: no steep overhangs and no thin walls'
      : `${r.over ? `Overhangs (red): ${pc(r.over)} of the surface needs supports. ` : ''}${r.thin ? `Thin walls (yellow): ${pc(r.thin)} is under ${opt.minWall} mm.` : 'No thin walls.'}`, r.thin ? 'warn' : undefined);
  }
  else if (a === 'checkOff') hideCheck();
  else if (a === 'shell') {
    if (!(opt.shell > 0)) return H.toast('Set a shell thickness first', 'warn');
    setStatus('Making a shell…'); await tick();
    if (shellFromMask(opt.shell)) H.toast(`Shell made: ${opt.shell} mm thick. Move it, or Merge to join it on`);
  }
  else if (a === 'clearPaint') {
    if (!paint.some(x => x)) return;
    pushUndo(false); paint.fill(0); check = null; repaintAll(); markChanged();
  }
  else if (a === 'stampPic') {
    const f = await pickFile('image/*'); if (!f) return;
    loadPicStamp(await readURL(f), true); opt.stamp = 'picture'; saveOpts();
  }
  else if (a === 'refLoad') {
    const f = await pickFile('image/*'); if (!f) return;
    try { await loadRef(f); } catch (e) { console.error(e); return H.toast('Could not read that picture', 'error'); }
  }
  else if (a === 'refDel') { ref = null; showRef(); markChanged(); }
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
    if (k === 'escape') { if (lasso) { lasso = null; drawLasso(); orbit.enabled = true; } else if (adj) endAdjust(false); else if (check) { hideCheck(); renderPanel(); } else deselect(); return; }
    if (adj) return;
    if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); renderPanel(); return; }
    if (mod && k === 'y') { e.preventDefault(); redo(); renderPanel(); return; }
    if (mod || e.altKey) return;
    if ((k === 'delete' || k === 'backspace') && piece) { e.preventDefault(); deletePiece(); return; }
    if (k === 'home' || k === '.') { fit(); return; }
    if (k === 'f') { if (!e.repeat && !stroke) startAdjust(e.shiftKey ? 'strength' : 'radius'); return; }
    if (k === '[' || k === ']') { opt.radius = Math.max(8, Math.min(300, Math.round(opt.radius * (k === ']' ? 1.15 : 1 / 1.15)))); saveOpts(); syncSliders(); if (hoverQ) hoverAt(...hoverQ); return; }
    if (k === 'x') { opt.sym = !opt.sym; saveOpts(); renderPanel(); H.toast(opt.sym ? 'Mirror on' : 'Mirror off'); if (hoverQ) hoverAt(...hoverQ); return; }
    if (k.length === 1 && k >= '1' && k <= '7') { setColour(+k); return; }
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
  const anyPaint = paint.some(x => x);
  const dix = new Int32Array(idx.length); for (let i = 0, prev = 0; i < idx.length; i++) { dix[i] = idx[i] - prev; prev = idx[i]; } // small steps pack much tighter
  const parts = [q, dix]; if (anyMask) parts.push(m); if (anyPaint) parts.push(paint.slice());
  const data = await toB64(await gz(new Blob(parts.map(p => p.buffer))));
  doc = { v: 2, min: mn, size: sz, nV, nF, mask: anyMask, paint: anyPaint, pal: pal.slice(), ref: ref ? { ...ref } : null, gz: !!window.CompressionStream, data };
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
  let m = null, pt = null, at = d.nV * 6 + d.nF * 12;
  if (d.mask) { const mb = new Uint8Array(buf, at, d.nV); m = new Float32Array(d.nV); for (let v = 0; v < d.nV; v++) m[v] = mb[v] / 255; at += d.nV; }
  if (d.paint) pt = new Uint8Array(buf.slice(at, at + d.nV)).map(x => Math.min(7, x));
  return { p, ix, m, pt };
}

/* ---------------- what main.js uses ---------------- */
export function init(hooks) { H = hooks; }
/** What the design keeps (null until the clay has been touched, so an untouched new project isn't saved). */
export function getDoc() { return touched ? doc : null; }
export async function setDoc(d) {
  const my = ++docToken;
  touched = !!d; doc = d || null; undoStack.length = 0; redoStack.length = 0;
  clearTimeout(encTimer);
  setPalette(d?.pal);
  ref = d?.ref?.src ? { op: 0.5, size: 80, x: 0, y: 0, front: true, ...d.ref } : null; showRef();
  if (d?.data) {
    try {
      const { p, ix, m, pt } = await decode(d);
      if (my !== docToken) return;
      setMesh(p, ix, m, pt);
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
export function hide() { endAdjust(true); deselect(true); lasso = null; drawLasso(); if (root) root.hidden = true; rings.forEach(r => (r.visible = false)); showCut(false); }
export function thumbCanvas() {
  if (!renderer) return null;
  const gh = gizmo?.getHelper(), was = gh?.visible;
  rings.forEach(r => (r.visible = false)); if (gh) gh.visible = false; if (cutPlane) cutPlane.visible = false;
  const bg = scene.background; scene.background = new THREE.Color(0x1d3961); // never a see-through thumbnail
  renderer.render(scene, camera);
  scene.background = bg; needs = true;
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
  const part = { name: 'Sculpt', geo: g, hex: pal[0] };
  if (paint.some(x => x)) { // a colour per triangle (the one most of its corners have) for a multi-colour 3MF
    const fc = new Uint8Array(nF);
    for (let f = 0; f < nF; f++) { const a = paint[idx[f * 3]], b = paint[idx[f * 3 + 1]], c = paint[idx[f * 3 + 2]]; fc[f] = a === b || a === c ? a : b === c ? b : a; }
    part.faceCols = fc; part.pal = pal.slice();
  }
  return [part];
}
/** The small picture of the stamp next to its menu (3 x 3 tiles at size 1). */
function drawStampPreview() {
  const c = $('#sculptSettings .scstampview'); if (!c) return;
  const g = c.getContext('2d'), S = c.width, img = g.createImageData(S, S), fn = STAMPS[opt.stamp]?.f;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const v = fn ? fn((x / S) * 3 / opt.stampSize, (1 - y / S) * 3 / opt.stampSize) : 0.5, o = (y * S + x) * 4, k = Math.round(40 + 200 * Math.min(1, Math.max(0, v)));
    img.data[o] = k; img.data[o + 1] = Math.round(k * 0.85); img.data[o + 2] = Math.round(k * 0.7); img.data[o + 3] = 255;
  }
  g.putImageData(img, 0, 0);
}
