import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { TextGeometry } from 'three/addons/geometries/TextGeometry.js';
import { FontLoader } from 'three/addons/loaders/FontLoader.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { mergeGeometries, mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { Brush, Evaluator, ADDITION, SUBTRACTION, INTERSECTION } from 'three-bvh-csg';
import { MeshBVH } from 'three-mesh-bvh';
import * as G from './geo.js?v=__BUILD__'; // build stamp: browsers fetch new files after every update, even behind Cloudflare
import * as KC from './keychain.js?v=__BUILD__';
import * as LID from './lid.js?v=__BUILD__';
import { repairMesh } from './repair.js?v=__BUILD__';
import { SHAPEYARD_THEME } from './cadtheme.js?v=__BUILD__';
import * as CK from './cookie.js?v=__BUILD__';
import * as SC from './sculpt.js?v=__BUILD__';
import * as PM from './param.js?v=__BUILD__';

/* =====================================================================
   Helpers
   ===================================================================== */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const V3 = THREE.Vector3;
const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const uid = () => 'o' + Math.random().toString(36).slice(2, 9) + (Date.now() % 1e7).toString(36);
const rnd = (v, p = 3) => { const f = 10 ** p; return Math.round(v * f) / f; };
const fmt = v => String(+(+v).toFixed(2));
const deepClone = o => JSON.parse(JSON.stringify(o));
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const ICONS = {
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
  redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9a5 5 0 0 0 0 10h3"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>',
  paste: '<rect x="6" y="4" width="12" height="17" rx="2"/><path d="M9 4V3h6v1"/><path d="M9 11h6M9 15h4"/>',
  duplicate: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M4 16V6a2 2 0 0 1 2-2h10"/><path d="M14 11v6M11 14h6"/>',
  trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="m19 6-1 14H6L5 6"/>',
  group: '<path d="M3 7V3h4M17 3h4v4M21 17v4h-4M7 21H3v-4"/><rect x="7" y="7" width="10" height="10" rx="1"/>',
  groupColors: '<path d="M3 7V3h4M17 3h4v4M21 17v4h-4M7 21H3v-4"/><rect x="7" y="7" width="5" height="10" rx="1"/><rect x="12" y="7" width="5" height="10" rx="1" fill="currentColor" fill-opacity=".45"/>',
  ungroup: '<rect x="3" y="3" width="10" height="10" rx="1"/><rect x="11" y="11" width="10" height="10" rx="1"/>',
  move: '<path d="M12 2v20M2 12h20"/><path d="m9 5 3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3"/>',
  rotate: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
  scale: '<path d="M21 3 14 10M3 21l7-7"/><path d="M15 3h6v6M9 21H3v-6"/>',
  download: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/>',
  upload: '<path d="M12 21V9"/><path d="m7 14 5-5 5 5"/><path d="M5 3h14"/>',
  cube: '<path d="m12 2 9 5v10l-9 5-9-5V7z"/><path d="M12 22V12M21 7l-9 5-9-5"/>',
  fit: '<path d="M3 8V3h5M16 3h5v5M21 16v5h-5M8 21H3v-5"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><path d="M3 3l18 18"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  unlock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.6-1.8"/>',
  layers: '<path d="M12 2 2 7l10 5 10-5z"/><path d="m2 12 10 5 10-5"/><path d="m2 17 10 5 10-5"/>',
  drop: '<path d="M12 3v11"/><path d="m7 9 5 5 5-5"/><path d="M4 20h16"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  pointer: '<path d="m5 3 14 7-6 2-2 6z"/><path d="m13 12 5 5"/>',
  drawBox: '<rect x="3" y="9" width="12" height="12" rx="1"/><path d="M14 4l3-1 4 4-1 3"/><path d="m9 15 9-9"/>',
  drawCyl: '<ellipse cx="10" cy="8" rx="7" ry="3"/><path d="M3 8v9c0 1.7 3.1 3 7 3s7-1.3 7-3V8"/><path d="M20 3v6M17 6h6"/>',
  workplane: '<path d="M2 18l5-7h15l-5 7z"/><path d="M12 3v10"/><path d="m9 6 3-3 3 3"/>',
  ruler: '<path d="M3 17 17 3l4 4L7 21z"/><path d="m7 13 2 2M10 10l2 2M13 7l2 2"/>',
  bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>',
  align: '<path d="M4 3v18"/><rect x="7" y="6" width="12" height="4" rx="1"/><rect x="7" y="14" width="7" height="4" rx="1"/>',
  mirror: '<path d="M12 3v18" stroke-dasharray="2 2"/><path d="M9 7 3 17h6z"/><path d="m15 7 6 10h-6z"/>',
  place: '<path d="M12 3v8"/><path d="m9 8 3 3 3-3"/><path d="M3 17l5-4h13l-5 4z"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  axes: '<path d="M5 19V5" stroke="#7fb2ff"/><path d="M5 19h14" stroke="#ff7a7a"/><path d="m5 19 9-6" stroke="#6fdb8e"/><path d="m3 7 2-2 2 2M17 17l2 2-2 2"/>',
  maximize: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  minimize: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
  sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  wand: '<path d="m4 20 11-11"/><path d="m14 4 1 2 2 1-2 1-1 2-1-2-2-1 2-1z"/><path d="M19 13l.5 1 1 .5-1 .5-.5 1-.5-1-1-.5 1-.5z"/>',
  brush: '<path d="M9.06 11.9 17.7 3.3a2.1 2.1 0 0 1 3 3l-8.6 8.64"/><path d="M7.07 14.94c-1.66 0-3 1.35-3 3.02 0 1.33-2.5 1.52-2 2.02 1.08 1.1 2.49 2.02 4 2.02 2.2 0 4-1.8 4-4.04a3.01 3.01 0 0 0-3-3.02z"/>',
};
const icon = name => `<svg class="i" viewBox="0 0 24 24">${ICONS[name] || ''}</svg>`;
$$('[data-icon]').forEach(el => el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon)));

function toast(msg, kind = 'info') {
  const t = document.createElement('div');
  t.className = 'toast ' + kind; t.textContent = msg;
  $('#toasts').append(t);
  setTimeout(() => t.classList.add('out'), 2600);
  setTimeout(() => t.remove(), 3000);
}

function download(data, filename, type) {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const slug = s => (s || 'design').trim().replace(/[^\w\- ]+/g, '').replace(/\s+/g, '-').toLowerCase() || 'design';

function f32ToB64(arr) {
  const u8 = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
function b64ToF32(b) {
  const s = atob(b); const u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
  return new Float32Array(u8.buffer);
}

/* =====================================================================
   Font (for the Text shape)
   ===================================================================== */
// Typeface fonts ship with three.js; the rest are open-licence fonts (Fontsource) converted on the fly with opentype.js.
const TF = 'vendor/three/examples/fonts/', FS = 'vendor/textfonts/';
const FONTS = {
  helvetiker_bold: { label: 'Helvetiker Bold', url: TF + 'helvetiker_bold.typeface.json' },
  helvetiker_regular: { label: 'Helvetiker', url: TF + 'helvetiker_regular.typeface.json' },
  optimer_bold: { label: 'Optimer Bold', url: TF + 'optimer_bold.typeface.json' },
  optimer_regular: { label: 'Optimer', url: TF + 'optimer_regular.typeface.json' },
  gentilis_bold: { label: 'Gentilis Bold (serif)', url: TF + 'gentilis_bold.typeface.json' },
  droid_sans_bold: { label: 'Droid Sans Bold', url: TF + 'droid/droid_sans_bold.typeface.json' },
  droid_serif_bold: { label: 'Droid Serif Bold', url: TF + 'droid/droid_serif_bold.typeface.json' },
  droid_mono: { label: 'Droid Sans Mono', url: TF + 'droid/droid_sans_mono_regular.typeface.json' },
  fredoka: { label: 'Fredoka (rounded)', url: FS + 'fredoka.woff', ttf: true },
  anton: { label: 'Anton (tall)', url: FS + 'anton.woff', ttf: true },
  bebas: { label: 'Bebas Neue', url: FS + 'bebas-neue.woff', ttf: true },
  bungee: { label: 'Bungee (signage)', url: FS + 'bungee.woff', ttf: true },
  luckiest: { label: 'Luckiest Guy (cartoon)', url: FS + 'luckiest-guy.woff', ttf: true },
  righteous: { label: 'Righteous', url: FS + 'righteous.woff', ttf: true },
  orbitron: { label: 'Orbitron (sci-fi)', url: FS + 'orbitron.woff', ttf: true },
  blackops: { label: 'Black Ops One (military)', url: FS + 'black-ops-one.woff', ttf: true },
  stencil: { label: 'Allerta Stencil', url: FS + 'allerta-stencil.woff', ttf: true },
  stardos: { label: 'Stardos Stencil', url: FS + 'stardos-stencil.woff', ttf: true },
  robotoslab: { label: 'Roboto Slab Bold', url: FS + 'roboto-slab.woff', ttf: true },
  marker: { label: 'Permanent Marker', url: FS + 'permanent-marker.woff', ttf: true },
  caveat: { label: 'Caveat (handwriting)', url: FS + 'caveat.woff', ttf: true },
  pacifico: { label: 'Pacifico (script)', url: FS + 'pacifico.woff', ttf: true },
  lobster: { label: 'Lobster (script)', url: FS + 'lobster.woff', ttf: true },
  pixel: { label: 'Press Start 2P (pixel)', url: FS + 'press-start-2p.woff', ttf: true },
};
const DEFAULT_FONT = 'helvetiker_bold';
const fontStore = new Map(); // id -> Font
const fontLoading = new Map(); // id -> Promise
let TTFLoaderCls = null;
async function loadFont(id) {
  if (!FONTS[id]) id = DEFAULT_FONT;
  if (fontStore.has(id)) return fontStore.get(id);
  if (fontLoading.has(id)) return fontLoading.get(id);
  const p = (async () => {
    const def = FONTS[id];
    let font;
    if (def.ttf) {
      if (!TTFLoaderCls) TTFLoaderCls = (await import('three/addons/loaders/TTFLoader.js')).TTFLoader;
      const buf = await (await fetch(def.url)).arrayBuffer();
      font = new FontLoader().parse(new TTFLoaderCls().parse(buf));
    } else font = await new FontLoader().loadAsync(def.url);
    fontStore.set(id, font);
    return font;
  })();
  fontLoading.set(id, p);
  try { return await p; }
  catch (e) { console.warn('Font failed to load', id, e); fontLoading.delete(id); throw e; }
}
let FONT = null;
try { FONT = await loadFont(DEFAULT_FONT); }
catch (e) { console.warn('Font failed to load; Text shape disabled', e); }
/** Font for a text part. If it isn't loaded yet, start loading, use the default meanwhile, and rebuild when it arrives. */
const naturalPending = new Set();
function fontFor(id) {
  id = FONTS[id] ? id : DEFAULT_FONT;
  const f = fontStore.get(id);
  if (f) return f;
  if (!fontLoading.has(id)) loadFont(id).then(() => {
    const tag = `"font":"${id}"`;
    for (const k of [...geoCache.keys()]) if (k.includes(tag)) geoCache.delete(k);
    for (const k of [...rawGroupCache.keys()]) if (k.includes(tag)) rawGroupCache.delete(k);
    for (const o of state.objects) if (naturalPending.has(o.id) && o.params?.font === id) { applyNatural(o); naturalPending.delete(o.id); }
    meshes.forEach(m => { m.userData.key = null; });
    sync();
  }).catch(() => toast(`Couldn't load the ${FONTS[id].label} font`, 'error'));
  return FONT;
}

/* =====================================================================
   Geometry builders. Every builder returns geometry in Z-up space;
   fitTo() then centres it on X/Y, puts its base at z=0 and scales it to
   the object's dims (W × D × H in mm).
   ===================================================================== */
const HOLE_COLOR = '#9aa6b8';

function regularPts(n, r = 0.5, rot = Math.PI / 2) {
  const a = [];
  for (let i = 0; i < n; i++) { const t = rot + i * 2 * Math.PI / n; a.push([Math.cos(t) * r, Math.sin(t) * r]); }
  return a;
}
function polyShape(pts) {
  const s = new THREE.Shape();
  pts.forEach(([x, y], i) => i ? s.lineTo(x, y) : s.moveTo(x, y));
  s.closePath(); return s;
}
const extrude = (shape, seg = 24) => new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false, curveSegments: seg });
function flat(g) { const n = g.index ? g.toNonIndexed() : g; n.deleteAttribute('normal'); n.computeVertexNormals(); return n; }

/** Prism / cylinder with rounded (segments > 1) or chamfered (1 segment) top and bottom edges, at real size. */
function bevelPrism(sides, d, bevel, segs, rot) {
  const b = Math.max(0.01, Math.min(bevel, Math.min(d[0], d[1]) / 2 - 0.05, d[2] / 2 - 0.05));
  const rx = d[0] / 2 - b, ry = d[1] / 2 - b, pts = [];
  for (let i = 0; i < sides; i++) { const t = rot + i * 2 * Math.PI / sides; pts.push([Math.cos(t) * rx, Math.sin(t) * ry]); }
  const g = new THREE.ExtrudeGeometry(polyShape(pts), {
    depth: Math.max(0.01, d[2] - 2 * b), bevelEnabled: true, bevelThickness: b, bevelSize: b,
    bevelSegments: Math.max(1, Math.round(segs)), curveSegments: 1,
  });
  return toCreasedNormals(g, 32 * D2R); // smooth round sides, keep the flat faces crisp
}
/** Involute spur gear, built at real size from module (m) and tooth count (z). */
function gearGeometry(p) {
  const z = Math.round(p.teeth), m = p.module, alpha = p.pressure * D2R;
  const rp = m * z / 2, ra = rp + m, rf = Math.max(rp - 1.25 * m, m * 0.5), rb = rp * Math.cos(alpha);
  const inv = a => Math.tan(a) - a;
  const half0 = Math.PI / (2 * z) + inv(alpha);             // half tooth angle at the base circle
  const flank = r => r <= rb ? 0 : inv(Math.acos(rb / r));  // involute polar angle at radius r
  const r0 = Math.max(rb, rf), N = 8, pts = [];
  const polar = (r, a) => [r * Math.cos(a), r * Math.sin(a)];
  // Half-angle of the tooth where it meets the root. When the root circle is outside the base circle
  // (many teeth), the flank has already turned inward by flank(r0); using half0 there made the root
  // arc run backwards and the outline cross itself (broken gears above ~105 teeth).
  const aRoot = half0 - flank(r0), pitch = 2 * Math.PI / z;
  for (let k = 0; k < z; k++) {
    const c = k * pitch;
    if (rf < rb) pts.push(polar(rf, c - aRoot));
    for (let i = 0; i <= N; i++) { const r = r0 + (ra - r0) * i / N; pts.push(polar(r, c - half0 + flank(r))); }
    for (let i = N; i >= 0; i--) { const r = r0 + (ra - r0) * i / N; pts.push(polar(r, c + half0 - flank(r))); }
    if (rf < rb) pts.push(polar(rf, c + aRoot));
    const gap = pitch - 2 * aRoot; // angular width of the root gap
    if (gap > 1e-6) for (let i = 1; i < 4; i++) pts.push(polar(rf, c + aRoot + gap * i / 4));
  }
  const shape = polyShape(pts);
  const br = Math.min(p.bore / 2, rf - m * 0.6);
  if (br > 0.1) {
    const hole = new THREE.Path(); regularPts(48, br).reverse().forEach(([x, y], i) => i ? hole.lineTo(x, y) : hole.moveTo(x, y));
    hole.closePath(); shape.holes.push(hole);
  }
  return extrude(shape, 4);
}
/** Coil spring: a round wire swept along a helix, with capped ends. */
function springGeometry(p, d) {
  const wr = p.wire / 2, turns = p.turns, h = Math.max(d[2], p.wire * 1.2);
  const rx = Math.max(d[0] / 2 - wr, wr * 1.2), ry = Math.max(d[1] / 2 - wr, wr * 1.2);
  class Helix extends THREE.Curve {
    getPoint(t, out = new V3()) { const a = 2 * Math.PI * turns * t; return out.set(rx * Math.cos(a), ry * Math.sin(a), wr + t * (h - 2 * wr)); }
  }
  const curve = new Helix(), seg = 16;
  const tube = new THREE.TubeGeometry(curve, Math.ceil(turns * 64), wr, seg, false);
  const cap = (t, sign) => {
    const g = new THREE.CircleGeometry(wr, seg);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new V3(0, 0, 1), curve.getTangent(t).multiplyScalar(sign)));
    const pt = curve.getPoint(t); g.translate(pt.x, pt.y, pt.z);
    return g.toNonIndexed();
  };
  return mergeGeometries([tube.toNonIndexed(), cap(0, -1), cap(1, 1)]);
}

const SHAPES = {
  box: {
    label: 'Box', color: '#e5533d', dims: [20, 20, 20],
    params: {
      radius: { label: 'Radius', min: 0, max: 20, step: 0.5, value: 0 },
      steps: { label: 'Steps', min: 1, max: 12, step: 1, value: 5 },
    },
    build: (p, d) => p.radius > 0
      ? new RoundedBoxGeometry(d[0], d[1], d[2], Math.round(p.steps ?? 5), Math.max(0.01, Math.min(p.radius, Math.min(...d) / 2 - 0.01)))
      : new THREE.BoxGeometry(1, 1, 1),
  },
  cylinder: {
    label: 'Cylinder', color: '#f39c34', dims: [20, 20, 20],
    params: {
      sides: { label: 'Sides', min: 3, max: 96, step: 1, value: 48 },
      bevel: { label: 'Bevel', min: 0, max: 10, step: 0.25, value: 0 },
      segments: { label: 'Segments', min: 1, max: 10, step: 1, value: 1 },
    },
    build: (p, d) => {
      if (p.bevel > 0) return bevelPrism(p.sides, d, p.bevel, p.segments, 0);
      const g = new THREE.CylinderGeometry(0.5, 0.5, 1, p.sides, 1).rotateX(Math.PI / 2);
      return p.sides <= 16 ? flat(g) : g;
    },
  },
  sphere: {
    label: 'Sphere', color: '#3d8bfd', dims: [20, 20, 20],
    params: { segments: { label: 'Smoothness', min: 8, max: 96, step: 1, value: 40 } },
    build: p => new THREE.SphereGeometry(0.5, p.segments, Math.max(4, p.segments >> 1)),
  },
  cone: {
    label: 'Cone', color: '#9b51e0', dims: [20, 20, 20],
    params: {
      top: { label: 'Top radius (%)', min: 0, max: 100, step: 1, value: 0 },
      sides: { label: 'Sides', min: 3, max: 96, step: 1, value: 48 },
    },
    build: p => { const g = new THREE.CylinderGeometry(0.5 * p.top / 100, 0.5, 1, p.sides, 1).rotateX(Math.PI / 2); return p.sides <= 16 ? flat(g) : g; },
  },
  pyramid: {
    label: 'Pyramid', color: '#f2c94c', dims: [20, 20, 20],
    params: { sides: { label: 'Sides', min: 3, max: 12, step: 1, value: 4 } },
    build: p => flat(new THREE.ConeGeometry(0.5, 1, p.sides, 1).rotateY(Math.PI / p.sides).rotateX(Math.PI / 2)),
  },
  wedge: {
    label: 'Wedge', color: '#27ae60', dims: [20, 20, 20], params: {},
    build: () => extrude(polyShape([[-0.5, 0], [0.5, 0], [-0.5, 1]])).rotateX(Math.PI / 2),
  },
  roof: {
    label: 'Roof', color: '#2fb5b0', dims: [20, 20, 20], params: {},
    build: () => extrude(polyShape([[-0.5, 0], [0.5, 0], [0, 1]])).rotateX(Math.PI / 2),
  },
  hemisphere: {
    label: 'Dome', color: '#e056a0', dims: [20, 20, 10],
    params: { segments: { label: 'Smoothness', min: 8, max: 96, step: 1, value: 40 } },
    build: p => {
      const s = p.segments;
      const dome = new THREE.SphereGeometry(0.5, s, Math.max(3, s >> 2), 0, Math.PI * 2, 0, Math.PI / 2);
      const cap = new THREE.CircleGeometry(0.5, s).rotateX(Math.PI / 2);
      return mergeGeometries([dome.toNonIndexed(), cap.toNonIndexed()]).rotateX(Math.PI / 2);
    },
  },
  torus: {
    label: 'Torus', color: '#5b5fe0', dims: [20, 20, 6],
    params: { tube: { label: 'Thickness (%)', min: 10, max: 90, step: 1, value: 30 } },
    build: p => { const t = 0.5 * p.tube / 100; return new THREE.TorusGeometry(0.5 - t, t, 24, 72); },
  },
  tube: {
    label: 'Tube', color: '#6fcf6f', dims: [20, 20, 20],
    params: {
      wall: { label: 'Wall (% of radius)', min: 5, max: 95, step: 1, value: 20 },
      sides: { label: 'Sides', min: 3, max: 96, step: 1, value: 48 },
    },
    build: p => {
      const n = p.sides;
      const outer = polyShape(regularPts(n, 0.5));
      const ri = 0.5 * (1 - p.wall / 100);
      const hole = new THREE.Path(); regularPts(n, ri).reverse().forEach(([x, y], i) => i ? hole.lineTo(x, y) : hole.moveTo(x, y));
      hole.closePath(); outer.holes.push(hole);
      return extrude(outer, 4);
    },
  },
  polygon: {
    label: 'Prism', color: '#f2994a', dims: [20, 20, 10], natural: 'x',
    params: {
      sides: { label: 'Sides', min: 3, max: 16, step: 1, value: 6 },
      bevel: { label: 'Bevel', min: 0, max: 10, step: 0.25, value: 0 },
      segments: { label: 'Segments', min: 1, max: 10, step: 1, value: 1 },
    },
    build: (p, d) => p.bevel > 0 ? bevelPrism(p.sides, d, p.bevel, p.segments, Math.PI / 2) : extrude(polyShape(regularPts(p.sides))),
  },
  star: {
    label: 'Star', color: '#f2c94c', dims: [20, 20, 5], natural: 'x',
    params: {
      points: { label: 'Points', min: 3, max: 16, step: 1, value: 5 },
      inner: { label: 'Inner radius (%)', min: 10, max: 90, step: 1, value: 45 },
    },
    build: p => {
      const n = p.points, pts = [];
      for (let i = 0; i < n * 2; i++) {
        const r = i % 2 ? 0.5 * p.inner / 100 : 0.5, t = Math.PI / 2 + i * Math.PI / n;
        pts.push([Math.cos(t) * r, Math.sin(t) * r]);
      }
      return extrude(polyShape(pts));
    },
  },
  heart: {
    label: 'Heart', color: '#eb5757', dims: [20, 20, 5], natural: 'x', params: {},
    build: () => {
      const s = new THREE.Shape();
      s.moveTo(0, -0.5);
      s.bezierCurveTo(0.1, -0.35, 0.5, -0.15, 0.5, 0.15);
      s.bezierCurveTo(0.5, 0.42, 0.2, 0.52, 0, 0.3);
      s.bezierCurveTo(-0.2, 0.52, -0.5, 0.42, -0.5, 0.15);
      s.bezierCurveTo(-0.5, -0.15, -0.1, -0.35, 0, -0.5);
      return extrude(s, 32);
    },
  },
  text: {
    label: 'Text', color: '#e5533d', dims: [40, 10, 4], natural: 'y',
    params: {
      text: { label: 'Text', type: 'text', value: 'Text' },
      font: { label: 'Font', type: 'select', value: DEFAULT_FONT, options: Object.entries(FONTS).map(([value, f]) => ({ value, label: f.label })) },
    },
    build: p => {
      const t = (p.text ?? '').trim() ? p.text : '?';
      const font = fontFor(p.font);
      if (!font) return new THREE.BoxGeometry(1, 1, 1);
      const g = new TextGeometry(t, { font, size: 10, depth: 3, curveSegments: 6, bevelEnabled: false });
      g.computeBoundingBox();
      if (!g.attributes.position?.count || g.boundingBox.isEmpty()) return new TextGeometry('?', { font: FONT, size: 10, depth: 3, curveSegments: 6, bevelEnabled: false });
      return g;
    },
  },
  capsule: {
    label: 'Capsule', color: '#2fb5b0', dims: [16, 16, 40], params: {},
    build: () => new THREE.CapsuleGeometry(0.5, 1, 10, 40).rotateX(Math.PI / 2),
  },
  paraboloid: {
    label: 'Paraboloid', color: '#f2994a', dims: [20, 20, 20],
    params: { segments: { label: 'Smoothness', min: 12, max: 96, step: 1, value: 48 } },
    build: p => {
      const pts = [new THREE.Vector2(0, 0)];
      for (let i = 0; i <= 24; i++) { const y = i / 24; pts.push(new THREE.Vector2(0.5 * Math.sqrt(Math.max(0, 1 - y)), y)); }
      return new THREE.LatheGeometry(pts, p.segments).rotateX(Math.PI / 2);
    },
  },
  gear: {
    label: 'Gear', color: '#8a8f99', dims: [33, 33, 6],
    params: {
      teeth: { label: 'Teeth', min: 6, max: 200, step: 1, value: 20 },
      module: { label: 'Module (tooth size, mm)', min: 0.3, max: 6, step: 0.1, value: 1.5 },
      pressure: { label: 'Pressure angle (°)', min: 14.5, max: 25, step: 0.5, value: 20 },
      bore: { label: 'Bore diameter (mm)', min: 0, max: 100, step: 0.5, value: 5 },
    },
    sizeFrom: p => rnd(p.module * (p.teeth + 2), 3),
    build: p => gearGeometry(p),
  },
  spring: {
    label: 'Spring', color: '#c9ccd3', dims: [20, 20, 30],
    params: {
      turns: { label: 'Turns', min: 1, max: 40, step: 0.5, value: 6 },
      wire: { label: 'Wire diameter (mm)', min: 0.4, max: 10, step: 0.1, value: 2 },
    },
    build: (p, d) => springGeometry(p, d),
  },
  /* ---- added shapes (built by geo.js) ---- */
  rbox: {
    label: 'Rounded Box', color: '#e5533d', dims: [30, 20, 15],
    params: {
      radius: { label: 'Corner radius (mm)', min: 0, max: 50, step: 0.5, value: 4, when: p => !p.separate },
      separate: { label: 'Corners separately', type: 'bool', value: false },
      rBL: { label: 'Back left corner', min: 0, max: 50, step: 0.5, value: 4, when: p => !!p.separate },
      rBR: { label: 'Back right corner', min: 0, max: 50, step: 0.5, value: 4, when: p => !!p.separate },
      rFR: { label: 'Front right corner', min: 0, max: 50, step: 0.5, value: 4, when: p => !!p.separate },
      rFL: { label: 'Front left corner', min: 0, max: 50, step: 0.5, value: 4, when: p => !!p.separate },
      topFillet: { label: 'Top fillet (mm)', min: 0, max: 25, step: 0.25, value: 0 },
      bottomFillet: { label: 'Bottom fillet (mm)', min: 0, max: 25, step: 0.25, value: 0 },
      smooth: { label: 'Smoothness', min: 2, max: 24, step: 1, value: 8 },
    },
    build: (p, d) => G.roundedBox(p, d),
  },
  cove: { label: 'Cove', color: '#2fb5b0', dims: [20, 20, 20], params: {}, build: () => G.cove() },
  ccone: {
    label: 'Curved Cone', color: '#9b51e0', dims: [20, 20, 25], round: true,
    params: {
      curve: { label: 'Curve (%)', min: 0, max: 100, step: 1, value: 60 },
      top: { label: 'Top radius (%)', min: 0, max: 90, step: 1, value: 0 },
      sides: { label: 'Sides', min: 3, max: 96, step: 1, value: 64 },
    },
    build: p => G.curvedCone(p),
  },
  rroof: { label: 'Round Roof', color: '#2fb5b0', dims: [30, 20, 10], params: { segments: { label: 'Smoothness', min: 6, max: 64, step: 1, value: 32 } }, build: p => G.roundRoof(p) },
  sector: {
    label: 'Sector', color: '#27ae60', dims: [20, 20, 8],
    params: { angle: { label: 'Angle (°)', min: 5, max: 359, step: 1, value: 90 }, inner: { label: 'Inner radius (%)', min: 0, max: 95, step: 1, value: 0 } },
    build: p => G.sector(p),
  },
  loft: {
    label: 'Loft', color: '#c26d3a', dims: [20, 20, 25],
    params: {
      bottom: { label: 'Bottom shape', type: 'select', value: 'square', options: ['circle', 'triangle', 'square', 'pentagon', 'hexagon', 'octagon'].map(v => ({ value: v, label: v[0].toUpperCase() + v.slice(1) })) },
      top: { label: 'Top shape', type: 'select', value: 'circle', options: ['circle', 'triangle', 'square', 'pentagon', 'hexagon', 'octagon'].map(v => ({ value: v, label: v[0].toUpperCase() + v.slice(1) })) },
      topScale: { label: 'Top size (%)', min: 5, max: 200, step: 1, value: 100 },
      twist: { label: 'Twist (°)', min: -180, max: 180, step: 1, value: 0 },
    },
    build: p => G.loftShape(p),
  },
  btube: {
    label: 'Bent Tube', color: '#c26d3a', dims: [20, 10, 20], natural: 'all', round: true,
    params: {
      angle: { label: 'Bend angle (°)', min: 10, max: 360, step: 1, value: 90 },
      bend: { label: 'Bend radius (mm)', min: 2, max: 100, step: 0.5, value: 15 },
      diameter: { label: 'Tube diameter (mm)', min: 2, max: 60, step: 0.5, value: 8 },
      wall: { label: 'Wall (mm, 0 = solid)', min: 0, max: 10, step: 0.1, value: 1.5 },
    },
    build: p => G.bentTube(p),
  },
  vase: {
    label: 'Vase', color: '#1f7a7a', dims: [40, 40, 80], round: true,
    params: {
      profile: { label: 'Profile', type: 'select', value: 'classic', options: [['classic', 'Classic'], ['bottle', 'Bottle'], ['bowl', 'Bowl'], ['tulip', 'Tulip'], ['cylinder', 'Straight']].map(([value, label]) => ({ value, label })) },
      wall: { label: 'Wall (mm)', min: 0.4, max: 6, step: 0.1, value: 1.6 },
      floor: { label: 'Floor (mm)', min: 0.4, max: 10, step: 0.1, value: 2 },
      sides: { label: 'Sides (0 = round)', min: 0, max: 12, step: 1, value: 0 },
      flutes: { label: 'Flutes', min: 0, max: 48, step: 1, value: 0 },
      fluteDepth: { label: 'Flute depth (mm)', min: 0.2, max: 5, step: 0.1, value: 1.2 },
      twist: { label: 'Twist (°)', min: -180, max: 180, step: 1, value: 0 },
    },
    build: (p, d) => G.vase(p, d),
  },
  pot: {
    label: 'Plant pot', color: '#b5562f', dims: [80, 80, 70], round: true,
    params: {
      bottom: { label: 'Bottom width (%)', min: 20, max: 100, step: 1, value: 75 },
      wall: { label: 'Wall (mm)', min: 0.6, max: 8, step: 0.1, value: 2 },
      floor: { label: 'Floor (mm)', min: 0.6, max: 10, step: 0.1, value: 3 },
      rim: { label: 'Rim (mm)', min: 0, max: 10, step: 0.25, value: 2 },
      rimHeight: { label: 'Rim height (mm)', min: 0, max: 30, step: 0.5, value: 8 },
      hole: { label: 'Drainage hole (mm, 0 = none)', min: 0, max: 40, step: 0.5, value: 8 },
    },
    build: (p, d) => G.plantPot(p, d),
  },
  lampshade: {
    label: 'Lampshade', color: '#e9e3cf', dims: [100, 100, 80], round: true,
    params: {
      top: { label: 'Top width (%)', min: 10, max: 100, step: 1, value: 60 },
      pleats: { label: 'Pleats', min: 0, max: 60, step: 1, value: 24 },
      depth: { label: 'Pleat depth (mm)', min: 0, max: 10, step: 0.1, value: 3 },
      wall: { label: 'Wall (mm)', min: 0.4, max: 5, step: 0.1, value: 1.2 },
    },
    build: (p, d) => G.lampshade(p, d),
  },
  counterbore: {
    label: 'Counterbore', color: '#5b7a99', dims: [6.5, 6.5, 15], natural: 'all', round: true,
    params: {
      screw: { label: 'Screw hole (mm)', min: 1, max: 20, step: 0.1, value: 3.4 },
      head: { label: 'Head diameter (mm)', min: 2, max: 40, step: 0.1, value: 6.5 },
      headDepth: { label: 'Head depth (mm)', min: 0.5, max: 20, step: 0.1, value: 3.2 },
      length: { label: 'Total depth (mm)', min: 2, max: 100, step: 0.5, value: 15 },
    },
    build: p => G.counterbore(p),
  },
  countersink: {
    label: 'Countersink', color: '#4f8a6e', dims: [7, 7, 15], natural: 'all', round: true,
    params: {
      screw: { label: 'Screw hole (mm)', min: 1, max: 20, step: 0.1, value: 3.4 },
      head: { label: 'Head diameter (mm)', min: 2, max: 40, step: 0.1, value: 7 },
      length: { label: 'Total depth (mm)', min: 2, max: 100, step: 0.5, value: 15 },
    },
    build: p => G.countersink(p),
  },
  teardrop: { label: 'Teardrop hole', color: '#8b6fc9', dims: [8, 20, 9.66], params: {}, build: () => G.teardrop() },
  port: {
    label: 'Port opening', color: '#5b7a99', dims: [12, 10, 6],
    params: { round: { label: 'Rounded ends (%)', min: 0, max: 100, step: 1, value: 100 } },
    build: (p, d) => G.port(p, d),
  },
  insert: {
    label: 'Thread insert', color: '#b08a3e', dims: [5, 5, 6], natural: 'all', round: true,
    params: {
      diameter: { label: 'Hole diameter (mm)', min: 1, max: 14, step: 0.05, value: 4 },
      depth: { label: 'Depth (mm)', min: 1, max: 20, step: 0.1, value: 5.7 },
      chamfer: { label: 'Lead-in chamfer (mm)', min: 0, max: 2, step: 0.05, value: 0.5 },
    },
    build: p => G.insertPocket(p),
  },
  magnet: {
    label: 'Magnet pocket', color: '#b33a3a', dims: [6.3, 6.3, 3.15], natural: 'all', round: true,
    params: {
      diameter: { label: 'Magnet diameter (mm)', min: 1, max: 40, step: 0.1, value: 6 },
      thickness: { label: 'Magnet thickness (mm)', min: 0.5, max: 20, step: 0.1, value: 3 },
      clearance: { label: 'Clearance (mm)', min: 0, max: 1, step: 0.05, value: 0.15 },
    },
    build: p => G.magnetPocket(p),
  },
  thread: {
    label: 'Thread / Screw / Nut', color: '#8a8f99', dims: [13, 13, 25], natural: 'all', round: true,
    params: {
      kind: { label: 'Make a', type: 'select', value: 'bolt', options: [{ value: 'bolt', label: 'Bolt (with head)' }, { value: 'rod', label: 'Threaded rod' }, { value: 'nut', label: 'Nut' }] },
      diameter: { label: 'Thread diameter (mm)', min: 2, max: 30, step: 0.5, value: 8 },
      pitch: { label: 'Pitch (mm)', min: 0.35, max: 4, step: 0.05, value: 1.25 },
      length: { label: 'Length (mm)', min: 2, max: 150, step: 0.5, value: 20, when: p => p.kind !== 'nut' },
      headShape: { label: 'Head', type: 'select', value: 'hex', options: [{ value: 'hex', label: 'Hex' }, { value: 'round', label: 'Round' }], when: p => p.kind === 'bolt' },
      headHeight: { label: 'Head height (mm)', min: 1, max: 20, step: 0.1, value: 5.3, when: p => p.kind === 'bolt' },
      headSize: { label: 'Head size (mm)', min: 3, max: 50, step: 0.5, value: 13, when: p => p.kind === 'bolt' },
      height: { label: 'Nut height (mm)', min: 1, max: 30, step: 0.1, value: 6.5, when: p => p.kind === 'nut' },
      flats: { label: 'Width across flats (mm)', min: 3, max: 50, step: 0.5, value: 13, when: p => p.kind === 'nut' },
      clearance: { label: 'Fit clearance (mm)', min: 0, max: 1, step: 0.05, value: 0.2, when: p => p.kind === 'nut' },
    },
    build: p => G.thread(p),
  },
  washer: {
    label: 'Finishing Washer', color: '#c9ccd3', dims: [12, 12, 3], natural: 'all', round: true,
    params: {
      screw: { label: 'Screw hole (mm)', min: 1, max: 20, step: 0.1, value: 4.2 },
      outer: { label: 'Outer diameter (mm)', min: 4, max: 50, step: 0.5, value: 12 },
      height: { label: 'Height (mm)', min: 1, max: 10, step: 0.1, value: 3 },
    },
    build: p => G.washer(p),
  },
  hinge: {
    label: 'Hinge', color: '#2e9b6f', dims: [40, 37, 7], natural: 'all',
    params: {
      length: { label: 'Length (mm)', min: 10, max: 200, step: 1, value: 40 },
      leaf: { label: 'Leaf width (mm)', min: 4, max: 60, step: 0.5, value: 15 },
      knuckles: { label: 'Knuckles', min: 3, max: 15, step: 2, value: 5 },
      pin: { label: 'Pin diameter (mm)', min: 1, max: 10, step: 0.1, value: 3 },
      clearance: { label: 'Print clearance (mm)', min: 0.1, max: 1, step: 0.05, value: 0.4 },
      thickness: { label: 'Leaf thickness (mm)', min: 0.6, max: 6, step: 0.1, value: 2 },
    },
    parts: p => G.hingeParts(p),
  },
  dovetail: {
    label: 'Dovetail', color: '#b5562f', dims: [20, 30, 8],
    params: { narrow: { label: 'Narrow side (%)', min: 10, max: 100, step: 1, value: 60 } },
    build: p => G.dovetail(p),
  },
  boss: {
    label: 'Screw boss', color: '#8a6f5a', dims: [16, 16, 12], natural: 'all', round: true,
    params: {
      outer: { label: 'Outer diameter (mm)', min: 3, max: 30, step: 0.5, value: 8 },
      hole: { label: 'Pilot hole (mm)', min: 0.5, max: 20, step: 0.1, value: 3 },
      height: { label: 'Height (mm)', min: 2, max: 60, step: 0.5, value: 12 },
      ribs: { label: 'Ribs', min: 0, max: 8, step: 1, value: 4 },
      ribWidth: { label: 'Rib width (mm)', min: 0.6, max: 5, step: 0.1, value: 1.2 },
      ribLength: { label: 'Rib length (mm)', min: 1, max: 15, step: 0.5, value: 4 },
    },
    parts: p => G.screwBossParts(p),
  },
  snapfit: {
    label: 'Snap-fit', color: '#2e9b6f', dims: [3, 6, 15], natural: 'all',
    params: {
      height: { label: 'Arm height (mm)', min: 4, max: 60, step: 0.5, value: 15 },
      thickness: { label: 'Arm thickness (mm)', min: 0.6, max: 5, step: 0.1, value: 1.6 },
      hookDepth: { label: 'Hook depth (mm)', min: 0.3, max: 5, step: 0.1, value: 1.2 },
      hookHeight: { label: 'Hook height (mm)', min: 1, max: 10, step: 0.1, value: 3 },
      width: { label: 'Width (mm)', min: 2, max: 40, step: 0.5, value: 6 },
    },
    build: p => G.snapFit(p),
  },
  hirth: {
    label: 'Hirth Joint', color: '#8a8f99', dims: [30, 30, 7], natural: 'all', round: true,
    params: {
      teeth: { label: 'Teeth', min: 6, max: 72, step: 1, value: 24 },
      outer: { label: 'Outer diameter (mm)', min: 8, max: 120, step: 0.5, value: 30 },
      inner: { label: 'Bore (mm)', min: 1, max: 100, step: 0.5, value: 10 },
      base: { label: 'Base height (mm)', min: 1, max: 30, step: 0.5, value: 5 },
      toothHeight: { label: 'Tooth height (mm)', min: 0.5, max: 10, step: 0.1, value: 2 },
    },
    build: p => G.hirth(p),
  },
  gt2: {
    label: 'GT2 Pulley', color: '#c9ccd3', dims: [16, 16, 9], natural: 'all', round: true,
    params: {
      teeth: { label: 'Teeth', min: 10, max: 80, step: 1, value: 20 },
      bore: { label: 'Bore (mm)', min: 1, max: 20, step: 0.1, value: 5 },
      width: { label: 'Belt width (mm)', min: 3, max: 20, step: 0.5, value: 7 },
      flange: { label: 'Flange thickness (mm)', min: 0.4, max: 4, step: 0.1, value: 1 },
      flangeSize: { label: 'Flange lip (mm)', min: 0.5, max: 6, step: 0.1, value: 1.5 },
      hub: { label: 'Hub height (mm)', min: 0, max: 20, step: 0.5, value: 0 },
    },
    build: p => G.gt2Pulley(p),
  },
  ruler: {
    label: 'Ruler', color: '#f6f0d8', dims: [100, 25, 1], helper: true,
    params: { units: { label: 'Scales', type: 'select', value: 'both', options: [{ value: 'both', label: 'mm and inches' }, { value: 'mm', label: 'mm only' }, { value: 'in', label: 'Inches only' }] } },
    build: (p, d) => G.rulerBody(p, d),
  },
  param: { // a parametric part: named sizes and a list of steps (param.js); built at real size
    label: 'Parametric part', color: '#2fb5b0', dims: [20, 20, 20], params: {}, natural: 'all', hidden: true,
    build: p => {
      const r = PM.buildRecipe(p.recipe);
      paramResults.set(JSON.stringify(p.recipe), r);
      return r.geometry ? r.geometry.clone() : new THREE.BoxGeometry(1, 1, 1);
    },
  },
  mesh: {    label: 'Imported', color: '#3d8bfd', dims: [20, 20, 20], params: {}, hidden: true,
    build: p => {
      const arr = blobArray(p.blob);
      if (!arr || !arr.length) return new THREE.BoxGeometry(1, 1, 1);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(arr), 3));
      g.computeVertexNormals();
      return g;
    },
  },
};
const PALETTE_GROUPS = [
  ['basic', 'Basic shapes'], ['vessels', 'Vessels, tubes & transitions'], ['text', 'Text & helpers'],
  ['holes', 'Holes & cut-outs'], ['connections', 'Connections'], ['enclosure', 'Enclosure parts'], ['mechanics', 'Mechanics & moving parts'],
];
const P = (key, type, group, extra = {}) => ({ key, type, group, label: extra.label || SHAPES[type].label, ...extra });
const PALETTE = [
  P('box', 'box', 'basic'), P('rbox', 'rbox', 'basic'), P('cylinder', 'cylinder', 'basic'),
  P('ellipse', 'cylinder', 'basic', { label: 'Ellipse', dims: [30, 18, 10] }), P('capsule', 'capsule', 'basic'),
  P('polygon', 'polygon', 'basic'), P('sphere', 'sphere', 'basic'), P('hemisphere', 'hemisphere', 'basic'),
  P('cone', 'cone', 'basic'), P('ccone', 'ccone', 'basic'), P('pyramid', 'pyramid', 'basic'), P('wedge', 'wedge', 'basic'),
  P('cove', 'cove', 'basic'), P('roof', 'roof', 'basic'), P('rroof', 'rroof', 'basic'), P('paraboloid', 'paraboloid', 'basic'),
  P('torus', 'torus', 'basic'), P('sector', 'sector', 'basic'), P('star', 'star', 'basic'), P('heart', 'heart', 'basic'),
  P('tube', 'tube', 'vessels'), P('loft', 'loft', 'vessels'), P('btube', 'btube', 'vessels'), P('vase', 'vase', 'vessels'),
  P('pot', 'pot', 'vessels'), P('lampshade', 'lampshade', 'vessels'),
  P('text', 'text', 'text'), P('ruler', 'ruler', 'text'),
  P('hole-box', 'box', 'holes', { hole: true, label: 'Box' }), P('hole-cylinder', 'cylinder', 'holes', { hole: true, label: 'Cylinder' }),
  P('hole-sphere', 'sphere', 'holes', { hole: true, label: 'Sphere' }), P('hole-polygon', 'polygon', 'holes', { hole: true, label: 'Hex' }),
  P('hole-cone', 'cone', 'holes', { hole: true, label: 'Cone' }), P('hole-text', 'text', 'holes', { hole: true, label: 'Text' }),
  P('counterbore', 'counterbore', 'holes', { hole: true }), P('countersink', 'countersink', 'holes', { hole: true }),
  P('teardrop', 'teardrop', 'holes', { hole: true }), P('port', 'port', 'holes', { hole: true }),
  P('insert', 'insert', 'holes', { hole: true }), P('magnet', 'magnet', 'holes', { hole: true }),
  P('thread', 'thread', 'connections'), P('washer', 'washer', 'connections'), P('hinge', 'hinge', 'connections'), P('dovetail', 'dovetail', 'connections'),
  P('boss', 'boss', 'enclosure'), P('snapfit', 'snapfit', 'enclosure'), P('rib', 'wedge', 'enclosure', { label: 'Rib', dims: [15, 2, 15] }),
  P('spring', 'spring', 'mechanics'), P('gear', 'gear', 'mechanics'), P('hirth', 'hirth', 'mechanics'), P('gt2', 'gt2', 'mechanics'),
];
/* --- modifiers: available on every part (see geo.js applyMods) --- */
const ENDS = [['none', 'Off'], ['back', 'Back'], ['front', 'Front'], ['left', 'Left'], ['right', 'Right']].map(([value, label]) => ({ value, label }));
const endOn = k => p => (p[k] ?? 'none') !== 'none';
const MOD_SPECS = {
  m_taperX: { label: 'Top width (%)', min: 0, max: 300, step: 1, value: 100 },
  m_taperY: { label: 'Top depth (%)', min: 0, max: 300, step: 1, value: 100 },
  m_twist: { label: 'Twist (°)', min: -720, max: 720, step: 1, value: 0 },
  m_leanX: { label: 'Lean along X (mm)', min: -100, max: 100, step: 0.5, value: 0 },
  m_leanY: { label: 'Lean along Y (mm)', min: -100, max: 100, step: 0.5, value: 0 },
  m_slopeEnd: { label: 'Lower end', type: 'select', value: 'none', options: ENDS },
  m_slopeH: { label: 'End height (% of height)', min: 0, max: 100, step: 1, value: 50, when: endOn('m_slopeEnd'), hint: 'The other end keeps the full height.' },
  m_slopeCurve: { label: 'Curve (%)', min: -100, max: 100, step: 1, value: 0, when: endOn('m_slopeEnd'), hint: '0 is a straight top. Above 0 it bulges up, below 0 it sags.' },
  m_narrowEnd: { label: 'Narrow end', type: 'select', value: 'none', options: ENDS },
  m_narrowW: { label: 'End width (%)', min: 0, max: 300, step: 1, value: 40, when: endOn('m_narrowEnd'), hint: 'Seen from above, both long sides run in towards this end. 0 makes a point.' },
  m_narrowStart: { label: 'Starts at (%)', min: 0, max: 90, step: 1, value: 0, when: endOn('m_narrowEnd'), hint: 'Where along the length the narrowing begins.' },
  m_narrowCurve: { label: 'Curve (%)', min: -100, max: 100, step: 1, value: 0, when: endOn('m_narrowEnd'), hint: 'Above 0 the sides bulge out like a boat’s bow, below 0 they’re drawn in.' },
  m_tex: { label: 'Pattern', type: 'select', value: 'none', options: [{ value: 'none', label: 'None' }, ...Object.entries(G.TEXTURES).map(([value, label]) => ({ value, label }))] },
  m_texSpacing: { label: 'Spacing (mm)', min: 0.5, max: 20, step: 0.1, value: 3, when: endOn('m_tex'), heavy: true },
  m_texDepth: { label: 'Depth (mm)', min: 0.1, max: 4, step: 0.05, value: 0.6, when: endOn('m_tex'), heavy: true },
  m_texDir: { label: 'Direction', type: 'select', value: 'in', options: [{ value: 'in', label: 'Into the body' }, { value: 'out', label: 'Out of the body' }], when: endOn('m_tex') },
  m_texFaces: { label: 'Faces', type: 'select', value: 'sides', options: [{ value: 'sides', label: 'Sides only' }, { value: 'sidesTop', label: 'Sides and top' }, { value: 'all', label: 'Everywhere' }], when: endOn('m_tex') },
  m_texLay: { label: 'Laid on', type: 'select', value: 'auto', options: [{ value: 'auto', label: 'Automatic' }, { value: 'around', label: 'Around (round parts)' }, { value: 'planar', label: 'Flat on each face' }], when: endOn('m_tex'), hint: 'Automatic wraps round parts like a cup and lays the pattern flat on boxy ones.' },
};
const MOD_GROUPS = [
  { id: 'taper', label: 'Taper', keys: ['m_taperX', 'm_taperY'] },
  { id: 'twist', label: 'Twist & lean', keys: ['m_twist', 'm_leanX', 'm_leanY'] },
  { id: 'slope', label: 'Slope along', keys: ['m_slopeEnd', 'm_slopeH', 'm_slopeCurve'] },
  { id: 'narrow', label: 'Narrow along', keys: ['m_narrowEnd', 'm_narrowW', 'm_narrowStart', 'm_narrowCurve'] },
  { id: 'texture', label: 'Surface texture', keys: ['m_tex', 'm_texSpacing', 'm_texDepth', 'm_texDir', 'm_texFaces', 'm_texLay'] },
];
const specOf = (def, k) => def?.params?.[k] || MOD_SPECS[k];
const modActive = (o, g) => g.keys.some(k => (o.params?.[k] ?? MOD_SPECS[k].value) !== MOD_SPECS[k].value && !MOD_SPECS[k].when);
const openMods = new Set();/** New object for a palette entry (its own size / hole default / name). */
function paletteObject(en) {
  const o = newObjectData(en.type, { hole: en.hole });
  if (en.dims) o.dims = [...en.dims];
  if (en.label !== SHAPES[en.type].label) o.name = en.label + (en.hole ? ' hole' : '');
  return o;
}const GROUP_LABELS = { union: 'Group', intersect: 'Intersection', hull: 'Hull', colors: 'Colour group' };
/** Parts that get printed: not holes, not hidden, not measuring helpers like the ruler. */
const printable = o => !o.hidden && !o.hole && !SHAPES[o.type]?.helper;
const typeLabel = o => o.type === 'group' ? GROUP_LABELS[o.params?.mode || 'union'] : (SHAPES[o.type]?.label ?? o.type);

/* --- geometry plumbing --- */
const ATTRS = ['position', 'normal', 'uv'];
function prep(g) {
  if (g.index) g = g.toNonIndexed();
  // 'color' (per-part colours of a colour group) is kept too; the CSG engine just ignores it
  for (const k of Object.keys(g.attributes)) if (!ATTRS.includes(k) && k !== 'color') g.deleteAttribute(k);
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  g.clearGroups();
  return g;
}
function flipWinding(g) {
  if (g.index) {
    const a = g.index.array;
    for (let i = 0; i < a.length; i += 3) { const t = a[i + 1]; a[i + 1] = a[i + 2]; a[i + 2] = t; }
    g.index.needsUpdate = true; return;
  }
  for (const name in g.attributes) {
    const at = g.attributes[name], s = at.itemSize, arr = at.array;
    for (let i = 0; i < at.count; i += 3) for (let k = 0; k < s; k++) {
      const a = (i + 1) * s + k, b = (i + 2) * s + k; const t = arr[a]; arr[a] = arr[b]; arr[b] = t;
    }
    at.needsUpdate = true;
  }
}
function applyMirror(g, m) {
  if (!m || (m[0] > 0 && m[1] > 0 && m[2] > 0)) return;
  g.scale(m[0], m[1], m[2]);
  if (m[0] * m[1] * m[2] < 0) flipWinding(g);
}
function fitTo(g, d) {
  if (!g.attributes.position || !g.attributes.position.count) return;
  g.computeBoundingBox();
  const b = g.boundingBox, s = b.getSize(new V3()), c = b.getCenter(new V3());
  g.translate(-c.x, -c.y, -b.min.z);
  g.scale(d[0] / (s.x || 1), d[1] / (s.y || 1), d[2] / (s.z || 1));
}

const geoCache = new Map();
const paramResults = new Map(); // recipe JSON -> last build (sizes and errors) for the inspector
const rawGroupCache = new Map();
const volCache = new WeakMap();
const blobArrays = new Map();
const evaluator = new Evaluator();
evaluator.useGroups = false;
evaluator.attributes = ATTRS;

function blobArray(id) {
  if (blobArrays.has(id)) return blobArrays.get(id);
  const b = state.blobs[id]; if (!b) return null;
  const arr = b64ToF32(b); blobArrays.set(id, arr); return arr;
}
const geoKey = o => JSON.stringify([o.type, o.params, o.dims, o.mirror, o.type === 'group' ? o.children : 0]);

function getGeometry(o) {
  const key = geoKey(o);
  let g = geoCache.get(key);
  if (g) return g;
  let raw;
  if (o.type === 'group') raw = prep(getRawGroup(o.children, o.params?.mode).geo.clone());
  else raw = prep(buildShape(SHAPES[o.type], o.params || {}, o.dims));
  applyMirror(raw, o.mirror);
  fitTo(raw, o.dims);
  // taper / twist / lean / slope / narrow / surface texture (no-op when none are set)
  try {
    const modded = G.applyMods(raw, o.params, o.dims, { round: !!SHAPES[o.type]?.round });
    if (modded) raw = prep(modded);
  } catch (err) { console.warn('modifier failed', err); }
  raw.computeBoundingBox(); raw.computeBoundingSphere();
  geoCache.set(key, raw);
  evictCaches();
  return raw;
}

/**
 * CSG for a group, in group-local space. Solids are combined by `mode`:
 *   union (default) · intersect (keep only the overlap) · hull (convex hull)
 * then all holes are unioned and subtracted.
 */
const rawKey = (children, mode = 'union') => JSON.stringify([mode || 'union', children]);
function getRawGroup(children, mode = 'union') {
  mode = mode || 'union';
  const key = rawKey(children, mode);
  let e = rawGroupCache.get(key);
  if (e) return e;
  let solid = null, hole = null;
  const hullPts = [];
  // Exact copies stacked in the same spot (e.g. a duplicated group that was never moved) add nothing,
  // but feeding two perfectly coincident solids to the CSG engine breaks it (sawtooth edges, lost chunks).
  const seen = new Set();
  const parts = children.filter(c => {
    const k = JSON.stringify([c.type, c.params, c.dims, c.mirror, c.pos, c.rot, !!c.hole, c.children || 0]);
    if (seen.has(k)) return false;
    seen.add(k); return true;
  });
  // keep colours; or merge parts that already fit together exactly (Image to print), which CSG would choke on
  const tiles = mode === 'union' && parts.every(c => !c.hole && isTile(c));
  if (mode === 'colors' || tiles) {
    const geo = colorGroupGeo(parts);
    if (tiles && geo.attributes.color) geo.deleteAttribute('color');
    e = makeRawEntry(geo);
    rawGroupCache.set(key, e);
    evictCaches();
    return e;
  }
  for (const c of parts) {
    const g = getGeometry(c);
    // holes, and every solid after the first in a union, grow by a hair so faces that touch exactly
    // (a lid sitting on a rim, stacked boxes, a hole flush with a face) overlap instead
    const b = new Brush(c.hole || (mode === 'union' && solid) ? csgGrown(g) : csgCopy(g));
    b.position.fromArray(c.pos);
    b.rotation.set(c.rot[0] * D2R, c.rot[1] * D2R, c.rot[2] * D2R);
    b.updateMatrixWorld();
    if (c.hole) { hole = hole ? evaluator.evaluate(hole, b, ADDITION) : b; continue; }
    if (mode === 'hull') {
      const pos = g.attributes.position, step = Math.max(1, Math.floor(pos.count / 20000));
      for (let i = 0; i < pos.count; i += step) hullPts.push(new V3().fromBufferAttribute(pos, i).applyMatrix4(b.matrixWorld));
    } else if (!solid) solid = b;
    else solid = evaluator.evaluate(solid, b, mode === 'intersect' ? INTERSECTION : ADDITION);
  }
  if (mode === 'hull' && hullPts.length >= 4) { solid = new Brush(prep(new ConvexGeometry(hullPts))); solid.updateMatrixWorld(); }
  const res = solid && hole ? evaluator.evaluate(solid, hole, SUBTRACTION) : (solid || hole);
  // CSG output looks right but has unmatched edges and slivers that slicers flag as errors: repair it
  const geo = prep(res === solid && !hole && parts.filter(c => !c.hole).length < 2 ? res.geometry.clone().applyMatrix4(res.matrixWorld) : repairMesh(res.geometry.clone().applyMatrix4(res.matrixWorld)));
  e = makeRawEntry(geo);
  rawGroupCache.set(key, e);
  evictCaches();
  return e;
}
function makeRawEntry(geo) { geo.computeBoundingBox(); return { geo, box: geo.boundingBox.clone() }; }
/** A fresh copy of a cached shape for the CSG engine. The scene's copy may carry a BVH that the hole-overlap
 *  check built (it reorders the triangles); CSG would reuse it and wrongly decide a hole is outside the part,
 *  so the hole was silently ignored (a heart minus a heart-shaped hole came out solid). */
const csgCopy = g => { const c = g.clone(); delete c.boundsTree; return c; };
/** The same, a hair bigger (1/10000 around its middle: 0.001 mm on a 20 mm part). Faces that touch exactly,
 *  like a lid's plate resting on a box rim, leave the CSG engine unsure which side is inside, and it drops
 *  faces (the lid vanished when grouped onto its box). A tiny overlap gives it a clear answer. */
function csgGrown(g, e = 1e-4) {
  const c = csgCopy(g);
  if (!c.boundingBox) c.computeBoundingBox();
  const m = c.boundingBox.getCenter(new V3());
  c.translate(-m.x, -m.y, -m.z); c.scale(1 + e, 1 + e, 1 + e); c.translate(m.x, m.y, m.z);
  return c;
}
/** A colour group keeps its parts side by side instead of merging them: no CSG for the solids (fast, and fine
 *  for parts made to fit together, like a keychain's colours), and each part keeps its colour as vertex colours.
 *  Holes in the group are still cut, from each part on its own. */
function colorGroupGeo(parts) {
  let hole = null;
  const brushOf = c => {
    const b = new Brush(c.hole ? csgGrown(getGeometry(c)) : csgCopy(getGeometry(c)));
    b.position.fromArray(c.pos); b.rotation.set(c.rot[0] * D2R, c.rot[1] * D2R, c.rot[2] * D2R); b.updateMatrixWorld();
    return b;
  };
  for (const c of parts) if (c.hole) { const b = brushOf(c); hole = hole ? evaluator.evaluate(hole, b, ADDITION) : b; }
  const pieces = [];
  for (const c of parts) {
    if (c.hole) continue;
    const src = getGeometry(c);
    let g;
    if (hole) { const r = evaluator.evaluate(brushOf(c), hole, SUBTRACTION); g = prep(repairMesh(r.geometry.clone().applyMatrix4(r.matrixWorld))); }
    else { const b = brushOf(c); g = src.clone().applyMatrix4(b.matrixWorld); }
    if (!g.attributes.position.count) continue;
    if (!g.attributes.color) {
      const col = new THREE.Color(c.color), n = g.attributes.position.count, arr = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { arr[i * 3] = col.r; arr[i * 3 + 1] = col.g; arr[i * 3 + 2] = col.b; }
      g.setAttribute('color', new THREE.Float32BufferAttribute(arr, 3));
    }
    for (const k of Object.keys(g.attributes)) if (!ATTRS.includes(k) && k !== 'color') g.deleteAttribute(k);
    pieces.push(g);
  }
  if (!pieces.length) return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([], 3));
  return pieces.length === 1 ? pieces[0] : mergeGeometries(pieces);
}

function evictCaches() {
  if (geoCache.size > 260) {
    const used = new Set([...meshes.values()].map(m => m.geometry));
    for (const [k, g] of geoCache) {
      if (geoCache.size <= 160) break;
      if (!used.has(g)) { g.dispose(); geoCache.delete(k); }
    }
  }
  while (rawGroupCache.size > 60) {
    const [k, e] = rawGroupCache.entries().next().value;
    e.geo.dispose(); rawGroupCache.delete(k);
  }
}
function geoVolume(g) {
  if (volCache.has(g)) return volCache.get(g);
  const p = g.attributes.position, idx = g.index;
  if (!p) return 0;
  const a = new V3(), b = new V3(), c = new V3();
  const n = idx ? idx.count : p.count;
  let v = 0;
  for (let i = 0; i + 2 < n; i += 3) {
    a.fromBufferAttribute(p, idx ? idx.getX(i) : i);
    b.fromBufferAttribute(p, idx ? idx.getX(i + 1) : i + 1);
    c.fromBufferAttribute(p, idx ? idx.getX(i + 2) : i + 2);
    v += a.dot(b.cross(c));
  }
  v = Math.abs(v / 6);
  volCache.set(g, v);
  return v;
}

/* =====================================================================
   State
   ===================================================================== */
const BEDS = { '180x180': [180, 180], '220x220': [220, 220], '250x210': [250, 210], '256x256': [256, 256], '235x235': [235, 235], '300x300': [300, 300], '350x350': [350, 350], '400x400': [400, 400] };
const DEFAULT_SETTINGS = { bed: '256x256', snap: 1, rotSnap: 15, layerH: 0.2 };
const state = { id: uid(), name: 'Untitled design', objects: [], blobs: {}, settings: { ...DEFAULT_SETTINGS } };
const selection = new Set();
const meshes = new Map();
const layer = { on: false, index: 0, max: 0, axis: 'z', lo: 0, step: 0.2 };
let showOverhangs = false;
// On-screen stand-ins for modifier keys (phones/tablets): multi = Shift-click, lock = Shift-drag,
// uniform = Shift on a handle, center = Alt on a handle, free = Ctrl (no snapping to other parts)
const mods = { multi: false, lock: false, uniform: false, center: false, free: false };
let showArrows = (() => { try { return localStorage.getItem('shapeyard.arrows') === '1'; } catch { return false; } })();
let modelVersion = 0; // bumps on every scene sync; slice preview caches key off it
let clipboard = null;
let lockAspect = false;

const getObj = id => state.objects.find(o => o.id === id);
const selectedObjs = () => state.objects.filter(o => selection.has(o.id));
const selectedMeshes = () => selectedObjs().map(o => meshes.get(o.id)).filter(Boolean);
const snapV = v => state.settings.snap > 0 ? rnd(Math.round(v / state.settings.snap) * state.settings.snap, 4) : rnd(v, 3);

/** Build a shape's raw geometry. Multi-part shapes (hinge, screw boss) join each body's pieces with CSG;
 *  separate bodies (the hinge's two leaves) stay separate shells so they print as moving parts. */
function buildShape(def, p, d) {
  if (!def.parts) return def.build(p, d);
  const { bodies } = def.parts(p, d);
  const out = [];
  for (const body of bodies) {
    const pieces = body.map(g => prep(g));
    try {
      let acc = null;
      for (const g of pieces) { const b = new Brush(g); b.updateMatrixWorld(); acc = acc ? evaluator.evaluate(acc, b, ADDITION) : b; }
      out.push(prep(acc.geometry.clone().applyMatrix4(acc.matrixWorld)));
    } catch (err) { console.warn('part union failed; keeping overlapping pieces', err); out.push(...pieces); }
  }
  return mergeGeometries(out);
}
function naturalXY(type, params) {
  const g = prep(buildShape(SHAPES[type], params, SHAPES[type].dims));
  g.computeBoundingBox();
  const s = g.boundingBox.getSize(new V3());
  g.dispose();
  return [s.x || 1, s.y || 1];
}
function applyNatural(o, keep) {
  const def = SHAPES[o.type];
  if (def?.sizeFrom) { o.dims[0] = o.dims[1] = def.sizeFrom(o.params); return; }
  if (def?.natural === 'all') { // built at real size from its settings: the size follows them
    const g = prep(buildShape(def, o.params, o.dims)); g.computeBoundingBox();
    const s = g.boundingBox.getSize(new V3()); g.dispose();
    o.dims = [s.x, s.y, s.z].map(v => rnd(Math.max(v, 0.1), 3));
    return;
  }
  if (!def?.natural) return;
  if (o.type === 'text' && !fontStore.has(FONTS[o.params?.font] ? o.params.font : DEFAULT_FONT)) naturalPending.add(o.id); // redo once the font arrives
  const [sx, sy] = naturalXY(o.type, o.params);
  if ((keep || def.natural) === 'y') o.dims[0] = rnd(o.dims[1] * sx / sy, 2);
  else o.dims[1] = rnd(o.dims[0] * sy / sx, 2);
}
function newObjectData(type, opts = {}) {
  const def = SHAPES[type];
  const params = {};
  for (const [k, p] of Object.entries(def.params || {})) params[k] = p.value;
  const o = {
    id: uid(), type, name: def.label + (opts.hole ? ' hole' : ''),
    color: def.color, hole: !!opts.hole,
    pos: [0, 0, 0], rot: [0, 0, 0], dims: [...def.dims], mirror: [1, 1, 1], params,
  };
  applyNatural(o);
  return o;
}

/* =====================================================================
   Renderer / scene
   ===================================================================== */
const viewport = $('#viewport');
const canvas = $('#canvas');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
} catch (e) {
  $('#webglError').hidden = false;
  throw e;
}
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.localClippingEnabled = true;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1d3961);
const perspCam = new THREE.PerspectiveCamera(38, 1, 0.5, 6000);
perspCam.up.set(0, 0, 1);
perspCam.position.set(220, -280, 230);
const ORTHO_H = 150;
const orthoCam = new THREE.OrthographicCamera(-ORTHO_H, ORTHO_H, ORTHO_H, -ORTHO_H, -8000, 8000);
orthoCam.up.set(0, 0, 1);
let camera = perspCam;

scene.add(new THREE.HemisphereLight(0xffffff, 0x3a4458, 1.15));
const sun = new THREE.DirectionalLight(0xffffff, 2.1);
sun.position.set(140, -200, 320);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0004;
scene.add(sun);
const fill = new THREE.DirectionalLight(0xbfd2ff, 0.55);
fill.position.set(-200, 160, 120);
scene.add(fill);

const clipPlane = new THREE.Plane(new V3(0, 0, -1), 1000);
const edgeMat = new THREE.LineBasicMaterial({ color: 0x3ad6ff, transparent: true, opacity: 0.95 });
const UNIT_BOX_EDGES = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
// Paints downward-facing faces steeper than the overhang angle (default 45° from vertical) red.
const overhangMat = new THREE.ShaderMaterial({
  uniforms: { uCos: { value: Math.cos(45 * D2R) } },
  vertexShader: `varying vec3 vN; varying float vZ;
    void main() { vec4 w = modelMatrix * vec4(position, 1.0); vN = normalize(mat3(modelMatrix) * normal); vZ = w.z; gl_Position = projectionMatrix * viewMatrix * w; }`,
  fragmentShader: `uniform float uCos; varying vec3 vN; varying float vZ;
    void main() { if (vN.z > -uCos || vZ < 0.25) discard; gl_FragColor = vec4(1.0, 0.24, 0.2, 0.85); }`,
  transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
});

/* --- bed --- */
const bed = new THREE.Group();
scene.add(bed);
let bedSize = [256, 256];
function buildBed() {
  const [w, d] = bedSize = BEDS[state.settings.bed] || BEDS['256x256'];
  bed.children.slice().forEach(c => { bed.remove(c); c.geometry?.dispose(); c.material?.dispose(); });
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshStandardMaterial({ color: 0x2b5590, roughness: 0.95 }));
  plane.position.z = -0.05; plane.receiveShadow = true; plane.userData.bed = true;
  bed.add(plane);
  const minor = [], major = [];
  for (let x = -w / 2, i = 0; x <= w / 2 + 1e-6; x += 1, i++) ((Math.round(x + w / 2) % 10) ? minor : major).push(x, -d / 2, 0.01, x, d / 2, 0.01);
  for (let y = -d / 2; y <= d / 2 + 1e-6; y += 1) ((Math.round(y + d / 2) % 10) ? minor : major).push(-w / 2, y, 0.01, w / 2, y, 0.01);
  const lines = (arr, color, opacity) => {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
    return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color, transparent: true, opacity }));
  };
  bed.add(lines(minor, 0xa9cdf5, 0.2), lines(major, 0xd2e6ff, 0.5));
  const border = lines([-w / 2, -d / 2, .02, w / 2, -d / 2, .02, w / 2, -d / 2, .02, w / 2, d / 2, .02, w / 2, d / 2, .02, -w / 2, d / 2, .02, -w / 2, d / 2, .02, -w / 2, -d / 2, .02], 0xf4645a, 1);
  bed.add(border);
  const axes = new THREE.AxesHelper(18); axes.position.set(-w / 2, -d / 2, 0.03); bed.add(axes);
  const sc = sun.shadow.camera, r = Math.max(w, d) * 0.75;
  sc.left = -r; sc.right = r; sc.top = r; sc.bottom = -r; sc.near = 1; sc.far = 1200; sc.updateProjectionMatrix();
}

/* --- controls. Our pointer handler must be registered before OrbitControls/TransformControls. --- */
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let press = null, drag = null, tStart = null;
canvas.addEventListener('pointerdown', onPointerDown);

const orbit = new OrbitControls(camera, canvas);
orbit.enableDamping = true;
orbit.dampingFactor = 0.14;
orbit.zoomToCursor = true;
// Mouse: left = select / drag, middle = pan, right = orbit, wheel = zoom
orbit.mouseButtons = { LEFT: -1, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE };
orbit.maxDistance = 3000;

const pivot = new THREE.Object3D();
scene.add(pivot);
const transform = new TransformControls(camera, canvas);
transform.setSize(0.85);
scene.add(transform.getHelper());
transform.addEventListener('dragging-changed', e => { orbit.enabled = !e.value; });
transform.addEventListener('mouseDown', () => {
  pivot.updateMatrixWorld(true);
  tStart = { pivotInv: pivot.matrixWorld.clone().invert(), mats: new Map(selectedMeshes().map(m => [m.userData.id, m.matrixWorld.clone()])) };
});
transform.addEventListener('objectChange', () => {
  if (!tStart) return;
  pivot.updateMatrixWorld(true);
  const delta = new THREE.Matrix4().multiplyMatrices(pivot.matrixWorld, tStart.pivotInv);
  for (const [id, m0] of tStart.mats) {
    const mesh = meshes.get(id); if (!mesh) continue;
    new THREE.Matrix4().multiplyMatrices(delta, m0).decompose(mesh.position, mesh.quaternion, mesh.scale);
  }
});
transform.addEventListener('mouseUp', () => {
  if (!tStart) return;
  for (const id of tStart.mats.keys()) {
    const o = getObj(id), mesh = meshes.get(id); if (!o || !mesh) continue;
    o.pos = mesh.position.toArray().map(v => rnd(v, 3));
    const e = new THREE.Euler().setFromQuaternion(mesh.quaternion, 'XYZ');
    o.rot = [e.x, e.y, e.z].map(v => rnd(v * R2D, 2));
    const s = mesh.scale;
    if (Math.abs(s.x - 1) + Math.abs(s.y - 1) + Math.abs(s.z - 1) > 1e-5) {
      // keep the exact scaled size: rounding each part to the grid here (while its position stays exact)
      // made parts the wrong size, left gaps between them and lifted them off the bed
      o.dims = o.dims.map((d, i) => Math.max(0.1, rnd(d * Math.abs(s.getComponent(i)), 3)));
    }
  }
  tStart = null;
  apply();
});

function setArrows(on = !showArrows) {
  showArrows = on;
  try { localStorage.setItem('shapeyard.arrows', on ? '1' : '0'); } catch { }
  $('#arrowsBtn').classList.toggle('on', on);
  $('#gizmoModes').hidden = !on;
  updatePivot();
}
function setMode(mode) {
  transform.setMode(mode);
  transform.space = mode === 'translate' ? 'world' : 'local';
  $$('.mode').forEach(b => b.classList.toggle('on', b.dataset.mode === mode));
}
function applySnapSettings() {
  const s = state.settings;
  transform.setTranslationSnap(s.snap > 0 ? s.snap : null);
  transform.setRotationSnap(s.rotSnap > 0 ? s.rotSnap * D2R : null);
  $('#snapSel').value = String(s.snap);
  $('#rotSnapSel').value = String(s.rotSnap);
  $('#bedSel').value = s.bed;
  $('#layerH').value = String(s.layerH);
}

function updatePivot() {
  if (tStart || drag) return;
  const ms = selectedMeshes().filter(m => m.visible);
  if (!ms.length || selectedObjs().some(o => o.locked) || tool !== 'select' || !showArrows || placing) { transform.detach(); return; }
  // an upright part uses its own frame; a tilted part (like several parts) uses the grid-aligned box, anchored at
  // its bottom centre, so scaling up grows away from the bed instead of pushing through it
  if (ms.length === 1 && isUpright(ms[0].quaternion)) { pivot.position.copy(ms[0].position); pivot.quaternion.copy(ms[0].quaternion); }
  else { const b = boxOf(ms); b.getCenter(pivot.position); pivot.position.z = b.min.z; pivot.quaternion.identity(); }
  pivot.scale.set(1, 1, 1);
  pivot.updateMatrixWorld(true);
  if (transform.object !== pivot) transform.attach(pivot);
}

/** World box of a mesh's own geometry (ignores helper children like the selection outline). */
function meshBox(m, precise = false) {
  m.updateMatrixWorld(true);
  const g = m.geometry;
  if (!g.boundingBox) g.computeBoundingBox();
  const pos = new V3(), q = new THREE.Quaternion(), s = new V3();
  m.matrixWorld.decompose(pos, q, s);
  if (precise || Math.abs(s.x - 1) + Math.abs(s.y - 1) + Math.abs(s.z - 1) > 1e-6) { // scaled (e.g. mid gizmo drag): exact pass
    const b = new THREE.Box3(), v = new V3(), p = g.attributes.position;
    if (p) for (let i = 0; i < p.count; i++) b.expandByPoint(v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld));
    return b;
  }
  if (Math.abs(q.w) > 1 - 1e-9) return g.boundingBox.clone().translate(pos);
  return rotBox(g, q).clone().translate(pos);
}
/** Tight box of a geometry after rotating it by q (no translation). Cached per geometry + rotation,
 *  so tilted parts get a snug box instead of the loose rotated-bounding-box one. */
const rotBoxCache = new WeakMap();
function rotBox(g, q) {
  const key = `${q.x.toFixed(6)},${q.y.toFixed(6)},${q.z.toFixed(6)},${q.w.toFixed(6)}`;
  const p = g.attributes.position;
  // kept in a WeakMap tied to this exact position data (and its version): geometry.clone() copies userData,
  // so a cache stored there followed resized copies and reported the old size (scaling went wild)
  const c = rotBoxCache.get(g);
  if (c && c.key === key && c.attr === p && c.ver === p?.version) return c.box;
  const b = new THREE.Box3(), v = new V3();
  if (p) for (let i = 0; i < p.count; i++) b.expandByPoint(v.fromBufferAttribute(p, i).applyQuaternion(q));
  rotBoxCache.set(g, { key, box: b, attr: p, ver: p?.version });
  return b;
}
/** Is this rotation only a turn about the vertical axis (no tilt)? */
const isUpright = q => new V3(0, 0, 1).applyQuaternion(q).z > 1 - 1e-6;
function boxOf(list, precise = false) {
  const b = new THREE.Box3();
  for (const m of list) b.union(meshBox(m, precise));
  return b;
}

/* --- pointer interaction: click to select, drag to slide on the bed, Alt-drag to copy --- */
function setRay(e) {
  const r = canvas.getBoundingClientRect();
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
}
function pickAny(e, includeLocked = true) {
  setRay(e);
  const list = [...meshes.values()].filter(m => m.visible);
  for (const h of raycaster.intersectObjects(list, false)) {
    const o = getObj(h.object.userData.id);
    if (o && (includeLocked || !o.locked)) return { obj: o, point: h.point, face: h.face, object: h.object };
  }
  return null;
}
const pick = e => pickAny(e, false);
const isDrawTool = () => tool === 'drawBox' || tool === 'drawCyl';
/* --- touch: one finger orbits (empty space) or drags a part; two fingers pinch/pan; long-press = menu --- */
const touchPts = new Set();
let longPress = null;
canvas.addEventListener('pointerdown', e => { if (e.pointerType === 'touch') touchPts.add(e.pointerId); }, true);
['pointerup', 'pointercancel'].forEach(t => window.addEventListener(t, e => touchPts.delete(e.pointerId), true));
function cancelGesture() {
  clearTimeout(longPress); longPress = null;
  if (drag) { drag = null; orbit.enabled = true; sync(); } // put the part back where it was
  if (draw?.stage === 1) { cancelDraw(); setHint(); }
  $('#marquee').hidden = true;
  press = null;
}
function startLongPress(e) {
  if (e.pointerType !== 'touch') return;
  clearTimeout(longPress);
  longPress = setTimeout(() => {
    longPress = null;
    if (!press || press.lpDone) return;
    press.lpDone = true;
    if (drag) { drag = null; orbit.enabled = true; sync(); }
    if (press.hit && !selection.has(press.hit.obj.id)) setSelection([press.hit.obj.id]);
    navigator.vibrate?.(15);
    showContextMenu(press.x, press.y);
  }, 520);
}
function onPointerDown(e) {
  if (e.button !== 0) return;
  const isTouch = e.pointerType === 'touch';
  if (isTouch && touchPts.size > 1) return cancelGesture(); // second finger: hand over to pinch-zoom / pan
  closeMenus();
  if (tool === 'workplane') return workplaneClick(e);
  if (tool === 'place') return placeClick(e);
  if (tool === 'measure') return measureClick(e);
  if (isDrawTool()) return drawDown(e);
  press = { x: e.clientX, y: e.clientY, multi: e.shiftKey || e.ctrlKey || e.metaKey || mods.multi, onGizmo: !!transform.axis, touch: isTouch };
  if (transform.axis || transform.dragging) return;
  const hit = pick(e);
  press.hit = hit;
  startLongPress(e);
  if (!hit) {
    if (isTouch) { press.tapEmpty = true; return; } // let the finger orbit; a tap clears the selection
    press.marquee = true; canvas.setPointerCapture(e.pointerId); return;
  }
  const id = hit.obj.id;
  if (press.multi) {
    // Shift-click adds; on an already-selected part the removal waits for pointer-up, so Shift-drag still works
    if (selection.has(id)) press.toggleOnUp = id;
    else { selection.add(id); sync(); }
  } else if (!selection.has(id)) setSelection([id]);
  if (selectedObjs().some(o => o.locked)) return;
  let dirty = false;
  if (e.altKey) { duplicateSelection(false); dirty = true; }
  orbit.enabled = false;
  drag = {
    plane: wpPlaneThrough(hit.point),
    startL: worldToWp(hit.point),
    starts: new Map(selectedObjs().map(o => [o.id, [...o.pos]])),
    pivot0: pivot.position.clone(), delta: new V3(), moved: false, dirty,
    lockOrigin: hit.point.clone(), lockAxis: null,
    targets: snapTargets(new Set(selection)), box0: boxOf(selectedMeshes()), guides: [],
  };
  canvas.setPointerCapture(e.pointerId);
}
canvas.addEventListener('pointermove', e => {
  if (longPress && press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) { clearTimeout(longPress); longPress = null; }
  if (isDrawTool()) return drawMove(e);
  if (tool === 'measure') return measureMove(e);
  if (tool === 'workplane' || tool === 'place') return workplaneHover(e);
  if (press?.marquee) {
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > 4) { press.marqueeOn = true; showMarquee(press.x, press.y, e.clientX, e.clientY); }
    return;
  }
  if (!drag) return;
  setRay(e);
  const p = new V3();
  if (!raycaster.ray.intersectPlane(drag.plane, p)) return;
  // slide along the current workplane, snapping in workplane coordinates
  const l = worldToWp(p);
  const rx = l.x - drag.startL.x, ry = l.y - drag.startL.y;
  let dx = snapV(rx), dy = snapV(ry);
  // Shift: lock to whichever direction you're moving most
  if (e.shiftKey || mods.lock) { drag.lockAxis = Math.abs(rx) >= Math.abs(ry) ? 0 : 1; if (drag.lockAxis === 0) dy = 0; else dx = 0; }
  else drag.lockAxis = null;
  // snap edges/centres to other objects (world-aligned workplane only; hold Ctrl to drag freely)
  drag.guides = [];
  if (!wp.custom && !e.ctrlKey && !e.metaKey && !mods.free && !drag.box0.isEmpty()) {
    const tol = worldPerPixel(drag.box0.getCenter(new V3())) * 9;
    const mb = drag.box0.clone().translate(new V3(dx, dy, 0));
    const sx = drag.lockAxis === 1 ? null : bestSnap(featsOf(mb, 0), 0, drag.targets, tol);
    const sy = drag.lockAxis === 0 ? null : bestSnap(featsOf(mb, 1), 1, drag.targets, tol);
    if (sx) dx += sx.diff;
    if (sy) dy += sy.diff;
    const fin = drag.box0.clone().translate(new V3(dx, dy, 0));
    if (sx) drag.guides.push({ axis: 0, value: sx.value, box: sx.box, mbox: fin });
    if (sy) drag.guides.push({ axis: 1, value: sy.value, box: sy.box, mbox: fin });
  }
  const d = new V3(dx, dy, 0).applyQuaternion(wp.quat);
  drag.delta.copy(d);
  for (const [id, s] of drag.starts) {
    const m = meshes.get(id);
    if (m) { m.position.set(s[0] + d.x, s[1] + d.y, s[2] + d.z); m.updateMatrixWorld(); }
  }
  pivot.position.copy(drag.pivot0).add(d);
  pivot.updateMatrixWorld(true);
  if (dx || dy) drag.moved = true;
});
function onPointerUp(e) {
  if (isDrawTool()) return drawUp(e);
  clearTimeout(longPress); longPress = null;
  if (press?.lpDone) { press = null; return; } // long-press already opened the menu
  if (press?.tapEmpty) {
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < 10 && !press.multi && e.type === 'pointerup') setSelection([]);
    press = null; return;
  }
  if (drag) {
    const d = drag; drag = null;
    orbit.enabled = true;
    if (d.moved || d.dirty) {
      for (const [id, s] of d.starts) { const o = getObj(id); if (o) o.pos = s.map((v, i) => rnd(v + d.delta.getComponent(i))); }
      apply();
    } else if (press?.toggleOnUp) { selection.delete(press.toggleOnUp); sync(); }
    else if (press && !press.multi && selection.size > 1 && press.hit) setSelection([press.hit.obj.id]);
  } else if (press?.toggleOnUp) { selection.delete(press.toggleOnUp); sync(); }
  else if (press?.marquee) {
    $('#marquee').hidden = true;
    if (press.marqueeOn) marqueeSelect(press.x, press.y, e.clientX, e.clientY, press.multi);
    else if (!press.multi && e.type === 'pointerup') setSelection([]);
  }
  press = null;
}

/* --- selection box (left-drag on empty space) --- */
function showMarquee(x0, y0, x1, y1) {
  const r = viewport.getBoundingClientRect(), m = $('#marquee');
  m.hidden = false;
  m.style.left = (Math.min(x0, x1) - r.left) + 'px'; m.style.top = (Math.min(y0, y1) - r.top) + 'px';
  m.style.width = Math.abs(x1 - x0) + 'px'; m.style.height = Math.abs(y1 - y0) + 'px';
}
function marqueeSelect(x0, y0, x1, y1, add) {
  const r = canvas.getBoundingClientRect();
  const mx0 = Math.min(x0, x1) - r.left, mx1 = Math.max(x0, x1) - r.left, my0 = Math.min(y0, y1) - r.top, my1 = Math.max(y0, y1) - r.top;
  const ids = new Set(add ? selection : []);
  for (const o of state.objects) {
    if (o.hidden || o.locked) continue;
    const m = meshes.get(o.id); if (!m) continue;
    const b = meshBox(m);
    let sx0 = Infinity, sx1 = -Infinity, sy0 = Infinity, sy1 = -Infinity;
    for (let i = 0; i < 8; i++) {
      const p = new V3(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).project(camera);
      const sx = (p.x + 1) / 2 * r.width, sy = (1 - p.y) / 2 * r.height;
      sx0 = Math.min(sx0, sx); sx1 = Math.max(sx1, sx); sy0 = Math.min(sy0, sy); sy1 = Math.max(sy1, sy);
    }
    if (sx1 >= mx0 && sx0 <= mx1 && sy1 >= my0 && sy0 <= my1) ids.add(o.id);
  }
  setSelection([...ids]);
}
canvas.addEventListener('pointerup', onPointerUp);
canvas.addEventListener('pointercancel', onPointerUp);
canvas.addEventListener('contextmenu', e => e.preventDefault());
// The browser fires `contextmenu` after pointer-up, by which time our own menu may sit under the cursor:
// suppress the browser menu anywhere over the 3D view, the handles or our menu.
// No browser right-click menu anywhere in the app (palette, panels, toolbar…); text boxes keep it for copy/paste.
document.addEventListener('contextmenu', e => { if (!e.target.closest?.('input, textarea, [contenteditable]')) e.preventDefault(); });

/* =====================================================================
   Workplane: a local coordinate frame that new shapes, drawing and
   dragging snap to. Default = the bed (identity).
   ===================================================================== */
const wp = { origin: new V3(), quat: new THREE.Quaternion(), custom: false };
const wpFrame = new THREE.Group();
scene.add(wpFrame);
const wpGrid = new THREE.Group();
wpFrame.add(wpGrid);
(function buildWpGrid() {
  const S = 100, minor = [], major = [];
  for (let v = -S; v <= S; v += 1) {
    const arr = v % 10 === 0 ? major : minor;
    arr.push(v, -S, 0.02, v, S, 0.02, -S, v, 0.02, S, v, 0.02);
  }
  const mk = (arr, opacity) => {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
    return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xffc94a, transparent: true, opacity }));
  };
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(2 * S, 2 * S), new THREE.MeshBasicMaterial({ color: 0xffc94a, transparent: true, opacity: 0.06, side: THREE.DoubleSide, depthWrite: false }));
  const axes = new THREE.AxesHelper(15); axes.position.z = 0.03;
  wpGrid.add(plane, mk(minor, 0.14), mk(major, 0.45), axes);
  wpGrid.visible = false;
})();
const wpToWorld = (x, y, z = 0) => new V3(x, y, z).applyQuaternion(wp.quat).add(wp.origin);
const worldToWp = p => p.clone().sub(wp.origin).applyQuaternion(wp.quat.clone().invert());
const wpNormal = () => new V3(0, 0, 1).applyQuaternion(wp.quat);
const wpPlaneThrough = p => new THREE.Plane().setFromNormalAndCoplanarPoint(wpNormal(), p);
function rayToWp(e) {
  setRay(e);
  const p = new V3();
  return raycaster.ray.intersectPlane(wpPlaneThrough(wp.origin), p) ? worldToWp(p) : null;
}
function quatFromNormal(n) {
  let x, y;
  if (Math.abs(n.z) > 0.99) { x = new V3(1, 0, 0); y = new V3().crossVectors(n, x).normalize(); x.crossVectors(y, n).normalize(); }
  else { y = new V3(0, 0, 1).addScaledVector(n, -n.z).normalize(); x = new V3().crossVectors(y, n).normalize(); }
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, n));
}
function setWorkplane(origin, quat) {
  wp.origin.copy(origin); wp.quat.copy(quat);
  wp.custom = origin.lengthSq() > 1e-9 || Math.abs(quat.w) < 0.999999;
  wpFrame.position.copy(origin); wpFrame.quaternion.copy(quat); wpFrame.updateMatrixWorld(true);
  wpGrid.visible = wp.custom;
  $('#wpBadge').hidden = !wp.custom;
  state.workplane = wp.custom ? { o: origin.toArray().map(v => rnd(v, 4)), q: quat.toArray() } : null;
}
function resetWorkplane() { setWorkplane(new V3(), new THREE.Quaternion()); }
function placeOnWp(o, lx, ly) {
  o.pos = wpToWorld(lx, ly, 0).toArray().map(v => rnd(v));
  const e = new THREE.Euler().setFromQuaternion(wp.quat, 'XYZ');
  o.rot = [e.x, e.y, e.z].map(v => rnd(v * R2D, 2));
}
const faceNormal = h => h.face.normal.clone().transformDirection(h.object.matrixWorld).normalize();
const wpHover = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), new THREE.MeshBasicMaterial({ color: 0xffc94a, transparent: true, opacity: 0.4, side: THREE.DoubleSide, depthWrite: false }));
wpHover.visible = false; wpHover.renderOrder = 5;
scene.add(wpHover);
function workplaneHover(e) {
  const hit = pickAny(e);
  if (!hit) { wpHover.visible = false; return; }
  const n = faceNormal(hit);
  wpHover.position.copy(hit.point).addScaledVector(n, 0.05);
  wpHover.quaternion.copy(quatFromNormal(n));
  wpHover.visible = true;
}
function workplaneClick(e) {
  const hit = pickAny(e);
  if (hit) { setWorkplane(hit.point.clone(), quatFromNormal(faceNormal(hit))); toast('Workplane placed: new shapes and drawing go on it'); }
  else { resetWorkplane(); toast('Workplane reset to the bed'); }
  wpHover.visible = false;
  setTool('select');
  scheduleSave();
}
$('#wpReset').addEventListener('click', () => { resetWorkplane(); scheduleSave(); });

/* =====================================================================
   Draw tools: drag a footprint on the workplane, then pull up the height.
   ===================================================================== */
let draw = null;
const BOX_PREVIEW = new THREE.BoxGeometry(1, 1, 1);
const CYL_PREVIEW = new THREE.CylinderGeometry(0.5, 0.5, 1, 48).rotateX(Math.PI / 2);
const preview = new THREE.Mesh(BOX_PREVIEW, new THREE.MeshStandardMaterial({ color: 0x4f8cff, transparent: true, opacity: 0.5, depthWrite: false }));
preview.add(new THREE.LineSegments(UNIT_BOX_EDGES, new THREE.LineBasicMaterial({ color: 0x9cc0ff })));
preview.visible = false;
wpFrame.add(preview);
const marker = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.6, 32), new THREE.MeshBasicMaterial({ color: 0xffd166, depthTest: false, transparent: true, side: THREE.DoubleSide }));
marker.renderOrder = 10; marker.visible = false;
wpFrame.add(marker);
const minDim = () => state.settings.snap > 0 ? state.settings.snap : 0.5;
function drawSnap(e) { const l = rayToWp(e); return l ? { x: snapV(l.x), y: snapV(l.y) } : null; }
function footprint(d) {
  let dx = d.p2.x - d.p1.x, dy = d.p2.y - d.p1.y;
  if (d.shift) { const s = Math.max(Math.abs(dx), Math.abs(dy)); dx = (Math.sign(dx) || 1) * s; dy = (Math.sign(dy) || 1) * s; }
  return { cx: d.p1.x + dx / 2, cy: d.p1.y + dy / 2, w: Math.abs(dx), d: Math.abs(dy) };
}
function updateDrawPreview() {
  if (!draw) { preview.visible = false; return; }
  const fp = footprint(draw), h = draw.stage === 2 ? draw.h : 0.3;
  preview.geometry = tool === 'drawCyl' ? CYL_PREVIEW : BOX_PREVIEW;
  preview.position.set(fp.cx, fp.cy, h / 2);
  preview.scale.set(Math.max(fp.w, 0.01), Math.max(fp.d, 0.01), h);
  preview.visible = true;
}
function drawDown(e) {
  if (!draw) {
    const l = drawSnap(e); if (!l) return;
    draw = { stage: 1, p1: l, p2: l, h: 0, shift: e.shiftKey };
    canvas.setPointerCapture(e.pointerId);
    updateDrawPreview(); setHint(); return;
  }
  if (draw.stage === 1) {
    const l = drawSnap(e); if (l) draw.p2 = l;
    draw.shift = e.shiftKey; draw.stage = 2; draw.ignoreUp = true; draw.h = minDim();
    marker.visible = false; updateDrawPreview(); setHint(); return;
  }
  // touch has no hover: in the height stage, a finger drag sets the height and lifting it finishes
  if (e.pointerType === 'touch' && !draw.touchH) { draw.touchH = true; canvas.setPointerCapture(e.pointerId); return; }
  finishDraw();
}
function drawMove(e) {
  if (!draw || draw.stage === 1) {
    const l = drawSnap(e);
    if (l) { marker.position.set(l.x, l.y, 0.05); marker.visible = true; }
    if (draw && l) { draw.p2 = l; draw.shift = e.shiftKey; updateDrawPreview(); }
    return;
  }
  // stage 2: height from where the mouse ray meets a camera-facing plane standing on the footprint
  const fp = footprint(draw), C = wpToWorld(fp.cx, fp.cy, 0), n = wpNormal();
  setRay(e);
  const m = raycaster.ray.direction.clone(); m.addScaledVector(n, -m.dot(n));
  if (m.lengthSq() < 1e-6) return;
  const hp = new V3();
  if (!raycaster.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(m.normalize(), C), hp)) return;
  draw.h = Math.max(minDim(), snapV(hp.sub(C).dot(n)));
  updateDrawPreview();
}
function drawUp(e) {
  if (!draw || e.button !== 0) return;
  if (draw.ignoreUp) { draw.ignoreUp = false; return; }
  if (draw.stage === 2 && draw.touchH) return finishDraw();
  if (draw.stage === 1) {
    const fp = footprint(draw);
    if (fp.w > 0 && fp.d > 0) { draw.stage = 2; draw.h = minDim(); marker.visible = false; updateDrawPreview(); setHint(); }
  }
}
function finishDraw() {
  const fp = footprint(draw), md = minDim();
  const o = newObjectData(tool === 'drawCyl' ? 'cylinder' : 'box');
  o.dims = [Math.max(fp.w, md), Math.max(fp.d, md), Math.max(draw.h, md)].map(v => rnd(v, 3));
  placeOnWp(o, fp.cx, fp.cy);
  numberName(o);
  cancelDraw();
  state.objects.push(o);
  selection.clear(); selection.add(o.id);
  setTool('select');
  apply();
}
function cancelDraw() { draw = null; preview.visible = false; marker.visible = false; }

/* =====================================================================
   Ruler: click two points (snaps to nearby corners)
   ===================================================================== */
const meas = { a: null, b: null, hover: null };
const measGroup = new THREE.Group();
measGroup.visible = false;
scene.add(measGroup);
const measLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new V3(), new V3()]), new THREE.LineBasicMaterial({ color: 0xffd166, depthTest: false, transparent: true }));
measLine.renderOrder = 20;
const dotMat = new THREE.MeshBasicMaterial({ color: 0xffd166, depthTest: false, transparent: true });
const dotA = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10), dotMat), dotB = dotA.clone();
dotA.renderOrder = dotB.renderOrder = 21;
measGroup.add(measLine, dotA, dotB);
function worldPerPixel(p) {
  const h = viewport.clientHeight || 1;
  return camera.isOrthographicCamera ? (camera.top - camera.bottom) / camera.zoom / h
    : camera.position.distanceTo(p) * 2 * Math.tan(camera.fov * D2R / 2) / h;
}
function measurePointAt(e) {
  const hit = pickAny(e);
  if (hit) {
    const pos = hit.object.geometry.attributes.position;
    let best = null, bd = Infinity;
    for (const i of [hit.face.a, hit.face.b, hit.face.c]) {
      const v = new V3().fromBufferAttribute(pos, i).applyMatrix4(hit.object.matrixWorld);
      const d = v.distanceTo(hit.point); if (d < bd) { bd = d; best = v; }
    }
    return bd < worldPerPixel(hit.point) * 10 ? best : hit.point.clone();
  }
  setRay(e);
  const p = new V3();
  return raycaster.ray.intersectPlane(new THREE.Plane(new V3(0, 0, 1), 0), p) ? p : null;
}
function updateMeasure() {
  const b = meas.b || meas.hover;
  measGroup.visible = !!meas.a;
  if (!meas.a) return;
  dotA.position.copy(meas.a);
  dotB.visible = measLine.visible = !!b;
  if (b) { dotB.position.copy(b); measLine.geometry.setFromPoints([meas.a, b]); }
}
function measureClick(e) {
  const p = measurePointAt(e); if (!p) return;
  if (!meas.a || meas.b) { meas.a = p; meas.b = null; meas.hover = null; } else meas.b = p;
  updateMeasure();
}
function measureMove(e) { if (meas.a && !meas.b) { meas.hover = measurePointAt(e); updateMeasure(); } }
function clearMeasure() { meas.a = meas.b = meas.hover = null; measGroup.visible = false; $('#measureLabel').hidden = true; }
function updateMeasureLabel() {
  const el = $('#measureLabel'), b = meas.b || meas.hover;
  if (!measGroup.visible || !meas.a) { el.hidden = true; return; }
  const s = worldPerPixel(meas.a) * 4; dotA.scale.setScalar(s); dotB.scale.setScalar(b ? worldPerPixel(b) * 4 : s);
  if (!b) { el.hidden = true; return; }
  const d = b.clone().sub(meas.a), mid = meas.a.clone().add(b).multiplyScalar(0.5).project(camera);
  el.hidden = false;
  el.style.left = ((mid.x + 1) / 2 * viewport.clientWidth) + 'px';
  el.style.top = ((1 - mid.y) / 2 * viewport.clientHeight) + 'px';
  el.innerHTML = `${fmt(d.length())} mm<small>Δx ${fmt(Math.abs(d.x))} · Δy ${fmt(Math.abs(d.y))} · Δz ${fmt(Math.abs(d.z))}</small>`;
}

/* =====================================================================
   Tools + camera projection
   ===================================================================== */
let tool = 'select';
const HINTS = {
  drawBox: ['Box: click-drag a footprint on the workplane (Shift = square)', 'Move the mouse to set the height, then click. Esc cancels.'],
  drawCyl: ['Cylinder: click-drag a footprint on the workplane (Shift = round)', 'Move the mouse to set the height, then click. Esc cancels.'],
  workplane: ['Workplane: click any face to build on it. Click empty space to reset to the bed.'],
  measure: ['Ruler: click two points to measure (snaps to corners). Click again to start over. Esc exits.'],
  place: ['Place on face: click any face (or the bed) to set the selection on it. Esc cancels.'],
};
function setHint() {
  const h = HINTS[tool], el = $('#toolHint');
  if (!h) { el.hidden = true; return; }
  el.hidden = false;
  let t = draw?.stage === 2 && h[1] ? h[1] : h[0];
  if (document.body.classList.contains('touch')) {
    t = t.replace('Move the mouse to set the height, then click.', 'Drag up or down to set the height, lift to finish.')
      .replace(/\(Shift = [a-z]+\)/, '').replace(/ Esc (cancels|exits)\./, ' Tap Select to stop.').replace(/click/g, 'tap');
  }
  el.textContent = t;
}
function setTool(t) {
  if (t === 'place' && !selection.size) { toast('Select what you want to place first', 'warn'); t = 'select'; }
  if (t !== 'select' && alignMode) setAlignMode(false);
  cancelDraw();
  if (t !== 'measure') clearMeasure();
  wpHover.visible = false;
  tool = t;
  canvas.style.cursor = t === 'select' ? '' : 'crosshair';
  $$('.tool').forEach(b => b.classList.toggle('on', b.dataset.tool === t));
  setHint();
  updatePivot();
}
$$('.tool').forEach(b => b.addEventListener('click', () => setTool(b.dataset.tool)));

function resizeCameras() {
  const w = viewport.clientWidth, h = viewport.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  perspCam.aspect = w / h; perspCam.updateProjectionMatrix();
  orthoCam.left = -ORTHO_H * w / h; orthoCam.right = ORTHO_H * w / h; orthoCam.top = ORTHO_H; orthoCam.bottom = -ORTHO_H;
  orthoCam.updateProjectionMatrix();
}
function setOrtho(on) {
  if (on === camera.isOrthographicCamera) return;
  tween = null;
  const dir = camera.position.clone().sub(orbit.target).normalize();
  const tanH = Math.tan(perspCam.fov * D2R / 2);
  if (on) {
    const dist = perspCam.position.distanceTo(orbit.target);
    orthoCam.position.copy(orbit.target).addScaledVector(dir, 1500);
    orthoCam.zoom = ORTHO_H / (dist * tanH);
    camera = orthoCam;
  } else {
    perspCam.position.copy(orbit.target).addScaledVector(dir, ORTHO_H / orthoCam.zoom / tanH);
    camera = perspCam;
  }
  camera.updateProjectionMatrix();
  orbit.object = camera;
  transform.camera = camera;
  resizeCameras();
  $('#orthoBtn').textContent = on ? 'Ortho' : 'Persp';
}
$('#orthoBtn').addEventListener('click', () => setOrtho(!camera.isOrthographicCamera));

/* =====================================================================
   HUD: resize / rotate / lift handles drawn as an HTML + SVG overlay.
   White squares resize (corner = width+depth, side = one axis, top = height),
   curved arrows rotate, the cone lifts. Shift = keep proportions, Alt = from centre.
   ===================================================================== */
const hud = $('#hud'), hudSvg = $('#hudSvg');
let hudDrag = null, hudHover = false, hudEditing = false, alignMode = false;
let placing = null;   // click-to-place: { id } of the part riding on the cursor
let alignKey = null;  // align mode: the part the others line up to (null = the selection's overall box)
let alignPreview = null; // hovering an align dot: { starts, frame }
// rotate grip: a curved double-headed arrow in the colour of the axis it turns around (light outline first for contrast)
const ROT_ARC = '<path fill="none" d="M5.5 13.5 Q14 2.5 22.5 13.5"/><polygon points="2,16.6 4.2,8.9 9.2,13.2"/><polygon points="26,16.6 23.8,8.9 18.8,13.2"/>';
const ROT_SVG = `<svg viewBox="0 0 28 18"><g class="ol">${ROT_ARC}</g><g class="fg">${ROT_ARC}</g></svg>`;
function hudEl(cls, html = '', title = '') {
  const d = document.createElement('div');
  d.className = cls; d.innerHTML = html; d.style.display = 'none'; if (title) d.title = title;
  hud.append(d); return d;
}
const ALIGN_TIPS = [
  { min: 'Line up left edges', mid: 'Centre left to right', max: 'Line up right edges' },
  { min: 'Line up front edges', mid: 'Centre front to back', max: 'Line up back edges' },
  { min: 'Line up bottoms', mid: 'Centre top to bottom', max: 'Line up tops' },
];
let lastAlignFrame = null;
// footprint of a lifted part, drawn on the bed
const liftShadow = new THREE.Group();
liftShadow.add(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0x78beff, transparent: true, opacity: 0.18, depthWrite: false })));
liftShadow.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(1, 1)), new THREE.LineBasicMaterial({ color: 0x96cdff, transparent: true, opacity: 0.8 })));
liftShadow.children.forEach(c => { c.raycast = () => {}; c.renderOrder = 4; });
liftShadow.visible = false; scene.add(liftShadow);
const HUD = {
  corners: [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => ({ el: hudEl('hd', '', 'Resize width and depth · Shift = keep proportions · Alt = from centre'), sx, sy })),
  sides: [[0, 1], [0, -1], [1, 1], [1, -1]].map(([ax, sign]) => ({ el: hudEl('hd side', '', 'Resize this side · Alt = from centre'), ax, sign })),
  top: hudEl('hd', '', 'Resize height · Shift = keep proportions'),
  // the small squares in the middle of the bottom edges resize that side too
  dots: [[0, 1], [0, -1], [1, 1], [1, -1]].map(([ax, sign]) => ({ el: hudEl('hd-dot', '', 'Resize this side · Alt = from centre'), ax, sign, base: true })),
  rots: [0, 1, 2].map(ax => ({ el: hudEl('hd-rot ax' + ax, ROT_SVG, `Rotate around ${'XYZ'[ax]} · Shift = 45° steps`), ax })),
  lift: hudEl('hd-lift', '<svg viewBox="0 0 18 24"><path class="ol" d="M9 1.5 16.5 10H11.5V22.5H6.5V10H1.5z"/></svg>', 'Raise or lower'),
  lbl: [0, 1, 2].map(ax => hudEl('dimlbl', '', `Click to type the ${['width', 'depth', 'height'][ax]}`)),
  ang: hudEl('anglbl'),
  liftLbl: hudEl('dimlbl liftlbl', '', 'Height above the bed: click to type it'),
  align: [0, 1, 2].flatMap(ax => ['min', 'mid', 'max'].map(mode => ({ el: hudEl('align-dot ax-' + 'xyz'[ax] + (mode === 'mid' ? ' mid' : ''), '', ALIGN_TIPS[ax][mode]), ax, mode }))),
};
// Dimension labels stay up briefly after the pointer leaves a handle, so you can move onto a label and click it.
let hudHoverUntil = 0;
const hoverOn = () => { hudHover = true; };
const hoverOff = () => { hudHover = false; hudHoverUntil = performance.now() + 1600; setTimeout(invalidate, 1650); };
function bindHandle(h, kind) {
  const el = h.el || h;
  el.addEventListener('pointerdown', e => { if (e.button === 0) startHudDrag(e, kind, h); });
  el.addEventListener('pointerenter', hoverOn);
  el.addEventListener('pointerleave', hoverOff);
}
HUD.corners.forEach(h => bindHandle(h, 'corner'));
HUD.sides.forEach(h => bindHandle(h, 'side'));
HUD.dots.forEach(h => bindHandle(h, 'side'));
bindHandle(HUD.top, 'top');
HUD.rots.forEach(h => bindHandle(h, 'rot'));
bindHandle(HUD.lift, 'lift');
HUD.align.forEach(h => {
  h.el.addEventListener('click', () => align(h.ax, h.mode));
  h.el.addEventListener('pointerenter', () => previewAlign(h.ax, h.mode)); // see the result before you commit
  h.el.addEventListener('pointerleave', endAlignPreview);
});
HUD.liftLbl.addEventListener('pointerenter', hoverOn);
HUD.liftLbl.addEventListener('pointerleave', hoverOff);
HUD.liftLbl.addEventListener('click', () => editLiftLabel(HUD.liftLbl));
HUD.lbl.forEach((el, ax) => {
  el.addEventListener('pointerenter', hoverOn);
  el.addEventListener('pointerleave', hoverOff);
  el.addEventListener('click', () => editDimLabel(ax, el));
});

/** The box the handles sit on: the object's own frame for one object, the world box for several. */
function selFrame() {
  const objs = selectedObjs().filter(o => !o.hidden);
  if (!objs.length) return null;
  // A part only turned about Z keeps handles on its own box; once it's tilted,
  // the handles sit on a snug grid-aligned box around it (and rotation uses the grid axes).
  if (objs.length === 1) {
    const m = meshes.get(objs[0].id); if (!m) return null;
    if (isUpright(m.quaternion)) return { origin: m.position.clone(), quat: m.quaternion.clone(), size: new V3(...objs[0].dims), single: true };
  }
  const b = boxOf(objs.map(o => meshes.get(o.id)).filter(Boolean));
  if (b.isEmpty()) return null;
  return { origin: new V3((b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, b.min.z), quat: new THREE.Quaternion(), size: b.getSize(new V3()), single: objs.length === 1, boxed: true };
}
const fpt = (f, x, y, z) => new V3(x, y, z).applyQuaternion(f.quat).add(f.origin);
function toScreen(v) {
  const p = v.clone().project(camera);
  return { x: (p.x + 1) / 2 * viewport.clientWidth, y: (1 - p.y) / 2 * viewport.clientHeight, ok: p.z < 1 && p.z > -1 };
}
function putEl(el, p, show = true) {
  if (!show || !p || !p.ok) { el.style.display = 'none'; return; }
  el.style.display = ''; el.style.left = p.x + 'px'; el.style.top = p.y + 'px';
}
const svgLine = (cls, a, b) => a.ok && b.ok ? `<line class="${cls}" x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}"/>` : '';

function updateHud() {
  let svg = '';
  // Shift-lock guide while sliding a part
  if (drag?.lockAxis != null && drag.moved) {
    const a = new V3(drag.lockAxis === 0 ? 1 : 0, drag.lockAxis === 1 ? 1 : 0, 0).applyQuaternion(wp.quat);
    svg += svgLine('lock ' + 'xy'[drag.lockAxis], toScreen(drag.lockOrigin.clone().addScaledVector(a, -150)), toScreen(drag.lockOrigin.clone().addScaledVector(a, 150)));
  }
  for (const g of (drag?.guides || hudDrag?.guides || [])) svg += guideSVG(g);
  const sel = selectedObjs();
  const f = tool === 'select' && !placing && sel.length && !sel.some(o => o.locked) ? selFrame() : null;
  const all = [...HUD.corners.map(h => h.el), ...HUD.sides.map(h => h.el), ...HUD.rots.map(h => h.el), ...HUD.align.map(h => h.el), HUD.top, HUD.lift, HUD.ang, ...HUD.dots.map(h => h.el)];
  if (!f) {
    all.forEach(e => { e.style.display = 'none'; });
    HUD.lbl.forEach(e => { if (!e.querySelector('input')) e.style.display = 'none'; });
    if (!HUD.liftLbl.querySelector('input')) HUD.liftLbl.style.display = 'none';
    liftShadow.visible = false;
    hudSvg.innerHTML = svg; return;
  }
  const hx = f.size.x / 2, hy = f.size.y / 2, sz = f.size.z;
  const C = (x, y, z) => toScreen(fpt(f, x, y, z));
  const show = !alignMode;
  const cs = [[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]].map(([x, y]) => C(x, y, 0));
  if (cs.every(p => p.ok)) svg += `<polygon class="foot" points="${cs.map(p => p.x.toFixed(1) + ',' + p.y.toFixed(1)).join(' ')}"/>`;
  const mid = C(0, 0, sz / 2), topP = C(0, 0, sz);
  // when the part is small on screen, drop the side handles / dots / labels so the rest stay grabbable
  const dist2 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const span = Math.max(dist2(cs[0], cs[2]), dist2(cs[1], cs[3]), dist2(C(0, 0, 0), topP));
  const compact = span < (document.body.classList.contains('touch') ? 150 : 70);
  HUD.corners.forEach((h, i) => { putEl(h.el, cs[i], show); h.el.classList.toggle('active', hudDrag?.handle === h); });
  HUD.sides.forEach(h => {
    const p = C(h.ax === 0 ? h.sign * hx : 0, h.ax === 1 ? h.sign * hy : 0, sz / 2);
    putEl(h.el, p, show && !compact); h.el.classList.toggle('active', hudDrag?.handle === h);
    if (show && !compact) svg += svgLine('guide', mid, p);
  });
  putEl(HUD.top, topP, show); HUD.top.classList.toggle('active', hudDrag?.kind === 'top');
  if (show) svg += svgLine('guide', C(0, 0, 0), topP);
  HUD.dots.forEach(h => { putEl(h.el, C(h.ax === 0 ? h.sign * hx : 0, h.ax === 1 ? h.sign * hy : 0, 0), show && !compact); h.el.classList.toggle('active', hudDrag?.handle === h); });
  putEl(HUD.lift, topP.ok ? { x: topP.x, y: topP.y - 34, ok: true } : null, show);
  HUD.lift.classList.toggle('active', hudDrag?.kind === 'lift');
  // which edges face the camera
  const camL = camera.position.clone().sub(f.origin).applyQuaternion(f.quat.clone().invert());
  const nx = camL.x >= 0 ? hx : -hx, ny = camL.y >= 0 ? hy : -hy;
  const outward = (p, px) => { if (!p.ok || !mid.ok) return p; const dx = p.x - mid.x, dy = p.y - mid.y, l = Math.hypot(dx, dy) || 1; return { x: p.x + dx / l * px, y: p.y + dy / l * px, ok: true }; };
  putEl(HUD.rots[2].el, outward(C(0, ny, 0), 30), show);   // Z: by the front bottom edge
  putEl(HUD.rots[1].el, outward(C(0, ny, sz), 26), show);  // Y: by the front top edge
  putEl(HUD.rots[0].el, outward(C(nx, 0, sz), 26), show);  // X: by the side top edge
  HUD.rots.forEach(h => h.el.classList.toggle('active', hudDrag?.handle === h));
  // dimension lines + editable labels
  const sizing = hudDrag && ['corner', 'side', 'top'].includes(hudDrag.kind);
  // touch screens have no hover, so sizes stay visible (and tappable) while one part is selected
  const showDims = show && (hudEditing || sizing || (!compact && (hudHover || performance.now() < hudHoverUntil || (document.body.classList.contains('touch') && f.single))));
  if (showDims) {
    const off = Math.max(f.size.x, f.size.y, f.size.z) * 0.12 + 4, sx = Math.sign(nx) || 1, sy = Math.sign(ny) || 1;
    const dim = (a, b, ea, eb, ax) => {
      svg += svgLine('dim', a, b) + svgLine('dimtick', ea, a) + svgLine('dimtick', eb, b);
      const el = HUD.lbl[ax];
      putEl(el, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, ok: a.ok && b.ok });
      if (!el.querySelector('input')) el.textContent = fmt(f.size.getComponent(ax));
    };
    dim(C(-hx, ny + sy * off, 0), C(hx, ny + sy * off, 0), C(-hx, ny, 0), C(hx, ny, 0), 0);
    dim(C(nx + sx * off, -hy, 0), C(nx + sx * off, hy, 0), C(nx, -hy, 0), C(nx, hy, 0), 1);
    dim(C(nx + sx * off, ny, 0), C(nx + sx * off, ny, sz), C(nx, ny, 0), C(nx, ny, sz), 2);
  } else HUD.lbl.forEach(e => { if (!e.querySelector('input')) e.style.display = 'none'; });
  // off the bed (lifted or sunk): its shadow on the bed and an editable height dimension
  const lb = boxOf(sel.map(o => meshes.get(o.id)).filter(m => m?.visible));
  const lift = lb.isEmpty() ? 0 : lb.min.z;
  if (show && Math.abs(lift) > 0.01 && !(hudDrag && hudDrag.kind !== 'lift')) {
    // a real (depth-tested) patch on the bed, so the part itself hides it where it's in front
    liftShadow.visible = true;
    liftShadow.position.set((lb.min.x + lb.max.x) / 2, (lb.min.y + lb.max.y) / 2, 0.05);
    liftShadow.scale.set(Math.max(lb.max.x - lb.min.x, 0.1), Math.max(lb.max.y - lb.min.y, 0.1), 1);
    const cx = (lb.min.x + lb.max.x) / 2, cy = (lb.min.y + lb.max.y) / 2;
    const off = Math.max(lb.max.x - lb.min.x, lb.max.y - lb.min.y) * 0.12 + 4;
    const x = camera.position.x >= cx ? lb.max.x + off : lb.min.x - off, y = camera.position.y >= cy ? lb.max.y : lb.min.y;
    const a = toScreen(new V3(x, y, 0)), b = toScreen(new V3(x, y, lift));
    const ex0 = toScreen(new V3(camera.position.x >= cx ? lb.max.x : lb.min.x, y, 0)), ex1 = toScreen(new V3(camera.position.x >= cx ? lb.max.x : lb.min.x, y, lift));
    svg += svgLine('dim', a, b) + svgLine('dimtick', ex0, a) + svgLine('dimtick', ex1, b);
    if (a.ok && b.ok) { // arrowhead at the part end
      const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1, ux = dx / l, uy = dy / l;
      svg += `<polygon class="dimarrow" points="${b.x},${b.y} ${(b.x - ux * 9 - uy * 4).toFixed(1)},${(b.y - uy * 9 + ux * 4).toFixed(1)} ${(b.x - ux * 9 + uy * 4).toFixed(1)},${(b.y - uy * 9 - ux * 4).toFixed(1)}"/>`;
    }
    putEl(HUD.liftLbl, { x: (a.x + b.x) / 2 + 30, y: (a.y + b.y) / 2, ok: a.ok && b.ok });
    if (!HUD.liftLbl.querySelector('input')) HUD.liftLbl.textContent = fmt(lift);
    HUD.liftLbl.classList.toggle('below', lift < 0);
  } else { liftShadow.visible = false; if (!HUD.liftLbl.querySelector('input')) HUD.liftLbl.style.display = 'none'; }
  // rotation wheel: inner ring snaps to the rotation step, outer ring = 1° steps
  if (hudDrag?.kind === 'rot' && hudDrag.ring) svg += wheelSVG(hudDrag);
  if (hudDrag?.readout) {
    const vr = viewport.getBoundingClientRect();
    putEl(HUD.ang, { x: hudDrag.cursor.x - vr.left, y: hudDrag.cursor.y - vr.top, ok: true });
    HUD.ang.textContent = hudDrag.readout;
  } else HUD.ang.style.display = 'none';
  // align dots (Align mode, 2+ objects)
  const showAlign = alignMode && sel.length >= 1;
  if (showAlign) {
    // the guides stay put while a dot is previewed, so the dot doesn't slide out from under the cursor
    let fr = alignPreview?.frame;
    if (!fr) {
      const b = boxOf(sel.map(o => meshes.get(o.id)).filter(Boolean)), s = b.getSize(new V3());
      const off = Math.max(s.x, s.y) * 0.1 + 6;
      const ey = camera.position.y >= (b.min.y + b.max.y) / 2 ? b.max.y + off : b.min.y - off;
      const ex = camera.position.x >= (b.min.x + b.max.x) / 2 ? b.max.x + off : b.min.x - off;
      fr = lastAlignFrame = { b: b.clone(), ex, ey };
    }
    const { b, ex, ey } = fr;
    const val = (lo, hi, mode) => mode === 'min' ? lo : mode === 'max' ? hi : (lo + hi) / 2;
    const at = (ax, mode) => ax === 0 ? new V3(val(b.min.x, b.max.x, mode), ey, b.min.z)
      : ax === 1 ? new V3(ex, val(b.min.y, b.max.y, mode), b.min.z)
        : new V3(ex, ey, val(b.min.z, b.max.z, mode));
    for (let ax = 0; ax < 3; ax++) {
      const lo = toScreen(at(ax, 'min')), hi = toScreen(at(ax, 'max'));
      svg += svgLine('alignline ax-' + 'xyz'[ax], lo, hi);
    }
    // the selection's footprint, so you can see what the dots refer to
    const fc = [[b.min.x, b.min.y], [b.max.x, b.min.y], [b.max.x, b.max.y], [b.min.x, b.max.y]].map(([x, y]) => toScreen(new V3(x, y, b.min.z)));
    if (fc.every(p => p.ok)) svg += `<polygon class="alignbox" points="${fc.map(p => p.x.toFixed(1) + ',' + p.y.toFixed(1)).join(' ')}"/>`;
    HUD.align.forEach(h => putEl(h.el, toScreen(at(h.ax, h.mode))));
  } else HUD.align.forEach(h => { h.el.style.display = 'none'; });
  hudSvg.innerHTML = svg;
}

/* --- smart snapping: edges and centres line up with other objects and the bed --- */
function snapTargets(excludeIds) {
  const boxes = [];
  for (const o of state.objects) {
    if (o.hidden || excludeIds.has(o.id)) continue;
    const m = meshes.get(o.id); if (m) boxes.push(meshBox(m));
  }
  const [w, d] = bedSize;
  boxes.push(new THREE.Box3(new V3(-w / 2, -d / 2, 0), new V3(w / 2, d / 2, 0))); // bed edges + centre
  return boxes;
}
const featsOf = (b, k) => { const lo = b.min.getComponent(k), hi = b.max.getComponent(k); return [lo, (lo + hi) / 2, hi]; };
/** Smallest correction that puts one of `values` on a target's min/centre/max along axis k, within tol (mm). */
function bestSnap(values, k, targets, tol) {
  let best = null;
  for (const t of targets) for (const tf of featsOf(t, k)) for (const v of values) {
    const diff = tf - v;
    if (Math.abs(diff) <= tol && (!best || Math.abs(diff) < Math.abs(best.diff))) best = { diff, value: tf, box: t };
  }
  return best;
}
function guideSVG(g) {
  const a = g.box, b = g.mbox, k = g.axis;
  if (k === 2) { // horizontal line at a shared height
    const y = Math.min(a.min.y, b.min.y), x0 = Math.min(a.min.x, b.min.x) - 3, x1 = Math.max(a.max.x, b.max.x) + 3;
    return svgLine('snapg', toScreen(new V3(x0, y, g.value)), toScreen(new V3(x1, y, g.value)));
  }
  const o = 1 - k, z = Math.max(0, Math.min(a.min.z, b.min.z));
  const lo = Math.min(a.min.getComponent(o), b.min.getComponent(o)) - 3, hi = Math.max(a.max.getComponent(o), b.max.getComponent(o)) + 3;
  const p = (t) => { const v = new V3(0, 0, z); v.setComponent(k, g.value); v.setComponent(o, t); return toScreen(v); };
  return svgLine('snapg', p(lo), p(hi));
}
function wheelSVG(d) {
  const R = d.ring;
  const P = (rad, ang) => toScreen(R.c.clone().addScaledVector(R.u, Math.cos(ang) * rad).addScaledVector(R.v, Math.sin(ang) * rad));
  const ringD = (rad, a0 = 0, a1 = Math.PI * 2, n = 96, move = true) => {
    const pts = [];
    for (let i = 0; i <= n; i++) pts.push(P(rad, a0 + (a1 - a0) * i / n));
    if (!pts.every(p => p.ok)) return null;
    return (move ? 'M' : 'L') + pts.map(p => p.x.toFixed(1) + ' ' + p.y.toFixed(1)).join('L');
  };
  const o1 = ringD(R.r1), o2 = ringD(R.r2), o3 = ringD(R.r3);
  if (!o1 || !o2 || !o3) return '';
  let s = `<path class="wheel" d="${o2}Z${o1}Z"/><path class="wheel fine" d="${o3}Z${o2}Z"/>`;
  const step = Math.max(5, state.settings.rotSnap || 15) * D2R;
  for (let t = 0; t < Math.PI * 2 - 1e-6; t += step) s += svgLine('wtick', P(R.r1, d.a0 + t), P(R.r2, d.a0 + t));
  for (let deg = 0; deg < 360; deg += 5) { const a = d.a0 + deg * D2R; s += svgLine('wtick fine', P(R.r2, a), P(R.r2 + (R.r3 - R.r2) * (deg % 15 ? 0.35 : 0.7), a)); }
  const ang = (d.angle || 0) * D2R;
  if (Math.abs(ang) > 1e-6) {
    const outer = d.fine ? R.r3 : R.r2, n = Math.max(4, Math.ceil(Math.abs(ang) / (4 * D2R)));
    const a1 = ringD(outer, d.a0, d.a0 + ang, n), a2 = ringD(R.r1, d.a0 + ang, d.a0, n, false);
    if (a1 && a2) s += `<path class="wedge" d="${a1}${a2}Z"/>`;
  }
  const c = P(0, 0);
  s += svgLine('wline faint', c, P(R.r3 * 1.12, d.a0)) + svgLine('wline', c, P(R.r3 * 1.12, d.a0 + ang));
  return s;
}
function hitPlane(e, plane) { setRay(e); const p = new V3(); return raycaster.ray.intersectPlane(plane, p) ? p : null; }
function restoreStarts(starts) { starts.forEach(st => { const o = getObj(st.id); if (o) Object.assign(o, deepClone(st)); }); }
/** Scale the parts by s along the frame's axes, keeping the frame-local point `anchor` fixed.
 *  Each part's own sizes are stretched by how much its local axes stretch, so turned or tilted
 *  parts (in a group selection or a grid-aligned box) grow the right sides. */
function scaleStarts(starts, f, s, anchor) {
  scaleOnce(starts, f, s, anchor);
  // a tilted part's snug box isn't linear in its sizes: refine a few times so the box hits the asked size
  if (f.boxed && f.single) {
    const o = getObj(starts[0].id); if (!o) return;
    const want = f.size.clone().multiply(s), k = s.clone();
    for (let it = 0; it < 4; it++) {
      const got = objBox(o).getSize(new V3());
      let off = 0;
      for (let a = 0; a < 3; a++) if (Math.abs(s.getComponent(a) - 1) > 1e-9 && got.getComponent(a) > 1e-6) {
        off = Math.max(off, Math.abs(got.getComponent(a) / want.getComponent(a) - 1));
        k.setComponent(a, k.getComponent(a) * want.getComponent(a) / got.getComponent(a));
      }
      if (off < 0.001) break;
      restoreStarts(starts);
      scaleOnce(starts, f, k, anchor, s);
    }
  }
}
/** For a tilted box-like part, extents ≈ |R|·dims. Solve for dims that scale the extents by s
 *  (so changing the height leaves width and depth alone). null when that would need a skew. */
function solveTiltedDims(d0, q, s) {
  const e = new THREE.Matrix4().makeRotationFromQuaternion(q).elements; // column-major
  const A = new THREE.Matrix3().set(
    Math.abs(e[0]), Math.abs(e[4]), Math.abs(e[8]),
    Math.abs(e[1]), Math.abs(e[5]), Math.abs(e[9]),
    Math.abs(e[2]), Math.abs(e[6]), Math.abs(e[10]));
  if (Math.abs(A.determinant()) < 0.05) return null;
  const E = new V3(...d0).applyMatrix3(A).multiply(s);
  const d = E.applyMatrix3(A.clone().invert()).toArray();
  if (d.some((v, i) => !(v > d0[i] * 0.05))) return null;
  return d.map(v => rnd(Math.max(0.1, v), 3));
}
function scaleOnce(starts, f, s, anchor, boxS = s) {
  const fqInv = f.quat.clone().invert();
  starts.forEach(st => {
    const o = getObj(st.id); if (!o) return;
    const q = fqInv.clone().multiply(new THREE.Quaternion().setFromEuler(eulerOf(st)));
    const solved = f.boxed && starts.length === 1 && solveTiltedDims(st.dims, q, s);
    o.dims = solved || st.dims.map((v, i) => {
      const a = new V3(i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0).applyQuaternion(q).multiply(s);
      return rnd(Math.max(0.1, v * a.length()), 3);
    });
    // keep the gear's module consistent with its new diameter so later teeth changes don't snap it back
    if (o.type === 'gear' && o.params?.teeth) o.params.module = rnd(o.dims[0] / (o.params.teeth + 2), 4);
    const pl = new V3(...st.pos).sub(f.origin).applyQuaternion(fqInv);
    pl.sub(anchor).multiply(s).add(anchor);
    o.pos = pl.applyQuaternion(f.quat).add(f.origin).toArray().map(v => rnd(v));
  });
  // a tilted part's snug box doesn't scale exactly with its sizes: nudge it so the held side stays put
  if (f.boxed && f.single) {
    const o = getObj(starts[0].id); if (!o) return;
    const b = objBox(o), S = f.size;
    const lo = new V3(f.origin.x - S.x / 2, f.origin.y - S.y / 2, f.origin.z), mid = new V3(f.origin.x, f.origin.y, f.origin.z + S.z / 2);
    for (let k = 0; k < 3; k++) {
      const A = f.origin.getComponent(k) + anchor.getComponent(k), c = mid.getComponent(k);
      const tMin = A + boxS.getComponent(k) * (lo.getComponent(k) - A), tMax = A + boxS.getComponent(k) * (2 * c - lo.getComponent(k) - A);
      const shift = A < c - 1e-6 ? tMin - b.min.getComponent(k) : A > c + 1e-6 ? tMax - b.max.getComponent(k)
        : (tMin + tMax) / 2 - (b.min.getComponent(k) + b.max.getComponent(k)) / 2;
      o.pos[k] = rnd(o.pos[k] + shift);
    }
  }
}
function rotateStarts(starts, axW, c, ang) {
  const R = new THREE.Quaternion().setFromAxisAngle(axW, ang);
  starts.forEach(st => {
    const o = getObj(st.id); if (!o) return;
    const e = new THREE.Euler().setFromQuaternion(R.clone().multiply(new THREE.Quaternion().setFromEuler(eulerOf(st))), 'XYZ');
    o.rot = [e.x, e.y, e.z].map(v => rnd(v * R2D, 2));
    o.pos = new V3(...st.pos).sub(c).applyQuaternion(R).add(c).toArray().map(v => rnd(v));
  });
}
function startHudDrag(e, kind, handle) {
  e.preventDefault(); e.stopPropagation();
  const f = selFrame(), sel = selectedObjs();
  if (!f || sel.some(o => o.locked)) return;
  closeMenus();
  const zW = new V3(0, 0, 1).applyQuaternion(f.quat);
  const d = { kind, handle, f, starts: deepClone(sel), startSize: f.size.clone(), cursor: { x: e.clientX, y: e.clientY } };
  d.aligned = !f.single || 1 - Math.abs(f.quat.w) < 1e-6;
  d.targets = snapTargets(new Set(selection));
  d.box0 = new THREE.Box3(f.origin.clone().sub(new V3(f.size.x / 2, f.size.y / 2, 0)), f.origin.clone().add(new V3(f.size.x / 2, f.size.y / 2, f.size.z)));
  if (kind === 'corner') d.plane = new THREE.Plane().setFromNormalAndCoplanarPoint(zW, f.origin);
  else if (kind === 'side') d.plane = new THREE.Plane().setFromNormalAndCoplanarPoint(zW, fpt(f, 0, 0, handle.base ? 0 : f.size.z / 2));
  else if (kind === 'rot') {
    const axW = new V3(handle.ax === 0 ? 1 : 0, handle.ax === 1 ? 1 : 0, handle.ax === 2 ? 1 : 0).applyQuaternion(f.quat);
    const c = fpt(f, 0, 0, f.size.z / 2);                       // turn about the middle of the box
    const wc = handle.ax === 2 ? fpt(f, 0, 0, 0) : c;            // Z wheel lies flat on the footprint
    d.plane = new THREE.Plane().setFromNormalAndCoplanarPoint(axW, wc);
    // 0° points along the frame's X (or Y for the X wheel), so the start line reads naturally
    const u = new V3(handle.ax === 0 ? 0 : 1, handle.ax === 0 ? 1 : 0, 0).applyQuaternion(f.quat);
    u.addScaledVector(axW, -u.dot(axW)).normalize();
    const r1 = Math.max(f.size.x, f.size.y, f.size.z) * 0.72 + 6;
    d.ring = { c: wc, u, v: new V3().crossVectors(axW, u), r1, r2: r1 * 1.22, r3: r1 * 1.4 };
    Object.assign(d, { axW, c, angle: 0, lastRaw: 0 });
  } else {
    d.up = kind === 'lift' ? new V3(0, 0, 1) : zW;
    const n = camera.getWorldDirection(new V3()); n.addScaledVector(d.up, -n.dot(d.up));
    if (n.lengthSq() < 1e-6) n.set(1, 0, 0);
    d.plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n.normalize(), f.origin);
  }
  d.p0 = hitPlane(e, d.plane);
  if (!d.p0) return;
  if (d.ring) {
    const v0 = d.p0.clone().sub(d.ring.c);
    d.a0 = Math.atan2(v0.dot(d.ring.v), v0.dot(d.ring.u));
    // size the wheel so the grip you grabbed sits on the inner (snapping) ring
    const g = Math.max(v0.length(), Math.max(f.size.x, f.size.y) * 0.55, 4);
    Object.assign(d.ring, { r1: g * 0.8, r2: g * 1.18, r3: g * 1.42 });
  }
  hudDrag = d;
  orbit.enabled = false;
  window.addEventListener('pointermove', onHudMove);
  window.addEventListener('pointerup', onHudUp, { once: true });
}
function onHudMove(e) {
  const d = hudDrag; if (!d) return;
  const p = hitPlane(e, d.plane); if (!p) return;
  d.cursor = { x: e.clientX, y: e.clientY };
  restoreStarts(d.starts);
  const S = d.startSize;
  if (d.kind === 'lift') {
    const dz = snapV(p.z - d.p0.z);
    d.starts.forEach(st => { const o = getObj(st.id); if (o) o.pos[2] = rnd(st.pos[2] + dz); });
    const base = Math.min(...d.starts.map(st => objBox(getObj(st.id)).min.z));
    d.readout = `${fmt(base)} mm above bed`;
  } else if (d.kind === 'rot') {
    const v0 = d.p0.clone().sub(d.ring.c), v1 = p.clone().sub(d.ring.c);
    let raw = Math.atan2(v0.clone().cross(v1).dot(d.axW), v0.dot(v1)) * R2D;
    // unwrap so you can keep turning past ±180°
    while (raw - d.lastRaw > 180) raw -= 360;
    while (raw - d.lastRaw < -180) raw += 360;
    d.lastRaw = raw;
    d.fine = v1.length() > d.ring.r2; // pointer out on the outer ring = 1° steps
    const rs = d.fine ? 1 : e.shiftKey ? 45 : (state.settings.rotSnap || 1);
    const a = Math.round(raw / rs) * rs;
    d.angle = a;
    rotateStarts(d.starts, d.axW, d.c, a * D2R);
    d.readout = `${fmt(a)}°${d.fine ? '' : ' · move out for 1°'}`;
  } else {
    const dl = p.clone().sub(d.p0).applyQuaternion(d.f.quat.clone().invert());
    const s = new V3(1, 1, 1), anchor = new V3();
    const AL = e.altKey || mods.center, SH = e.shiftKey || mods.uniform; // keys or on-screen toggles
    const k2 = AL ? 2 : 1;
    const snapDim = v => state.settings.snap > 0 ? Math.max(state.settings.snap, Math.round(v / state.settings.snap) * state.settings.snap) : Math.max(0.1, rnd(v, 2));
    // snap the dragged edge onto other objects' edges/centres (axis-aligned boxes only; Ctrl = free)
    d.guides = [];
    const canSnap = d.aligned && !e.ctrlKey && !e.metaKey && !mods.free, tol = worldPerPixel(d.f.origin) * 9;
    const snapEdge = (ki, size, sg) => {
      if (!canSnap) return size;
      const o = d.f.origin.getComponent(ki), half = AL;
      const base = ki === 2 ? (half ? o + S.z / 2 : o) : (half ? o : o - sg * S.getComponent(ki) / 2);
      const em = base + sg * (half ? size / 2 : size);
      const b = bestSnap([em], ki, d.targets, tol);
      if (!b) return size;
      const ns = sg * (em + b.diff - base) * (half ? 2 : 1);
      if (!(ns >= 0.1)) return size;
      d.guides.push({ axis: ki, value: b.value, box: b.box, mbox: d.box0 });
      return ns;
    };
    if (d.kind === 'side') {
      const ki = d.handle.ax, k = ki === 0 ? 'x' : 'y', sg = d.handle.sign;
      let ns = snapDim(S[k] + k2 * sg * dl[k]);
      if (!SH) ns = snapEdge(ki, ns, sg);
      s[k] = ns / S[k];
      if (!AL) anchor[k] = -sg * S[k] / 2;
      if (SH) s.setScalar(s[k]);
    } else if (d.kind === 'corner') {
      let nx = snapDim(S.x + k2 * d.handle.sx * dl.x), ny = snapDim(S.y + k2 * d.handle.sy * dl.y);
      if (SH) s.setScalar(Math.max(nx / S.x, ny / S.y));
      else { nx = snapEdge(0, nx, d.handle.sx); ny = snapEdge(1, ny, d.handle.sy); s.x = nx / S.x; s.y = ny / S.y; }
      if (!AL) { anchor.x = -d.handle.sx * S.x / 2; anchor.y = -d.handle.sy * S.y / 2; }
    } else {
      const dz = p.clone().sub(d.p0).dot(d.up);
      let nz = snapDim(S.z + k2 * dz);
      if (!SH) nz = snapEdge(2, nz, 1);
      s.z = nz / S.z;
      if (AL) anchor.z = S.z / 2;
      if (SH) s.setScalar(s.z);
    }
    scaleStarts(d.starts, d.f, s, anchor);
    d.readout = null;
  }
  sync({ inspector: false });
}
function onHudUp() {
  window.removeEventListener('pointermove', onHudMove);
  orbit.enabled = true;
  if (!hudDrag) return;
  hudDrag = null;
  commit(); sync();
}
function editDimLabel(ax, el) {
  if (el.querySelector('input')) return;
  const f = selFrame(); if (!f) return;
  hudEditing = true;
  el.innerHTML = `<input type="number" step="any" value="${fmt(f.size.getComponent(ax))}">`;
  const inp = el.querySelector('input'); inp.focus(); inp.select();
  let cancel = false;
  let next = null;
  inp.addEventListener('keydown', ev => {
    ev.stopPropagation();
    if (ev.key === 'Enter') inp.blur();
    if (ev.key === 'Escape') { cancel = true; inp.blur(); }
    // Tab / Shift+Tab: keep this value and jump to the next size (W → D → H → W)
    if (ev.key === 'Tab') { ev.preventDefault(); next = (ax + (ev.shiftKey ? 2 : 1)) % 3; inp.blur(); }
  });
  inp.addEventListener('blur', () => {
    hudEditing = false;
    if (next != null) {
      const n = next; next = null;
      hudEditing = true; // keep the size labels up while we hop to the next one
      setTimeout(() => { updateHud(); editDimLabel(n, HUD.lbl[n]); invalidate(); }, 0);
    }
    const v = parseFloat(inp.value);
    el.textContent = '';
    const f2 = selFrame();
    if (cancel || !(v > 0) || !f2) return;
    const s = new V3(1, 1, 1); s.setComponent(ax, v / f2.size.getComponent(ax));
    scaleStarts(deepClone(selectedObjs()), f2, s, new V3());
    apply();
  }, { once: true });
}
/** Type the height above the bed for the selection (its lowest point). Tab goes on to the width. */
function editLiftLabel(el) {
  if (el.querySelector('input')) return;
  const sel = selectedObjs().filter(o => !o.locked); if (!sel.length) return;
  const cur = () => boxOf(sel.map(o => meshes.get(o.id)).filter(Boolean)).min.z;
  hudEditing = true;
  el.innerHTML = `<input type="number" step="any" value="${fmt(cur())}">`;
  const inp = el.querySelector('input'); inp.focus(); inp.select();
  let cancel = false, next = false;
  inp.addEventListener('keydown', ev => {
    ev.stopPropagation();
    if (ev.key === 'Enter') inp.blur();
    if (ev.key === 'Escape') { cancel = true; inp.blur(); }
    if (ev.key === 'Tab') { ev.preventDefault(); next = true; inp.blur(); }
  });
  inp.addEventListener('blur', () => {
    hudEditing = false; el.textContent = '';
    const v = parseFloat(inp.value);
    if (!cancel && isFinite(v)) { const dz = v - cur(); sel.forEach(o => { o.pos[2] = rnd(o.pos[2] + dz); }); apply({ inspector: false }); }
    if (next) { hudEditing = true; setTimeout(() => { updateHud(); editDimLabel(0, HUD.lbl[0]); invalidate(); }, 0); }
  }, { once: true });
}
function setAlignMode(on = !alignMode) {
  if (on && selection.size < 1) { toast('Select the parts you want to line up first', 'warn'); on = false; }
  alignMode = on; alignKey = null;
  $('#alignBtn').classList.toggle('on', on);
  if (on) toast(selection.size === 1 ? 'Click a dot to line this part up with the bed' : 'Hover a dot to preview, click to line up. Click one of the parts first to make it the one the others line up to.');
  sync({ inspector: false });
}

/* --- camera helpers --- */
let tween = null;
function animateCamera(target, pos, dur = 380, zoom = null) {
  if (camera.isOrthographicCamera) pos = target.clone().add(pos.clone().sub(target).normalize().multiplyScalar(1500));
  tween = { t0: performance.now(), dur, fT: orbit.target.clone(), tT: target.clone(), fP: camera.position.clone(), tP: pos.clone(), fZ: camera.zoom, tZ: camera.isOrthographicCamera ? zoom : null };
}
function fitView(selOnly = false, dirOverride = null) {
  const ms = (selOnly && selection.size ? selectedMeshes() : [...meshes.values()]).filter(m => m.visible);
  let b = ms.length ? boxOf(ms) : null;
  if (!b || b.isEmpty()) b = new THREE.Box3(new V3(-bedSize[0] / 2, -bedSize[1] / 2, 0), new V3(bedSize[0] / 2, bedSize[1] / 2, 20));
  const c = b.getCenter(new V3());
  const r = Math.max(b.getSize(new V3()).length() / 2, 15);
  const dir = dirOverride ? dirOverride.clone() : camera.position.clone().sub(orbit.target).normalize();
  // fit to the narrower of the vertical / horizontal field of view (portrait phones are narrow)
  const vHalf = perspCam.fov * D2R / 2, hHalf = Math.atan(Math.tan(vHalf) * perspCam.aspect);
  const dist = r / Math.sin(Math.min(vHalf, hHalf)) * 1.05;
  animateCamera(c, c.clone().add(dir.multiplyScalar(dist)), 380, ORTHO_H / (r * 1.05) * Math.min(1, perspCam.aspect));
}
const VIEWS = {
  iso: [1, -1.25, 1.05], front: [0, -1, 0.0001], back: [0, 1, 0.0001], left: [-1, 0, 0.0001], right: [1, 0, 0.0001],
  top: [0, -0.0001, 1], bottom: [0, -0.0001, -1],
};
const VIEW_KEYS = ['front', 'back', 'left', 'right', 'top', 'bottom'];
function setView(name, zoomToSel = false) {
  if (name === 'fit') return fitView(selection.size > 0);
  const dir = new V3(...VIEWS[name]).normalize();
  if (zoomToSel) return fitView(true, dir);
  let target = orbit.target.clone(), dist = camera.position.distanceTo(orbit.target);
  let zoom = null;
  if (name === 'iso') {
    const k = document.body.classList.contains('mobile') ? 0.75 : 1.55; // phones: start closer so parts aren't specks
    target = new V3(0, 0, 0); dist = Math.max(bedSize[0], bedSize[1]) * k; zoom = ORTHO_H / (Math.max(...bedSize) * k * 0.36);
  }
  animateCamera(target, target.clone().add(dir.multiplyScalar(dist)), 380, zoom);
}

/* --- render loop --- */
new ResizeObserver(() => { resizeCameras(); invalidate(); }).observe(viewport);

const dimLabel = $('#dimLabel');
function updateDimLabel() {
  if (draw && preview.visible) {
    const b = new THREE.Box3().setFromObject(preview), fp = footprint(draw);
    const p = new V3((b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, b.max.z).project(camera);
    dimLabel.hidden = false;
    dimLabel.style.left = ((p.x + 1) / 2 * viewport.clientWidth) + 'px';
    dimLabel.style.top = ((1 - p.y) / 2 * viewport.clientHeight - 14) + 'px';
    dimLabel.textContent = `${fmt(fp.w)} × ${fmt(fp.d)}${draw.stage === 2 ? ` × ${fmt(draw.h)}` : ''} mm`;
    return;
  }
  // with handles active, sizes show on the dimension lines instead; keep this label for the arrows-only case
  const ms = selectedMeshes().filter(m => m.visible);
  if (!ms.length || tool === 'select') { dimLabel.hidden = true; return; }
  const b = boxOf(ms), s = b.getSize(new V3());
  const p = new V3((b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, b.max.z).project(camera);
  if (p.z > 1) { dimLabel.hidden = true; return; }
  dimLabel.hidden = false;
  dimLabel.style.left = ((p.x + 1) / 2 * viewport.clientWidth) + 'px';
  dimLabel.style.top = ((1 - p.y) / 2 * viewport.clientHeight - 14) + 'px';
  dimLabel.textContent = `${fmt(s.x)} × ${fmt(s.y)} × ${fmt(s.z)} mm`;
}
/* Render on demand: only draw when something changed (input, camera motion, edits), so an idle tab costs nothing. */
let needsRender = true;
const invalidate = () => { needsRender = true; };
['pointermove', 'pointerdown', 'pointerup', 'wheel', 'keydown', 'keyup'].forEach(t => window.addEventListener(t, invalidate, { passive: true }));
orbit.addEventListener('change', invalidate);
transform.addEventListener('change', invalidate);
function loop(now) {
  requestAnimationFrame(loop);
  const moved = orbit.update(); // keeps damping going; true while the camera is still settling
  if (!tween && !moved && !needsRender) return;
  needsRender = false;
  if (tween) {
    const t = Math.min(1, (now - tween.t0) / tween.dur), k = 1 - Math.pow(1 - t, 3);
    orbit.target.lerpVectors(tween.fT, tween.tT, k);
    camera.position.lerpVectors(tween.fP, tween.tP, k);
    if (tween.tZ != null) { camera.zoom = tween.fZ + (tween.tZ - tween.fZ) * k; camera.updateProjectionMatrix(); }
    if (t >= 1) { tween = null; needsRender = true; }
  }
  updateDimLabel();
  updateMeasureLabel();
  updateHud();
  updateViewCube();
  renderer.render(scene, camera);
}

/* --- view cube (top-left): turns with the camera; click a face to look from that side --- */
const VC_H = 26;
const VC_FACES = [ // name, label, outward normal, element x / y directions (y = down on screen)
  ['top', 'TOP', [0, 0, 1], [1, 0, 0], [0, -1, 0]], ['bottom', 'BOTTOM', [0, 0, -1], [1, 0, 0], [0, 1, 0]],
  ['front', 'FRONT', [0, -1, 0], [1, 0, 0], [0, 0, -1]], ['back', 'BACK', [0, 1, 0], [-1, 0, 0], [0, 0, -1]],
  ['right', 'RIGHT', [1, 0, 0], [0, 1, 0], [0, 0, -1]], ['left', 'LEFT', [-1, 0, 0], [0, -1, 0], [0, 0, -1]],
].map(([name, label, n, x, y]) => {
  const el = document.createElement('button');
  el.className = 'vc-face'; el.textContent = label; el.dataset.view = name; el.title = name[0].toUpperCase() + name.slice(1) + ' view';
  el.style.transform = `matrix3d(${x.join(',')},0,${y.join(',')},0,${n.join(',')},0,${n.map(v => v * VC_H).join(',')},1)`;
  $('#viewcube .vc-cube').append(el);
  return { el, n: new V3(...n) };
});
const vcM = new THREE.Matrix4(), vcF = new THREE.Matrix4().makeScale(1, -1, 1);
function updateViewCube() {
  camera.updateMatrixWorld();
  vcM.extractRotation(camera.matrixWorldInverse).premultiply(vcF);
  $('#viewcube .vc-cube').style.transform = `matrix3d(${vcM.elements.map(v => +v.toFixed(5)).join(',')})`;
  const toCam = camera.getWorldDirection(new V3()).negate();
  VC_FACES.forEach(f => { f.el.style.visibility = f.n.dot(toCam) > 0.02 ? '' : 'hidden'; });
}

/* =====================================================================
   Scene sync
   ===================================================================== */
function makeMaterial() { return new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.04 }); }
/* Holes: a depth-only pre-pass means only the nearest surface of each hole is tinted (no stacked
   see-through layers), so whatever sits inside stays readable; crease edges outline the shape. */
const holePreMat = new THREE.MeshBasicMaterial({ colorWrite: false });
const holeEdgeMat = new THREE.LineBasicMaterial({ color: 0xd9e8ff, transparent: true, opacity: 0.85 });
const holeEdgeCache = new WeakMap();
function holeEdgesFor(g) {
  let e = holeEdgeCache.get(g);
  if (!e) { e = g.attributes.position.count < 300000 ? new THREE.EdgesGeometry(g, 28) : new THREE.BufferGeometry(); holeEdgeCache.set(g, e); }
  return e;
}
function styleHoleExtras(mesh, on) {
  let pre = mesh.userData.holePre, ed = mesh.userData.holeEdges;
  if (!on) {
    if (pre) { mesh.remove(pre); mesh.userData.holePre = null; }
    if (ed) { mesh.remove(ed); mesh.userData.holeEdges = null; }
    return;
  }
  if (!pre) { pre = new THREE.Mesh(mesh.geometry, holePreMat); pre.raycast = () => {}; pre.renderOrder = 1; mesh.add(pre); mesh.userData.holePre = pre; }
  if (!ed) { ed = new THREE.LineSegments(new THREE.BufferGeometry(), holeEdgeMat); ed.raycast = () => {}; ed.renderOrder = 3; mesh.add(ed); mesh.userData.holeEdges = ed; }
  pre.geometry = mesh.geometry;
  const eg = holeEdgesFor(mesh.geometry);
  if (ed.geometry !== eg) ed.geometry = eg;
  const clip = layer.on ? [clipPlane] : null;
  for (const m of [holePreMat, holeEdgeMat]) if (!!m.clippingPlanes !== !!clip) { m.clippingPlanes = clip; m.needsUpdate = true; }
  pre.visible = !layer.on; // with the section cut open, let the cut show
}
/* A solid that a hole cuts into turns see-through, so you can see how they overlap.
   Box test first, then an exact triangle test (three-mesh-bvh); a hole sitting wholly inside counts too. */
const bvhCache = new WeakMap();
const bvhOf = g => { let b = bvhCache.get(g); if (!b) { b = new MeshBVH(g); bvhCache.set(g, b); } return b; };
const _m4 = new THREE.Matrix4();
function solidsTouchedByHoles() {
  const out = new Set();
  const holes = state.objects.filter(o => o.hole && !o.hidden).map(o => meshes.get(o.id)).filter(m => m?.geometry.attributes.position?.count);
  if (!holes.length) return out;
  const hb = holes.map(m => meshBox(m));
  for (const o of state.objects) {
    if (o.hole || o.hidden) continue;
    const m = meshes.get(o.id); if (!m?.geometry.attributes.position?.count) continue;
    const sb = meshBox(m);
    for (let i = 0; i < holes.length; i++) {
      if (!sb.intersectsBox(hb[i])) continue;
      if (sb.containsBox(hb[i])) { out.add(o.id); break; }
      try {
        _m4.copy(m.matrixWorld).invert().multiply(holes[i].matrixWorld); // hole space -> solid space
        if (bvhOf(m.geometry).intersectsGeometry(holes[i].geometry, _m4)) { out.add(o.id); break; }
      } catch { out.add(o.id); break; }
    }
  }
  return out;
}
function styleMesh(mesh, o, selected, cutByHole = false) {
  const mat = mesh.material;
  const wasTransparent = mat.transparent;
  styleHoleExtras(mesh, o.hole && mesh.visible !== false);
  if (o.hole) {
    mat.color.set(HOLE_COLOR); mat.transparent = true; mat.opacity = 0.35; mat.depthWrite = false;
    mat.depthFunc = THREE.LessEqualDepth;
    mesh.renderOrder = 2; mesh.castShadow = false;
  } else if (cutByHole) {
    mat.color.set(o.color); mat.transparent = true; mat.opacity = 0.6; mat.depthWrite = false;
    mat.depthFunc = THREE.LessEqualDepth;
    mesh.renderOrder = 1; mesh.castShadow = true;
  } else {
    mat.color.set(o.color); mat.transparent = false; mat.opacity = 1; mat.depthWrite = true;
    mesh.renderOrder = 0; mesh.castShadow = true;
  }
  mat.emissive.set(alignMode && o.id === alignKey ? 0x5a4300 : selected ? 0x0c2148 : 0x000000); // key part glows gold
  // a colour group carries each part's colour in the geometry
  const vc = !o.hole && !!mesh.geometry?.attributes?.color;
  if (vc) mat.color.set(0xffffff);
  const side = layer.on ? THREE.DoubleSide : THREE.FrontSide;
  if (mat.side !== side || !!mat.clippingPlanes !== layer.on || wasTransparent !== mat.transparent || mat.vertexColors !== vc) {
    mat.side = side; mat.clippingPlanes = layer.on ? [clipPlane] : null; mat.vertexColors = vc; mat.needsUpdate = true;
  }
  let line = mesh.userData.edges;
  if (selected) {
    if (!line) { line = new THREE.LineSegments(UNIT_BOX_EDGES, edgeMat); line.raycast = () => {}; mesh.add(line); mesh.userData.edges = line; }
    const bb = mesh.geometry.boundingBox;
    if (bb && !bb.isEmpty()) { bb.getCenter(line.position); bb.getSize(line.scale).addScalar(0.4); }
  } else if (line) { mesh.remove(line); mesh.userData.edges = null; }
  let ov = mesh.userData.ov;
  if (showOverhangs && !o.hole && !layer.on) {
    if (!ov) { ov = new THREE.Mesh(mesh.geometry, overhangMat); ov.raycast = () => {}; ov.renderOrder = 3; mesh.add(ov); mesh.userData.ov = ov; }
    ov.geometry = mesh.geometry;
  } else if (ov) { mesh.remove(ov); mesh.userData.ov = null; }
}
/* --- ruler: mm and inch scales drawn on top, redrawn whenever its length or width changes --- */
const rulerInk = new THREE.LineBasicMaterial({ color: 0x2b2b2b });
const rulerTextMat = new THREE.MeshBasicMaterial({ color: 0x2b2b2b, side: THREE.DoubleSide });
function rulerMarks(o) {
  const [W, D, H] = o.dims, z = H + 0.03, units = o.params?.units ?? 'both', x0 = -W / 2;
  const g = new THREE.Group(), pts = [], ts = Math.min(D * 0.13, 6);
  const label = (txt, x, y, top) => {
    const sg = new THREE.ShapeGeometry(FONT.generateShapes(txt, ts), 2); sg.computeBoundingBox();
    const bb = sg.boundingBox; sg.translate(x - (bb.min.x + bb.max.x) / 2, top ? y - bb.max.y : y - bb.min.y, z);
    const m = new THREE.Mesh(sg, rulerTextMat); m.raycast = () => {}; g.add(m);
  };
  const k = units === 'both' ? 1 : 1.35;
  if (units !== 'in') { // millimetres along the front edge
    const y = -D / 2, step = W > 600 ? 5 : 1;
    for (let mm = 0; mm <= W + 1e-6; mm += step) {
      const len = (mm % 10 === 0 ? 0.3 : mm % 5 === 0 ? 0.2 : 0.12) * k * D;
      pts.push(x0 + mm, y, z, x0 + mm, y + len, z);
      if (mm % 10 === 0 && FONT && (W <= 400 || mm % 50 === 0)) label(String(mm), x0 + mm, y + len + D * 0.04, false);
    }
  }
  if (units !== 'mm') { // inches (sixteenths) along the back edge
    const y = D / 2, step = 25.4 / 16;
    for (let i = 0; i * step <= W + 1e-6; i++) {
      const len = (i % 16 === 0 ? 0.32 : i % 8 === 0 ? 0.24 : i % 4 === 0 ? 0.18 : i % 2 === 0 ? 0.13 : 0.09) * k * D;
      pts.push(x0 + i * step, y, z, x0 + i * step, y - len, z);
      if (i % 16 === 0 && FONT) label(String(i / 16), x0 + i * step, y - len - D * 0.04, true);
    }
  }
  const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const ls = new THREE.LineSegments(lg, rulerInk); ls.raycast = () => {}; g.add(ls);
  return g;
}
function updateRulerMarks(m, o) {
  const want = o.type === 'ruler' && !o.hidden;
  const key = want ? JSON.stringify([o.dims, o.params?.units, o.mirror]) : '';
  if (m.userData.rulerKey === key) return;
  if (m.userData.ruler) { m.remove(m.userData.ruler); m.userData.ruler.traverse(c => c.geometry?.dispose()); m.userData.ruler = null; }
  m.userData.rulerKey = key;
  if (!want) return;
  m.userData.ruler = rulerMarks(o); m.add(m.userData.ruler);
}function toggleOverhangs(on = !showOverhangs) {
  showOverhangs = on;
  $('#overhangBtn').classList.toggle('on', on);
  sync({ inspector: false });
  if (on) toast('Red faces are overhangs steeper than 45° that will need support');
}

function sync({ inspector = true } = {}) {
  const ids = new Set();
  for (const o of state.objects) {
    ids.add(o.id);
    let m = meshes.get(o.id);
    if (!m) { m = new THREE.Mesh(new THREE.BufferGeometry(), makeMaterial()); m.userData.id = o.id; scene.add(m); meshes.set(o.id, m); }
    const key = geoKey(o);
    if (m.userData.key !== key) {
      try { m.geometry = getGeometry(o); }
      catch (err) { console.error(err); toast(`Couldn't build “${o.name}”`, 'error'); m.geometry = new THREE.BufferGeometry(); }
      m.userData.key = key;
    }
    m.position.fromArray(o.pos);
    m.rotation.set(o.rot[0] * D2R, o.rot[1] * D2R, o.rot[2] * D2R);
    m.scale.set(1, 1, 1);
    m.visible = !o.hidden;
    m.updateMatrixWorld(true);
  }
  const cut = solidsTouchedByHoles();
  for (const o of state.objects) { const m = meshes.get(o.id); if (m) { styleMesh(m, o, selection.has(o.id), cut.has(o.id)); updateRulerMarks(m, o); } }
  for (const [id, m] of meshes) if (!ids.has(id)) { scene.remove(m); m.material.dispose(); meshes.delete(id); }
  for (const id of [...selection]) if (!ids.has(id)) selection.delete(id);
  if (alignMode && selection.size < 1) setAlignMode(false);
  modelVersion++;
  if (!!edgeMat.clippingPlanes !== layer.on) { edgeMat.clippingPlanes = layer.on ? [clipPlane] : null; edgeMat.needsUpdate = true; } // recompile only on change
  updatePivot();
  renderOutline();
  if (inspector) renderInspector(); else refreshInspector();
  updateToolbar();
  updateStatus();
  updateLayerRange();
  invalidate();
}
function setSelection(ids) { selection.clear(); ids.forEach(id => selection.add(id)); sync(); }

/* --- history --- */
const history = { stack: [], index: -1 };
const snapshot = () => JSON.stringify(state.objects);
function resetHistory() { history.stack = [snapshot()]; history.index = 0; }
function commit() {
  const s = snapshot();
  if (history.stack[history.index] === s) return;
  history.stack.splice(history.index + 1);
  history.stack.push(s);
  if (history.stack.length > 200) history.stack.shift();
  history.index = history.stack.length - 1;
  scheduleSave();
}
function apply(opts) { commit(); sync(opts); }
function undo() {
  if (history.index <= 0) return;
  history.index--; state.objects = JSON.parse(history.stack[history.index]); sync(); scheduleSave();
}
function redo() {
  if (history.index >= history.stack.length - 1) return;
  history.index++; state.objects = JSON.parse(history.stack[history.index]); sync(); scheduleSave();
}

/* =====================================================================
   Commands
   ===================================================================== */
function overlaps(o, x, y) {
  return state.objects.some(e => Math.abs(e.pos[0] - x) < (e.dims[0] + o.dims[0]) / 2 && Math.abs(e.pos[1] - y) < (e.dims[1] + o.dims[1]) / 2 && !e.hidden);
}
/** A free spot for a new part: spiral out from (x0, y0) and keep it on the bed if there's room,
 *  otherwise line it up beside the others as before. */
function freeSpot(o, x0, y0) {
  const [w, d] = bedSize, hw = o.dims[0] / 2, hd = o.dims[1] / 2, step = Math.max(5, Math.min(o.dims[0], o.dims[1]) / 2 + 2);
  const onBed = (x, y) => x - hw >= -w / 2 && x + hw <= w / 2 && y - hd >= -d / 2 && y + hd <= d / 2;
  if (!overlaps(o, x0, y0) && onBed(x0, y0)) return [x0, y0];
  for (let r = 1; r <= 40; r++) for (let i = -r; i <= r; i++) for (const [dx, dy] of [[i, -r], [i, r], [-r, i], [r, i]]) {
    const x = snapV(x0 + dx * step), y = snapV(y0 + dy * step);
    if (onBed(x, y) && !overlaps(o, x, y)) return [x, y];
  }
  let x = x0, tries = 0;
  while (overlaps(o, x, y0) && tries++ < 24) x = snapV(x + o.dims[0] + 5);
  return [x, y0];
}
function numberName(o) {
  const n = state.objects.filter(x => x.type === o.type && x.hole === o.hole).length;
  if (n) o.name += ' ' + (n + 1);
}
function addFromPalette(key, point) {
  const en = PALETTE.find(p => p.key === key);
  if (!en) return;
  if (en.type === 'text' && !FONT) { toast('Font not loaded; text is unavailable', 'error'); return; }
  const o = paletteObject(en);
  numberName(o);
  // `point` is in workplane coordinates (equal to world X/Y when the workplane is the bed)
  if (point) placeOnWp(o, snapV(point.x), snapV(point.y));
  else if (wp.custom) placeOnWp(o, 0, 0);
  else {
    const [x, y] = freeSpot(o, snapV(orbit.target.x), snapV(orbit.target.y));
    o.pos = [x, y, 0];
  }
  state.objects.push(o);
  selection.clear(); selection.add(o.id);
  apply();
}
/* --- click-to-place (mouse): the new part rides on the cursor, sticks onto faces it passes over
   (standing on them), or slides on the workplane; click to drop it, Esc to cancel. Touch keeps
   the old drop-on-the-bed behaviour. --- */
function startPlacing(key) {
  if (placing) cancelPlacing();
  const en = PALETTE.find(p => p.key === key);
  if (!en) return;
  if (en.type === 'text' && !FONT) { toast('Font not loaded; text is unavailable', 'error'); return; }
  setTool('select');
  const o = paletteObject(en);
  numberName(o);
  placeOnWp(o, snapV(worldToWp(orbit.target).x), snapV(worldToWp(orbit.target).y));
  state.objects.push(o);
  selection.clear(); selection.add(o.id);
  placing = { id: o.id };
  document.body.classList.add('placing');
  const el = $('#toolHint'); el.hidden = false; el.textContent = 'Move to place it (it sticks to faces) · click to drop · Esc to cancel';
  sync();
}
function placingMove(e) {
  const o = getObj(placing.id); if (!o) { endPlacing(); return; }
  const m = meshes.get(o.id);
  setRay(e);
  const others = [...meshes.values()].filter(x => x.visible && x !== m);
  const h = raycaster.intersectObjects(others, false)[0];
  if (h) {
    const n = faceNormal(h), p = h.point.clone();
    if (n.z > 0.999) { p.x = snapV(p.x); p.y = snapV(p.y); } // flat tops: keep the grid
    if (o.hole) p.addScaledVector(n, -o.dims[2]); // holes sink in, top flush with the face, ready to cut
    const q = quatFromNormal(n), eu = new THREE.Euler().setFromQuaternion(q, 'XYZ');
    o.pos = p.toArray().map(v => rnd(v)); o.rot = [eu.x, eu.y, eu.z].map(v => rnd(v * R2D, 2));
  } else {
    const lp = rayToWp(e); if (!lp) return;
    placeOnWp(o, snapV(lp.x), snapV(lp.y));
  }
  sync({ inspector: false });
}
function endPlacing() {
  placing = null;
  document.body.classList.remove('placing');
  setHint();
}
function commitPlacing() { endPlacing(); transform.axis = null; apply(); }
function cancelPlacing() {
  const id = placing?.id; endPlacing();
  state.objects = state.objects.filter(o => o.id !== id);
  selection.delete(id); sync();
}
// while a button is held (middle = pan, right = orbit) the camera moves and the part waits; it follows the cursor again on release
canvas.addEventListener('pointermove', e => { if (placing && e.pointerType !== 'touch' && !e.buttons) { e.stopImmediatePropagation(); placingMove(e); } }, true);
canvas.addEventListener('pointerdown', e => {
  if (!placing) return;
  if (e.button === 0) { e.stopImmediatePropagation(); e.preventDefault(); placingMove(e); commitPlacing(); }
}, true);
window.addEventListener('keydown', e => { if (placing && e.key === 'Escape') { e.stopImmediatePropagation(); cancelPlacing(); } }, true);
// align mode: click one of the selected parts to make it the key part (it stays put, the others line up to it)
canvas.addEventListener('pointerdown', e => {
  if (!alignMode || placing || e.button !== 0) return;
  const hit = pick(e);
  if (!hit || !selection.has(hit.obj.id) || e.shiftKey || mods.multi) return;
  e.stopImmediatePropagation(); e.preventDefault();
  alignKey = alignKey === hit.obj.id ? null : hit.obj.id;
  toast(alignKey ? `Lining up to “${hit.obj.name}”` : 'Lining up to the whole selection');
  sync({ inspector: false });
}, true);

function deleteSelection() {
  const del = selectedObjs().filter(o => !o.locked);
  if (!del.length) return;
  const ids = new Set(del.map(o => o.id));
  state.objects = state.objects.filter(o => !ids.has(o.id));
  apply();
}
function cloneObj(o, dx = 0, dy = 0) {
  const c = deepClone(o);
  c.id = uid(); c.pos = [rnd(c.pos[0] + dx), rnd(c.pos[1] + dy), c.pos[2]]; delete c.locked;
  return c;
}
function duplicateSelection(commitNow = true) {
  const src = selectedObjs(); if (!src.length) return;
  const copies = src.map(o => cloneObj(o));
  state.objects.push(...copies);
  selection.clear(); copies.forEach(c => selection.add(c.id));
  commitNow ? apply() : sync();
}
function copySelection() {
  const s = selectedObjs(); if (!s.length) return;
  clipboard = deepClone(s); toast(`Copied ${s.length} object${s.length > 1 ? 's' : ''}`); updateToolbar();
}
function paste() {
  if (!clipboard) return;
  clipboard = clipboard.map(o => ({ ...o, pos: [o.pos[0] + 10, o.pos[1] + 10, o.pos[2]] }));
  const copies = clipboard.map(o => cloneObj(o));
  state.objects.push(...copies);
  selection.clear(); copies.forEach(c => selection.add(c.id));
  apply();
}
function selectAll() { setSelection(state.objects.filter(o => !o.hidden && !o.locked).map(o => o.id)); }

/** World-space bounding box of an object's data (works for objects not yet in the scene). */
function objBox(o) {
  const g = getGeometry(o);
  if (!g.boundingBox) g.computeBoundingBox();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...o.rot.map(v => v * D2R)));
  return (Math.abs(q.w) > 1 - 1e-9 ? g.boundingBox : rotBox(g, q)).clone().translate(new V3(...o.pos));
}
/** Build a group object from object data. Returns null (with a message) if the result would be empty. */
function makeGroup(objs, mode = 'union', name) {
  const box = new THREE.Box3(); objs.forEach(o => box.union(objBox(o)));
  const org = [(box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, box.min.z];
  const children = objs.map(s => { const c = deepClone(s); c.pos = s.pos.map((v, i) => v - org[i]); delete c.hidden; delete c.locked; return c; });
  let raw;
  try { raw = getRawGroup(children, mode); }
  catch (err) { console.error(err); toast('That operation failed on this geometry', 'error'); return null; }
  if (!raw.geo.attributes.position.count) { toast(mode === 'intersect' ? 'Those shapes don’t overlap' : 'Nothing would be left', 'warn'); return null; }
  const rb = raw.box;
  const off = [(rb.min.x + rb.max.x) / 2, (rb.min.y + rb.max.y) / 2, rb.min.z];
  children.forEach(c => { c.pos = c.pos.map((v, i) => rnd(v - off[i], 4)); });
  const shifted = raw.geo.clone(); shifted.translate(-off[0], -off[1], -off[2]);
  rawGroupCache.set(rawKey(children, mode), makeRawEntry(shifted));
  const size = rb.getSize(new V3());
  const firstSolid = children.find(c => !c.hole);
  return {
    id: uid(), type: 'group', name: name || GROUP_LABELS[mode], color: firstSolid ? firstSolid.color : '#8a8f99',
    hole: !firstSolid, pos: org.map((v, i) => rnd(v + off[i])), rot: [0, 0, 0],
    dims: [size.x, size.y, size.z].map(v => rnd(v, 4)), mirror: [1, 1, 1], params: mode === 'union' ? {} : { mode }, children,
  };
}
/** Replace `olds` (in place in the object list) with `news`, select the new ones and commit. */
function replaceObjects(olds, news) {
  const ids = new Set(olds.map(o => o.id));
  let at = state.objects.findIndex(o => ids.has(o.id));
  if (at < 0) at = state.objects.length;
  state.objects = state.objects.filter(o => !ids.has(o.id));
  state.objects.splice(Math.min(at, state.objects.length), 0, ...news);
  selection.clear(); news.forEach(n => selection.add(n.id));
  apply();
}
function groupSelection(mode = 'union') {
  const sel = selectedObjs();
  const min = mode === 'hull' ? 1 : 2;
  if (sel.length < min) return toast(`Select ${min === 1 ? 'at least one object' : 'two or more objects'} first`, 'warn');
  if (sel.some(o => o.locked)) return toast('Unlock objects first', 'warn');
  if (mode !== 'union' && mode !== 'colors' && sel.every(o => o.hole)) return toast('Select at least one solid', 'warn');
  const g = makeGroup(sel, mode);
  if (g) {
    replaceObjects(sel, [g]);
    if (mode === 'union' && new Set(sel.filter(o => !o.hole).map(o => o.color.toLowerCase())).size > 1)
      toast('Merged into one colour. Undo and use “Group, keep colours” to keep each part’s colour.');
  }
}
/** Parts made by Image to print fit together exactly (shared edges, no overlaps), so joining them needs no CSG. */
const isTile = o => !!o.params?.kc || /^(Keychain|Print) (base|colour|stroke)/.test(o.name || '');

/* --- one-click engrave / emboss: find the part the selection sits on (along its own up axis),
   sink it in, and merge. Works for text placed on a wall with the workplane, logos, any shape. --- */
function findSurfaceUnder(o) {
  const m = meshes.get(o.id); if (!m) return null;
  m.updateMatrixWorld(true);
  const n = new V3(0, 0, 1).applyQuaternion(m.quaternion).normalize();
  const base = new V3(...o.pos);
  const others = state.objects.filter(x => x.id !== o.id && !x.hidden && !x.hole).map(x => meshes.get(x.id)).filter(Boolean);
  if (!others.length) return null;
  const rc = new THREE.Raycaster(), lift = o.dims[2] + 1;
  rc.far = lift + Math.max(4, o.dims[2] * 2);
  const hits = new Map(); // object id -> surface offsets along n (relative to the base)
  const [w, d] = o.dims;
  for (const [fx, fy] of [[0, 0], [-0.3, 0], [0.3, 0], [0, -0.3], [0, 0.3], [-0.3, -0.3], [0.3, 0.3], [-0.3, 0.3], [0.3, -0.3]]) {
    const p = new V3(fx * w, fy * d, 0).applyQuaternion(m.quaternion).add(base).addScaledVector(n, lift);
    rc.set(p, n.clone().negate());
    const h = rc.intersectObjects(others, false)[0];
    if (!h) continue;
    const id = h.object.userData.id, s = h.point.clone().sub(base).dot(n);
    if (!hits.has(id)) hits.set(id, []);
    hits.get(id).push(s);
  }
  let best = null;
  for (const [id, arr] of hits) if (!best || arr.length > best.arr.length) best = { id, arr };
  if (!best) return null;
  best.arr.sort((a, b) => a - b);
  return { target: getObj(best.id), n, surface: best.arr[Math.floor(best.arr.length / 2)] };
}
function engraveSelection(mode = 'engrave') {
  const sel = selectedObjs();
  if (sel.length !== 1) return toast('Select one part (e.g. text) that sits on another part', 'warn');
  const o = sel[0];
  if (o.locked) return toast('Unlock it first', 'warn');
  const f = findSurfaceUnder(o);
  if (!f || !f.target) return toast('Put it on a face first (use the Workplane tool, or Place on face), then try again', 'warn');
  if (f.target.locked) return toast(`“${f.target.name}” is locked`, 'warn');
  const depth = Math.max(0.1, +state.settings.engraveDepth || 1);
  const c = deepClone(o);
  if (mode === 'engrave') {
    // cut `depth` into the surface, and poke out a little so the cut face is clean
    c.hole = true;
    c.dims[2] = rnd(depth + 0.6, 3);
    c.pos = new V3(...o.pos).addScaledVector(f.n, f.surface - depth).toArray().map(v => rnd(v, 4));
  } else {
    // seat the raised part slightly into the surface so the two fuse
    c.hole = false;
    const sink = 0.2, raised = Math.max(0.2, o.dims[2] - Math.max(0, f.surface));
    c.dims[2] = rnd(raised + sink, 3);
    c.pos = new V3(...o.pos).addScaledVector(f.n, f.surface - sink).toArray().map(v => rnd(v, 4));
  }
  const g = makeGroup([f.target, c], 'union', f.target.name);
  if (!g) return;
  replaceObjects([f.target, o], [g]);
  toast(mode === 'engrave' ? `Engraved ${fmt(depth)} mm into “${f.target.name}” (Ungroup to edit)` : `Embossed onto “${f.target.name}” (Ungroup to edit)`);
}

function ungroupSelection() {
  const groups = selectedObjs().filter(o => o.type === 'group' && !o.locked);
  if (!groups.length) return;
  const newSel = [];
  for (const g of groups) {
    const raw = getRawGroup(g.children, g.params?.mode);
    const M = new THREE.Matrix4().makeScale(...g.mirror);
    const mb = raw.box.clone().applyMatrix4(M);
    const size = mb.getSize(new V3()), c = mb.getCenter(new V3());
    const F = new THREE.Matrix4().makeScale(g.dims[0] / (size.x || 1), g.dims[1] / (size.y || 1), g.dims[2] / (size.z || 1))
      .multiply(new THREE.Matrix4().makeTranslation(-c.x, -c.y, -mb.min.z)).multiply(M);
    const G = new THREE.Matrix4().compose(new V3(...g.pos), new THREE.Quaternion().setFromEuler(new THREE.Euler(...g.rot.map(v => v * D2R))), new V3(1, 1, 1));
    const W0 = G.multiply(F);
    const out = g.children.map(ch => {
      const C = new THREE.Matrix4().compose(new V3(...ch.pos), new THREE.Quaternion().setFromEuler(new THREE.Euler(...ch.rot.map(v => v * D2R))), new V3(1, 1, 1));
      const p = new V3(), q = new THREE.Quaternion(), s = new V3();
      W0.clone().multiply(C).decompose(p, q, s);
      const nc = deepClone(ch);
      nc.id = uid();
      if (s.x < 0) { s.x = -s.x; nc.mirror = [-nc.mirror[0], nc.mirror[1], nc.mirror[2]]; }
      nc.pos = p.toArray().map(v => rnd(v));
      const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
      nc.rot = [e.x, e.y, e.z].map(v => rnd(v * R2D, 2));
      nc.dims = ch.dims.map((d, i) => rnd(d * Math.abs(s.getComponent(i)), 3));
      return nc;
    });
    const at = state.objects.indexOf(g);
    state.objects.splice(at, 1, ...out);
    newSel.push(...out.map(o => o.id));
  }
  selection.clear(); newSel.forEach(id => selection.add(id));
  apply();
}

/** What lining up along `axis` (min / mid / max) would do. The reference is the key part if one is set,
 *  else the selection's overall box; a single part lines up with the bed (its centre lines / the bed surface). */
function alignReference(sel) {
  const key = alignKey && sel.find(o => o.id === alignKey);
  if (key) return { box: boxOf([meshes.get(key.id)], true), key: key.id };
  if (sel.length === 1) { const [w, d] = bedSize; return { box: new THREE.Box3(new V3(-w / 2, -d / 2, 0), new V3(w / 2, d / 2, 0)), bed: true }; }
  const U = new THREE.Box3(); sel.forEach(o => U.union(boxOf([meshes.get(o.id)], true)));
  return { box: U };
}
function alignMoves(axis, mode) {
  const sel = selectedObjs().filter(o => !o.locked && !o.hidden);
  if (!sel.length) return [];
  const ref = alignReference(sel), U = ref.box, a = 'xyz'[axis];
  return sel.filter(o => o.id !== ref.key).map(o => {
    const b = boxOf([meshes.get(o.id)], true);
    let target = mode === 'min' ? U.min[a] : mode === 'max' ? U.max[a] : (U.min[a] + U.max[a]) / 2;
    if (ref.bed && axis === 2) target = 0; // on the bed: all three Z dots mean "sit on the bed"
    const d = mode === 'min' || (ref.bed && axis === 2) ? target - b.min[a] : mode === 'max' ? target - b.max[a] : target - (b.min[a] + b.max[a]) / 2;
    return { o, axis, v: rnd(o.pos[axis] + d) };
  });
}
function align(axis, mode) {
  if (alignPreview) { restoreStarts(alignPreview.starts); alignPreview = null; }
  const moves = alignMoves(axis, mode);
  if (!moves.length) return;
  moves.forEach(m => { m.o.pos[m.axis] = m.v; });
  apply();
}
function previewAlign(axis, mode) {
  if (!alignPreview) alignPreview = { starts: deepClone(selectedObjs()), frame: lastAlignFrame };
  else restoreStarts(alignPreview.starts);
  alignMoves(axis, mode).forEach(m => { m.o.pos[m.axis] = m.v; });
  sync({ inspector: false });
}
function endAlignPreview() {
  if (!alignPreview) return;
  restoreStarts(alignPreview.starts); alignPreview = null;
  sync({ inspector: false });
}
function dropToBed() {
  const sel = selectedObjs().filter(o => !o.locked); if (!sel.length) return;
  sel.forEach(o => { const b = boxOf([meshes.get(o.id)], true); o.pos[2] = rnd(o.pos[2] - b.min.z); });
  apply();
}
function mirrorSelection(axis) {
  const sel = selectedObjs().filter(o => !o.locked); if (!sel.length) return;
  sel.forEach(o => { o.mirror = [...(o.mirror || [1, 1, 1])]; o.mirror[axis] *= -1; });
  apply();
}
function setHole(v) { selectedObjs().filter(o => !o.locked).forEach(o => { o.hole = v; }); apply(); }
function setColor(c, live = false) {
  selectedObjs().filter(o => !o.locked).forEach(o => { o.color = c; });
  live ? sync({ inspector: false }) : apply();
}
function nudge(dx, dy, dz) {
  const sel = selectedObjs().filter(o => !o.locked); if (!sel.length) return;
  sel.forEach(o => { o.pos = [rnd(o.pos[0] + dx), rnd(o.pos[1] + dy), rnd(o.pos[2] + dz)]; });
  apply();
}

/* --- dialogs --- */
const fld = (label, name, value, attrs = '') => `<label class="dlg-f"><span>${label}</span><input type="number" step="any" name="${name}" value="${value}" ${attrs}></label>`;
const selF = (label, name, opts, value) => `<label class="dlg-f"><span>${label}</span><select name="${name}">${opts.map(([v, t]) => `<option value="${v}" ${v === value ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`;
function openDialog({ title, body, ok = 'Apply', onOk, onOpen }) {
  const d = $('#dialog');
  d.innerHTML = `<form class="modal-card dialog-card" novalidate><header><h2>${title}</h2></header><div class="dlg-body">${body}</div>
    <div class="dlg-actions"><button type="button" class="btn" data-dlg="cancel">Cancel</button><button type="submit" class="btn accent">${ok}</button></div></form>`;
  d.classList.remove('hidden', 'docked');
  const form = $('form', d);
  const close = () => d.classList.add('hidden');
  $('[data-dlg=cancel]', d).onclick = close;
  form.onsubmit = e => {
    e.preventDefault();
    const v = {};
    for (const el of form.elements) if (el.name) v[el.name] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? parseFloat(el.value) : el.value;
    if (onOk(v) !== false) close();
  };
  onOpen?.(form);
  form.querySelector('input, select')?.focus();
}
const dialogOpen = () => !$('#dialog').classList.contains('hidden');
const eulerOf = o => new THREE.Euler(...o.rot.map(r => r * D2R));
const unlockedSel = () => selectedObjs().filter(o => !o.locked);

/* --- hollow / shell --- */
function hollowSelection() {
  const sel = unlockedSel().filter(o => !o.hole);
  if (sel.length !== 1) return toast('Select one solid object to hollow', 'warn');
  const o = sel[0];
  openDialog({
    title: `Hollow “${esc(o.name)}”`,
    body: fld('Wall thickness (mm)', 'wall', 2, 'min="0.2"') +
      selF('Opening', 'open', [['top', 'Open top'], ['bottom', 'Open bottom'], ['none', 'Closed (sealed cavity)']], 'top') +
      '<p class="muted small">Walls are exact for boxes, rounded boxes, cylinders and prisms. Other shapes get a scaled-down cavity. Ungroup to edit the cavity.</p>',
    onOk: v => {
      const w = v.wall;
      if (!(w > 0) || o.dims[0] <= 2 * w || o.dims[1] <= 2 * w || o.dims[2] <= (v.open === 'none' ? 2 : 1) * w) { toast('That wall is too thick for this object', 'warn'); return false; }
      // a group that just wraps one part (e.g. a hull of one rounded box) hollows like that part
      let core = o;
      while (core.type === 'group' && core.children?.length === 1 && !core.children[0].hole
        && core.children[0].pos.every(v => Math.abs(v) < 1e-3) && core.children[0].rot.every(v => Math.abs(v) < 1e-3)) core = core.children[0];
      const inner = deepClone(core.type !== 'group' && ['rbox', 'box', 'cylinder', 'polygon'].includes(core.type) ? { ...core, pos: o.pos, rot: o.rot, mirror: o.mirror } : o);
      inner.id = uid(); inner.hole = true; inner.name = o.name + ' cavity'; delete inner.locked; delete inner.hidden;
      let h = o.dims[2] - 2 * w, oz = w;
      if (v.open === 'top') h = o.dims[2] - w + 1;
      else if (v.open === 'bottom') { h = o.dims[2] - w + 1; oz = -1; }
      inner.dims = [o.dims[0] - 2 * w, o.dims[1] - 2 * w, h].map(x => rnd(x, 3));
      if (inner.type === 'box' && inner.params.radius) inner.params.radius = Math.max(0, inner.params.radius - w);
      if (inner.type === 'rbox') { // exact offset: every corner and fillet shrinks by the wall
        for (const k of ['radius', 'rFR', 'rBR', 'rBL', 'rFL']) if (inner.params[k] != null) inner.params[k] = rnd(Math.max(0, inner.params[k] - w), 3);
        inner.params.bottomFillet = rnd(Math.max(0, (inner.params.bottomFillet || 0) - w), 3);
        inner.params.topFillet = v.open === 'top' ? 0 : rnd(Math.max(0, (inner.params.topFillet || 0) - w), 3);
      }
      const off = new V3(0, 0, oz).applyEuler(eulerOf(o));
      inner.pos = o.pos.map((p, i) => rnd(p + off.getComponent(i)));
      const g = makeGroup([o, inner], 'union', o.name + ' (hollow)');
      if (!g) return false;
      g.color = o.color;
      replaceObjects([o], [g]);
    },
  });
}

/* --- split with a plane --- */
function splitSelection() {
  const sel = unlockedSel();
  if (sel.length !== 1) return toast('Select one object to split', 'warn');
  const o = sel[0], b = objBox(o), c = b.getCenter(new V3());
  openDialog({
    title: `Split “${esc(o.name)}”`,
    body: selF('Cut plane', 'axis', [['z', 'Horizontal (cut at a height)'], ['x', 'Across X'], ['y', 'Across Y']], 'z') +
      fld('Position (mm)', 'at', rnd(c.z, 2)) + fld('Pull the halves apart (mm)', 'gap', 0, 'min="0"'),
    onOpen: f => { f.axis.onchange = () => { f.at.value = rnd(c[f.axis.value], 2); }; },
    onOk: v => {
      const ax = 'xyz'.indexOf(v.axis), lo = b.min.getComponent(ax), hi = b.max.getComponent(ax);
      if (!(v.at > lo && v.at < hi)) { toast(`Position must be between ${fmt(lo)} and ${fmt(hi)} mm`, 'warn'); return false; }
      const S = b.getSize(new V3()).length() * 2 + 20;
      const cutter = sign => {
        const k = newObjectData('box', { hole: true });
        k.name = 'Cut'; k.dims = [S, S, S];
        const ctr = c.clone(); ctr.setComponent(ax, v.at + sign * S / 2);
        k.pos = [ctr.x, ctr.y, ctr.z - S / 2];
        return k;
      };
      const a = makeGroup([cloneObj(o), cutter(1)], 'union', o.name + ' A');
      const bb = makeGroup([cloneObj(o), cutter(-1)], 'union', o.name + ' B');
      if (!a || !bb) return false;
      [a, bb].forEach(g => { g.color = o.color; g.hole = o.hole; });
      if (v.gap > 0) bb.pos[ax] = rnd(bb.pos[ax] + v.gap); // lower/first half stays put, the other moves away
      replaceObjects([o], [a, bb]);
    },
  });
}

/* --- pattern / array --- */
function patternSelection() {
  const src = unlockedSel();
  if (!src.length) return toast('Select something to repeat', 'warn');
  const b = new THREE.Box3(); src.forEach(o => b.union(objBox(o)));
  const s = b.getSize(new V3()), c = b.getCenter(new V3());
  const body = selF('Pattern', 'kind', [['linear', 'Row'], ['grid', 'Grid'], ['circular', 'Circle']], 'linear') +
    `<div data-k="linear">${fld('Copies (total)', 'n', 4, 'min="2" step="1"')}<div class="dlg-row">${fld('Step X', 'dx', rnd(s.x + 5, 2))}${fld('Step Y', 'dy', 0)}${fld('Step Z', 'dz', 0)}</div></div>
     <div data-k="grid" hidden><div class="dlg-row">${fld('Columns', 'cols', 3, 'min="1" step="1"')}${fld('Rows', 'rows', 3, 'min="1" step="1"')}</div>
       <div class="dlg-row">${fld('Spacing X', 'sx', rnd(s.x + 5, 2))}${fld('Spacing Y', 'sy', rnd(s.y + 5, 2))}</div></div>
     <div data-k="circular" hidden>${fld('Copies (total)', 'cn', 6, 'min="2" step="1"')}${fld('Total angle (°)', 'ang', 360)}
       <div class="dlg-row">${fld('Center X', 'cx', rnd(c.x - s.x - 20, 2))}${fld('Center Y', 'cy', rnd(c.y, 2))}</div>
       <label class="dlg-c"><input type="checkbox" name="turn" checked> Turn copies with the circle</label></div>`;
  openDialog({
    title: 'Pattern', body, ok: 'Create copies',
    onOpen: f => { f.kind.onchange = () => $$('[data-k]', f).forEach(d => { d.hidden = d.dataset.k !== f.kind.value; }); },
    onOk: v => {
      const copies = [];
      const add = (o, d) => { const k = cloneObj(o); k.pos = o.pos.map((p, i) => rnd(p + d[i])); copies.push(k); };
      if (v.kind === 'linear') { for (let i = 1; i < Math.round(v.n); i++) src.forEach(o => add(o, [v.dx * i, v.dy * i, v.dz * i])); }
      else if (v.kind === 'grid') {
        for (let cI = 0; cI < Math.round(v.cols); cI++) for (let r = 0; r < Math.round(v.rows); r++) if (cI || r) src.forEach(o => add(o, [v.sx * cI, v.sy * r, 0]));
      } else {
        const n = Math.round(v.cn), full = Math.abs(v.ang) >= 359.999;
        const stepA = (full ? v.ang / n : v.ang / Math.max(1, n - 1)) * D2R;
        for (let i = 1; i < n; i++) {
          const a = stepA * i, ca = Math.cos(a), sa = Math.sin(a);
          src.forEach(o => {
            const k = cloneObj(o), dx = o.pos[0] - v.cx, dy = o.pos[1] - v.cy;
            k.pos = [rnd(v.cx + dx * ca - dy * sa), rnd(v.cy + dx * sa + dy * ca), o.pos[2]];
            if (v.turn) {
              const q = new THREE.Quaternion().setFromAxisAngle(new V3(0, 0, 1), a).multiply(new THREE.Quaternion().setFromEuler(eulerOf(o)));
              const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
              k.rot = [e.x, e.y, e.z].map(r => rnd(r * R2D, 2));
            }
            copies.push(k);
          });
        }
      }
      if (!copies.length) return false;
      if (copies.length > 2000) { toast('That would make more than 2000 objects', 'warn'); return false; }
      state.objects.push(...copies);
      selection.clear(); [...src, ...copies].forEach(o => selection.add(o.id));
      apply();
      toast(`Added ${copies.length} cop${copies.length === 1 ? 'y' : 'ies'}`);
    },
  });
}

/* --- scale by percent --- */
function scaleSelection() {
  const sel = unlockedSel();
  if (!sel.length) return toast('Select something to scale', 'warn');
  openDialog({
    title: 'Scale by percent',
    body: fld('Scale (%)', 'pct', 100, 'min="1"') + selF('Apply', 'how', [['together', 'Together, around the selection'], ['each', 'Each object in place']], 'together'),
    onOk: v => {
      const f = v.pct / 100;
      if (!(f > 0)) return false;
      const b = new THREE.Box3(); sel.forEach(o => b.union(objBox(o)));
      const c = [(b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, b.min.z];
      sel.forEach(o => {
        o.dims = o.dims.map(d => rnd(Math.max(0.1, d * f), 3));
        if (v.how === 'together') o.pos = o.pos.map((p, i) => rnd(c[i] + (p - c[i]) * f));
        if (o.type === 'gear') o.params.module = rnd(o.params.module * f, 3);
        if (o.type === 'spring') o.params.wire = rnd(o.params.wire * f, 3);
      });
      apply();
    },
  });
}

/* --- lid for a box --- */
/** What a box looks like from above, for making a matching lid: round or rectangular with per-corner radii
 *  (front-right, back-right, back-left, front-left), and the wall thickness if it was hollowed. */
function lidShapeOf(o) {
  const cornerRadii = s => {
    if (s.type === 'rbox') return s.params.separate ? [s.params.rFR, s.params.rBR, s.params.rBL, s.params.rFL].map(v => +v || 0) : Array(4).fill(+s.params.radius || 0);
    if (s.type === 'box') return Array(4).fill(+s.params.radius || 0);
    return null;
  };
  const firstSolid = s => {
    if (!s) return null;
    if (s.type !== 'group') return s;
    for (const c of s.children || []) if (!c.hole) { const f = firstSolid(c); if (f) return f; }
    return null;
  };
  const src = firstSolid(o) || o;
  const round = ['cylinder', 'tube'].includes(src.type) && (src.params.sides ?? 48) >= 24;
  // scale the corner radii if the source part was resized inside the group
  let radii = cornerRadii(src) || [0, 0, 0, 0];
  let wall = null, cavRadii = null;
  if (o.type === 'group') {
    const cav = (o.children || []).find(c => c.hole);
    if (cav) {
      const wx = (o.dims[0] - cav.dims[0]) / 2, wy = (o.dims[1] - cav.dims[1]) / 2;
      if (wx > 0 && wy > 0) wall = rnd(Math.min(wx, wy), 2);
      // the cavity's own corners: a shrunk copy keeps (scaled) corners, a proper offset has r − wall.
      // Use the larger scale so the lip's corners are at least as round as the cavity's and drop in.
      const core = firstSolid(cav) || cav, cr = cornerRadii(core);
      if (cr) { const k = Math.max(cav.dims[0] / core.dims[0], cav.dims[1] / core.dims[1]); cavRadii = cr.map(r => r * k); }
    }
  }
  return { round, radii, wall, cavRadii };
}
/** Is this a plain box or cylinder, square to the bed? Those get an exact lid built from shapes;
 *  anything else (hearts, stars, letters, rotated boxes...) gets a lid traced from its outline. */
function lidIsExact(o) {
  const flat = x => !x.rot || x.rot.every(v => Math.abs(v) < 1e-6);
  const firstSolid = s => (s.type !== 'group' ? s : (s.children || []).find(c => !c.hole) && firstSolid((s.children || []).find(c => !c.hole)));
  const src = firstSolid(o);
  if (!src || !['box', 'rbox', 'cylinder', 'tube'].includes(src.type) || !flat(o)) return false;
  if (o.type === 'group' && !(o.children || []).every(flat)) return false;
  if (o.type !== 'group' && G.hasMods?.(o.params)) return false;
  return true;
}
/** A part's triangles in world space (flat position array), for Make lid to read its outline and opening. */
function worldTriangles(o) {
  const m = meshes.get(o.id); if (!m) return null;
  m.updateMatrixWorld(true);
  const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry;
  const pos = g.attributes.position.array.slice(), v = new V3();
  for (let i = 0; i < pos.length; i += 3) { v.set(pos[i], pos[i + 1], pos[i + 2]).applyMatrix4(m.matrixWorld); pos[i] = v.x; pos[i + 1] = v.y; pos[i + 2] = v.z; }
  return pos;
}
function makeOutlineLid(o) {
  const pos = worldTriangles(o); if (!pos) return;
  const A = LID.analyzeBox(pos), W = (A.w - 4) * A.res, D = (A.h - 4) * A.res;
  const hasCav = A.cavArea > A.footArea * 0.05;
  openDialog({
    title: 'Make lid',
    body: `<p class="muted small">A lid that follows this part’s outline (${fmt(W)} × ${fmt(D)} mm). ${hasCav ? 'The lip is shaped to drop into its opening.' : 'There’s no closed opening at the top (it’s solid, or open on a side), so the lip sits the box-wall width in from the edge.'} It’s placed beside the part, lip up and mirrored, so it fits once you turn it over.</p>
      <div class="dlg-row">${fld('Box wall (mm)', 'wall', 2, 'min="0.4"' + (hasCav ? ' title="Only used when the part has no opening"' : ''))}${fld('Fit clearance (mm)', 'cl', 0.2, 'min="0"')}</div>
      <div class="dlg-row">${fld('Lid thickness (mm)', 't', 2, 'min="0.4"')}${fld('Lip depth (mm, 0 = flat)', 'lip', hasCav ? LID.lipFor(A.cavDepth) : 4, 'min="0"' + (hasCav ? ` title="The opening is ${fmt(A.cavDepth)} mm deep"` : ''))}</div>
      <div class="dlg-row">${fld('Lip wall (mm)', 'lw', 1.6, 'min="0.4"')}</div>`,
    onOk: f => {
      const r = LID.buildLid(A, { wall: +f.wall || 2, cl: Math.max(0, +f.cl || 0), t: Math.max(0.4, +f.t || 2), lip: Math.max(0, +f.lip || 0), lw: Math.max(0.4, +f.lw || 1.6) });
      if (r.error) { toast(r.error, 'warn'); return false; }
      const geometry = r.geometry;
      const b = objBox(o);
      const lid = addImported(geometry, o.name + ' lid', { batch: true, name: o.name + ' lid', color: o.color, pos: [rnd(b.max.x + 10 + W / 2), rnd((b.min.y + b.max.y) / 2), 0] });
      if (!lid) return false;
      selection.clear(); selection.add(lid.id);
      apply();
      toast('Lid added beside the part');
    },
  });
}
function makeLid() {
  const sel = unlockedSel();
  if (sel.length !== 1) return toast('Select the box to make a lid for', 'warn');
  if (sel[0].hole) return toast('Select a solid part, not a hole', 'warn');
  if (!lidIsExact(sel[0])) return makeOutlineLid(sel[0]);
  const o = sel[0], b = objBox(o), W = b.max.x - b.min.x, D = b.max.y - b.min.y;
  const shp = lidShapeOf(o);
  // how deep the opening is, so the lip never pokes through the floor
  const depthA = LID.analyzeBox(worldTriangles(o) || new Float32Array(9)), hasCav = depthA.cavArea > depthA.footArea * 0.05;
  const cornerTxt = shp.round ? 'round' : shp.radii.some(r => r > 0) ? `${fmt(Math.max(...shp.radii))} mm rounded corners` : 'square corners';
  openDialog({
    title: 'Make lid',
    body: `<p class="muted small">Lid for a ${fmt(W)} × ${fmt(D)} mm box with ${cornerTxt}${shp.wall ? ` and ${fmt(shp.wall)} mm walls` : ''}. It's placed beside the box, ready to print lip-up; the lip follows the box's corners so it drops straight in.</p>
      <div class="dlg-row">${fld('Box wall (mm)', 'wall', shp.wall ?? 2, 'min="0.4"')}${fld('Fit clearance (mm)', 'cl', 0.2, 'min="0"')}</div>
      <div class="dlg-row">${fld('Lid thickness (mm)', 't', 2, 'min="0.4"')}${fld('Lip depth (mm, 0 = flat)', 'lip', hasCav ? LID.lipFor(depthA.cavDepth) : 4, 'min="0"')}</div>
      <div class="dlg-row">${fld('Lip wall (mm)', 'lw', Math.min(1.6, shp.wall ?? 1.6), 'min="0.4"')}</div>`,
    onOk: v => {
      if (hasCav && v.lip > depthA.cavDepth - 0.2) { toast(`The lip is deeper than the box’s opening (${fmt(depthA.cavDepth)} mm deep), so the lid couldn’t close. Use a lip of ${LID.lipFor(depthA.cavDepth)} mm or less.`, 'warn'); return false; }
      const cx = rnd(b.max.x + 10 + W / 2), cy = rnd((b.min.y + b.max.y) / 2);
      // a plan-view shape at size w × d, corners inset by `inset` (exact offset of a rounded rectangle)
      const shape = (w, d, h, z, radii, hole = false) => {
        let p;
        if (shp.round) { p = newObjectData('cylinder', { hole }); p.params.sides = 96; }
        else {
          p = newObjectData('rbox', { hole });
          const r = radii.map(x => rnd(Math.max(0, x), 3));
          if (r.every(x => x === r[0])) { p.params.separate = false; p.params.radius = r[0]; }
          else { p.params.separate = true; [p.params.rFR, p.params.rBR, p.params.rBL, p.params.rFL] = r; }
          p.params.smooth = 10;
        }
        p.dims = [w, d, h].map(x => rnd(x, 3)); p.pos = [cx, cy, z]; p.color = o.color;
        return p;
      };
      const parts = [shape(W, D, v.t, 0, shp.radii)];
      if (v.lip > 0) {
        const off = v.wall + v.cl, iw = W - 2 * off, id = D - 2 * off;
        if (iw <= 2 * v.lw + 1 || id <= 2 * v.lw + 1) { toast('The box is too small for a lip with those walls', 'warn'); return false; }
        // lip corners: the cavity's corners less the clearance (never sharper than an exact offset of the outside)
        const lipR = shp.radii.map((r, i) => Math.max(r - off, (shp.cavRadii?.[i] ?? 0) - v.cl, 0));
        parts.push(shape(iw, id, v.lip, v.t - 0.01, lipR));
        parts.push(shape(iw - 2 * v.lw, id - 2 * v.lw, v.lip + 1, v.t + 0.01, lipR.map(r => r - v.lw), true)); // a hair above the plate: no coplanar faces for the CSG
      }
      let g = parts[0];
      if (parts.length > 1) { g = makeGroup(parts, 'union'); if (!g) return false; g.color = o.color; }
      g.name = o.name + ' lid';
      state.objects.push(g);
      selection.clear(); selection.add(g.id);
      apply();
      toast('Lid added beside the box');
    },
  });
}
/* --- spread evenly (equal gaps) --- */
function distribute(axis) {
  const sel = unlockedSel();
  if (sel.length < 3) return toast('Select three or more objects to space evenly', 'warn');
  const a = 'xyz'[axis];
  const items = sel.map(o => ({ o, b: objBox(o) })).sort((p, q) => p.b.min[a] - q.b.min[a]);
  const first = items[0].b.min[a], last = Math.max(...items.map(it => it.b.max[a]));
  const total = items.reduce((s, it) => s + it.b.max[a] - it.b.min[a], 0);
  const gap = (last - first - total) / (items.length - 1);
  let cur = first;
  items.forEach(it => { it.o.pos[axis] = rnd(it.o.pos[axis] + cur - it.b.min[a]); cur += it.b.max[a] - it.b.min[a] + gap; });
  apply();
}

/* --- export / import --- */
function buildExportGroup(onlySel) {
  const objs = state.objects.filter(o => printable(o) && (!onlySel || selection.has(o.id)));
  if (!objs.length) { toast(onlySel ? 'Select a solid object first' : 'Nothing to export: add a solid shape', 'warn'); return null; }
  const g = new THREE.Group();
  for (const o of objs) {
    const m = meshes.get(o.id);
    const c = new THREE.Mesh(m.geometry);
    c.position.copy(m.position); c.quaternion.copy(m.quaternion);
    g.add(c);
  }
  g.updateMatrixWorld(true);
  return g;
}
function exportSTL(onlySel) {
  const g = buildExportGroup(onlySel); if (!g) return;
  const dv = new STLExporter().parse(g, { binary: true });
  download(new Blob([dv], { type: 'model/stl' }), slug(state.name) + '.stl');
  toast('STL exported');
}
function exportOBJ() {
  const g = buildExportGroup(false); if (!g) return;
  download(new OBJExporter().parse(g), slug(state.name) + '.obj', 'text/plain');
  toast('OBJ exported');
}
/* --- 3MF (zip + XML, one object per part, colours as base materials) --- */
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u8) { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function zipStore(files, type) {
  const enc = new TextEncoder(), parts = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name), data = f.data, crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(12, 0x21, true);
    h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true);
    parts.push(new Uint8Array(h.buffer), name, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(14, 0x21, true);
    c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true); c.setUint32(42, offset, true);
    central.push(new Uint8Array(c.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const csize = central.reduce((s, p) => s + p.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, csize, true); e.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(e.buffer)], { type });
}
function export3MF(onlySel) {
  const objs = state.objects.filter(o => printable(o) && (!onlySel || selection.has(o.id)));
  if (!objs.length) return toast(onlySel ? 'Select a solid object first' : 'Nothing to export: add a solid shape', 'warn');
  const shift = new THREE.Matrix4().makeTranslation(bedSize[0] / 2, bedSize[1] / 2, 0); // 3MF origin = bed corner
  // a colour group is split back into one piece per colour, kept together as parts of one object
  const split = (geo) => {
    const col = geo.attributes.color;
    if (!col) return null;
    const byHex = new Map(), pos = geo.attributes.position.array, c = new THREE.Color();
    for (let i = 0; i < geo.attributes.position.count; i += 3) {
      const hex = '#' + c.setRGB(col.getX(i), col.getY(i), col.getZ(i)).getHexString().toUpperCase();
      if (!byHex.has(hex)) byHex.set(hex, []);
      const a = byHex.get(hex); for (let k = 0; k < 9; k++) a.push(pos[i * 3 + k]);
    }
    return [...byHex].map(([hex, arr]) => ({ hex, geo: new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(arr, 3)) }));
  };
  const plan = objs.map(o => {
    const m = meshes.get(o.id), pieces = split(m.geometry);
    return { o, m, pieces: pieces || [{ hex: o.color.toUpperCase(), geo: m.geometry }] };
  });
  const colors = [...new Set(plan.flatMap(p => p.pieces.map(q => q.hex)))];
  const res = [], items = [];
  let nextId = 2;
  const meshXml = (geo, M) => {
    let g = geo.clone();
    for (const k of Object.keys(g.attributes)) if (k !== 'position') g.deleteAttribute(k);
    g.applyMatrix4(M);
    g = mergeVertices(g, 1e-4);
    const p = g.attributes.position.array, idx = g.index.array, v = [], t = [];
    for (let i = 0; i < p.length; i += 3) v.push(`<vertex x="${+p[i].toFixed(4)}" y="${+p[i + 1].toFixed(4)}" z="${+p[i + 2].toFixed(4)}"/>`);
    for (let i = 0; i < idx.length; i += 3) if (idx[i] !== idx[i + 1] && idx[i + 1] !== idx[i + 2] && idx[i] !== idx[i + 2]) t.push(`<triangle v1="${idx[i]}" v2="${idx[i + 1]}" v3="${idx[i + 2]}"/>`);
    return `<mesh><vertices>${v.join('')}</vertices><triangles>${t.join('')}</triangles></mesh>`;
  };
  for (const { o, m, pieces } of plan) {
    const M = new THREE.Matrix4().multiplyMatrices(shift, m.matrixWorld);
    if (pieces.length === 1) {
      const id = nextId++;
      res.push(`<object id="${id}" type="model" name="${esc(o.name)}" pid="1" pindex="${colors.indexOf(pieces[0].hex)}">${meshXml(pieces[0].geo, M)}</object>`);
      items.push(`<item objectid="${id}"/>`);
      continue;
    }
    const ids = pieces.map((q, i) => {
      const id = nextId++;
      res.push(`<object id="${id}" type="model" name="${esc(o.name)} colour ${i + 1}" pid="1" pindex="${colors.indexOf(q.hex)}">${meshXml(q.geo, M)}</object>`);
      return id;
    });
    const id = nextId++;
    res.push(`<object id="${id}" type="model" name="${esc(o.name)}"><components>${ids.map(i => `<component objectid="${i}"/>`).join('')}</components></object>`);
    items.push(`<item objectid="${id}"/>`);
  }
  const model = `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">` +
    `<metadata name="Application">Shapeyard</metadata><metadata name="Title">${esc(state.name)}</metadata><resources>` +
    `<basematerials id="1">${colors.map((c, i) => `<base name="Colour ${i + 1}" displaycolor="${c}FF"/>`).join('')}</basematerials>` +
    res.join('') + `</resources><build>${items.join('')}</build></model>`;
  const enc = new TextEncoder();
  const blob = zipStore([
    { name: '[Content_Types].xml', data: enc.encode('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>') },
    { name: '_rels/.rels', data: enc.encode('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>') },
    { name: '3D/3dmodel.model', data: enc.encode(model) },
  ], 'model/3mf');
  download(blob, slug(state.name) + '.3mf');
  toast('3MF exported');
  return blob;
}
/* --- Export in CAD and Cookie: the same menu exports what that workspace makes ---
   items: [{ name, geo (in mm, standing on z = 0), hex }] */
async function workspaceItems() {
  if (workspace === 'cookie') return await CK.exportParts();
  if (workspace === 'sculpt') return await SC.exportParts();
  if (workspace === 'cad') { setCadStatus('Exporting…'); try { return (await cadMeshes()).map(x => ({ ...x, hex: '#9FB4CC' })); } finally { setCadStatus(''); } }
  return [];
}
async function exportWorkspace(fmt) {
  const items = await workspaceItems();
  if (!items.length) { toast(workspace === 'cad' ? 'Nothing to export: make a solid in CAD first' : 'Nothing to export yet', 'warn'); return; }
  const what = workspace === 'cad' ? 'CAD' : workspace === 'sculpt' ? 'sculpt' : 'cookie';
  const file = slug(state.name) + '-' + what;
  if (fmt === 'stl' || fmt === 'obj') {
    const g = new THREE.Group(); items.forEach(it => g.add(new THREE.Mesh(it.geo)));
    if (fmt === 'stl') download(new Blob([new STLExporter().parse(g, { binary: true })], { type: 'model/stl' }), file + '.stl');
    else download(new OBJExporter().parse(g), file + '.obj', 'text/plain');
    toast(`${fmt.toUpperCase()} exported: ${items.length} part${items.length > 1 ? 's' : ''}`);
    return;
  }
  // 3MF: one object per part, each in its colour, set in the middle of the bed. A part with faceCols (a painted
  // sculpt) also gets a colour per triangle: the standard 3MF way (p1), plus the painting Bambu Studio / OrcaSlicer
  // (paint_color) and PrusaSlicer (mmu_segmentation) read, with filament n for colour n of the list.
  const colors = [...new Set(items.flatMap(it => [it.hex.toUpperCase(), ...(it.faceCols ? [...new Set(it.faceCols)].map(k => it.pal[k].toUpperCase()) : [])]))];
  const paintCode = n => (n < 3 ? String(n << 2) : (n - 3).toString(16).toUpperCase() + 'C'); // filament n (1-based) as a slicer paint state
  const all = new THREE.Box3(); items.forEach(it => { it.geo.computeBoundingBox(); all.union(it.geo.boundingBox); });
  const c = all.getCenter(new V3());
  const shift = new THREE.Matrix4().makeTranslation(bedSize[0] / 2 - c.x, bedSize[1] / 2 - c.y, -all.min.z);
  const res = [], buildItems = [];
  items.forEach((it, i) => {
    let g = it.geo.clone(); for (const k of Object.keys(g.attributes)) if (k !== 'position') g.deleteAttribute(k);
    g.applyMatrix4(shift); g = mergeVertices(g, 1e-4);
    const p = g.attributes.position.array, idx = g.index.array, v = [], t = [];
    for (let k = 0; k < p.length; k += 3) v.push(`<vertex x="${+p[k].toFixed(4)}" y="${+p[k + 1].toFixed(4)}" z="${+p[k + 2].toFixed(4)}"/>`);
    const fcol = it.faceCols ? it.pal.map(h => colors.indexOf(h.toUpperCase())) : null;
    for (let k = 0; k < idx.length; k += 3) {
      if (idx[k] === idx[k + 1] || idx[k + 1] === idx[k + 2] || idx[k] === idx[k + 2]) continue;
      let extra = '';
      if (fcol) { const ci = fcol[it.faceCols[k / 3]], code = paintCode(ci + 1); extra = ` p1="${ci}" paint_color="${code}" slic3rpe:mmu_segmentation="${code}"`; }
      t.push(`<triangle v1="${idx[k]}" v2="${idx[k + 1]}" v3="${idx[k + 2]}"${extra}/>`);
    }
    res.push(`<object id="${i + 2}" type="model" name="${esc(it.name)}" pid="1" pindex="${colors.indexOf(it.hex.toUpperCase())}"><mesh><vertices>${v.join('')}</vertices><triangles>${t.join('')}</triangles></mesh></object>`);
    buildItems.push(`<item objectid="${i + 2}"/>`);
  });
  const model = `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:slic3rpe="http://schemas.slic3r.org/3mf/2017/06">` +
    `<metadata name="Application">Shapeyard</metadata><metadata name="Title">${esc(state.name)} (${what})</metadata><resources>` +
    `<basematerials id="1">${colors.map((h, i) => `<base name="Colour ${i + 1}" displaycolor="${h}FF"/>`).join('')}</basematerials>` +
    res.join('') + `</resources><build>${buildItems.join('')}</build></model>`;
  const enc = new TextEncoder();
  download(zipStore([
    { name: '[Content_Types].xml', data: enc.encode('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>') },
    { name: '_rels/.rels', data: enc.encode('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>') },
    { name: '3D/3dmodel.model', data: enc.encode(model) },
  ], 'model/3mf'), file + '.3mf');
  toast(`3MF exported: ${items.length} part${items.length > 1 ? 's' : ''}`);
}
/** In CAD and Cookie the menu talks about that workspace's parts; the shapes-only entries are hidden. */
function relabelExportMenu() {
  const what = workspace === 'cad' ? 'the CAD solids' : workspace === 'cookie' ? 'the cookie parts' : workspace === 'sculpt' ? 'the sculpt' : 'whole design';
  const set = (cmd, txt) => { const b = $(`#exportMenu [data-cmd=${cmd}]`); if (b) b.textContent = txt; };
  set('export3mf', `3MF with colours: ${what}`); set('exportStl', `STL: ${what}`); set('exportObj', `OBJ: ${what}`);
}
function serialize() {
  const used = new Set();
  const walk = list => list.forEach(o => { if (o.params?.blob) used.add(o.params.blob); if (o.children) walk(o.children); });
  walk(state.objects);
  const blobs = {}; used.forEach(id => { if (state.blobs[id]) blobs[id] = state.blobs[id]; });
  return { format: 'shapeyard', version: 1, id: state.id, name: state.name, objects: state.objects, blobs, settings: state.settings, workplane: state.workplane || null, type: state.type || 'shapes', cad: state.cad || null, cookie: CK.getDoc(), sculpt: SC.getDoc() };
}
function saveFile() {
  download(JSON.stringify(serialize()), slug(state.name) + '.shapeyard.json', 'application/json');
  toast('Design file saved');
}
/** Add a triangle mesh as a part. With opts.batch it just pushes the object (caller selects/applies). */
function addImported(geo, filename, opts = {}) {
  let g = geo.index ? geo.toNonIndexed() : geo;
  const pos = new Float32Array(g.attributes.position.array);
  if (!pos.length) { if (!opts.batch) toast('That file has no triangles', 'error'); return null; }
  const blobId = uid();
  state.blobs[blobId] = f32ToB64(pos);
  blobArrays.set(blobId, pos);
  g.computeBoundingBox();
  const s = g.boundingBox.getSize(new V3());
  const o = {
    id: uid(), type: 'mesh', name: opts.name || filename.replace(/\.[^.]+$/, ''), color: opts.color || '#3d8bfd', hole: false,
    pos: opts.pos ? opts.pos.map(v => rnd(v)) : [snapV(orbit.target.x), snapV(orbit.target.y), 0], rot: [0, 0, 0],
    dims: [s.x, s.y, s.z].map(v => rnd(Math.max(v, 0.1), 3)), mirror: [1, 1, 1], params: { blob: blobId },
  };
  state.objects.push(o);
  if (opts.batch) return o;
  selection.clear(); selection.add(o.id);
  apply();
  if (s.x > bedSize[0] || s.y > bedSize[1]) toast('Imported model is larger than the bed. Check its units.', 'warn');
  else toast(`Imported ${filename}`);
  return o;
}

/* --- 3MF import: our own zip reader (stored + deflate via DecompressionStream) and XML walk.
   Handles build-item / component transforms, units, base-material and colour-group colours,
   and the multi-file layout Bambu Studio / PrusaSlicer write (components with p:path). --- */
async function unzip(buf) {
  const dv = new DataView(buf), u8 = new Uint8Array(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Not a zip / 3MF file');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder(), out = new Map();
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), loff = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen)).replace(/\\/g, '/').replace(/^\//, '');
    p += 46 + nlen + xlen + clen;
    const start = loff + 30 + dv.getUint16(loff + 26, true) + dv.getUint16(loff + 28, true);
    const raw = u8.subarray(start, start + csize);
    out.set(name.toLowerCase(), { name, get: async () => {
      if (method === 0) return raw;
      if (method !== 8) throw new Error('Unsupported zip compression');
      const s = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return new Uint8Array(await new Response(s).arrayBuffer());
    } });
  }
  return out;
}
const UNIT_MM = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };
const tagsNS = (el, name) => el.getElementsByTagNameNS('*', name);
const attrLocal = (el, local) => { for (const a of el.attributes) if (a.localName === local) return a.value; return null; };
function m3mf(t) {
  const m = new THREE.Matrix4();
  if (!t) return m;
  const v = t.trim().split(/\s+/).map(Number);
  if (v.length !== 12 || v.some(x => !Number.isFinite(x))) return m;
  return m.set(v[0], v[3], v[6], v[9], v[1], v[4], v[7], v[10], v[2], v[5], v[8], v[11], 0, 0, 0, 1);
}
const hex3mf = c => { const m = /^#?([0-9a-f]{6})/i.exec(c || ''); return m ? '#' + m[1].toLowerCase() : null; };
async function import3MF(file) {
  const zip = await unzip(await file.arrayBuffer());
  const docs = new Map(); // part path -> { objects: Map(id -> el), colors: Map(pid -> [hex]), scale }
  const loadDoc = async path => {
    const key = path.replace(/^\//, '').toLowerCase();
    if (docs.has(key)) return docs.get(key);
    const ent = zip.get(key); if (!ent) throw new Error('Missing part ' + path);
    const xml = new DOMParser().parseFromString(new TextDecoder().decode(await ent.get()), 'application/xml');
    if (xml.getElementsByTagName('parsererror').length) throw new Error('Bad XML in ' + path);
    const model = tagsNS(xml, 'model')[0];
    const doc = { xml, objects: new Map(), colors: new Map(), scale: UNIT_MM[model?.getAttribute('unit') || 'millimeter'] || 1 };
    for (const o of tagsNS(xml, 'object')) doc.objects.set(o.getAttribute('id'), o);
    for (const bm of tagsNS(xml, 'basematerials')) doc.colors.set(bm.getAttribute('id'), [...tagsNS(bm, 'base')].map(b => hex3mf(b.getAttribute('displaycolor'))));
    for (const cg of tagsNS(xml, 'colorgroup')) doc.colors.set(cg.getAttribute('id'), [...tagsNS(cg, 'color')].map(c => hex3mf(c.getAttribute('color'))));
    docs.set(key, doc);
    return doc;
  };
  // root model from _rels/.rels, falling back to the usual path
  let root = '3D/3dmodel.model';
  const rels = zip.get('_rels/.rels');
  if (rels) {
    const rx = new DOMParser().parseFromString(new TextDecoder().decode(await rels.get()), 'application/xml');
    for (const r of tagsNS(rx, 'Relationship')) if (/3dmodel$/.test(r.getAttribute('Type') || '')) { root = r.getAttribute('Target'); break; }
  }
  const rootDoc = await loadDoc(root);
  // collect world-space triangles per build item
  const collect = async (doc, id, M, out, depth, inherited) => {
    if (depth > 16) return;
    const el = doc.objects.get(id); if (!el) return;
    if (el.getAttribute('type') && !['model', 'solidsupport'].includes(el.getAttribute('type'))) return;
    const pid = el.getAttribute('pid'), pi = +(el.getAttribute('pindex') || 0);
    const col = (pid && doc.colors.get(pid)?.[pi]) || inherited;
    const mesh = [...el.children].find(c => c.localName === 'mesh');
    if (mesh) {
      const S = new THREE.Matrix4().makeScale(doc.scale, doc.scale, doc.scale);
      const W = M.clone().multiply(S), vs = [], v = new V3();
      for (const ve of tagsNS(mesh, 'vertex')) { v.set(+ve.getAttribute('x'), +ve.getAttribute('y'), +ve.getAttribute('z')).applyMatrix4(W); vs.push(v.x, v.y, v.z); }
      let triCol = null;
      const from = out.pos.length;
      for (const t of tagsNS(mesh, 'triangle')) {
        const a = +t.getAttribute('v1') * 3, b = +t.getAttribute('v2') * 3, c = +t.getAttribute('v3') * 3;
        if (a + 2 >= vs.length || b + 2 >= vs.length || c + 2 >= vs.length) continue;
        out.pos.push(vs[a], vs[a + 1], vs[a + 2], vs[b], vs[b + 1], vs[b + 2], vs[c], vs[c + 1], vs[c + 2]);
        if (!triCol && !col) { const tp = t.getAttribute('pid'); if (tp) triCol = doc.colors.get(tp)?.[+(t.getAttribute('p1') || 0)] || null; }
      }
      if (!out.color) out.color = col || triCol;
      if (out.pos.length > from) out.segs.push({ from, to: out.pos.length, color: col || triCol || null });
    }
    for (const comps of [...el.children].filter(c => c.localName === 'components'))
      for (const c of comps.children) {
        if (c.localName !== 'component') continue;
        const path = attrLocal(c, 'path');
        const d2 = path ? await loadDoc(path) : doc;
        await collect(d2, c.getAttribute('objectid'), M.clone().multiply(m3mf(c.getAttribute('transform'))), out, depth + 1, col);
      }
  };
  const parts = [];
  const build = tagsNS(rootDoc.xml, 'build')[0];
  const items = build ? [...tagsNS(build, 'item')] : [];
  for (const it of items) {
    const out = { pos: [], color: null, segs: [] };
    const id = it.getAttribute('objectid');
    const path = attrLocal(it, 'path');
    await collect(path ? await loadDoc(path) : rootDoc, id, m3mf(it.getAttribute('transform')), out, 0, null);
    if (out.pos.length) parts.push({ ...out, name: (path ? null : rootDoc.objects.get(id)?.getAttribute('name')) || `${file.name.replace(/\.[^.]+$/, '')} ${parts.length + 1}` });
  }
  if (!parts.length) throw new Error('No printable objects in 3MF');
  // keep the parts' layout, centred on the view target with the lowest part on the bed
  const all = new THREE.Box3(), boxes = parts.map(p => {
    const b = new THREE.Box3(); const v = new V3();
    for (let i = 0; i < p.pos.length; i += 3) b.expandByPoint(v.set(p.pos[i], p.pos[i + 1], p.pos[i + 2]));
    all.union(b); return b;
  });
  const shift = new V3(snapV(orbit.target.x) - (all.min.x + all.max.x) / 2, snapV(orbit.target.y) - (all.min.y + all.max.y) / 2, -all.min.z);
  const added = [];
  parts.forEach((p, i) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p.pos, 3));
    const b = boxes[i];
    const pos = [(b.min.x + b.max.x) / 2 + shift.x, (b.min.y + b.max.y) / 2 + shift.y, b.min.z + shift.z];
    // one object whose parts have different colours (a multi-colour keychain, a painted Bambu part):
    // bring it in as a colour group so the colours survive
    const cols = [...new Set(p.segs.map(s => s.color).filter(Boolean))];
    if (cols.length > 1) {
      const subs = cols.map(c => {
        const arr = []; for (const s of p.segs) if (s.color === c) for (let k = s.from; k < s.to; k++) arr.push(p.pos[k]);
        const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3)); sg.computeBoundingBox();
        const sb = sg.boundingBox;
        return addImported(sg, file.name, { batch: true, color: c, name: p.name, pos: [(sb.min.x + sb.max.x) / 2 + shift.x, (sb.min.y + sb.max.y) / 2 + shift.y, sb.min.z + shift.z] });
      }).filter(Boolean);
      const grp = subs.length > 1 ? makeGroup(subs, 'colors', p.name) : null;
      state.objects = state.objects.filter(x => !subs.includes(x) || !grp);
      if (grp) { state.objects.push(grp); added.push(grp); } else added.push(...subs);
      return;
    }
    const o = addImported(g, file.name, { batch: true, pos, color: p.color, name: p.name });
    if (o) added.push(o);
  });
  selection.clear(); added.forEach(o => selection.add(o.id));
  apply();
  const s = all.getSize(new V3());
  if (s.x > bedSize[0] || s.y > bedSize[1]) toast('Imported model is larger than the bed. Check its units.', 'warn');
  else toast(`Imported ${file.name}: ${added.length} part${added.length > 1 ? 's' : ''}`);
}
async function importFile(file) {
  const name = file.name.toLowerCase();
  try {
    if (name.endsWith('.json')) {
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data.objects)) throw new Error('Not a Shapeyard design');
      saveNow();
      loadDesignData({ ...data, id: uid(), name: data.name || file.name });
      saveNow();
      toast(`Opened ${file.name}`);
    } else if (name.endsWith('.3mf')) {
      await import3MF(file);
    } else if (name.endsWith('.stl')) {
      addImported(new STLLoader().parse(await file.arrayBuffer()), file.name);
    } else if (name.endsWith('.obj')) {
      const grp = new OBJLoader().parse(await file.text());
      grp.updateMatrixWorld(true);
      const geos = [];
      grp.traverse(c => {
        if (!c.isMesh) return;
        let g = c.geometry.clone().applyMatrix4(c.matrixWorld);
        if (g.index) g = g.toNonIndexed();
        const ng = new THREE.BufferGeometry(); ng.setAttribute('position', g.attributes.position); geos.push(ng);
      });
      if (!geos.length) throw new Error('No meshes in OBJ');
      const merged = mergeGeometries(geos);
      merged.rotateX(Math.PI / 2); // OBJ is usually Y-up
      addImported(merged, file.name);
    } else toast(`Unsupported file: ${file.name}`, 'error');
  } catch (err) {
    console.error(err);
    toast(`Couldn't read ${file.name}`, 'error');
  }
}

/* --- designs: saved to your account on the Shapeyard server, or in this browser if there is no server --- */
const LS_INDEX = 'shapeyard.designs', LS_PREFIX = 'shapeyard.design.', LS_LAST = 'shapeyard.last';
const lsGet = k => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { localStorage.setItem(k, v); };
function listDesigns() { try { return JSON.parse(lsGet(LS_INDEX)) || []; } catch { return []; } }
let serverMode = false;  // true when an accounts server answers at /api
let account = null;      // { user, designCount, designLimit, google, signup }
let remoteList = [];     // [{ id, name, count, thumb, updated }]
const onServer = new Set();
const lastKey = () => serverMode && account ? 'shapeyard.last.' + account.user.id : LS_LAST;
async function api(method, path, body) {
  let r;
  try {
    r = await fetch('api/' + path, {
      method, credentials: 'same-origin', cache: 'no-store',
      headers: { 'X-Shapeyard': '1', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch { const e = new Error("Can't reach the server"); e.status = 0; throw e; }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(data.error || `Server error (${r.status})`); e.status = r.status; e.data = data; throw e; }
  return data;
}
const setSaveState = (text, warn = false) => { const el = $('#saveState'); if (warn) el.innerHTML = `<span style="color:var(--warn)">${esc(text)}</span>`; else el.textContent = text; };
const atLimit = () => serverMode && account?.designLimit != null && account.designCount >= account.designLimit;
const quotaText = () => !account ? '' : account.designLimit == null ? `${account.designCount} designs · unlimited` : `${account.designCount} of ${account.designLimit} designs used`;

let saveTimer = null;
function scheduleSave() {
  setSaveState('Saving…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 900);
}
function captureThumb() {
  const type = state.type || 'shapes';
  let src = null;
  if (type === 'shapes') {
    const helper = transform.getHelper(), hv = helper.visible;
    helper.visible = false; renderer.render(scene, camera); src = renderer.domElement; helper.visible = hv;
  } else if (type === 'cookie') src = CK.thumbCanvas();
  else if (type === 'sculpt') src = SC.thumbCanvas();
  else { try { src = cadFrame?.contentDocument?.querySelector('canvas') || null; } catch { src = null; } }
  const c = document.createElement('canvas'), g = c.getContext('2d');
  c.width = 240; c.height = 160;
  g.fillStyle = '#1d3961'; g.fillRect(0, 0, 240, 160);
  if (src && src.width && src.height) {
    const tr = 1.5, sr = src.width / src.height;
    let sw, sh, sx, sy;
    if (sr > tr) { sh = src.height; sw = sh * tr; sx = (src.width - sw) / 2; sy = 0; } else { sw = src.width; sh = sw / tr; sx = 0; sy = (src.height - sh) / 2; }
    try { g.drawImage(src, sx, sy, sw, sh, 0, 0, 240, 160); } catch { }
  }
  // CAD and Cookie projects carry their kind on the picture, so they're easy to tell apart in Your designs
  if (type !== 'shapes') {
    const label = PROJECT_TYPES[type].label;
    g.font = 'bold 15px Fredoka, sans-serif'; const w = g.measureText(label).width + 16;
    g.fillStyle = type === 'cad' ? '#4fb8f7' : type === 'sculpt' ? '#f2a37c' : '#ffc94a'; g.beginPath(); g.roundRect(8, 8, w, 24, 7); g.fill();
    g.fillStyle = '#12223b'; g.fillText(label, 16, 25);
  }
  return c.toDataURL('image/jpeg', 0.72);
}
/** What the designs list shows as the count: objects in Shapes, parts in Cookie, solids in CAD. */
function designCount() {
  if (state.type === 'cookie') return CK.partCount();
  if (state.type === 'sculpt') return SC.partCount();
  if (state.type === 'cad') return state.cad ? 1 : 0;
  return state.objects.length;
}
function saveLocal() {
  try {
    lsSet(LS_PREFIX + state.id, JSON.stringify(serialize()));
    const idx = listDesigns().filter(d => d.id !== state.id);
    idx.unshift({ id: state.id, name: state.name, updated: Date.now(), count: designCount(), thumb: captureThumb() });
    lsSet(LS_INDEX, JSON.stringify(idx));
    lsSet(LS_LAST, state.id);
    setSaveState('Saved in browser');
  } catch (err) {
    console.warn(err);
    setSaveState('Not saved: browser storage full. Use Export → Save design file.', true);
  }
}
let saving = null, saveAgain = false, limitWarned = false;
function saveNow() {
  clearTimeout(saveTimer); saveTimer = null;
  if (!serverMode) { saveLocal(); return Promise.resolve(); }
  if (!account) return Promise.resolve();
  // an empty new design doesn't use one of your slots until you put something in it
  if (!onServer.has(state.id) && !state.objects.length && !state.cad && !CK.getDoc() && !SC.getDoc()) { setSaveState('Not saved yet'); return Promise.resolve(); }
  if (saving) { saveAgain = true; return saving; }
  const id = state.id;
  const body = { name: state.name, count: designCount(), thumb: captureThumb(), data: serialize() };
  setSaveState('Saving…');
  saving = api('PUT', 'designs/' + encodeURIComponent(id), body).then(r => {
    onServer.add(id); account.designCount = r.designCount; limitWarned = false;
    try { lsSet(lastKey(), id); } catch { }
    setSaveState('Saved to your account'); updateAccountUI();
  }).catch(e => {
    if (e.data?.code === 'limit') {
      setSaveState(`Not saved: all ${e.data.limit} designs used`, true);
      if (!limitWarned) { toast(e.message, 'warn'); limitWarned = true; }
    } else if (e.status === 401) { setSaveState('Signed out: sign in to save', true); showAuth(); }
    else setSaveState('Not saved: ' + e.message, true);
  }).finally(() => { saving = null; if (saveAgain) { saveAgain = false; saveNow(); } });
  return saving;
}
function loadDesignData(data) {
  state.id = data.id || uid();
  state.name = data.name || 'Untitled design';
  state.objects = deepClone(data.objects || []);
  state.blobs = { ...(data.blobs || {}) };
  state.settings = { ...DEFAULT_SETTINGS, ...(data.settings || {}) };
  state.cad = typeof data.cad === 'string' ? data.cad : null;
  // each project is one type: Shapes, CAD or Cookie (older designs: whatever they hold)
  state.type = ['shapes', 'cad', 'cookie', 'sculpt'].includes(data.type) ? data.type : (data.objects?.length ? 'shapes' : state.cad ? 'cad' : data.cookie ? 'cookie' : data.sculpt ? 'sculpt' : 'shapes');
  CK.setDoc(data.cookie || null);
  SC.setDoc(data.sculpt || null);
  cadDesignChanged();
  blobArrays.clear();
  selection.clear();
  const w = data.workplane;
  if (w?.o && w?.q) setWorkplane(new V3(...w.o), new THREE.Quaternion(...w.q)); else resetWorkplane();
  setTool('select');
  $('#projectName').value = state.name;
  applySnapSettings();
  buildBed();
  resetHistory();
  sync();
  // open it in its own workspace (at start-up this waits until the workspace code is ready)
  if (wsReady) setWorkspace(state.type);
}
async function fetchDesign(id) {
  if (!serverMode) { const raw = lsGet(LS_PREFIX + id); return raw ? JSON.parse(raw) : null; }
  const d = await api('GET', 'designs/' + encodeURIComponent(id));
  return { ...d.data, id: d.id, name: d.name };
}
async function openDesign(id) {
  let d;
  try { d = await fetchDesign(id); } catch (e) { return toast(e.message, 'error'); }
  if (!d) return toast('Design not found', 'error');
  if (id !== state.id) { await pullCad(); await saveNow(); } // the latest CAD changes go in before switching
  loadDesignData(d);
  if (serverMode) onServer.add(id);
  try { lsSet(lastKey(), id); } catch { }
  setSaveState(serverMode ? 'Saved to your account' : 'Saved in browser');
  closeModal();
  setTimeout(() => fitView(), 50);
}
const PROJECT_TYPES = {
  shapes: { label: 'Shapes', icon: 'cube', hint: 'Build with blocks: boxes, cylinders, text, holes and groups' },
  cad: { label: 'CAD', icon: 'workplane', hint: 'Parametric CAD (SolidCraft): sketches, extrudes, fillets, a timeline' },
  cookie: { label: 'Cookie', icon: 'wand', hint: 'Cookie cutters, stamps, stencils and more from a picture or a shape' },
  sculpt: { label: 'Sculpt', icon: 'brush', hint: 'Shape digital clay with brushes: push, pull, smooth and pinch it into anything' },
};
/** A new project of one type. With no type, show the chooser in "Your designs". */
async function newDesign(type) {
  if (!PROJECT_TYPES[type]) { await openModal(); renderNewChooser(); return; }
  if (atLimit()) return toast(`You've used all ${account.designLimit} of your designs. Delete one in “Your designs” to start another.`, 'warn');
  await pullCad(); await saveNow();
  loadDesignData({ id: uid(), name: `Untitled ${PROJECT_TYPES[type].label.toLowerCase()} design`, type, objects: [], settings: { ...state.settings } });
  closeModal();
  if (type === 'shapes') setView('iso');
}
function renderNewChooser() {
  $('#designsGrid').innerHTML = `<div class="dcard banner"><strong>What do you want to make?</strong>
      <span class="muted small">Each project is one kind: pick what this one is for.</span>
      <div class="row"><button class="btn" data-act="back">← Back to your designs</button></div></div>` +
    Object.entries(PROJECT_TYPES).map(([k, t]) => `<div class="dcard new typecard" data-act="new-${k}">${icon(t.icon)}<strong>${t.label}</strong><span class="muted small">${t.hint}</span></div>`).join('');
}
async function refreshRemoteList() {
  const r = await api('GET', 'designs');
  remoteList = r.designs; onServer.clear(); remoteList.forEach(d => onServer.add(d.id));
  if (account) { account.designCount = remoteList.length; account.designLimit = r.designLimit; updateAccountUI(); }
}
function renderDesigns() {
  const list = serverMode ? remoteList : listDesigns();
  const local = serverMode ? listDesigns() : [];
  $('#designsNote').innerHTML = serverMode
    ? `Saved to your account automatically · <b>${quotaText()}</b>. Use “Save design file” to keep a copy elsewhere.`
    : 'Designs are saved in this browser automatically. Use “Save design file” to keep a copy elsewhere.';
  const grid = $('#designsGrid');
  grid.innerHTML = (local.length ? `<div class="dcard banner"><strong>${local.length} design${local.length > 1 ? 's' : ''} saved in this browser</strong>
      <span class="muted small">From before you signed in. Move them into your account so they're on every device.</span>
      <div class="row"><button class="btn accent" data-act="migrate">Move to my account</button></div></div>` : '') +
    `<div class="dcard new ${atLimit() ? 'full' : ''}" data-act="new">${icon('plus')}<strong>New design</strong>${atLimit() ? '<span class="muted small">Limit reached: delete one first</span>' : ''}</div>` + list.map(d => `
    <div class="dcard ${d.id === state.id ? 'current' : ''}" data-id="${esc(d.id)}">
      <div class="thumb" data-act="open" style="background-image:url('${d.thumb || ''}')"></div>
      <div class="meta"><strong title="${esc(d.name)}">${esc(d.name)}</strong>
        <span class="muted small">${d.count} object${d.count === 1 ? '' : 's'} · ${new Date(d.updated).toLocaleString()}</span></div>
      <div class="row"><button class="btn" data-act="open">Open</button><button class="btn" data-act="dup">Duplicate</button><button class="btn danger" data-act="del">Delete</button></div>
    </div>`).join('');
}
async function migrateLocal() {
  let moved = 0;
  for (const d of listDesigns()) {
    if (atLimit()) { toast(`Moved ${moved}. Your account is full; the rest stay in this browser.`, 'warn'); break; }
    const raw = lsGet(LS_PREFIX + d.id); if (!raw) continue;
    const data = JSON.parse(raw);
    const id = onServer.has(d.id) ? uid() : d.id;
    try {
      const r = await api('PUT', 'designs/' + encodeURIComponent(id), { name: d.name, count: d.count, thumb: d.thumb, data: { ...data, id } });
      account.designCount = r.designCount; onServer.add(id); moved++;
      try { localStorage.removeItem(LS_PREFIX + d.id); lsSet(LS_INDEX, JSON.stringify(listDesigns().filter(x => x.id !== d.id))); } catch { }
    } catch (e) { toast(e.message, 'warn'); break; }
  }
  if (moved && listDesigns().length === 0) toast(`Moved ${moved} design${moved > 1 ? 's' : ''} into your account`);
  await refreshRemoteList().catch(() => { });
  renderDesigns();
}
$('#designsGrid').addEventListener('click', async e => {
  const act = e.target.closest('[data-act]')?.dataset.act; if (!act) return;
  if (act === 'new') return renderNewChooser();
  if (act === 'back') return renderDesigns();
  if (act.startsWith('new-')) return newDesign(act.slice(4));
  if (act === 'migrate') return migrateLocal();
  const id = e.target.closest('[data-id]')?.dataset.id; if (!id) return;
  if (act === 'open') openDesign(id);
  else if (act === 'dup') {
    if (atLimit()) return toast(`You've used all ${account.designLimit} of your designs. Delete one first.`, 'warn');
    await saveNow();
    if (serverMode) {
      const src = remoteList.find(x => x.id === id);
      try { await api('POST', `designs/${encodeURIComponent(id)}/copy`, { newId: uid(), name: (src?.name || 'Design') + ' copy' }); await refreshRemoteList(); }
      catch (err) { return toast(err.message, 'warn'); }
    } else {
      const raw = lsGet(LS_PREFIX + id); if (!raw) return;
      const d = JSON.parse(raw);
      loadDesignData({ ...d, id: uid(), name: d.name + ' copy' });
      saveNow();
    }
    renderDesigns();
  } else if (act === 'del') {
    const d = (serverMode ? remoteList : listDesigns()).find(x => x.id === id);
    if (!confirm(`Delete “${d?.name}”${serverMode ? ' from your account' : ' from this browser'}? This can't be undone.`)) return;
    if (serverMode) {
      try { await api('DELETE', 'designs/' + encodeURIComponent(id)); onServer.delete(id); await refreshRemoteList(); }
      catch (err) { return toast(err.message, 'error'); }
    } else {
      try { localStorage.removeItem(LS_PREFIX + id); lsSet(LS_INDEX, JSON.stringify(listDesigns().filter(x => x.id !== id))); } catch { }
    }
    if (id === state.id) loadDesignData({ id: uid(), name: 'Untitled design', objects: [], settings: state.settings });
    renderDesigns();
  }
});
async function openModal() {
  await pullCad(); await saveNow();
  if (serverMode) { try { await refreshRemoteList(); } catch (e) { toast(e.message, 'error'); } }
  renderDesigns(); $('#modal').classList.remove('hidden');
}
function closeModal() { $('#modal').classList.add('hidden'); }
$('#modal').addEventListener('pointerdown', e => { if (e.target.id === 'modal') closeModal(); });

/* --- sign-in screen, account menu, admin panel --- */
let authTab = 'login', authResolve = null;
function updateAccountUI() {
  const on = serverMode && !!account;
  $('#acctWrap').hidden = !on;
  if (!on) return;
  const u = account.user;
  $('#acctInitial').textContent = (u.name || u.email).trim()[0]?.toUpperCase() || '?';
  $('#acctName').textContent = u.name || u.email;
  $('#acctEmail').textContent = u.email + (u.admin ? ' · admin' : '');
  $('#acctQuota').textContent = quotaText();
  $('#acctQuota').classList.toggle('full', atLimit());
  $('#adminBtn').hidden = !u.admin;
}
function setAuthTab(tab) {
  authTab = tab;
  $$('[data-auth-tab]').forEach(b => b.classList.toggle('on', b.dataset.authTab === tab));
  $('#authScreen').classList.toggle('register', tab === 'register');
  $('#authSubmit').textContent = tab === 'register' ? 'Create account' : 'Sign in';
  $('#authForm [name=password]').autocomplete = tab === 'register' ? 'new-password' : 'current-password';
  $('#authError').hidden = true;
}
$$('[data-auth-tab]').forEach(b => b.addEventListener('click', () => setAuthTab(b.dataset.authTab)));
function authError(msg) { const el = $('#authError'); el.textContent = msg; el.hidden = !msg; }
function signedIn(me) {
  account = me;
  $('#authScreen').classList.add('hidden');
  updateAccountUI();
  if (authResolve) { const r = authResolve; authResolve = null; r(); }
}
$('#authForm').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, btn = $('#authSubmit');
  const body = { email: f.email.value.trim(), password: f.password.value };
  if (authTab === 'register') body.name = f.name.value.trim();
  if (!body.email || !body.password) return authError('Enter your email and password');
  if (authTab === 'register' && body.password.length < 8) return authError('Use a password of at least 8 characters');
  btn.disabled = true; authError('');
  try { signedIn(await api('POST', authTab === 'register' ? 'auth/register' : 'auth/login', body)); f.password.value = ''; }
  catch (err) { authError(err.message); }
  finally { btn.disabled = false; }
});
let googleReady = false;
function setupGoogle(clientId) {
  $('#googleWrap').hidden = !clientId;
  if (!clientId || googleReady) return;
  googleReady = true;
  const s = document.createElement('script');
  s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
  s.onload = () => {
    window.google.accounts.id.initialize({
      client_id: clientId,
      callback: async r => { try { signedIn(await api('POST', 'auth/google', { credential: r.credential })); } catch (err) { authError(err.message); } },
    });
    window.google.accounts.id.renderButton($('#googleBtn'), { theme: 'filled_black', size: 'large', shape: 'pill', text: 'continue_with', width: 280 });
  };
  s.onerror = () => { $('#googleWrap').hidden = true; };
  document.head.append(s);
}
/** Show the sign-in screen; resolves once signed in. */
function showAuth(info = {}) {
  $('#authScreen').classList.remove('hidden');
  $('#authRetry').hidden = true; $('#authForm').hidden = false;
  $$('.auth-tabs').forEach(t => { t.hidden = info.signup === false; });
  if (info.signup === false) setAuthTab('login');
  setupGoogle(info.google);
  setTimeout(() => $('#authForm [name=email]').focus(), 50);
  return new Promise(r => { authResolve = r; });
}
$('#authLimit').textContent = 20;
async function initAccount() {
  for (;;) {
    try { const me = await api('GET', 'me'); serverMode = true; signedIn(me); return; }
    catch (e) {
      if (e.status === 401) {
        serverMode = true;
        if (e.data?.limit) $('#authLimit').textContent = e.data.limit;
        await showAuth(e.data || {}); return;
      }
      if (e.status === 404 || e.status === 405) { serverMode = false; return; } // static hosting: keep designs in the browser
      // server there but not answering: block with a retry rather than silently saving somewhere else
      $('#authScreen').classList.remove('hidden'); $('#authForm').hidden = true; $('#googleWrap').hidden = true;
      $$('.auth-tabs').forEach(t => { t.hidden = true; });
      $('#authRetry').hidden = false;
      await new Promise(r => { $('#authRetryBtn').onclick = r; });
    }
  }
}
async function signOut() {
  await saveNow();
  try { await api('POST', 'auth/logout'); } catch { }
  location.reload();
}
function changePassword() {
  const u = account?.user; if (!u) return;
  openDialog({
    title: u.hasPassword ? 'Change password' : 'Set a password',
    ok: 'Save',
    body: `${u.hasPassword ? '<label class="dlg-f"><span>Current password</span><input name="current" type="password" autocomplete="current-password"></label>' : '<p class="muted small">You sign in with Google. Set a password to also sign in with your email.</p>'}
      <label class="dlg-f"><span>New password</span><input name="next" type="password" autocomplete="new-password" minlength="8"></label>
      <p class="muted small">At least 8 characters. Other devices will be signed out.</p>`,
    onOk: v => {
      if ((v.next || '').length < 8) { toast('Use a password of at least 8 characters', 'warn'); return false; }
      api('POST', 'auth/password', { current: v.current || '', next: v.next })
        .then(() => { account.user.hasPassword = true; toast('Password changed'); })
        .catch(err => toast(err.message, 'error'));
    },
  });
}
async function openAdmin() {
  try {
    const r = await api('GET', 'admin/users');
    $('#adminNote').textContent = `${r.users.length} account${r.users.length === 1 ? '' : 's'}. Normal accounts get ${r.defaultLimit} designs unless you set a different limit; admins are unlimited.`;
    $('#adminRows').innerHTML = r.users.map(u => `<tr data-uid="${esc(u.id)}">
      <td><strong>${esc(u.name || '')}</strong><br><span class="muted small">${esc(u.email)}${u.google ? ' · Google' : ''}</span></td>
      <td>${u.designs}</td>
      <td><input type="number" min="0" step="1" class="adm-limit" value="${u.admin ? '' : u.customLimit ?? ''}" placeholder="${u.admin ? '∞' : r.defaultLimit}" ${u.admin ? 'disabled title="Admins are unlimited"' : ''}></td>
      <td><input type="checkbox" class="adm-admin" ${u.admin ? 'checked' : ''} ${u.id === account.user.id ? 'disabled title="You can\'t remove your own admin"' : ''}></td>
      <td class="adm-actions"><button class="btn" data-adm="pw">Reset password</button>${u.id === account.user.id ? '' : '<button class="btn danger" data-adm="del">Delete</button>'}</td></tr>`).join('');
    $('#adminModal').classList.remove('hidden');
  } catch (e) { toast(e.message, 'error'); }
}
$('#adminRows').addEventListener('change', async e => {
  const tr = e.target.closest('tr'); if (!tr) return;
  const id = tr.dataset.uid;
  const body = e.target.classList.contains('adm-admin') ? { admin: e.target.checked } : e.target.classList.contains('adm-limit') ? { limit: e.target.value === '' ? null : +e.target.value } : null;
  if (!body) return;
  try { await api('PATCH', 'admin/users/' + encodeURIComponent(id), body); toast('Saved'); openAdmin(); }
  catch (err) { toast(err.message, 'error'); openAdmin(); }
});
$('#adminRows').addEventListener('click', async e => {
  const b = e.target.closest('[data-adm]'); if (!b) return;
  const tr = b.closest('tr'), id = tr.dataset.uid, email = tr.querySelector('.muted').textContent.split(' · ')[0];
  if (b.dataset.adm === 'del') {
    if (!confirm(`Delete ${email} and all of their designs? This can't be undone.`)) return;
    try { await api('DELETE', 'admin/users/' + encodeURIComponent(id)); toast('Account deleted'); openAdmin(); } catch (err) { toast(err.message, 'error'); }
  } else {
    openDialog({
      title: 'Reset password', ok: 'Set password',
      body: `<p class="muted small">New password for <b>${esc(email)}</b>. They'll be signed out everywhere; tell them the new password.</p>
        <label class="dlg-f"><span>New password</span><input name="pw" type="text" autocomplete="off" minlength="8"></label>`,
      onOk: v => {
        if ((v.pw || '').length < 8) { toast('Use at least 8 characters', 'warn'); return false; }
        api('PATCH', 'admin/users/' + encodeURIComponent(id), { password: v.pw }).then(() => toast('Password reset')).catch(err => toast(err.message, 'error'));
      },
    });
  }
});
$('#adminModal').addEventListener('pointerdown', e => { if (e.target.id === 'adminModal') $('#adminModal').classList.add('hidden'); });

/* =====================================================================
   UI: toolbar, palette, inspector, outline, status
   ===================================================================== */
/* =====================================================================
   Image to print: pick a picture, it becomes a few flat colours traced into outlines, and a keychain
   is built from them (base that follows the outline, each colour raised as its own part, ring hole).
   The picture is processed here in the browser and never uploaded. Logic lives in keychain.js.
   ===================================================================== */
/* --- parametric parts (param.js): sizes in the inspector, steps in the editor --- */
function paramResult(o) {
  const k = JSON.stringify(o.params?.recipe);
  if (!paramResults.has(k)) getGeometry(o);
  return paramResults.get(k) || { values: {}, paramErrors: {}, stepErrors: {} };
}
function paramInspectorHTML(o) {
  const rec = o.params?.recipe || { params: [], steps: [] }, r = paramResult(o);
  const rows = rec.params.map((p, i) => {
    const err = r.paramErrors[p.name], val = r.values[p.name];
    return `<label class="psize ${err ? 'bad' : ''}" title="${esc(err || '')}"><span>${esc(p.name)}</span><input type="text" data-psize="${i}" value="${esc(p.expr)}" spellcheck="false">
      <em>${err ? '!' : (String(p.expr).trim() === String(fmt(val)) ? '' : '= ' + fmt(val))}</em></label>`;
  }).join('');
  const nErr = Object.keys(r.stepErrors).length;
  return `<h4>Sizes <span class="muted small">type a number or a formula</span></h4>
    <div class="psizes">${rows || '<p class="muted small">No sizes yet.</p>'}</div>
    ${nErr ? `<p class="perr small">${nErr} step${nErr > 1 ? 's have' : ' has'} a problem. Open the steps to see.</p>` : ''}
    <div class="actions" style="margin-top:6px"><button class="btn accent" data-cmd="editParam">Edit sizes and steps…</button></div>`;
}
function bindParamInspector(el, cur) {
  $$('[data-psize]', el).forEach(inp => {
    inp.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') inp.blur(); });
    inp.addEventListener('change', () => {
      const x = cur(); if (!x || x.locked) return;
      const rec = deepClone(x.params.recipe);
      rec.params[+inp.dataset.psize].expr = inp.value.trim();
      x.params = { ...x.params, recipe: rec };
      applyNatural(x); inspectorKey = ''; apply();
    });
  });
}

function openParamEditor(target) {
  if (target && target.type !== 'param') target = null;
  const isNew = !target;
  let obj = target, before = target ? deepClone(target) : null;
  let rec = target ? deepClone(target.params.recipe) : PM.TEMPLATES.openBox.make();
  if (isNew) {
    obj = newObjectData('param');
    obj.params = { recipe: rec };
    obj.name = 'Parametric part';
    applyNatural(obj);
    const [x, y] = freeSpot(obj, 0, 0) || [0, 0];
    obj.pos = [x, y, 0];
    state.objects.push(obj);
    setSelection([obj.id]);
  }
  let timer = 0;
  const live = (now = false) => {
    clearTimeout(timer);
    const go = () => {
      const x = getObj(obj.id); if (!x) return;
      x.params = { ...x.params, recipe: deepClone(rec) };
      applyNatural(x); sync({ inspector: false }); showErrors();
    };
    if (now) go(); else timer = setTimeout(go, 350);
  };
  let box;
  const kindOpts = sel => Object.entries(PM.KINDS).map(([k, d]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${d.label}</option>`).join('');
  const opOpts = sel => PM.OPS.map(([k, l]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${l}</option>`).join('');
  const render = () => {
    const sizes = rec.params.map((p, i) => `<div class="prow"><input class="pname" data-pn="${i}" value="${esc(p.name)}" spellcheck="false" title="Name">
      <span>=</span><input class="pexpr" data-pe="${i}" value="${esc(p.expr)}" spellcheck="false" title="Number or formula"><em data-pv="${i}"></em>
      <button type="button" class="hib" data-pdel="${i}" title="Remove size">✕</button></div>`).join('');
    const steps = rec.steps.map((s, i) => {
      const kind = PM.KINDS[s.kind];
      const fields = kind.fields.map(([k, label, def, wide]) => `<label class="pf ${wide ? 'wide' : ''}"><span>${label}</span><input data-sf="${i}" data-k="${k}" value="${esc(s.f[k] ?? def)}" spellcheck="false"></label>`).join('');
      return `<details class="pstep ${s.op}" ${s._open ? 'open' : ''} data-si="${i}"><summary>
        <input type="checkbox" data-son="${i}" ${s.on !== false ? 'checked' : ''} title="Use this step">
        <b>${i + 1}.</b> <input class="sname" data-sn="${i}" value="${esc(s.name)}" spellcheck="false">
        <select data-sop="${i}">${opOpts(s.op)}</select>
        <span class="sbtns"><button type="button" class="hib" data-sup="${i}" title="Move up">↑</button><button type="button" class="hib" data-sdown="${i}" title="Move down">↓</button><button type="button" class="hib" data-sdel="${i}" title="Remove step">✕</button></span></summary>
        <p class="perr small" data-serr="${s.id}" hidden></p>
        <label class="pf wide"><span>Shape</span><select data-skind="${i}">${kindOpts(s.kind)}</select></label>
        <div class="pfields">${fields}</div></details>`;
    }).join('');
    box.innerHTML = `${isNew ? `<label class="pf wide"><span>Start from</span><select data-tpl><option value="">(keep what's here)</option>${Object.entries(PM.TEMPLATES).map(([k, t]) => `<option value="${k}">${t.label}</option>`).join('')}</select></label>` : ''}
      <h4 class="ph">Sizes <span class="muted small">use them in any step: L/2, wall*2, max(a, b)</span></h4>
      <div class="psizes-edit">${sizes}</div>
      <button type="button" class="btn small" data-padd>+ Add size</button>
      <h4 class="ph">Steps <span class="muted small">in order; x, y is the middle, z the bottom</span></h4>
      <div class="psteps">${steps}</div>
      <div class="actions" style="margin-top:4px">${PM.OPS.map(([op, l]) => `<button type="button" class="btn small" data-sadd="${op}">+ ${l}</button>`).join('')}</div>`;
    bind(); showErrors();
  };
  const showErrors = () => {
    const r = PM.buildRecipe === undefined ? null : paramResults.get(JSON.stringify(getObj(obj.id)?.params?.recipe));
    if (!r || !box) return;
    rec.params.forEach((p, i) => {
      const em = box.querySelector(`[data-pv="${i}"]`); if (!em) return;
      const err = r.paramErrors[p.name];
      em.textContent = err ? err : (p.name in r.values ? '= ' + fmt(r.values[p.name]) : '');
      em.className = err ? 'perr' : 'muted';
    });
    $$('[data-serr]', box).forEach(pe => { const m = r.stepErrors[pe.dataset.serr]; pe.hidden = !m; pe.textContent = m || ''; pe.closest('details').classList.toggle('bad', !!m); });
  };
  const bind = () => {
    const on = (sel, ev, fn) => $$(sel, box).forEach(e => e.addEventListener(ev, () => fn(e)));
    $$('input', box).forEach(i => i.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') e.preventDefault(); }));
    on('[data-tpl]', 'change', e => { if (!e.value) return; rec = PM.TEMPLATES[e.value].make(); render(); live(true); });
    on('[data-pn]', 'change', e => {
      const i = +e.dataset.pn, old = rec.params[i].name, nu = e.value.trim();
      rec.params[i].name = nu;
      // rename it in every formula that used the old name
      if (old && nu && /^[A-Za-z_]\w*$/.test(nu)) {
        const re = new RegExp(`\\b${old}\\b(?!\\s*\\()`, 'g');
        rec.params.forEach(p => { p.expr = String(p.expr).replace(re, nu); });
        rec.steps.forEach(s => { for (const k in s.f) s.f[k] = String(s.f[k]).replace(re, nu); });
        render();
      }
      live();
    });
    on('[data-pe]', 'input', e => { rec.params[+e.dataset.pe].expr = e.value; live(); });
    on('[data-pdel]', 'click', e => { rec.params.splice(+e.dataset.pdel, 1); render(); live(); });
    on('[data-padd]', 'click', () => {
      let n = 1; while (rec.params.some(p => p.name === 'size' + n)) n++;
      rec.params.push({ name: 'size' + n, expr: '10' }); render();
      box.querySelector(`[data-pn="${rec.params.length - 1}"]`)?.select();
    });
    on('details.pstep', 'toggle', e => { rec.steps[+e.dataset.si]._open = e.open; });
    on('[data-son]', 'change', e => { rec.steps[+e.dataset.son].on = e.checked; live(); });
    on('[data-sn]', 'input', e => { rec.steps[+e.dataset.sn].name = e.value; });
    $$('summary input, summary select, summary button', box).forEach(x => x.addEventListener('click', ev => ev.stopPropagation()));
    on('[data-sop]', 'change', e => { rec.steps[+e.dataset.sop].op = e.value; render(); live(); });
    on('[data-skind]', 'change', e => {
      const s = rec.steps[+e.dataset.skind], fresh = PM.newStep(e.value, s.op);
      for (const k in fresh.f) if (k in s.f) fresh.f[k] = s.f[k]; // keep placement, copies, ...
      Object.assign(s, { kind: e.value, f: fresh.f, name: s.name === PM.KINDS[s.kind].label ? fresh.name : s.name });
      render(); live();
    });
    on('[data-sf]', 'input', e => { rec.steps[+e.dataset.sf].f[e.dataset.k] = e.value; live(); });
    on('[data-sup]', 'click', e => { const i = +e.dataset.sup; if (i > 0) { [rec.steps[i - 1], rec.steps[i]] = [rec.steps[i], rec.steps[i - 1]]; render(); live(); } });
    on('[data-sdown]', 'click', e => { const i = +e.dataset.sdown; if (i < rec.steps.length - 1) { [rec.steps[i + 1], rec.steps[i]] = [rec.steps[i], rec.steps[i + 1]]; render(); live(); } });
    on('[data-sdel]', 'click', e => { rec.steps.splice(+e.dataset.sdel, 1); render(); live(); });
    on('[data-sadd]', 'click', e => {
      const s = PM.newStep(e.dataset.sadd === 'add' ? 'box' : 'cylinder', e.dataset.sadd);
      s._open = true; rec.steps.push(s); render(); live();
    });
  };
  const restore = () => {
    clearTimeout(timer);
    if (isNew) { state.objects = state.objects.filter(x => x.id !== obj.id); selection.delete(obj.id); }
    else { const x = getObj(obj.id); if (x) Object.assign(x, before); }
    inspectorKey = ''; sync();
  };
  openDialog({
    title: isNew ? 'New parametric part' : 'Parametric part: ' + esc(obj.name),
    ok: isNew ? 'Add part' : 'Done',
    body: '<div class="pedit"></div>',
    onOpen: form => {
      form.classList.add('wide'); $('#dialog').classList.add('docked');
      box = $('.pedit', form);
      $('[data-dlg=cancel]', form).onclick = () => { restore(); $('#dialog').classList.add('hidden'); };
      render(); live(true);
    },
    onOk: () => {
      clearTimeout(timer);
      rec.steps.forEach(s => { delete s._open; });
      const x = getObj(obj.id); if (!x) return;
      x.params = { ...x.params, recipe: deepClone(rec) };
      applyNatural(x);
      const r = paramResult(x);
      if (!r.geometry) { toast('The part is empty: add a shape step', 'error'); return false; }
      inspectorKey = ''; apply();
      if (isNew) toast('Parametric part added. Change its sizes on the right');
    },
  });
}

function openKeychainTool() {
  closeMenus();
  const d = $('#dialog');
  const num = (name, label, value, attrs = '') => `<label class="dlg-f"><span>${label}</span><input type="number" step="any" name="${name}" value="${value}" ${attrs}></label>`;
  const rng = (name, label, min, max, step, value) => `<label class="dlg-f kc-range"><span>${label} <b data-out="${name}">${value}</b></span><input type="range" name="${name}" min="${min}" max="${max}" step="${step}" value="${value}"></label>`;
  const chk = (name, label, on = true) => `<label class="kc-check"><input type="checkbox" name="${name}" ${on ? 'checked' : ''}> ${label}</label>`;
  d.innerHTML = `<form class="modal-card dialog-card kc-card" novalidate>
    <header><h2>Image to print</h2><button type="button" class="tb icon" data-kc="close" title="Close">${icon('x')}</button></header>
    <div class="kc-body">
      <div class="kc-left">
        <label class="kc-drop"><input type="file" accept="image/*" hidden>
          <span class="kc-hint">${icon('upload')}<b>Choose a picture</b><small>or drop one here. Drawings, logos and cartoons work best; photos get simplified into a few colours.</small></span>
          <canvas hidden></canvas></label>
        <div class="kc-pal" title="Click a colour to leave it flat (not raised)"></div>
        <p class="muted small kc-info">Your picture stays on this device. It isn’t uploaded anywhere.</p>
      </div>
      <div class="kc-right">
        <h4>Picture</h4>
        ${rng('colors', 'Colours', 1, 8, 1, 4)}
        ${chk('removeBg', 'Remove the background')}
        ${rng('tolerance', 'Background match', 5, 150, 1, 40)}
        ${rng('specks', 'Clean up specks', 0, 400, 5, 30)}
        ${rng('simplify', 'Simplify outlines', 0, 4, 0.25, 1)}
        ${chk('smoothEdges', 'Tidy jagged edges')} ${chk('smooth', 'Round off corners')}
        <div class="dlg-row">${num('minLine', 'Thinnest line (mm)', 0.8, 'min="0" step="0.1" title="Outlines thinner than this grow so the slicer can print them (0 = off). About two nozzle widths works well."')}</div>
        <h4>Print</h4>
        <div class="dlg-row">${num('width', 'Picture width (mm)', 40, 'min="5" max="250"')}${num('layerH', 'Colour height (mm)', 0.6, 'min="0.1"')}</div>
        <label class="dlg-f"><span>Base</span><select name="base"><option value="outline">Follows the outline</option><option value="circle">Circle</option><option value="rounded">Rounded rectangle</option><option value="none">No base</option></select></label>
        <div class="dlg-row">${num('border', 'Border (mm)', 2, 'min="0"')}${num('baseT', 'Base thickness (mm)', 2.4, 'min="0.4"')}</div>
        <label class="dlg-f"><span>Base colour</span><input type="color" name="baseColor" value="#f4f4f4"></label>
        ${chk('stroke', 'Add a stroke (an outline around the picture)', false)}
        <div class="kc-more" data-for="stroke" hidden><div class="dlg-row">${num('strokeW', 'Stroke width (mm)', 1.5, 'min="0.4" step="0.1"')}<label class="dlg-f"><span>Stroke colour</span><input type="color" name="strokeColor" value="#ffffff"></label></div></div>
        ${chk('addRing', 'Add a keyring hole', false)}
        <div class="kc-more" data-for="addRing" hidden><div class="dlg-row"><label class="dlg-f"><span>Where</span><select name="ring"><option value="top">Top</option><option value="left">Left</option><option value="right">Right</option></select></label>${num('holeD', 'Hole size (mm)', 4, 'min="1.5"')}</div></div>
        ${chk('magnet', 'Add a magnet pocket', false)}
        <div class="kc-more" data-for="magnet" hidden>
          <div class="dlg-row">${num('magnetD', 'Magnet width (mm)', 10, 'min="1" step="0.1" title="The magnet’s diameter"')}${num('magnetT', 'Magnet thickness (mm)', 2, 'min="0.5" step="0.1"')}</div>
          <div class="dlg-row">${num('magnetX', 'Move right (mm)', 0, 'step="0.5" title="From the middle of the picture, as you look at the picture. Negative moves it left."')}${num('magnetY', 'Move up (mm)', 0, 'step="0.5" title="From the middle of the picture. Negative moves it down."')}</div>
          <div class="dlg-row"><label class="dlg-f"><span>Pocket</span><select name="magnetHidden"><option value="0">Open at the back</option><option value="1">Hidden inside (pause to drop it in)</option></select></label>${num('magnetFit', 'Extra room (mm)', 0.2, 'min="0" step="0.05" title="Added to the width and depth so the magnet fits"')}</div>
          <p class="muted small kc-magnote"></p>
        </div>
        ${chk('faceDown', 'Print face down (picture on the bed)', false)}
        <p class="muted small kc-facenote" hidden>The colours print flat against the bed, flush with the base, for a smooth face. The model is mirrored so it reads right once you flip it over.</p>
      </div>
    </div>
    <div class="dlg-actions"><button type="button" class="btn" data-kc="close">Cancel</button><button type="submit" class="btn accent" disabled>Make it</button></div>
  </form>`;
  d.classList.remove('hidden');
  const form = $('form', d), cv = $('canvas', form), fileIn = $('input[type=file]', form), make = $('button[type=submit]', form);
  $$('[data-kc="close"]', form).forEach(b => { b.onclick = () => d.classList.add('hidden'); });
  d.onpointerdown = e => { if (e.target === d) d.classList.add('hidden'); };
  let pixels = null, analysis = null, akey = '', skip = new Set(), timer = 0;
  const opts = () => {
    const f = form.elements, n = k => parseFloat(f[k].value);
    return {
      colors: Math.round(n('colors')), removeBg: f.removeBg.checked, tolerance: n('tolerance'), specks: Math.round(n('specks')),
      smoothEdges: f.smoothEdges.checked, simplify: n('simplify'), smooth: f.smooth.checked,
      width: Math.max(5, n('width') || 40), layerH: Math.max(0.1, n('layerH') || 0.6), base: f.base.value,
      border: Math.max(0, n('border') || 0), baseT: Math.max(0.4, n('baseT') || 2.4), ring: f.addRing.checked ? (f.ring.value || 'top') : 'none',
      holeD: Math.max(1.5, n('holeD') || 4), baseColor: f.baseColor.value, skip,
      minLine: Math.max(0, n('minLine') || 0), faceDown: f.faceDown.checked,
      stroke: f.stroke.checked, strokeW: Math.max(0.4, n('strokeW') || 1.5), strokeColor: f.strokeColor.value,
      magnet: f.magnet.checked, magnetD: Math.max(1, n('magnetD') || 10), magnetT: Math.max(0.5, n('magnetT') || 2),
      magnetX: n('magnetX') || 0, magnetY: n('magnetY') || 0, magnetHidden: f.magnetHidden.value === '1', magnetFit: Math.max(0, n('magnetFit') || 0),
    };
  };
  // remember the settings for next time (this browser only)
  const SAVE_KEY = 'shapeyard.imageToPrint';
  try {
    const saved = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
    if (saved) for (const [k, v] of Object.entries(saved)) { const el = form.elements[k]; if (!el || el.type === 'file') continue; if (el.type === 'checkbox') el.checked = !!v; else el.value = v; }
  } catch { /* storage off: defaults */ }
  const remember = () => {
    try { const o = {}; for (const el of form.elements) if (el.name && el.type !== 'file') o[el.name] = el.type === 'checkbox' ? el.checked : el.value; localStorage.setItem(SAVE_KEY, JSON.stringify(o)); } catch { /* ignore */ }
  };
  const hex = c => '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');
  function redraw() {
    if (!pixels) return;
    const o = opts();
    // the slow part (colours, specks) only reruns when those settings change
    const key = JSON.stringify([o.colors, o.removeBg, o.tolerance, o.specks, o.smoothEdges, o.width, o.minLine]);
    if (key !== akey) { analysis = KC.analyze(pixels, o); akey = key; skip = new Set([...skip].filter(i => i < analysis.palette.length)); }
    const a = analysis;
    $$('[data-out]', form).forEach(b => { b.textContent = form.elements[b.dataset.out].value; });
    form.elements.tolerance.closest('label').style.opacity = o.removeBg ? 1 : .45;
    $('.kc-facenote', form).hidden = !o.faceDown;
    $$('.kc-more', form).forEach(el => { el.hidden = !form.elements[el.dataset.for].checked; });
    form.elements.faceDown.closest('label').style.opacity = o.base === 'none' ? .45 : 1;
    $('.kc-pal', form).innerHTML = a.palette.map((c, i) => `<button type="button" class="kc-sw ${skip.has(i) ? 'off' : ''}" data-i="${i}" style="background:${hex(c)}" title="${skip.has(i) ? 'Flat (not raised): click to raise it' : 'Raised: click to leave it flat'}"></button>`).join('');
    $$('.kc-sw', form).forEach(b => { b.onclick = () => { const i = +b.dataset.i; skip.has(i) ? skip.delete(i) : skip.add(i); redraw(); }; });
    if (a.empty) { make.disabled = true; $('.kc-info', form).textContent = 'Nothing left after removing the background. Lower “Background match” or untick “Remove the background”.'; cv.hidden = true; return; }
    // preview: base outline, then the colours, then the ring hole
    const out = KC.previewOutline(a, o);
    // what's actually built: the base outline (with its ring), or just the art when there's no base
    let [x0, y0, x1, y1] = a.box;
    for (const l of [...(out?.loops || []), ...(out?.stroke || [])]) for (const [x, y] of l) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    const sc = Math.min(560 / (x1 - x0), 420 / (y1 - y0), 3);
    cv.width = Math.ceil((x1 - x0) * sc) + 8; cv.height = Math.ceil((y1 - y0) * sc) + 8; cv.hidden = false;
    const g = cv.getContext('2d'), T = (x, y) => [(x - x0) * sc + 4, (y - y0) * sc + 4];
    g.clearRect(0, 0, cv.width, cv.height);
    const path = loops => { g.beginPath(); for (const l of loops) { l.forEach(([x, y], i) => { const [px, py] = T(x, y); i ? g.lineTo(px, py) : g.moveTo(px, py); }); g.closePath(); } };
    if (out?.loops.length) {
      path(out.loops); g.fillStyle = o.base === 'none' ? 'rgba(255,255,255,.25)' : o.baseColor; g.fill('evenodd');
      g.strokeStyle = 'rgba(0,0,0,.45)'; g.lineWidth = 1.5; g.stroke();
    }
    if (out?.stroke.length) { path(out.stroke); g.fillStyle = o.strokeColor; g.fill('evenodd'); }
    const img = g.createImageData(a.w, a.h);
    for (let p = 0; p < a.w * a.h; p++) {
      const l = a.labels[p]; if (l < 0 || skip.has(l)) continue;
      const c = a.palette[l]; img.data.set([c[0], c[1], c[2], 255], p * 4);
    }
    const tmp = document.createElement('canvas'); tmp.width = a.w; tmp.height = a.h; tmp.getContext('2d').putImageData(img, 0, 0);
    g.imageSmoothingEnabled = false; const [ix, iy] = T(0, 0); g.drawImage(tmp, ix, iy, a.w * sc, a.h * sc);
    // the magnet pocket, drawn as if you could see through the picture
    if (out?.magnet) {
      const [mx, my] = T(out.magnet.x, out.magnet.y);
      g.beginPath(); g.arc(mx, my, out.magnet.r * sc, 0, Math.PI * 2);
      g.fillStyle = 'rgba(80,140,255,.28)'; g.fill(); g.setLineDash([5, 4]); g.strokeStyle = '#3d8bfd'; g.lineWidth = 2; g.stroke(); g.setLineDash([]);
    }
    // overall size in mm
    const wmm = (x1 - x0) * a.mmPerPx, hmm = (y1 - y0) * a.mmPerPx;
    const raised = a.palette.length - skip.size + (o.stroke ? 1 : 0);
    $('.kc-info', form).textContent = `About ${fmt(wmm)} × ${fmt(hmm)} mm · ${raised} raised colour${raised === 1 ? '' : 's'} · ${o.base === 'none' ? 'no base' : 'base ' + fmt(o.baseT) + ' mm'}. Your picture stays on this device.`;
    // magnet: plain-words problems, or where to pause for a hidden one
    const note = $('.kc-magnote', form);
    if (o.magnet) {
      const probs = KC.magnetProblems(a, o);
      note.classList.toggle('kc-warn', probs.length > 0);
      note.textContent = probs.length ? probs.join(' ') : o.magnetHidden
        ? `Pause the print at ${fmt(KC.magnetPauseHeight(o))} mm (in your slicer, add a pause at that height) and drop the magnet in. Check which way up it goes first.`
        : 'The pocket is open at the back. Glue the magnet in after printing.';
    }
    make.disabled = false;
  }
  const later = () => { clearTimeout(timer); timer = setTimeout(() => { redraw(); remember(); }, 90); };
  $$('.kc-more', form).forEach(el => { el.hidden = !form.elements[el.dataset.for].checked; });
  form.addEventListener('input', later); form.addEventListener('change', later);
  function load(file) {
    if (!file || !/^image\//.test(file.type)) return toast('Choose a picture file (PNG, JPG, GIF, WebP or SVG)', 'warn');
    const url = URL.createObjectURL(file), im = new Image();
    im.onload = () => { pixels = KC.readImage(im); URL.revokeObjectURL(url); akey = ''; skip = new Set(); $('.kc-hint', form).hidden = true; redraw(); };
    im.onerror = () => { URL.revokeObjectURL(url); toast('Couldn’t open that picture', 'error'); };
    im.src = url;
  }
  fileIn.onchange = () => load(fileIn.files[0]);
  const drop = $('.kc-drop', form);
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); load(e.dataTransfer.files[0]); });
  form.onsubmit = e => {
    e.preventDefault();
    if (!analysis || analysis.empty) return;
    let parts; const o0 = opts();
    remember();
    try { parts = KC.buildKeychain(analysis, o0); } catch (err) { console.error(err); return toast('Couldn’t make a print from that picture', 'error'); }
    if (!parts.length) return toast('Nothing to build. Try more colours or less cleanup.', 'warn');
    const tx = snapV(orbit.target.x), ty = snapV(orbit.target.y), added = [];
    for (const pt of parts) {
      const g = pt.geometry.index ? pt.geometry.toNonIndexed() : pt.geometry;
      g.computeBoundingBox(); const b = g.boundingBox;
      const o = addImported(g, pt.name, { batch: true, name: pt.name, color: pt.color, pos: [tx + (b.min.x + b.max.x) / 2, ty + (b.min.y + b.max.y) / 2, b.min.z] });
      if (o) o.params.kc = 1; // parts made to fit together exactly: grouping them never needs the slow CSG
      if (o) added.push(o);
    }
    selection.clear(); added.forEach(o => selection.add(o.id));
    apply();
    d.classList.add('hidden');
    setTimeout(() => fitView(true), 60);
    const pause = o0.magnet && o0.magnetHidden && o0.base !== 'none' ? ` Remember to pause at ${fmt(KC.magnetPauseHeight(o0))} mm for the magnet.` : '';
    toast(`Added ${added.length} part${added.length === 1 ? '' : 's'}: each colour is its own part for multi-colour printing.${pause}`);
  };
}

const COMMANDS = {  designs: openModal, parametric: () => openParamEditor(), editParam: () => openParamEditor(selectedObjs()[0]), closeModal, undo, redo, keychain: openKeychainTool, imageToPrint: openKeychainTool,
  acctMenu: () => { const m = $('#acctMenu'), was = m.classList.contains('hidden'); closeMenus(); m.classList.toggle('hidden', !was); },
  signOut, changePassword, adminPanel: openAdmin, closeAdmin: () => $('#adminModal').classList.add('hidden'),
  copy: copySelection, paste, duplicate: () => duplicateSelection(true), delete: deleteSelection,
  group: () => groupSelection(), ungroup: ungroupSelection,
  intersect: () => groupSelection('intersect'), hull: () => groupSelection('hull'), groupColors: () => groupSelection('colors'),
  hollow: hollowSelection, split: splitSelection, pattern: patternSelection, scalePct: scaleSelection, lid: makeLid,
  engrave: () => engraveSelection('engrave'), emboss: () => engraveSelection('emboss'),
  cmdk: () => openCmdk(),
  import: () => $('#fileInput').click(),
  exportMenu: () => { const m = $('#exportMenu'), was = m.classList.contains('hidden'); closeMenus(); m.classList.toggle('hidden', !was); },
  modifyMenu: () => { const m = $('#modifyMenu'), was = m.classList.contains('hidden'); closeMenus(); m.classList.toggle('hidden', !was); },
  exportStl: () => (workspace === 'shapes' ? exportSTL(false) : exportWorkspace('stl')), exportStlSel: () => exportSTL(true), exportObj: () => (workspace === 'shapes' ? exportOBJ() : exportWorkspace('obj')), saveFile,
  export3mf: () => (workspace === 'shapes' ? export3MF(false) : exportWorkspace('3mf')), export3mfSel: () => export3MF(true),
  showAll: () => {
    const hid = state.objects.filter(o => o.hidden);
    hid.forEach(o => { delete o.hidden; });
    if (hid.length) apply();
    toast(hid.length ? `Showing ${hid.length} hidden object${hid.length > 1 ? 's' : ''}` : 'Nothing is hidden');
  },
  alignMode: () => setAlignMode(),
  mirrorMenu: () => { const m = $('#mirrorMenu'), was = m.classList.contains('hidden'); closeMenus(); m.classList.toggle('hidden', !was); },
  mirrorX: () => mirrorSelection(0), mirrorY: () => mirrorSelection(1), mirrorZ: () => mirrorSelection(2),
  drop: () => dropToBed(),
};
function closeMenus() { $$('#exportMenu, #modifyMenu, #mirrorMenu, #ctxMenu, #acctMenu').forEach(m => m.classList.add('hidden')); }
$('#arrowsBtn').addEventListener('click', () => setArrows());

/* --- place on face: set the selection onto any face (or the bed), standing on it --- */
function placeClick(e) {
  const sel = unlockedSel();
  if (!sel.length) return setTool('select');
  let point, normal;
  const hit = pickAny(e);
  if (hit && selection.has(hit.obj.id)) return toast('Click a face on another object, or the bed', 'warn');
  if (hit) { point = hit.point.clone(); normal = faceNormal(hit); }
  else {
    setRay(e); point = new V3();
    if (!raycaster.ray.intersectPlane(new THREE.Plane(new V3(0, 0, 1), 0), point)) return;
    normal = new V3(0, 0, 1);
  }
  const f = selFrame(); if (!f) return;
  const M = new THREE.Matrix4().compose(point, quatFromNormal(normal), new V3(1, 1, 1))
    .multiply(new THREE.Matrix4().compose(f.origin, f.quat, new V3(1, 1, 1)).invert());
  sel.forEach(o => {
    const p = new V3(), q = new THREE.Quaternion(), s = new V3();
    M.clone().multiply(new THREE.Matrix4().compose(new V3(...o.pos), new THREE.Quaternion().setFromEuler(eulerOf(o)), new V3(1, 1, 1))).decompose(p, q, s);
    o.pos = p.toArray().map(v => rnd(v));
    const eu = new THREE.Euler().setFromQuaternion(q, 'XYZ');
    o.rot = [eu.x, eu.y, eu.z].map(v => rnd(v * R2D, 2));
  });
  wpHover.visible = false;
  setTool('select');
  apply();
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-cmd]');
  if (b && !b.disabled) { if (!/Menu$/.test(b.dataset.cmd)) closeMenus(); COMMANDS[b.dataset.cmd]?.(); return; }
  if (!e.target.closest('.menu-wrap') && !e.target.closest('#ctxMenu')) closeMenus();
});
$('#overhangBtn').addEventListener('click', () => toggleOverhangs());

/* --- right-click menu (right-click without dragging; right-drag still orbits) --- */
let rPress = null;
canvas.addEventListener('pointerdown', e => { if (e.button === 2) rPress = { x: e.clientX, y: e.clientY }; }, true);
canvas.addEventListener('pointerup', e => {
  if (e.button !== 2 || !rPress || placing) { rPress = null; return; }
  const moved = Math.hypot(e.clientX - rPress.x, e.clientY - rPress.y);
  rPress = null;
  if (moved > 5 || tool !== 'select') return;
  const hit = pick(e);
  if (hit && !selection.has(hit.obj.id)) setSelection([hit.obj.id]);
  showContextMenu(e.clientX, e.clientY);
});
function showContextMenu(x, y) {
  const sel = selectedObjs(), n = sel.length, m = $('#ctxMenu');
  const it = (cmd, label, show = true) => show ? `<button data-ctx="${cmd}">${label}</button>` : '';
  const anyGroup = sel.some(o => o.type === 'group');
  m.innerHTML = n ? `<div class="ctx-label">${n === 1 ? esc(sel[0].name) : n + ' objects'}</div>
      ${it('duplicate', 'Duplicate')}${it('hole', sel.every(o => o.hole) ? 'Make solid' : 'Make hole')}
      ${it('group', 'Group, one colour', n > 1)}${it('groupColors', 'Group, keep colours', n > 1)}${it('ungroup', 'Ungroup', anyGroup)}${it('intersect', 'Intersect', n > 1)}${it('hull', 'Hull')}
      <hr>${it('hollow', 'Hollow…', n === 1)}${it('split', 'Split…', n === 1)}${it('pattern', 'Pattern…')}${it('scalePct', 'Scale by percent…')}${it('lid', 'Make lid…', n === 1)}${it('engrave', 'Engrave into the part below', n === 1)}${it('emboss', 'Emboss onto the part below', n === 1)}
      <hr>${it('mirrorX', 'Mirror X')}${it('mirrorY', 'Mirror Y')}${it('drop', 'Drop to bed')}${it('hide', 'Hide')}${it('lock', sel.every(o => o.locked) ? 'Unlock' : 'Lock')}
      <hr>${it('delete', 'Delete')}`
    : `${it('paste', 'Paste', !!clipboard)}${it('selectAll', 'Select all')}${it('fit', 'Fit view')}${it('cmdk', 'Search commands…')}`;
  m.classList.remove('hidden');
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
  m.style.top = Math.min(y, innerHeight - r.height - 8) + 'px';
}
$('#ctxMenu').addEventListener('click', e => {
  const c = e.target.closest('[data-ctx]')?.dataset.ctx; if (!c) return;
  closeMenus();
  const sel = selectedObjs();
  const acts = {
    duplicate: () => duplicateSelection(true), hole: () => setHole(!sel.every(o => o.hole)),
    mirrorX: () => mirrorSelection(0), mirrorY: () => mirrorSelection(1), drop: dropToBed,
    hide: () => { sel.forEach(o => { o.hidden = true; }); selection.clear(); apply(); },
    lock: () => { const v = !sel.every(o => o.locked); sel.forEach(o => { o.locked = v; }); inspectorKey = ''; apply(); },
    delete: deleteSelection, paste, selectAll, fit: () => fitView(),
  };
  (acts[c] || COMMANDS[c])?.();
});

/* --- command search (Ctrl+K) --- */
function commandList() {
  const sel = () => selection.size > 0;
  return [
    ...PALETTE.map(p => ({ name: `Add ${p.label}${p.hole ? ' hole' : ''}`, run: () => addFromPalette(p.key) })),
    { name: 'Draw box', key: 'B', run: () => setTool('drawBox') }, { name: 'Draw cylinder', key: 'C', run: () => setTool('drawCyl') },
    { name: 'Workplane on a face', key: 'W', run: () => setTool('workplane') }, { name: 'Reset workplane to bed', run: () => { resetWorkplane(); scheduleSave(); } },
    { name: 'Ruler / measure', key: 'R', run: () => setTool('measure') }, { name: 'Select tool', key: 'V', run: () => setTool('select') },
    { name: 'Group, merge into one colour', key: 'Ctrl+G', run: () => groupSelection(), when: sel }, { name: 'Ungroup', key: 'Ctrl+Shift+G', run: ungroupSelection, when: sel },
    { name: 'Group, keep colours', run: () => groupSelection('colors'), when: sel },
    { name: 'Intersect', run: () => groupSelection('intersect'), when: sel }, { name: 'Hull (convex skin)', run: () => groupSelection('hull'), when: sel },
    { name: 'Hollow / shell…', run: hollowSelection, when: sel }, { name: 'Split with a plane…', run: splitSelection, when: sel },
    { name: 'Pattern / array…', run: patternSelection, when: sel }, { name: 'Scale by percent…', run: scaleSelection, when: sel },
    { name: 'Make lid for box…', run: makeLid, when: sel },
    { name: 'Image to print…', run: openKeychainTool },
    { name: 'New parametric part…', run: () => openParamEditor() },
    { name: 'Engrave into the part it sits on', run: () => engraveSelection('engrave'), when: sel }, { name: 'Emboss onto the part it sits on', run: () => engraveSelection('emboss'), when: sel },
    { name: 'Spread evenly along X', run: () => distribute(0), when: sel }, { name: 'Spread evenly along Y', run: () => distribute(1), when: sel },
    { name: 'Toggle hole / solid', key: 'H', run: () => setHole(!selectedObjs().every(o => o.hole)), when: sel },
    { name: 'Drop to bed', key: 'D', run: dropToBed, when: sel }, { name: 'Mirror X', run: () => mirrorSelection(0), when: sel }, { name: 'Mirror Y', run: () => mirrorSelection(1), when: sel },
    { name: 'Duplicate', key: 'Ctrl+D', run: () => duplicateSelection(true), when: sel }, { name: 'Delete', key: 'Del', run: deleteSelection, when: sel },
    { name: 'Copy', key: 'Ctrl+C', run: copySelection, when: sel }, { name: 'Paste', key: 'Ctrl+V', run: paste },
    { name: 'Select all', key: 'Ctrl+A', run: selectAll }, { name: 'Undo', key: 'Ctrl+Z', run: undo }, { name: 'Redo', key: 'Ctrl+Y', run: redo },
    ...VIEW_KEYS.map((v, i) => ({ name: `View: ${v}`, key: String(i + 1), run: () => setView(v) })),
    { name: 'View: home', run: () => setView('iso') }, { name: 'Fit view', key: 'F', run: () => fitView(selection.size > 0) },
    { name: 'Toggle perspective / orthographic', key: 'O', run: () => setOrtho(!camera.isOrthographicCamera) },
    { name: 'Toggle overhang highlight', run: () => toggleOverhangs() }, { name: 'Toggle section view', run: () => setSection(!layer.on) },
    { name: 'Export 3MF (with colours)', run: () => COMMANDS.export3mf() }, { name: 'Export STL', run: () => COMMANDS.exportStl() }, { name: 'Export OBJ', run: () => COMMANDS.exportObj() },
    { name: 'Save design file', run: saveFile }, { name: 'Import 3MF / STL / OBJ / design…', run: () => $('#fileInput').click() },
    { name: 'Your designs', run: openModal }, { name: 'New design…', run: () => newDesign() }, { name: 'New Shapes design', run: () => newDesign('shapes') }, { name: 'New CAD design', run: () => newDesign('cad') }, { name: 'New Cookie design', run: () => newDesign('cookie') },
    { name: 'New Sculpt design', run: () => newDesign('sculpt') }, { name: 'Sculpt a copy of this design (turn it into clay)', run: () => sculptFromShapes() },
    { name: 'Toggle XYZ arrows', key: 'X', run: () => setArrows() },
    { name: 'Arrows: move', key: 'G', run: () => { setArrows(true); setMode('translate'); } }, { name: 'Arrows: rotate', key: 'T', run: () => { setArrows(true); setMode('rotate'); } }, { name: 'Arrows: scale', key: 'S', run: () => { setArrows(true); setMode('scale'); } },
    { name: 'Align (dots)', key: 'L', run: () => setAlignMode(), when: sel }, { name: 'Place on face', key: 'P', run: () => setTool('place'), when: sel },
    { name: 'Mirror Z', run: () => mirrorSelection(2), when: sel }, { name: 'Show all hidden', run: COMMANDS.showAll },
    { name: 'Slice preview (walls, infill, supports)', run: () => setSlice(!sliceOn) }, { name: 'Print settings…', run: openPrintSettings },
  ].map(c => ({ ...c, needsSel: !!c.when && !c.when() }));
}
let cmdkItems = [], cmdkIndex = 0;
function openCmdk() {
  closeMenus();
  $('#cmdk').classList.remove('hidden');
  const inp = $('#cmdkInput'); inp.value = ''; renderCmdk(); inp.focus();
}
function closeCmdk() { $('#cmdk').classList.add('hidden'); }
function renderCmdk() {
  const words = $('#cmdkInput').value.toLowerCase().split(/\s+/).filter(Boolean);
  cmdkItems = commandList().filter(c => words.every(w => c.name.toLowerCase().includes(w))).slice(0, 40);
  cmdkIndex = Math.min(cmdkIndex, Math.max(0, cmdkItems.length - 1));
  $('#cmdkList').innerHTML = cmdkItems.length ? cmdkItems.map((c, i) => `<div class="cmdk-item ${i === cmdkIndex ? 'on' : ''}" data-i="${i}"><span>${esc(c.name)}${c.needsSel ? ' <span class="muted">· select something first</span>' : ''}</span>${c.key ? `<kbd>${c.key}</kbd>` : ''}</div>`).join('')
    : '<div class="muted" style="padding:10px">No matching command</div>';
  $('.cmdk-item.on')?.scrollIntoView({ block: 'nearest' });
}
function runCmdk(i) { const c = cmdkItems[i]; closeCmdk(); c?.run(); }
$('#cmdkInput').addEventListener('input', () => { cmdkIndex = 0; renderCmdk(); });
$('#cmdkInput').addEventListener('keydown', e => {
  if (e.key === 'ArrowDown') { e.preventDefault(); cmdkIndex = Math.min(cmdkItems.length - 1, cmdkIndex + 1); renderCmdk(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); cmdkIndex = Math.max(0, cmdkIndex - 1); renderCmdk(); }
  else if (e.key === 'Enter') { e.preventDefault(); runCmdk(cmdkIndex); }
  else if (e.key === 'Escape') closeCmdk();
});
$('#cmdkList').addEventListener('click', e => { const it = e.target.closest('.cmdk-item'); if (it) runCmdk(+it.dataset.i); });
$('#cmdk').addEventListener('pointerdown', e => { if (e.target.id === 'cmdk') closeCmdk(); });
$$('.mode').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode)));
$$('#viewbtns [data-view], #viewcube [data-view]').forEach(b => b.addEventListener('click', e => setView(b.dataset.view, e.shiftKey)));
$('#fileInput').addEventListener('change', async e => { for (const f of e.target.files) await importFile(f); e.target.value = ''; });
$('#projectName').addEventListener('change', e => { state.name = e.target.value.trim() || 'Untitled design'; e.target.value = state.name; saveNow(); });
$('#projectName').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });
$('#snapSel').addEventListener('change', e => { state.settings.snap = +e.target.value; applySnapSettings(); scheduleSave(); updateStatus(); });
$('#rotSnapSel').addEventListener('change', e => { state.settings.rotSnap = +e.target.value; applySnapSettings(); scheduleSave(); });
$('#bedSel').addEventListener('change', e => { state.settings.bed = e.target.value; buildBed(); scheduleSave(); updateStatus(); });

function updateToolbar() {
  const n = selection.size, sel = selectedObjs();
  const dis = (cmd, v) => { const b = $(`[data-cmd="${cmd}"]`); if (b) b.disabled = v; };
  dis('undo', history.index <= 0);
  dis('redo', history.index >= history.stack.length - 1);
  dis('copy', !n); dis('duplicate', !n); dis('delete', !n || sel.every(o => o.locked));
  dis('paste', !clipboard);
  dis('group', n < 2); dis('groupColors', n < 2);
  dis('ungroup', !sel.some(o => o.type === 'group'));
  dis('alignMode', n < 1); dis('mirrorMenu', !n); dis('drop', !n);
  dis('showAll', !state.objects.some(o => o.hidden));
  const pb = $('[data-tool="place"]'); if (pb) pb.disabled = !n;
  const badge = $('#mnavSel'); if (badge) { badge.hidden = !n; badge.textContent = n; }
}

/* --- palette with rendered thumbnails --- */
function makeThumbs() {
  const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  r.setPixelRatio(1); r.setSize(112, 112);
  const sc = new THREE.Scene();
  sc.add(new THREE.HemisphereLight(0xffffff, 0x4a5568, 1.5));
  const dl = new THREE.DirectionalLight(0xffffff, 2.3); dl.position.set(1, -1.6, 2.6); sc.add(dl);
  const cam = new THREE.PerspectiveCamera(30, 1, 0.1, 1000); cam.up.set(0, 0, 1);
  const out = {};
  for (const en of PALETTE) {
    if (en.type === 'text' && !FONT) continue;
    const o = paletteObject(en);
    const g = getGeometry(o);
    const mat = new THREE.MeshStandardMaterial({ color: en.hole ? 0x8e9bb0 : o.color, roughness: 0.5, transparent: en.hole, opacity: en.hole ? 0.75 : 1 });
    const m = new THREE.Mesh(g, mat);
    sc.add(m);
    const s = g.boundingSphere, c = s.center;
    cam.position.set(c.x + s.radius * 2.2, c.y - s.radius * 2.9, c.z + s.radius * 2.1);
    cam.lookAt(c);
    r.render(sc, cam);
    out[en.key] = r.domElement.toDataURL();
    sc.remove(m); mat.dispose();
  }
  r.dispose(); r.forceContextLoss?.();
  return out;
}
function renderPalette() {
  let thumbs = {};
  // thumbnails are rendered once and kept in the browser (re-rendered when the shape list changes)
  const sig = 'v3:' + PALETTE.map(e => e.key + (e.dims || '')).join(',');
  try { const c = JSON.parse(localStorage.getItem('shapeyard.thumbs') || 'null'); if (c?.sig === sig) thumbs = c.thumbs; } catch { }
  if (!Object.keys(thumbs).length) {
    try { thumbs = makeThumbs(); try { localStorage.setItem('shapeyard.thumbs', JSON.stringify({ sig, thumbs })); } catch { } } catch (e) { console.warn('thumbnails failed', e); }
  }
  let collapsed = new Set();
  try { collapsed = new Set(JSON.parse(localStorage.getItem('shapeyard.palClosed') || '[]')); } catch { }
  const host = $('#paletteGroups'); host.innerHTML = '';
  for (const [gid, glabel] of PALETTE_GROUPS) {
    const items = PALETTE.filter(e => e.group === gid);
    if (!items.length) continue;
    const sec = document.createElement('section');
    sec.className = 'palgrp' + (collapsed.has(gid) ? ' closed' : ''); sec.dataset.group = gid;
    sec.innerHTML = `<button class="palhead" type="button"><span class="chev">▾</span>${glabel}<span class="count">${items.length}</span></button><div class="shapes"></div>`;
    $('.palhead', sec).addEventListener('click', () => {
      sec.classList.toggle('closed');
      if (sec.classList.contains('closed')) collapsed.add(gid); else collapsed.delete(gid);
      try { localStorage.setItem('shapeyard.palClosed', JSON.stringify([...collapsed])); } catch { }
    });
    const grid = $('.shapes', sec);
    for (const en of items) {
      const d = document.createElement('div');
      d.className = 'shape'; d.draggable = true; d.dataset.name = (en.label + ' ' + (en.hole ? 'hole ' : '') + glabel).toLowerCase();
      d.title = `${en.label}${en.hole && !/hole|pocket|opening|bore|sink|insert/i.test(en.label) ? ' hole' : ''}: click to add, or drag onto the bed`;
      d.innerHTML = `<img alt="" src="${thumbs[en.key] || 'favicon.svg'}"><span>${en.label}</span>`;
      d.addEventListener('click', () => {
        if (isMobile || document.body.classList.contains('touch')) { addFromPalette(en.key); if (isMobile) closeSheets(); }
        else startPlacing(en.key); // mouse: the part follows the cursor until you click
      });
      d.addEventListener('dragstart', e => { e.dataTransfer.setData('application/x-shapeyard', en.key); e.dataTransfer.effectAllowed = 'copy'; });
      grid.append(d);
    }
    host.append(sec);
  }
  $('#shapeSearch').addEventListener('input', e => {
    const q = e.target.value.trim().toLowerCase();
    $$('.palgrp', host).forEach(sec => {
      let any = false;
      $$('.shape', sec).forEach(s => { const hit = !q || s.dataset.name.includes(q); s.hidden = !hit; any ||= hit; });
      sec.hidden = !any; sec.classList.toggle('searching', !!q);
    });
  });
}viewport.addEventListener('dragover', e => {
  const types = [...e.dataTransfer.types];
  if (types.includes('application/x-shapeyard') || types.includes('Files')) { e.preventDefault(); $('#dropHint').hidden = false; }
});
viewport.addEventListener('dragleave', e => { if (!viewport.contains(e.relatedTarget)) $('#dropHint').hidden = true; });
viewport.addEventListener('drop', async e => {
  e.preventDefault(); $('#dropHint').hidden = true;
  if (e.dataTransfer.files.length) { for (const f of e.dataTransfer.files) await importFile(f); return; }
  const key = e.dataTransfer.getData('application/x-shapeyard'); if (!key) return;
  addFromPalette(key, rayToWp(e) || undefined);
});

/* --- inspector --- */
const SWATCHES = ['#e5533d', '#f39c34', '#f2c94c', '#6fcf6f', '#27ae60', '#2fb5b0', '#3d8bfd', '#5b5fe0', '#9b51e0', '#e056a0', '#f4f4f4', '#8a8f99', '#3a3d45'];
let inspectorKey = '';
function xyzRow(key, vals, step) {
  const labels = key === 'dims' ? ['W', 'D', 'H'] : ['X', 'Y', 'Z'];
  return `<div class="xyz">${vals.map((v, i) => `<label class="num"><span class="ax ax${i}">${labels[i]}</span><input type="number" data-k="${key}" data-i="${i}" step="${step}" value="${fmt(v)}"></label>`).join('')}</div>`;
}
function colorRow(current) {
  return `<div class="swatches">${SWATCHES.map(c => `<button class="swatch ${c === current ? 'on' : ''}" data-color="${c}" style="background:${c}" title="${c}"></button>`).join('')}
    <input type="color" data-k="color" value="${/^#[0-9a-f]{6}$/i.test(current) ? current : '#888888'}" title="Custom colour"></div>`;
}
const holeSeg = (isHole, color = '#e5533d') => `<div class="tiles">
  <button class="tile ${!isHole ? 'on' : ''}" data-hole="0"><span class="chip" style="background:${esc(color || '#e5533d')}"></span>Solid</button>
  <button class="tile ${isHole ? 'on' : ''}" data-hole="1"><span class="chip hatch"></span>Hole</button></div>`;
const sliderPct = (v, p) => Math.max(0, Math.min(100, (v - p.min) / (p.max - p.min) * 100));
const fmtParam = v => String(+(+v).toFixed(2));
function sliderHTML(k, p, v) {
  const pc = sliderPct(v, p);
  return `<div class="param"><span>${p.label}</span><div class="slider">
    <input type="range" data-param="${k}" min="${p.min}" max="${p.max}" step="${p.step}" value="${v}" style="--p:${pc}%" title="Drag, or double-click to type a value">
    <div class="bubble" data-bubble="${k}" style="left:calc(15px + (100% - 30px) * ${pc / 100})">${fmtParam(v)}</div></div></div>`;
}
function setSliderUI(root, k, v, spec) {
  const r = $(`input[type=range][data-param="${k}"]`, root), b = $(`[data-bubble="${k}"]`, root);
  if (!r || !b) return;
  const pc = sliderPct(v, spec);
  if (r !== document.activeElement) r.value = v;
  r.style.setProperty('--p', pc + '%');
  b.style.left = `calc(15px + (100% - 30px) * ${pc / 100})`;
  if (!b.querySelector('input')) b.textContent = fmtParam(v);
}

function renderInspector() {
  const el = $('#inspector');
  const sel = selectedObjs();
  const key = sel.map(o => o.id + o.type).join(',');
  if (key === inspectorKey && el.childElementCount) return refreshInspector();
  inspectorKey = key;

  if (!sel.length) {
    el.innerHTML = `<div class="empty"><h3>Nothing selected</h3>
      <p>Add shapes from the left. Make some of them <b>holes</b>, select everything and press <b>Group</b> to merge solids and cut the holes out.</p>
      <ul class="keys">
        <li><span>Select / box-select</span><span><kbd>Click</kbd> <kbd>Drag empty</kbd></span></li>
        <li><span>Slide on workplane / copy-drag</span><span><kbd>Drag</kbd> <kbd>Alt</kbd>+<kbd>Drag</kbd></span></li>
        <li><span>Orbit / pan / zoom</span><span><kbd>Right</kbd> <kbd>Middle</kbd> <kbd>Wheel</kbd></span></li>
        <li><span>Draw box / cylinder</span><span><kbd>B</kbd> <kbd>C</kbd></span></li>
        <li><span>Workplane · ruler · select</span><span><kbd>W</kbd> <kbd>R</kbd> <kbd>V</kbd></span></li>
        <li><span>Nudge (×10 with Shift)</span><span><kbd>←↑→↓</kbd> <kbd>PgUp</kbd>/<kbd>PgDn</kbd></span></li>
        <li><span>Resize · keep proportions · from centre</span><span><kbd>Handles</kbd> <kbd>Shift</kbd> <kbd>Alt</kbd></span></li>
        <li><span>Lock drag to one direction</span><span><kbd>Shift</kbd>+<kbd>Drag</kbd></span></li>
        <li><span>Drag without snapping to other parts</span><span><kbd>Ctrl</kbd>+<kbd>Drag</kbd></span></li>
        <li><span>Rotate: inner ring snaps, outer ring = 1°</span><span><kbd>Arc grips</kbd></span></li>
        <li><span>Align · mirror · place on face</span><span><kbd>L</kbd> <kbd>M</kbd> <kbd>P</kbd></span></li>
        <li><span>XYZ arrows · move/rotate/scale · ortho</span><span><kbd>X</kbd> <kbd>G</kbd> <kbd>T</kbd> <kbd>S</kbd> <kbd>O</kbd></span></li>
        <li><span>Front·back·left·right·top·bottom</span><span><kbd>1</kbd>–<kbd>6</kbd></span></li>
        <li><span>Search every command · right-click menu</span><span><kbd>Ctrl+K</kbd> <kbd>Right-click</kbd></span></li>
        <li><span>Group / ungroup</span><span><kbd>Ctrl+G</kbd> <kbd>Ctrl+Shift+G</kbd></span></li>
        <li><span>Toggle hole · drop to bed</span><span><kbd>H</kbd> <kbd>D</kbd></span></li>
        <li><span>Fit view · undo · redo</span><span><kbd>F</kbd> <kbd>Ctrl+Z</kbd> <kbd>Ctrl+Y</kbd></span></li>
      </ul></div>`;
    return;
  }

  if (sel.length > 1) {
    const allHole = sel.every(o => o.hole);
    el.innerHTML = `<div class="insp-head"><strong style="font-size:15px">${sel.length} objects selected</strong></div>
      ${holeSeg(allHole, sel.find(o => !o.hole)?.color)}
      ${colorRow('')}
      <h4>Align</h4>
      <div class="align-grid">
        <span class="ax ax0">X</span><button data-align="0,min">Left</button><button data-align="0,mid">Center</button><button data-align="0,max">Right</button><button data-spread="0" title="Equal gaps along X">Spread</button>
        <span class="ax ax1">Y</span><button data-align="1,min">Front</button><button data-align="1,mid">Center</button><button data-align="1,max">Back</button><button data-spread="1" title="Equal gaps along Y">Spread</button>
        <span class="ax ax2">Z</span><button data-align="2,min">Bottom</button><button data-align="2,mid">Middle</button><button data-align="2,max">Top</button><button data-spread="2" title="Equal gaps along Z">Spread</button>
      </div>
      <h4>Combine</h4>
      <div class="actions" style="margin-top:0">
        <button class="btn" data-cmd="intersect" title="Keep only where the solids overlap">Intersect</button>
        <button class="btn" data-cmd="hull" title="Wrap everything in one convex skin">Hull</button>
        <button class="btn" data-cmd="pattern">Pattern…</button>
        <button class="btn" data-cmd="scalePct">Scale %…</button>
      </div>
      <h4>Mirror</h4>
      <div class="seg three"><button data-mirror="0">X</button><button data-mirror="1">Y</button><button data-mirror="2">Z</button></div>
      <div class="actions">
        <button class="btn accent" data-cmd="group">${icon('group')} Group</button>
        <button class="btn" data-act="drop">${icon('drop')} Drop to bed</button>
        <button class="btn" data-cmd="duplicate">${icon('duplicate')} Duplicate</button>
        <button class="btn danger" data-cmd="delete">${icon('trash')} Delete</button>
      </div>`;
    bindCommon(el);
    return;
  }

  const o = sel[0];
  const def = SHAPES[o.type];
  const pv = { ...Object.fromEntries(Object.entries(def?.params || {}).map(([k, s]) => [k, s.value])), ...o.params };
  const paramHTML = (k, p) => {
    if (p.when && !p.when(pv)) return '';
    const v = o.params[k] ?? p.value, hint = p.hint ? `<p class="param-hint muted small">${p.hint}</p>` : '';
    if (p.type === 'text') return `<label class="param text"><span>${p.label}</span><input type="text" data-param="${k}" value="${esc(v ?? '')}" maxlength="80"></label>`;
    if (p.type === 'select') return `<label class="param text"><span>${p.label}</span><select data-param="${k}">${p.options.map(op => `<option value="${op.value}" ${v === op.value ? 'selected' : ''}>${esc(op.label)}</option>`).join('')}</select></label>${hint}`;
    if (p.type === 'bool') return `<label class="param bool"><input type="checkbox" data-param="${k}" ${v ? 'checked' : ''}><span>${p.label}</span></label>`;
    return sliderHTML(k, p, v) + hint;
  };
  const params = Object.entries(def?.params || {}).map(([k, p]) => paramHTML(k, p)).join('');
  const modsHTML = MOD_GROUPS.map(g => {
    const on = modActive(o, g);
    return `<details class="modgrp" data-mod="${g.id}" ${on || openMods.has(g.id) ? 'open' : ''}><summary><span>${g.label}</span>${on ? '<span class="modon">on</span>' : ''}</summary>
      ${g.keys.map(k => paramHTML(k, MOD_SPECS[k])).join('')}
      ${on ? `<button class="btn small" data-modreset="${g.id}">Reset ${g.label.toLowerCase()}</button>` : ''}</details>`;
  }).join('');
  const snapStep = state.settings.snap > 0 ? state.settings.snap : 0.1;
  el.innerHTML = `<div class="insp-head"><input type="text" data-k="name" value="${esc(o.name)}" maxlength="60">
      <button class="hib ${o.locked ? 'on' : ''}" data-act="lockObj" title="${o.locked ? 'Unlock' : 'Lock'}">${icon(o.locked ? 'lock' : 'unlock')}</button>
      <button class="hib" data-act="hideObj" title="Hide">${icon('bulb')}</button></div>
    <div class="type" style="margin:-6px 0 10px 10px">${typeLabel(o)}</div>
    <fieldset ${o.locked ? 'disabled' : ''} style="border:0;padding:0;margin:0">
    ${holeSeg(o.hole, o.color)}
    ${o.type === 'group' && ['union', 'colors'].includes(o.params?.mode || 'union') && !o.hole
      ? `<div class="seg" title="Keep colours: each part keeps its own colour. One colour: everything is merged into one solid."><button data-gmode="colors" class="${o.params?.mode === 'colors' ? 'on' : ''}">Keep colours</button><button data-gmode="union" class="${o.params?.mode === 'colors' ? '' : 'on'}">One colour</button></div>` : ''}
    ${o.params?.mode === 'colors' ? '<p class="muted small">Each part keeps its own colour. Ungroup to change one.</p>' : colorRow(o.color)}
    ${params ? `<h4>Properties</h4>${params}` : ''}
    ${o.type === 'param' ? paramInspectorHTML(o) : ''}
    <h4>Shape modifiers</h4>
    <div class="mods">${modsHTML}</div>
    <h4>Size (mm) <label><input type="checkbox" id="lockAspect" ${lockAspect ? 'checked' : ''}> Keep proportions</label></h4>
    ${xyzRow('dims', o.dims, snapStep)}
    <h4>Position (mm)</h4>
    ${xyzRow('pos', o.pos, snapStep)}
    <h4>Rotation (°)</h4>
    ${xyzRow('rot', o.rot, state.settings.rotSnap || 1)}
    <h4>Mirror</h4>
    <div class="seg three"><button data-mirror="0" class="${o.mirror?.[0] < 0 ? 'on' : ''}">X</button><button data-mirror="1" class="${o.mirror?.[1] < 0 ? 'on' : ''}">Y</button><button data-mirror="2" class="${o.mirror?.[2] < 0 ? 'on' : ''}">Z</button></div>
    <div class="actions">
      ${o.type === 'group' ? `<button class="btn accent" data-cmd="ungroup">${icon('ungroup')} Ungroup</button>` : ''}
      <button class="btn" data-act="drop">${icon('drop')} Drop to bed</button>
      <button class="btn" data-cmd="duplicate">${icon('duplicate')} Duplicate</button>
      <button class="btn danger" data-cmd="delete">${icon('trash')} Delete</button>
    </div>
    <h4>Modify</h4>
    <div class="actions" style="margin-top:0">
      ${!o.hole ? '<button class="btn" data-cmd="hollow">Hollow…</button>' : ''}
      <button class="btn" data-cmd="split">Split…</button>
      <button class="btn" data-cmd="pattern">Pattern…</button>
      <button class="btn" data-cmd="scalePct">Scale %…</button>
      ${!o.hole ? '<button class="btn" data-cmd="lid">Make lid…</button>' : ''}
    </div>
    <h4>Engrave / emboss <span class="muted small">on the part it sits on</span></h4>
    <div class="engrave-row"><label title="How deep to cut (engrave)">Depth <input type="number" id="engraveDepth" min="0.1" step="0.2" value="${fmt(state.settings.engraveDepth ?? 1)}"> mm</label>
      <button class="btn accent" data-cmd="engrave" title="Cut this shape into the part it sits on">Engrave</button><button class="btn" data-cmd="emboss" title="Fuse this shape onto the part it sits on">Emboss</button></div></fieldset>
    ${o.locked ? '<p class="muted small">This object is locked. Unlock it in the list below to edit.</p>' : ''}`;
  bindCommon(el);

  const cur = () => getObj(o.id);
  $('[data-k="name"]', el).addEventListener('change', e => { const x = cur(); if (!x) return; x.name = e.target.value.trim() || typeLabel(x); apply(); });
  $('#lockAspect', el).addEventListener('change', e => { lockAspect = e.target.checked; });
  $$('[data-gmode]', el).forEach(b => b.addEventListener('click', () => {
    const x = cur(); if (!x || x.locked) return;
    const mode = b.dataset.gmode, was = x.params?.mode || 'union';
    if (mode === was) return;
    if (x.name === GROUP_LABELS[was]) x.name = GROUP_LABELS[mode];
    x.params = mode === 'union' ? {} : { mode };
    inspectorKey = ''; apply();
  }));
  if (o.type === 'param') bindParamInspector(el, cur);
  $('#engraveDepth', el)?.addEventListener('change', e => { const v = parseFloat(e.target.value); if (v > 0) { state.settings.engraveDepth = rnd(v, 2); scheduleSave(); } });
  $$('input[data-k="dims"], input[data-k="pos"], input[data-k="rot"]', el).forEach(inp => inp.addEventListener('change', () => {
    const x = cur(); if (!x) return;
    const k = inp.dataset.k, i = +inp.dataset.i;
    let v = parseFloat(inp.value);
    if (!isFinite(v)) return refreshInspector();
    if (k === 'dims') {
      v = Math.max(0.1, v);
      if (lockAspect) { const f = v / x.dims[i]; x.dims = x.dims.map(d => rnd(Math.max(0.1, d * f), 3)); }
      else x.dims[i] = rnd(v, 3);
    } else x[k][i] = rnd(v, 3);
    apply({ inspector: false });
  }));
  $('[data-act="lockObj"]', el).addEventListener('click', () => { const x = cur(); if (!x) return; x.locked = !x.locked; inspectorKey = ''; apply(); });
  $('[data-act="hideObj"]', el).addEventListener('click', () => { const x = cur(); if (!x) return; x.hidden = true; selection.delete(x.id); apply(); toast('Hidden. Use “Show all” (bulb) to bring it back'); });
  $$('[data-param]', el).forEach(inp => {
    const k = inp.dataset.param, spec = specOf(def, k);
    const isMod = k.startsWith('m_'), discrete = spec.type === 'select' || spec.type === 'bool';
    const read = () => spec.type === 'bool' ? inp.checked : inp.value;
    const setVal = (raw, build = true) => {
      const x = cur(); if (!x) return;
      x.params[k] = spec.type === 'bool' ? !!raw : spec.type === 'text' || spec.type === 'select' ? raw : Math.min(spec.max, Math.max(spec.min, parseFloat(raw) || 0));
      if (!discrete && spec.type !== 'text') setSliderUI(el, k, x.params[k], spec);
      if (!build) return;
      if (!isMod && def && (def.natural || def.sizeFrom)) applyNatural(x);
      sync({ inspector: false });
    };
    // textures rebuild a dense mesh: slide freely, rebuild when you let go
    inp.addEventListener('input', () => setVal(read(), !spec.heavy));
    inp.addEventListener('change', () => {
      setVal(read()); commit(); updateToolbar();
      if (discrete) { inspectorKey = ''; renderInspector(); } // show / hide the settings that depend on it
    });
  });
  $$('details.modgrp', el).forEach(d => d.addEventListener('toggle', () => { if (d.open) openMods.add(d.dataset.mod); else openMods.delete(d.dataset.mod); }));
  $$('[data-modreset]', el).forEach(b => b.addEventListener('click', () => {
    const x = cur(); if (!x) return;
    MOD_GROUPS.find(g => g.id === b.dataset.modreset).keys.forEach(k => { delete x.params[k]; });
    inspectorKey = ''; apply();
  }));
  // click a slider's bubble to type an exact value
  $$('[data-bubble]', el).forEach(b => $(`input[type=range][data-param="${b.dataset.bubble}"]`, el).addEventListener('dblclick', () => {
    if (b.querySelector('input')) return;
    const k = b.dataset.bubble, spec = specOf(def, k), x = cur(); if (!x) return;
    b.innerHTML = `<input type="number" step="${spec.step}" min="${spec.min}" max="${spec.max}" value="${x.params[k] ?? spec.value}">`;
    const inp = $('input', b); inp.focus(); inp.select();
    let cancel = false;
    inp.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Enter') inp.blur(); if (ev.key === 'Escape') { cancel = true; inp.blur(); } });
    inp.addEventListener('blur', () => {
      const x2 = cur(); b.textContent = '';
      if (x2 && !cancel && isFinite(parseFloat(inp.value))) {
        x2.params[k] = Math.min(spec.max, Math.max(spec.min, parseFloat(inp.value)));
        if (!k.startsWith('m_') && def && (def.natural || def.sizeFrom)) applyNatural(x2);
        apply({ inspector: false });
      }
      if (x2) setSliderUI(el, k, x2.params[k] ?? spec.value, spec);
    }, { once: true });
  }));
}
function bindCommon(el) {
  $$('[data-hole]', el).forEach(b => b.addEventListener('click', () => setHole(b.dataset.hole === '1')));
  $$('[data-color]', el).forEach(b => b.addEventListener('click', () => setColor(b.dataset.color)));
  const ci = $('input[data-k="color"]', el);
  if (ci) { ci.addEventListener('input', () => setColor(ci.value, true)); ci.addEventListener('change', () => setColor(ci.value)); }
  $$('[data-align]', el).forEach(b => b.addEventListener('click', () => { const [a, m] = b.dataset.align.split(','); align(+a, m); }));
  $$('[data-spread]', el).forEach(b => b.addEventListener('click', () => distribute(+b.dataset.spread)));
  $$('[data-mirror]', el).forEach(b => b.addEventListener('click', () => mirrorSelection(+b.dataset.mirror)));
  $$('[data-act="drop"]', el).forEach(b => b.addEventListener('click', dropToBed));
}
function refreshInspector() {
  const el = $('#inspector');
  const sel = selectedObjs();
  if (sel.length > 1) {
    const allHole = sel.every(o => o.hole);
    $$('[data-hole]', el).forEach(b => b.classList.toggle('on', (b.dataset.hole === '1') === allHole));
    return;
  }
  if (sel.length !== 1) return;
  const o = sel[0];
  $$('input[data-k]', el).forEach(inp => {
    if (inp === document.activeElement) return;
    const k = inp.dataset.k;
    if (k === 'name') inp.value = o.name;
    else if (k === 'color') { if (/^#[0-9a-f]{6}$/i.test(o.color)) inp.value = o.color; }
    else inp.value = fmt(o[k][+inp.dataset.i]);
  });
  const def = SHAPES[o.type];
  $$('input[type=text][data-param], select[data-param]', el).forEach(inp => { if (inp !== document.activeElement) inp.value = o.params[inp.dataset.param] ?? def?.params?.[inp.dataset.param]?.value ?? ''; });
  $$('input[type=range][data-param]', el).forEach(inp => { const k = inp.dataset.param, spec = specOf(def, k); if (spec) setSliderUI(el, k, o.params[k] ?? spec.value, spec); });
  const chip = $('.tile .chip:not(.hatch)', el); if (chip) chip.style.background = o.color;
  $$('[data-hole]', el).forEach(b => b.classList.toggle('on', (b.dataset.hole === '1') === !!o.hole));
  $$('[data-color]', el).forEach(b => b.classList.toggle('on', b.dataset.color === o.color));
  $$('[data-mirror]', el).forEach(b => b.classList.toggle('on', (o.mirror?.[+b.dataset.mirror] ?? 1) < 0));
}

/* --- outline list --- */
function renderOutline() {
  const el = $('#outline');
  $('#outlineCount').textContent = state.objects.length;
  if (!state.objects.length) { el.innerHTML = '<div class="muted small" style="padding:6px">No objects yet.</div>'; return; }
  el.innerHTML = [...state.objects].reverse().map(o => `
    <div class="ol-row ${selection.has(o.id) ? 'sel' : ''} ${o.hidden ? 'dim' : ''}" data-id="${o.id}">
      <span class="dot ${o.hole ? 'hole' : ''}" style="${o.hole ? '' : `background:${esc(o.color)}`}"></span>
      <span class="ol-name">${esc(o.name)}</span>
      <span class="ol-type">${o.type === 'group' ? 'group' : o.type === 'mesh' ? 'mesh' : ''}</span>
      <button class="ib ${o.hidden ? 'active' : ''}" data-act="vis" title="${o.hidden ? 'Show' : 'Hide'}">${icon(o.hidden ? 'eyeOff' : 'eye')}</button>
      <button class="ib ${o.locked ? 'active' : ''}" data-act="lock" title="${o.locked ? 'Unlock' : 'Lock'}">${icon(o.locked ? 'lock' : 'unlock')}</button>
    </div>`).join('');
}
$('#outline').addEventListener('click', e => {
  const row = e.target.closest('.ol-row'); if (!row) return;
  const o = getObj(row.dataset.id); if (!o) return;
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'vis') { o.hidden = !o.hidden; if (o.hidden) selection.delete(o.id); return apply(); }
  if (act === 'lock') { o.locked = !o.locked; inspectorKey = ''; return apply(); }
  if (e.shiftKey || e.ctrlKey || e.metaKey) { selection.has(o.id) ? selection.delete(o.id) : selection.add(o.id); sync(); }
  else setSelection([o.id]);
});
$('#outline').addEventListener('dblclick', e => {
  const name = e.target.closest('.ol-name'); if (!name) return;
  const o = getObj(e.target.closest('.ol-row').dataset.id); if (!o) return;
  name.innerHTML = `<input type="text" value="${esc(o.name)}" maxlength="60">`;
  const inp = $('input', name); inp.focus(); inp.select();
  const done = save => { if (save) { o.name = inp.value.trim() || o.name; inspectorKey = ''; } apply(); };
  inp.addEventListener('keydown', ev => { if (ev.key === 'Enter') inp.blur(); if (ev.key === 'Escape') { inp.onblur = null; done(false); } });
  inp.addEventListener('blur', () => done(true), { once: true });
});

/* --- status bar & layer preview --- */
function updateStatus() {
  const sel = selectedObjs();
  const scope = (sel.length ? sel : state.objects).filter(printable);
  let vol = 0;
  for (const o of scope) { const m = meshes.get(o.id); if (m) vol += geoVolume(m.geometry); }
  const [w, d] = bedSize;
  let outside = 0, floating = 0;
  const solids = [];
  for (const o of state.objects) {
    if (!printable(o)) continue;
    const m = meshes.get(o.id); if (!m) continue;
    const b = meshBox(m);
    solids.push(b);
    if (b.min.x < -w / 2 - 0.01 || b.max.x > w / 2 + 0.01 || b.min.y < -d / 2 - 0.01 || b.max.y > d / 2 + 0.01 || b.min.z < -0.01) outside++;
  }
  // floating = not on the bed and not touching any other solid
  for (const b of solids) {
    if (b.min.z <= 0.05) continue;
    const grown = b.clone().expandByScalar(0.05);
    if (!solids.some(o => o !== b && o.intersectsBox(grown))) floating++;
  }
  const cm3 = vol / 1000, meters = vol / (Math.PI * 0.875 * 0.875) / 1000;
  const parts = [
    `${state.objects.length} object${state.objects.length === 1 ? '' : 's'}${sel.length ? ` · ${sel.length} selected` : ''}`,
    `${sel.length ? 'Selection' : 'Solid'} ${cm3.toFixed(2)} cm³ · ~${(cm3 * 1.24).toFixed(1)} g · ${meters.toFixed(2)} m of 1.75 mm PLA (100% infill)`,
    `Snap ${state.settings.snap > 0 ? state.settings.snap + ' mm' : 'off'}`,
  ];
  if (outside) parts.push(`<span class="warn">⚠ ${outside} outside the bed or below it</span>`);
  if (floating) parts.push(`<span class="warn">⚠ ${floating} floating (press D to drop)</span>`);
  $('#statusText').innerHTML = parts.join(' · ');
}
function sceneRange(axis) {
  let lo = Infinity, hi = -Infinity;
  for (const o of state.objects) {
    if (!printable(o)) continue;
    const m = meshes.get(o.id); if (!m) continue;
    const b = meshBox(m);
    lo = Math.min(lo, b.min[axis]); hi = Math.max(hi, b.max[axis]);
  }
  return isFinite(lo) ? [lo, hi] : [0, 1];
}
function updateLayerRange() {
  const ax = layer.axis || 'z', step = ax === 'z' ? state.settings.layerH : 0.5;
  const [lo0, hi] = sceneRange(ax), lo = ax === 'z' ? 0 : lo0;
  const max = Math.max(1, Math.ceil((hi - lo) / step - 1e-6));
  const slider = $('#layerSlider');
  const atTop = layer.index >= layer.max;
  Object.assign(layer, { max, lo, step });
  if (atTop || layer.index > max) layer.index = max;
  slider.max = max; slider.value = layer.index; slider.disabled = !layer.on;
  $('#layerH').hidden = ax !== 'z';
  updateLayerClip();
}
function updateLayerClip() {
  const ax = layer.axis || 'z', v = (layer.lo || 0) + layer.index * (layer.step || state.settings.layerH);
  clipPlane.normal.set(ax === 'x' ? -1 : 0, ax === 'y' ? -1 : 0, ax === 'z' ? -1 : 0);
  clipPlane.constant = layer.on ? v + 1e-4 : 1e6;
  $('#layerLabel').textContent = !layer.on ? (ax === 'z' ? `${layer.max} layers` : '')
    : ax === 'z' ? `Layer ${layer.index} / ${layer.max} · z = ${v.toFixed(2)} mm` : `Cut at ${ax.toUpperCase()} = ${v.toFixed(2)} mm`;
  queueSlice();
}
function setSection(on) { layer.on = on; $('#layerOn').checked = on; layer.index = 1e9; sync({ inspector: false }); }
$('#layerOn').addEventListener('change', e => setSection(e.target.checked));
$('#secAxis').addEventListener('change', e => { layer.axis = e.target.value; layer.index = 1e9; updateLayerRange(); });

/* =====================================================================
   Slice preview: what a slicer would lay down on the current layer.
   The cross-section comes from the model's triangles (scanline fill, nonzero
   winding so overlapping parts merge); walls come from a distance transform;
   top/bottom skin from checking the layers above/below; supports from upward
   rays that find overhangs steeper than the support angle.
   ===================================================================== */
const PRINT_DEFAULTS = { lineW: 0.42, walls: 2, top: 4, bottom: 3, infill: 15, pattern: 'grid', supports: 'none', supAngle: 50, supDensity: 15, supGap: 0.6 };
const printCfg = () => ({ ...PRINT_DEFAULTS, ...(state.settings.print || {}) });
const SLICE_COLORS = {
  outer: [255, 138, 61], inner: [255, 210, 63], skin: [232, 71, 61], infill: [196, 64, 120], support: [70, 208, 108], empty: [12, 24, 44],
};
let sliceOn = false, sliceQueued = false, sliceGeo = null, supCache = null, supMesh = null;
const sliceCanvas = document.createElement('canvas');
const sliceCtx = sliceCanvas.getContext('2d');
const sliceTex = new THREE.CanvasTexture(sliceCanvas);
sliceTex.colorSpace = THREE.SRGBColorSpace; sliceTex.magFilter = THREE.NearestFilter; sliceTex.minFilter = THREE.LinearFilter; sliceTex.generateMipmaps = false;
const slicePlane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: sliceTex, transparent: true, side: THREE.DoubleSide, depthWrite: false }));
slicePlane.visible = false; slicePlane.renderOrder = 6; slicePlane.raycast = () => {};
scene.add(slicePlane);

const solidObjs = () => state.objects.filter(printable);
const geoSig = () => JSON.stringify(solidObjs().map(o => [o.type, o.params, o.dims, o.mirror, o.pos, o.rot, o.children]));
function sliceGeometry(sig) {
  if (sliceGeo?.sig === sig) return sliceGeo;
  const ms = solidObjs().map(o => meshes.get(o.id)).filter(Boolean);
  let n = 0;
  ms.forEach(m => { const g = m.geometry; n += g.index ? g.index.count : (g.attributes.position?.count || 0); });
  const tris = new Float32Array(n * 3), box = new THREE.Box3(), v = new V3();
  let k = 0;
  for (const m of ms) {
    m.updateMatrixWorld();
    const g = m.geometry, p = g.attributes.position, idx = g.index; if (!p) continue;
    const cnt = idx ? idx.count : p.count;
    for (let i = 0; i < cnt; i++) { v.fromBufferAttribute(p, idx ? idx.getX(i) : i).applyMatrix4(m.matrixWorld); tris[k++] = v.x; tris[k++] = v.y; tris[k++] = v.z; box.expandByPoint(v); }
  }
  return (sliceGeo = { sig, tris, box, meshes: ms });
}
/** Cross-section mask of the model at height z (1 = inside). Nonzero winding, so overlapping parts union. */
function rasterLayer(z, G) {
  const { W, H, r, x0, y0 } = G, tris = G.geo.tris, mask = new Uint8Array(W * H);
  if (z <= 0) return mask;
  const segs = [];
  const a = new V3(), b = new V3(), c = new V3(), nrm = new V3();
  for (let i = 0; i < tris.length; i += 9) {
    const az = tris[i + 2], bz = tris[i + 5], cz = tris[i + 8];
    if ((az < z && bz < z && cz < z) || (az >= z && bz >= z && cz >= z)) continue;
    const pts = [];
    const edge = (p, q) => {
      const zp = tris[p + 2], zq = tris[q + 2];
      if ((zp >= z) !== (zq >= z)) { const t = (z - zp) / (zq - zp); pts.push(tris[p] + t * (tris[q] - tris[p]), tris[p + 1] + t * (tris[q + 1] - tris[p + 1])); }
    };
    edge(i, i + 3); edge(i + 3, i + 6); edge(i + 6, i);
    if (pts.length !== 4) continue;
    // orient so the solid is on the left: direction = (-n.y, n.x) of the face normal
    a.fromArray(tris, i); b.fromArray(tris, i + 3); c.fromArray(tris, i + 6);
    nrm.subVectors(b, a).cross(c.sub(a));
    const dx = pts[2] - pts[0], dy = pts[3] - pts[1];
    if (dx * -nrm.y + dy * nrm.x >= 0) segs.push(pts[0], pts[1], pts[2], pts[3]);
    else segs.push(pts[2], pts[3], pts[0], pts[1]);
  }
  const buckets = Array.from({ length: H }, () => []);
  for (let s = 0; s < segs.length; s += 4) {
    const ya = segs[s + 1], yb = segs[s + 3]; if (ya === yb) continue;
    const lo = Math.min(ya, yb), hi = Math.max(ya, yb);
    const r0 = Math.max(0, Math.ceil((lo - y0) / r - 0.5)), r1 = Math.min(H - 1, Math.ceil((hi - y0) / r - 0.5) - 1);
    for (let row = r0; row <= r1; row++) buckets[row].push(s);
  }
  const xs = [];
  for (let row = 0; row < H; row++) {
    const bk = buckets[row]; if (!bk.length) continue;
    const yc = y0 + (row + 0.5) * r;
    xs.length = 0;
    for (const s of bk) { const xa = segs[s], ya = segs[s + 1], xb = segs[s + 2], yb = segs[s + 3]; xs.push([xa + (yc - ya) * (xb - xa) / (yb - ya), yb > ya ? 1 : -1]); }
    xs.sort((p, q) => p[0] - q[0]);
    let wnd = 0;
    for (let j = 0; j < xs.length - 1; j++) {
      wnd += xs[j][1];
      if (wnd === 0) continue;
      const c0 = Math.max(0, Math.ceil((xs[j][0] - x0) / r - 0.5)), c1 = Math.min(W - 1, Math.ceil((xs[j + 1][0] - x0) / r - 0.5) - 1);
      if (c1 >= c0) mask.fill(1, row * W + c0, row * W + c1 + 1);
    }
  }
  return mask;
}
/** Chamfer (3-4) distance in pixels from each pixel of the chosen set to the nearest pixel outside it. */
function distTransform(mask, W, H, inside) {
  const INF = 1e9, d = new Float32Array(W * H), oob = inside ? 0 : INF;
  for (let i = 0; i < d.length; i++) d[i] = (mask[i] ? inside : !inside) ? INF : 0;
  const at = (x, y) => (x < 0 || y < 0 || x >= W || y >= H) ? oob : d[y * W + x];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x; if (!d[i]) continue;
    d[i] = Math.min(d[i], at(x - 1, y) + 3, at(x, y - 1) + 3, at(x - 1, y - 1) + 4, at(x + 1, y - 1) + 4);
  }
  for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) {
    const i = y * W + x; if (!d[i]) continue;
    d[i] = Math.min(d[i], at(x + 1, y) + 3, at(x, y + 1) + 3, at(x + 1, y + 1) + 4, at(x - 1, y + 1) + 4);
  }
  for (let i = 0; i < d.length; i++) d[i] /= 3;
  return d;
}
const modp = (v, s) => ((v % s) + s) % s;
function infillHit(x, y, z, li, cfg) {
  const dn = cfg.infill / 100, lw = cfg.lineW;
  if (dn <= 0) return false;
  switch (cfg.pattern) {
    case 'lines': { const u = li % 2 ? (x + y) * Math.SQRT1_2 : (x - y) * Math.SQRT1_2; return modp(u, lw / dn) < lw; }
    case 'triangles': { const S = 3 * lw / dn; for (const t of [0, Math.PI / 3, 2 * Math.PI / 3]) if (modp(x * Math.cos(t) + y * Math.sin(t), S) < lw) return true; return false; }
    case 'gyroid': { const k = Math.PI * dn / (1.1 * lw); const g = Math.sin(k * x) * Math.cos(k * y) + Math.sin(k * y) * Math.cos(k * z) + Math.sin(k * z) * Math.cos(k * x); return Math.abs(g) < k * lw * 0.75; }
    case 'cubic': { const S = 3 * lw / dn, o = z * 0.5; return modp(x + o, S) < lw || modp(y + o, S) < lw || modp((x + y) * Math.SQRT1_2 - o, S) < lw; }
    default: { const S = 2 * lw / dn; return modp((x + y) * Math.SQRT1_2, S) < lw || modp((x - y) * Math.SQRT1_2, S) < lw; }
  }
}
/** Support columns per grid cell: lists of [z0, z1] spans under overhangs. Cached until the model or settings change. */
function supportData(cfg, geo) {
  if (cfg.supports === 'none' || !geo.meshes.length) return null;
  const key = geo.sig + JSON.stringify([cfg.supports, cfg.supAngle, state.settings.layerH]);
  if (supCache?.key === key) return supCache;
  const b = geo.box, ex = b.max.x - b.min.x, ey = b.max.y - b.min.y;
  const cell = Math.max(0.5, Math.sqrt(ex * ey / 40000));
  const nx = Math.ceil(ex / cell) + 1, ny = Math.ceil(ey / cell) + 1, x0 = b.min.x - cell / 2, y0 = b.min.y - cell / 2;
  const cosT = Math.cos(cfg.supAngle * D2R), gapZ = state.settings.layerH;
  const items = geo.meshes.map(m => {
    const g = m.geometry;
    if (!g.boundsTree) g.boundsTree = new MeshBVH(g);
    return { m, bvh: g.boundsTree, inv: m.matrixWorld.clone().invert(), nm: new THREE.Matrix3().getNormalMatrix(m.matrixWorld) };
  });
  const spans = new Array(nx * ny), ray = new THREE.Ray(), local = new THREE.Ray(), hits = [], tmp = new V3(), tn = new V3();
  let total = 0;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    hits.length = 0;
    ray.origin.set(x0 + (i + 0.5) * cell, y0 + (j + 0.5) * cell, -1); ray.direction.set(0, 0, 1);
    for (const it of items) {
      local.copy(ray).applyMatrix4(it.inv);
      for (const h of it.bvh.raycast(local, THREE.DoubleSide)) {
        const nz = tn.copy(h.face.normal).applyMatrix3(it.nm).normalize().z;
        if (Math.abs(nz) > 1e-3) hits.push([tmp.copy(h.point).applyMatrix4(it.m.matrixWorld).z, nz]);
      }
    }
    if (!hits.length) continue;
    hits.sort((p, q) => p[0] - q[0]);
    let depth = 0, floor = 0, onBed = true;
    const out = [];
    for (const [z, nz] of hits) {
      if (nz < 0) {
        if (depth === 0 && z > floor + 2 * gapZ && nz < -cosT && (cfg.supports === 'everywhere' || onBed)) out.push(onBed ? 0 : floor + gapZ, z - gapZ);
        depth++;
      } else if (depth > 0 && --depth === 0) { floor = z; onBed = false; }
    }
    if (out.length) { spans[j * nx + i] = out; total += out.length / 2; }
  }
  supCache = { key, x0, y0, cell, nx, ny, spans, total };
  buildSupportMesh(supCache);
  return supCache;
}
function buildSupportMesh(sup) {
  if (supMesh) { scene.remove(supMesh); supMesh.geometry.dispose(); supMesh.material.dispose(); supMesh = null; }
  if (!sup?.total) return;
  const n = Math.min(sup.total, 250000);
  const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: 0x46d06c, transparent: true, opacity: 0.3, depthWrite: false, clippingPlanes: [clipPlane] }), n);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new V3(), s = new V3();
  let k = 0;
  for (let j = 0; j < sup.ny && k < n; j++) for (let i = 0; i < sup.nx && k < n; i++) {
    const sp = sup.spans[j * sup.nx + i]; if (!sp) continue;
    for (let t = 0; t < sp.length && k < n; t += 2) {
      p.set(sup.x0 + (i + 0.5) * sup.cell, sup.y0 + (j + 0.5) * sup.cell, (sp[t] + sp[t + 1]) / 2);
      s.set(sup.cell * 0.92, sup.cell * 0.92, Math.max(0.01, sp[t + 1] - sp[t]));
      im.setMatrixAt(k++, m4.compose(p, q, s));
    }
  }
  im.count = k; im.instanceMatrix.needsUpdate = true; im.raycast = () => {};
  scene.add(im); supMesh = im;
}
function queueSlice() { if (!sliceQueued) { sliceQueued = true; requestAnimationFrame(renderSlice); } }
function hideSlice() { slicePlane.visible = false; if (supMesh) supMesh.visible = false; $('#sliceLegend').hidden = true; invalidate(); }
let lastSliceKey = '';
function renderSlice() {
  sliceQueued = false;
  invalidate();
  if (!sliceOn || !layer.on || layer.axis !== 'z') { lastSliceKey = ''; return hideSlice(); }
  if (drag || hudDrag) return; // don't re-slice on every mouse move; the drop/commit re-queues it
  const cfg = printCfg(), h = state.settings.layerH, sig = geoSig();
  const li = Math.max(1, layer.index);
  const key = sig + '|' + li + '|' + h + '|' + JSON.stringify(cfg);
  if (key === lastSliceKey && slicePlane.visible) return; // nothing changed (e.g. just a selection click)
  const geo = sliceGeometry(sig);
  if (!geo.tris.length) { lastSliceKey = ''; return hideSlice(); }
  lastSliceKey = key;
  const zTop = li * h, zs = zTop - h / 2;
  const pad = 3 + cfg.supGap, b = geo.box;
  const x0 = b.min.x - pad, y0 = b.min.y - pad, ex = b.max.x - b.min.x + 2 * pad, ey = b.max.y - b.min.y + 2 * pad;
  const r = Math.max(0.1, Math.max(ex, ey) / 900), W = Math.ceil(ex / r), H = Math.ceil(ey / r);
  const G = { geo, W, H, r, x0, y0 };
  const region = rasterLayer(zs, G);
  const dIn = distTransform(region, W, H, true);
  // "covered" = solid on every layer within the top/bottom skin range → sparse infill allowed there
  const covered = new Uint8Array(region);
  for (let k = 1; k <= cfg.top; k++) { const m = rasterLayer(zs + k * h, G); for (let i = 0; i < covered.length; i++) covered[i] &= m[i]; }
  for (let k = 1; k <= cfg.bottom; k++) {
    const zz = zs - k * h;
    if (zz <= 0) { covered.fill(0); break; }
    const m = rasterLayer(zz, G); for (let i = 0; i < covered.length; i++) covered[i] &= m[i];
  }
  const sup = supportData(cfg, geo);
  const dOut = sup ? distTransform(region, W, H, false) : null;
  if (sliceCanvas.width !== W || sliceCanvas.height !== H) { sliceCanvas.width = W; sliceCanvas.height = H; sliceTex.dispose(); }
  const img = sliceCtx.createImageData(W, H), px = img.data;
  const lw = cfg.lineW, wallW = cfg.walls * lw, supS = lw / Math.max(0.05, cfg.supDensity / 100);
  let area = { wall: 0, skin: 0, infill: 0, support: 0 };
  for (let row = 0; row < H; row++) {
    const y = y0 + (row + 0.5) * r, outRow = (H - 1 - row) * W;
    for (let col = 0; col < W; col++) {
      const i = row * W + col, x = x0 + (col + 0.5) * r;
      let c = null, a = 255, sh = 1;
      if (region[i]) {
        const dm = dIn[i] * r;
        if (dm <= wallW) { c = dm <= lw ? SLICE_COLORS.outer : SLICE_COLORS.inner; if (modp(dm, lw) < r * 0.9) sh = 0.68; area.wall++; }
        else if (!covered[i] || cfg.infill >= 100) { c = SLICE_COLORS.skin; if (modp(li % 2 ? (x + y) * Math.SQRT1_2 : (x - y) * Math.SQRT1_2, lw) < r * 0.9) sh = 0.7; area.skin++; }
        else if (infillHit(x, y, zs, li, cfg)) { c = SLICE_COLORS.infill; area.infill++; }
        else { c = SLICE_COLORS.empty; a = 220; }
      } else if (sup && dOut[i] * r > cfg.supGap) {
        const ci = Math.floor((x - sup.x0) / sup.cell), cj = Math.floor((y - sup.y0) / sup.cell);
        const sp = ci >= 0 && cj >= 0 && ci < sup.nx && cj < sup.ny ? sup.spans[cj * sup.nx + ci] : null;
        if (sp) for (let s = 0; s < sp.length; s += 2) if (zs >= sp[s] && zs <= sp[s + 1]) {
          c = SLICE_COLORS.support;
          if (modp(li % 2 ? x : y, supS) < lw) area.support++; else a = 55;
          break;
        }
      }
      if (c) { const o = (outRow + col) * 4; px[o] = c[0] * sh; px[o + 1] = c[1] * sh; px[o + 2] = c[2] * sh; px[o + 3] = a; }
    }
  }
  sliceCtx.putImageData(img, 0, 0);
  sliceTex.needsUpdate = true;
  slicePlane.scale.set(W * r, H * r, 1);
  slicePlane.position.set(x0 + W * r / 2, y0 + H * r / 2, zTop + 0.02);
  slicePlane.visible = true;
  if (supMesh) supMesh.visible = true;
  const mm2 = r * r;
  const leg = $('#sliceLegend');
  leg.hidden = false;
  leg.innerHTML = `<b>Layer ${li} · ${zTop.toFixed(2)} mm</b>
    <span><i style="background:rgb(${SLICE_COLORS.outer})"></i>Outer wall</span>
    <span><i style="background:rgb(${SLICE_COLORS.inner})"></i>Inner walls (${cfg.walls} total)</span>
    <span><i style="background:rgb(${SLICE_COLORS.skin})"></i>Top / bottom skin</span>
    <span><i style="background:rgb(${SLICE_COLORS.infill})"></i>Infill ${cfg.infill}% ${cfg.pattern}</span>
    ${sup ? `<span><i style="background:rgb(${SLICE_COLORS.support})"></i>Support (${cfg.supports === 'everywhere' ? 'everywhere' : 'from bed'}, ${cfg.supAngle}°)</span>` : '<span class="muted">Supports off</span>'}
    <span class="muted">This layer: ${((area.wall + area.skin + area.infill + area.support) * mm2 * h).toFixed(1)} mm³ of plastic</span>`;
}
function setSlice(on) {
  sliceOn = on;
  $('#sliceOn').checked = on;
  if (on) {
    layer.axis = 'z'; $('#secAxis').value = 'z';
    if (!layer.on) setSection(true); else updateLayerRange();
    if (printCfg().supports !== 'none') toast('Working out supports…');
  }
  queueSlice();
}
function openPrintSettings() {
  const c = printCfg();
  openDialog({
    title: 'Print settings (slice preview)',
    body: `<div class="dlg-sec">Walls &amp; skin</div>
      <div class="dlg-row">${fld('Line width (mm)', 'lineW', c.lineW, 'min="0.1"')}${fld('Wall loops', 'walls', c.walls, 'min="0" step="1"')}</div>
      <div class="dlg-row">${fld('Top layers', 'top', c.top, 'min="0" step="1"')}${fld('Bottom layers', 'bottom', c.bottom, 'min="0" step="1"')}</div>
      <div class="dlg-sec">Infill</div>
      <div class="dlg-row">${fld('Density (%)', 'infill', c.infill, 'min="0" max="100"')}${selF('Pattern', 'pattern', [['grid', 'Grid'], ['lines', 'Lines'], ['triangles', 'Triangles'], ['cubic', 'Cubic'], ['gyroid', 'Gyroid']], c.pattern)}</div>
      <div class="dlg-sec">Supports</div>
      ${selF('Supports', 'supports', [['none', 'None'], ['buildplate', 'Touching build plate only'], ['everywhere', 'Everywhere']], c.supports)}
      <div class="dlg-row">${fld('Overhang angle (°)', 'supAngle', c.supAngle, 'min="0" max="89"')}${fld('Density (%)', 'supDensity', c.supDensity, 'min="1" max="100"')}${fld('XY gap (mm)', 'supGap', c.supGap, 'min="0"')}</div>
      <p class="muted small">Layer height is set in the bar at the bottom. This is a preview of the paths, not a G-code slicer.</p>`,
    ok: 'Save',
    onOk: v => {
      for (const k of Object.keys(v)) if (typeof v[k] === 'number' && !isFinite(v[k])) delete v[k];
      state.settings.print = { ...c, ...v, walls: Math.round(v.walls ?? c.walls), top: Math.round(v.top ?? c.top), bottom: Math.round(v.bottom ?? c.bottom) };
      supCache = null;
      if (state.settings.print.supports === 'none') buildSupportMesh(null);
      scheduleSave();
      if (!sliceOn) setSlice(true); else queueSlice();
    },
  });
}
$('#sliceOn').addEventListener('change', e => setSlice(e.target.checked));
$('#sliceSettings').addEventListener('click', openPrintSettings);
$('#layerSlider').addEventListener('input', e => { layer.index = +e.target.value; updateLayerClip(); });
$('#layerH').addEventListener('change', e => { state.settings.layerH = +e.target.value; layer.index = 1e9; updateLayerRange(); scheduleSave(); });

/* --- keyboard --- */
window.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); return openCmdk(); }
  if (dialogOpen()) { if (e.key === 'Escape') $('#dialog [data-dlg=cancel]')?.click(); return; } // Escape = Cancel (the parametric editor puts its live changes back)
  if (!$('#ctxMenu').classList.contains('hidden') && e.key === 'Escape') return closeMenus();
  if (e.target.closest?.('input, textarea, select, [contenteditable]')) return;
  if (!$('#modal').classList.contains('hidden')) { if (e.key === 'Escape') closeModal(); return; }
  if (document.body.classList.contains('cookiemode') || document.body.classList.contains('sculptmode')) { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveNow(); } return; }
  if (document.body.classList.contains('cadmode')) { // CAD mode: SolidCraft has its own keys; only Ctrl+S saves here
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); pullCad().finally(() => saveNow()); }
    return;
  }
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  const stop = () => e.preventDefault();
  if (mod && k === 'z' && !e.shiftKey) { stop(); undo(); }
  else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) { stop(); redo(); }
  else if (mod && k === 'd') { stop(); duplicateSelection(true); }
  else if (mod && k === 'c') { copySelection(); }
  else if (mod && k === 'v') { paste(); }
  else if (mod && k === 'g') { stop(); e.shiftKey ? ungroupSelection() : groupSelection(); }
  else if (mod && k === 'a') { stop(); selectAll(); }
  else if (mod && k === 's') { stop(); saveNow().then(() => toast(serverMode ? 'Saved to your account' : 'Saved in browser')); }
  else if (mod) return;
  else if (k === 'delete' || k === 'backspace') { stop(); deleteSelection(); }
  else if (k === 'escape') { if (draw) { cancelDraw(); setHint(); } else if (alignMode) setAlignMode(false); else if (tool !== 'select') setTool('select'); else setSelection([]); }
  else if (k === 'x') setArrows();
  else if (k === 'l') setAlignMode();
  else if (k === 'p') setTool('place');
  else if (k === 'g') { if (!showArrows) setArrows(true); setMode('translate'); }
  else if (k === 'v') setTool('select');
  else if (k === 'b') setTool('drawBox');
  else if (k === 'c') setTool('drawCyl');
  else if (k === 'w') setTool('workplane');
  else if (k === 'r') setTool('measure');
  else if (k === 'o') setOrtho(!camera.isOrthographicCamera);
  else if (k === 'm') { if (selection.size) COMMANDS.mirrorMenu(); }
  else if (k === 't') { if (!showArrows) setArrows(true); setMode('rotate'); }
  else if (k === 's') { if (!showArrows) setArrows(true); setMode('scale'); }
  else if (/^Digit[1-6]$/.test(e.code)) setView(VIEW_KEYS[+e.code.slice(5) - 1], e.shiftKey);
  else if (k === 'h') { const s = selectedObjs(); if (s.length) setHole(!s.every(o => o.hole)); }
  else if (k === 'd') dropToBed();
  else if (k === 'f') fitView(selection.size > 0);
  else if (k.startsWith('arrow') || k === 'pageup' || k === 'pagedown') {
    if (!selection.size) return;
    stop();
    const step = (state.settings.snap || 1) * (e.shiftKey ? 10 : 1);
    if (k === 'pageup') return nudge(0, 0, step);
    if (k === 'pagedown') return nudge(0, 0, -step);
    const f = orbit.target.clone().sub(camera.position);
    const fwd = Math.abs(f.x) > Math.abs(f.y) ? [Math.sign(f.x), 0] : [0, Math.sign(f.y) || 1];
    const right = [fwd[1], -fwd[0]];
    const v = k === 'arrowup' ? fwd : k === 'arrowdown' ? [-fwd[0], -fwd[1]] : k === 'arrowright' ? right : [-right[0], -right[1]];
    nudge(v[0] * step, v[1] * step, 0);
  }
});
window.addEventListener('beforeunload', e => {
  if (!saveTimer && !saving) return;
  if (!serverMode) { saveNow(); return; }
  saveNow(); e.preventDefault(); e.returnValue = ''; // a save to the server is still going: ask before leaving
});

/* =====================================================================
   Phones & tablets: layout mode, slide-up panels, full screen, touch toggles
   ===================================================================== */
const mqMobile = matchMedia('(max-width: 820px), (pointer: coarse) and (max-height: 600px)');
const mqTouch = matchMedia('(pointer: coarse)');
let isMobile = false;
function applyLayoutMode() {
  isMobile = mqMobile.matches;
  const b = document.body;
  b.classList.toggle('mobile', isMobile);
  b.classList.toggle('landscape', isMobile && innerWidth > innerHeight);
  b.classList.toggle('touch', mqTouch.matches || navigator.maxTouchPoints > 0);
  if (!isMobile) closeSheets();
  setHint();
  invalidate();
}
const SHEETS = ['palette', 'inspectorSheet', 'outlineWrap', 'status'];
function closeSheets() {
  SHEETS.forEach(id => $('#' + id)?.classList.remove('sheet-open'));
  $$('#mnav [data-sheet]').forEach(b => b.classList.remove('on'));
}
function openSheet(id) {
  const wasOpen = $('#' + id).classList.contains('sheet-open');
  closeSheets();
  if (wasOpen) return;
  $('#' + id).classList.add('sheet-open');
  $(`#mnav [data-sheet="${id}"]`)?.classList.add('on');
}
$$('#mnav [data-sheet]').forEach(b => b.addEventListener('click', () => openSheet(b.dataset.sheet)));
$$('[data-close-sheet]').forEach(b => b.addEventListener('click', closeSheets));
// tapping the 3D view closes an open panel in portrait so it doesn't cover the part you're working on
canvas.addEventListener('pointerdown', e => { if (isMobile && !document.body.classList.contains('landscape') && e.pointerType === 'touch' && SHEETS.some(id => $('#' + id).classList.contains('sheet-open')) && !$('#inspectorSheet').classList.contains('sheet-open')) closeSheets(); }, true);
mqMobile.addEventListener('change', applyLayoutMode);
mqTouch.addEventListener('change', applyLayoutMode);
window.addEventListener('resize', applyLayoutMode);

// modifier toggles
$$('[data-mod]').forEach(b => b.addEventListener('click', () => {
  const k = b.dataset.mod; mods[k] = !mods[k]; b.classList.toggle('on', mods[k]);
}));

// full screen (button everywhere; first tap on a phone goes full screen automatically)
const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
const fsSupported = () => !!(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen);
const isInstalled = () => matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches || navigator.standalone;
async function setFullscreen(on) {
  const el = document.documentElement;
  try {
    if (on) {
      if (!fsSupported()) throw new Error('unsupported');
      await (el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' }) : el.webkitRequestFullscreen());
      try { await screen.orientation?.unlock?.(); } catch { }
    } else if (fsEl()) await (document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen());
  } catch {
    toast(/iPhone|iPad/.test(navigator.userAgent) ? 'On iPhone: tap Share → Add to Home Screen for full screen' : 'Full screen isn’t available in this browser', 'warn');
  }
}
function updateFsBtn() {
  const on = !!fsEl(), b = $('#fsBtn');
  b.innerHTML = icon(on ? 'minimize' : 'maximize');
  b.title = on ? 'Exit full screen' : 'Full screen';
  b.classList.toggle('on', on);
  setTimeout(() => { resizeCameras(); invalidate(); }, 120);
}
$('#fsBtn').addEventListener('click', () => setFullscreen(!fsEl()));
document.addEventListener('fullscreenchange', updateFsBtn);
document.addEventListener('webkitfullscreenchange', updateFsBtn);
let fsAutoTried = false;
document.addEventListener('pointerup', e => {
  if (fsAutoTried || !isMobile || e.pointerType !== 'touch' || fsEl() || isInstalled()) return;
  fsAutoTried = true;
  if (fsSupported()) setFullscreen(true);
}, true);
applyLayoutMode();
setTimeout(() => document.body.classList.add('ready'), 100);

/* =====================================================================
   Boot
   ===================================================================== */
renderPalette();
setMode('translate');
setArrows(showArrows);
await initAccount();
let lastRaw = null;
if (serverMode) {
  try { await refreshRemoteList(); } catch (e) { console.warn(e); }
  const lid = lsGet(lastKey()) || remoteList[0]?.id;
  if (lid && onServer.has(lid)) { try { loadDesignData(await fetchDesign(lid)); lastRaw = true; } catch (e) { console.warn(e); } }
  if (!lastRaw) loadDesignData({ id: uid(), name: 'Untitled design', objects: [] });
  if (listDesigns().length) setTimeout(() => toast(`${listDesigns().length} design(s) from this browser can be moved into your account: open Your designs`), 1500);
} else {
  const lastId = lsGet(LS_LAST);
  lastRaw = lastId && lsGet(LS_PREFIX + lastId);
  if (lastRaw) { try { loadDesignData(JSON.parse(lastRaw)); } catch { loadDesignData({ id: uid(), objects: [] }); } }
  else loadDesignData({ id: uid(), name: 'Untitled design', objects: [] });
}
setView('iso');
camera.position.copy(new V3(...VIEWS.iso).normalize().multiplyScalar(Math.max(...bedSize) * (isMobile ? 0.75 : 1.55)));
tween = null;
if (state.objects.length) setTimeout(() => fitView(), 60);
setSaveState(lastRaw ? (serverMode ? 'Saved to your account' : 'Saved in browser') : 'Not saved yet');
requestAnimationFrame(loop);

/* =====================================================================
   CAD mode: SolidCraft (served at /cad/) in its editing embed. The design keeps SolidCraft's document as text
   (state.cad); SolidCraft's own browser API moves it in and out. Export saves its solids as 3MF, STL or OBJ.
   (var, not let: loadDesignData can run before this point and must find them.)
   ===================================================================== */
var cadFrame = null, cadReady = null, cadLoadedFor = null, cadTimer = 0, cadBusy = false;
function cadApi() { try { return cadFrame?.contentWindow?.solidcraft || null; } catch { return null; } }
function setCadStatus(t, bad = false) { const s = $('#cadStatus'); if (s) { s.textContent = t; s.classList.toggle('bad', bad); } }
function ensureCad() {
  if (cadReady) return cadReady;
  cadFrame = document.createElement('iframe');
  cadFrame.id = 'cadFrame'; cadFrame.title = 'SolidCraft CAD'; cadFrame.src = 'cad/?embed=editor';
  cadFrame.allow = 'clipboard-read; clipboard-write; fullscreen';
  cadFrame.style.visibility = 'hidden'; // shown once it wears Shapeyard's colours
  $('#cadPane .cadhost').appendChild(cadFrame);
  setCadStatus('Starting the CAD engine… the first time takes a little while');
  cadReady = new Promise((res, rej) => {
    const t0 = Date.now();
    const wait = () => { const a = cadApi(); if (a) return res(a); if (Date.now() - t0 > 240000) return rej(new Error('The CAD engine did not start')); setTimeout(wait, 400); };
    wait();
  }).then(async a => { await applyCadTheme(a); cadFrame.style.visibility = ''; await loadCadDoc(); setCadStatus(''); return a; })
    .catch(e => { setCadStatus(`${e.message}. It needs a browser with WebGPU or WebGL2.`, true); cadReady = null; cadFrame?.remove(); cadFrame = null; throw e; });
  return cadReady;
}
/** Dress SolidCraft in Shapeyard's colours: its own custom-theme feature, through a settings profile.
 *  (The embed keeps nothing in the browser, so this runs every time it starts.) */
async function applyCadTheme(a) {
  try {
    await a.execute('settings.profile.save', { name: 'Current' });
    const exp = await a.execute('settings.profile.export', { name: 'Current' });
    const p = structuredClone(exp.profile || exp);
    p.name = 'Shapeyard'; p.themes = [SHAPEYARD_THEME]; p.preferences.theme = 'shapeyard';
    await a.execute('settings.profile.import', { profile: p, name: 'Shapeyard' });
    await a.execute('settings.profile.apply', { name: 'Shapeyard' });
  } catch (e) { console.warn('CAD theme not applied:', e); }
}
/** Put this design's CAD part into SolidCraft (or start an empty one). */
async function loadCadDoc() {
  const a = cadApi(); if (!a) return;
  cadBusy = true;
  try {
    if (state.cad) await a.request('document.import', { text: state.cad, name: state.name });
    else await a.execute('file.new', { name: state.name });
    const ex = await a.request('document.export');
    await a.request('document.saved', { revision: ex.revision });
    cadLoadedFor = state.id;
  } catch (e) { setCadStatus('Could not open the CAD part: ' + e.message, true); }
  finally { cadBusy = false; }
}
/** Keep SolidCraft's design inside this design: copy it out whenever it has changes. */
async function pullCad() {
  const a = cadApi(); if (!a || cadBusy || cadLoadedFor !== state.id) return false;
  cadBusy = true;
  try {
    const ex = await a.request('document.export');
    if (!ex.dirty) return false;
    state.cad = ex.text;
    await a.request('document.saved', { revision: ex.revision });
    scheduleSave();
    return true;
  } catch { return false; }
  finally { cadBusy = false; }
}
/** Another design was opened: SolidCraft shows its CAD part. */
function cadDesignChanged() { if (cadApi() && cadLoadedFor !== state.id) loadCadDoc(); }

/** The visible solids in CAD as triangle meshes: [{ name, geo }]. */
async function cadMeshes() {
  const a = await ensureCad();
  await pullCad();
  const ins = await a.inspect({});
  const bodies = (ins.bodies || []).filter(b => b.visible !== false && b.hidden !== true);
  const out = [];
  for (const b of bodies) {
    const name = String(b.name ?? b.body ?? b.id);
    let m = null;
    for (const tolerance of [0.05, 0.12, 0.3, 0.8, 2]) { // finer first; coarser if the part is too detailed for one read
      try { m = await a.execute('model.mesh', { body: name, tolerance }); break; }
      catch (e) { if (!/at most|too many|8192|16384|limit/i.test(e.message)) { toast(`${name}: ${e.message}`, 'error'); break; } }
    }
    if (!m?.triangles?.length) continue;
    const pos = new Float32Array(m.triangles.length * 9);
    m.triangles.forEach((t, i) => t.forEach((v, k) => pos.set(m.positions[v], i * 9 + k * 3)));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.push({ name, geo: g });
  }
  return out;
}

/* --- Projects are one type each (Shapes, CAD, Cookie); the open project's type picks the workspace and the
   address (/, /cad, /cookie). (var: loadDesignData runs at start-up before this point.) --- */
var WORKSPACE_PATH = { shapes: '/', cad: '/cad', cookie: '/cookie', sculpt: '/sculpt' };
var workspace = 'shapes';
function setWorkspace(mode) {
  if (!WORKSPACE_PATH[mode]) mode = 'shapes';
  const was = workspace; workspace = mode;
  const cad = mode === 'cad', cookie = mode === 'cookie', sculpt = mode === 'sculpt';
  document.body.classList.toggle('cadmode', cad);
  document.body.classList.toggle('cookiemode', cookie);
  document.body.classList.toggle('sculptmode', sculpt);
  $('#cadPane').hidden = !cad;
  const badge = $('#typeBadge'); if (badge) { badge.textContent = PROJECT_TYPES[mode].label; badge.dataset.type = mode; badge.title = PROJECT_TYPES[mode].hint; }
  if (location.pathname !== WORKSPACE_PATH[mode]) window.history.replaceState(null, '', WORKSPACE_PATH[mode] + location.search + location.hash);
  clearInterval(cadTimer);
  if (was === 'cad' && !cad) pullCad();
  if (cad) {
    closeMenus(); setTool('select');
    ensureCad().then(() => cadFrame?.focus()).catch(() => { });
    cadTimer = setInterval(pullCad, 2500);
  }
  if (cookie) { closeMenus(); setTool('select'); CK.show(); } else CK.hide();
  if (sculpt) { closeMenus(); setTool('select'); SC.show(); } else SC.hide();
  if (mode === 'shapes') invalidate();
  relabelExportMenu();
}
CK.init({
  toast,
  name: () => state.name,
  onChange: () => scheduleSave(),
});
/* --- Sculpt: clay from a Shapes design. The open Shapes design stays as it is; the clay goes in a new Sculpt project. --- */
function shapesGeometry() {
  const g = buildExportGroup(false); if (!g) return null;
  const parts = [];
  g.children.forEach(m => {
    let x = m.geometry.clone();
    for (const k of Object.keys(x.attributes)) if (k !== 'position') x.deleteAttribute(k);
    if (x.index) x = x.toNonIndexed();
    x.applyMatrix4(m.matrixWorld); parts.push(x);
  });
  return parts.length ? mergeGeometries(parts) : null;
}
async function sculptFromShapes() {
  if ((state.type || 'shapes') !== 'shapes') return toast('Open a Shapes design first, then turn it into clay', 'warn');
  const geo = shapesGeometry(); if (!geo) return;
  const name = state.name;
  await newDesign('sculpt');
  if (workspace !== 'sculpt') return; // no room for another design
  state.name = `${name} (sculpt)`; $('#projectName').value = state.name;
  toast('Turning it into clay…');
  setTimeout(() => { SC.startFrom(geo); scheduleSave(); }, 30);
}
/** Pick one of your Shapes designs to sculpt (from the Sculpt panel). */
function pickShapesDesign() {
  const list = (serverMode ? remoteList : listDesigns()).filter(d => d.id !== state.id);
  if (!list.length) return toast('You have no other designs yet: build something in a Shapes design first', 'warn');
  openDialog({
    title: 'Sculpt from a Shapes design',
    body: `<p class="muted small">Opens a new Sculpt project with that design turned into clay. The design itself isn't changed.</p>` +
      selF('Design', 'id', list.map(d => [esc(d.id), esc(d.name)]), esc(list[0].id)),
    ok: 'Make clay',
    onOk: async v => {
      let d;
      try { d = await fetchDesign(v.id); } catch (e) { return toast(e.message, 'error'); }
      if (!d) return toast('Design not found', 'error');
      const type = d.type || (d.objects?.length ? 'shapes' : 'other');
      if (type !== 'shapes' || !d.objects?.length) return toast('That one isn’t a Shapes design with shapes in it', 'warn');
      await openDesign(v.id);
      sculptFromShapes();
    },
  });
}
SC.init({
  toast,
  name: () => state.name,
  onChange: () => scheduleSave(),
  pickShapesDesign,
});
// start-up: open the project in its workspace. An address of /cad or /cookie that doesn't match the open project
// starts a new project of that kind (a link straight to "make a cookie cutter").
var wsReady = true;
{
  const want = Object.keys(WORKSPACE_PATH).find(k => k !== 'shapes' && WORKSPACE_PATH[k] === location.pathname);
  if (want && want !== state.type) newDesign(want); else setWorkspace(state.type);
}
window.addEventListener('pagehide', () => { pullCad(); });
// copy CAD work out as soon as the tab is hidden too: a closing tab may not wait for pagehide's save
document.addEventListener('visibilitychange', () => { if (document.hidden && workspace === 'cad') pullCad().then(ch => { if (ch) saveNow(); }); });

window.shapeyard = { state, sync, apply, groupSelection, setSelection, addFromPalette, get camera() { return camera; }, orbit, transform, pivot, selection, COMMANDS, distribute, meshes, geoVolume }; // handy for debugging in the console
