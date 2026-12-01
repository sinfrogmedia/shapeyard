// Cookie mode: turn a picture (or a basic shape) into cookie cutters, imprint cutters and stamps.
// Everything is worked out on a fine pixel grid: the outline is a mask, distance maps give exact wall
// widths at any point, and the bands are traced back into smooth outlines and extruded. Runs in the browser.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import * as KC from './keychain.js?v=__BUILD__';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* =====================================================================
   Settings
   ===================================================================== */
export const KINDS = {
  cutter: { label: 'Cutter', hint: 'Cuts the outline' },
  imprint: { label: 'Imprint cutter', hint: 'Cuts the outline and presses the lines of the picture into the dough' },
  stamp: { label: 'Stamp', hint: 'Presses the picture into a cookie that is already cut' },
  cutterStamp: { label: 'Cutter + stamp', hint: 'A cutter and a stamp that fits inside it' },
};
export const SHAPES = { circle: 'Circle', oval: 'Oval', square: 'Square', heart: 'Heart', star: 'Star', cloud: 'Cloud' };
// [key, label, default, type, section, show?]  type: num:min:max:step | bool | sel:a=A|b=B
const F = [
  ['kind', 'Thing to make', 'cutter', 'sel:' + Object.entries(KINDS).map(([k, v]) => `${k}=${v.label}`).join('|'), 'Essentials'],
  ['size', 'Size (mm)', 75, 'num:10:400:1', 'Essentials'],
  ['sizeOf', 'Size is the', 'long', 'sel:long=Longest side|w=Width|h=Height', 'Essentials'],
  ['mirror', 'Mirror the picture', false, 'bool', 'Essentials'],
  // blade
  ['bladeH', 'Blade height (mm)', 12.5, 'num:3:40:0.1', 'Blade', s => s.kind !== 'stamp'],
  ['bladeT', 'Blade thickness (mm)', 1.2, 'num:0.4:4:0.05', 'Blade', s => s.kind !== 'stamp'],
  ['bladeAt', 'Blade sits', 'in', 'sel:in=Inside the outline|mid=Centred on the outline|out=Outside the outline', 'Blade', s => s.kind !== 'stamp'],
  ['sharp', 'Sharp cutting edge', true, 'bool', 'Blade', s => s.kind !== 'stamp'],
  ['tipT', 'Edge tip width (mm)', 0.45, 'num:0.2:2:0.05', 'Blade', s => s.kind !== 'stamp' && s.sharp],
  ['tipH', 'Edge taper height (mm)', 3, 'num:0.4:10:0.1', 'Blade', s => s.kind !== 'stamp' && s.sharp],
  ['symmetric', 'Taper both sides', false, 'bool', 'Blade', s => s.kind !== 'stamp' && s.sharp],
  // handle
  ['baseH', 'Handle height (mm)', 2, 'num:0.6:10:0.1', 'Handle', s => s.kind !== 'stamp'],
  ['baseW', 'Handle width (mm)', 4, 'num:0:20:0.1', 'Handle', s => s.kind !== 'stamp'],
  // imprint
  ['lineT', 'Imprint line width (mm)', 1, 'num:0.4:5:0.05', 'Imprint', s => s.kind === 'imprint'],
  ['imprintD', 'Imprint depth (mm)', 3, 'num:0.5:15:0.1', 'Imprint', s => s.kind === 'imprint'],
  ['imprintBase', 'Plate behind the lines', true, 'bool', 'Imprint', s => s.kind === 'imprint'],
  ['imprintBaseW', 'Plate around each line (mm)', 2.5, 'num:0.5:20:0.1', 'Imprint', s => s.kind === 'imprint' && s.imprintBase],
  ['bars', 'Centre bars to hold loose lines', false, 'bool', 'Imprint', s => s.kind === 'imprint'],
  // stamp
  ['gap', 'Gap to the cutter wall (mm)', 0.6, 'num:0:5:0.05', 'Stamp', s => s.kind === 'stamp' || s.kind === 'cutterStamp'],
  ['plateH', 'Stamp plate thickness (mm)', 2.4, 'num:0.8:10:0.1', 'Stamp', s => s.kind === 'stamp' || s.kind === 'cutterStamp'],
  ['reliefH', 'Raised picture height (mm)', 2, 'num:0.3:10:0.1', 'Stamp', s => s.kind === 'stamp' || s.kind === 'cutterStamp'],
  ['reliefT', 'Raised line width (mm)', 1, 'num:0.4:5:0.05', 'Stamp', s => s.kind === 'stamp' || s.kind === 'cutterStamp'],
  ['grip', 'Grip on the back', true, 'bool', 'Stamp', s => s.kind === 'stamp' || s.kind === 'cutterStamp'],
  // picture
  ['bgTol', 'Background tolerance', 40, 'num:0:160:1', 'Picture', s => s.src === 'image'],
  ['lineThr', 'Dark lines threshold', 110, 'num:10:240:1', 'Picture', s => s.src === 'image'],
  ['fillGaps', 'Close small gaps in the outline (mm)', 0.6, 'num:0:5:0.1', 'Picture', s => s.src === 'image'],
  ['detail', 'Smallest detail kept (mm)', 0.4, 'num:0:3:0.05', 'Picture'],
];
const factory = () => Object.fromEntries([['src', 'shape'], ['shape', 'heart'], ...F.map(([k, , d]) => [k, d])]);
/** Your own starting settings (blade, handle, imprint…), kept in this browser. The picture and shape aren't part of them. */
const MY_DEFAULTS = 'shapeyard.cookie.defaults';
const myDefaults = () => { try { return JSON.parse(localStorage.getItem(MY_DEFAULTS) || 'null'); } catch { return null; } };
export const defaults = () => {
  const d = factory(), mine = myDefaults();
  if (mine) for (const [k] of F) if (k in mine) d[k] = mine[k];
  return d;
};
const SECTIONS = ['Essentials', 'Blade', 'Handle', 'Imprint', 'Stamp', 'Picture'];

/* =====================================================================
   Input → masks: the outline (silhouette) and the picture's dark lines
   ===================================================================== */
const shapePoly = (name, n = 360) => {
  const P = [];
  for (let i = 0; i < n; i++) {
    const t = i / n * Math.PI * 2;
    let x, y;
    switch (name) {
      case 'oval': x = Math.cos(t); y = Math.sin(t) * 0.7; break;
      case 'square': { const c = Math.cos(t), s = Math.sin(t), m = Math.max(Math.abs(c), Math.abs(s)); x = c / m; y = s / m; break; }
      case 'heart': x = 16 * Math.sin(t) ** 3 / 16; y = (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) / 16; break;
      case 'cloud': { const r = 0.82 + 0.18 * Math.abs(Math.sin(t * 3.5)); x = r * Math.cos(t); y = r * Math.sin(t) * 0.75; break; }
      default: x = Math.cos(t); y = Math.sin(t);
    }
    P.push([x, -y]);
  }
  return P;
};
function starPoly() { const P = []; for (let i = 0; i < 10; i++) { const r = i % 2 ? 0.45 : 1, a = -Math.PI / 2 + i * Math.PI / 5; P.push([r * Math.cos(a), r * Math.sin(a)]); } return P; }

/** Masks at `res` mm per pixel, with room around for the handle. */
function buildMasks(s, image) {
  const res = Math.max(0.06, s.size / 1100);       // ~1100 px across the part
  const pad = Math.ceil((Math.max(s.baseW, 0) + s.bladeT + 4) / res);
  let sil, lines = null, w, h;
  if (s.src === 'image' && image) {
    const img = image, iw = image.width, ih = image.height; // an ImageData
    // scale: the part's size in px
    const aspect = iw / ih, long = Math.max(iw, ih);
    const target = s.sizeOf === 'w' ? s.size / res * (long / iw) : s.sizeOf === 'h' ? s.size / res * (long / ih) : s.size / res;
    const k = target / long;
    w = Math.round(iw * k) + pad * 2; h = Math.round(ih * k) + pad * 2;
    const src = document.createElement('canvas'); src.width = iw; src.height = ih;
    src.getContext('2d').putImageData(img, 0, 0);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
    g.imageSmoothingQuality = 'high';
    if (s.mirror) { g.translate(w, 0); g.scale(-1, 1); }
    g.drawImage(src, pad, pad, w - pad * 2, h - pad * 2);
    const d = g.getImageData(0, 0, w, h).data;
    // background: near the corner colour (white here), flood-filled in from the edges
    const n = w * h, bg = new Uint8Array(n), tol = s.bgTol * s.bgTol * 3;
    const ref = [d[(pad * w + pad) * 4] ?? 255, d[(pad * w + pad) * 4 + 1] ?? 255, d[(pad * w + pad) * 4 + 2] ?? 255];
    const isBg = p => { const i = p * 4; if (d[i + 3] < 128) return true; const a = d[i] - ref[0], b = d[i + 1] - ref[1], e = d[i + 2] - ref[2]; return a * a + b * b + e * e <= tol; };
    const stack = [];
    for (let x = 0; x < w; x++) { stack.push(x, x + (h - 1) * w); }
    for (let y = 0; y < h; y++) { stack.push(y * w, y * w + w - 1); }
    while (stack.length) { const p = stack.pop(); if (bg[p] || !isBg(p)) continue; bg[p] = 1; const x = p % w, y = (p / w) | 0; if (x > 0) stack.push(p - 1); if (x < w - 1) stack.push(p + 1); if (y > 0) stack.push(p - w); if (y < h - 1) stack.push(p + w); }
    sil = new Uint8Array(n); for (let p = 0; p < n; p++) sil[p] = bg[p] ? 0 : 1;
    // close small gaps (dilate then erode), fill holes so the outline is one solid
    if (s.fillGaps > 0) sil = closeMask(sil, w, h, s.fillGaps / res);
    sil = fillHoles(sil, w, h);
    lines = new Uint8Array(n);
    for (let p = 0; p < n; p++) { const i = p * 4; lines[p] = sil[p] && (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) < s.lineThr ? 1 : 0; }
  } else {
    const poly = s.shape === 'star' ? starPoly() : shapePoly(s.shape);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [x, y] of poly) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const pw = x1 - x0, ph = y1 - y0, long = Math.max(pw, ph);
    const k = (s.sizeOf === 'w' ? s.size / pw : s.sizeOf === 'h' ? s.size / ph : s.size / long) / res;
    w = Math.round(pw * k) + pad * 2; h = Math.round(ph * k) + pad * 2;
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#000'; g.beginPath();
    poly.forEach(([x, y], i) => { const X = pad + (x - x0) * k, Y = pad + (y - y0) * k; i ? g.lineTo(X, Y) : g.moveTo(X, Y); });
    g.closePath(); g.fill();
    const d = g.getImageData(0, 0, w, h).data;
    sil = new Uint8Array(w * h); for (let p = 0; p < w * h; p++) sil[p] = d[p * 4 + 3] > 127 ? 1 : 0;
  }
  return { sil, lines, w, h, res };
}
function closeMask(m, w, h, r) {
  const dOut = KC.edt(m, w, h);                       // distance to the shape
  const grown = new Uint8Array(w * h); for (let p = 0; p < w * h; p++) grown[p] = dOut[p] <= r ? 1 : 0;
  const inv = new Uint8Array(w * h); for (let p = 0; p < w * h; p++) inv[p] = grown[p] ? 0 : 1;
  const dIn = KC.edt(inv, w, h);
  const out = new Uint8Array(w * h); for (let p = 0; p < w * h; p++) out[p] = dIn[p] > r ? 1 : 0;
  return out;
}
function fillHoles(m, w, h) {
  const out = new Uint8Array(w * h).fill(1), stack = [];
  for (let x = 0; x < w; x++) stack.push(x, x + (h - 1) * w);
  for (let y = 0; y < h; y++) stack.push(y * w, y * w + w - 1);
  while (stack.length) { const p = stack.pop(); if (!out[p] || m[p]) continue; out[p] = 0; const x = p % w, y = (p / w) | 0; if (x > 0) stack.push(p - 1); if (x < w - 1) stack.push(p + 1); if (y > 0) stack.push(p - w); if (y < h - 1) stack.push(p + w); }
  return out;
}

/* =====================================================================
   Masks → solids
   ===================================================================== */
/** Signed distance to the outline in mm (negative inside). */
function signedDist(M) {
  const { sil, w, h, res } = M, n = w * h;
  const out = KC.edt(sil, w, h), inv = new Uint8Array(n); for (let p = 0; p < n; p++) inv[p] = sil[p] ? 0 : 1;
  const inn = KC.edt(inv, w, h), sd = new Float32Array(n);
  for (let p = 0; p < n; p++) sd[p] = (sil[p] ? -(inn[p] - 0.5) : (out[p] - 0.5)) * res;
  return sd;
}
const band = (n, f) => { const m = new Uint8Array(n); for (let p = 0; p < n; p++) m[p] = f(p) ? 1 : 0; return m; };
/** Extrude a mask between z0 and z1 (mm). Pixel (0,0) is the top-left; y is flipped so the part reads right way up. */
function extrudeMask(mask, M, z0, z1, ox = 0, oy = 0, detail = 0.4) {
  if (z1 - z0 < 1e-4) return null;
  const loops = KC.traceMask(mask, M.w, M.h);
  if (!loops.length) return null;
  const toMM = ([x, y]) => [x * M.res + ox, -y * M.res + oy];
  const shapes = KC.loopsToShapes(loops, toMM, { simplify: Math.max(0.35, detail / M.res * 0.35), smooth: true, minArea: Math.max(detail * detail, 0.05) });
  if (!shapes.length) return null;
  const g = new THREE.ExtrudeGeometry(shapes, { depth: z1 - z0, bevelEnabled: false, curveSegments: 4 });
  g.translate(0, 0, z0);
  return g.index ? g.toNonIndexed() : g;
}

/** Build every part. Returns [{name, geo}] laid out side by side, in mm, standing on z = 0. */
export function build(s, image) {
  const M = buildMasks(s, image), n = M.w * M.h, sd = signedDist(M);
  const cx = -M.w * M.res / 2, cy = M.h * M.res / 2; // centre the part on the origin
  const parts = [];
  const t = s.bladeT;
  // where the wall sits across the outline: [inner edge, outer edge] in signed mm
  const [wi, wo] = s.bladeAt === 'out' ? [0, t] : s.bladeAt === 'mid' ? [-t / 2, t / 2] : [-t, 0];
  const cutterGeos = [];
  if (s.kind !== 'stamp') {
    // handle (flange) at the bottom: the wall plus the handle width outside it
    cutterGeos.push(extrudeMask(band(n, p => sd[p] >= wi && sd[p] <= wo + s.baseW), M, 0, s.baseH, cx, cy, s.detail));
    // the wall: full width up to where the edge starts to taper, then thinner layers to the tip
    const taperH = s.sharp ? Math.min(s.tipH, s.bladeH - s.baseH - 0.4) : 0;
    const wallTop = s.bladeH - taperH;
    cutterGeos.push(extrudeMask(band(n, p => sd[p] >= wi && sd[p] <= wo), M, s.baseH, wallTop, cx, cy, s.detail));
    if (taperH > 0) {
      // fine steps (0.1 mm, finer than a print layer) so the slope reads smooth
      const steps = Math.min(30, Math.max(4, Math.round(taperH / 0.1))), tip = Math.min(s.tipT, t);
      // the inner face (the one that shapes the cookie) runs straight up to the edge and the slope is on the
      // outside; "both sides" keeps the edge in the middle of the wall
      const mid = (wi + wo) / 2;
      for (let i = 0; i < steps; i++) {
        const f = (i + 1) / steps, width = t + (tip - t) * f;
        const [a, b] = s.symmetric ? [mid - width / 2, mid + width / 2] : [wi, wi + width];
        cutterGeos.push(extrudeMask(band(n, p => sd[p] >= a && sd[p] <= b), M, wallTop + taperH * i / steps, wallTop + taperH * (i + 1) / steps, cx, cy, s.detail));
      }
    }
    if (s.kind === 'imprint' && M.lines) {
      // the picture's lines, thickened to an even width, kept clear of the outer wall
      const lt = s.lineT, lineDist = KC.edt(M.lines, M.w, M.h);
      const lineM = band(n, p => lineDist[p] * M.res <= lt / 2 && sd[p] < wi - 0.2);
      const imprintTop = Math.max(s.baseH + 0.6, s.bladeH - s.imprintD);
      cutterGeos.push(extrudeMask(lineM, M, s.baseH, imprintTop, cx, cy, s.detail));
      if (s.imprintBase) {
        const plateDist = KC.edt(lineM, M.w, M.h);
        cutterGeos.push(extrudeMask(band(n, p => plateDist[p] * M.res <= s.imprintBaseW && sd[p] <= wo), M, 0, s.baseH, cx, cy, s.detail));
      }
      if (s.bars) {
        // two crossing bars over the handle so loose islands of lines are held
        const bw = Math.max(3, s.baseW) / M.res, mx = M.w / 2, my = M.h / 2;
        cutterGeos.push(extrudeMask(band(n, p => { const x = p % M.w, y = (p / M.w) | 0; return sd[p] <= wo && (Math.abs(x - mx) <= bw / 2 || Math.abs(y - my) <= bw / 2); }), M, 0, s.baseH, cx, cy, s.detail));
      }
    }
    const g = merge(cutterGeos);
    if (g) parts.push({ name: KINDS[s.kind === 'cutterStamp' ? 'cutter' : s.kind].label, geo: g });
  }
  if (s.kind === 'stamp' || s.kind === 'cutterStamp') {
    // the stamp fits inside the cutter's wall with a gap; for a lone stamp it follows the outline itself
    const inner = s.kind === 'stamp' ? -s.gap : wi - s.gap;
    const off = s.kind === 'cutterStamp' ? M.w * M.res + 6 : 0; // set it beside the cutter
    // the stamp is pressed face down, so its picture is mirrored to read the right way round on the cookie
    const mir = m => { const o = new Uint8Array(n); for (let y = 0; y < M.h; y++) for (let x = 0; x < M.w; x++) o[y * M.w + x] = m[y * M.w + (M.w - 1 - x)]; return o; };
    const geos = [extrudeMask(mir(band(n, p => sd[p] <= inner)), M, 0, s.plateH, cx + off, cy, s.detail)];
    if (M.lines) {
      const lt = s.reliefT, ld = KC.edt(M.lines, M.w, M.h);
      geos.push(extrudeMask(mir(band(n, p => ld[p] * M.res <= lt / 2 && sd[p] <= inner - 0.4)), M, s.plateH, s.plateH + s.reliefH, cx + off, cy, s.detail));
    }
    const stamp = merge(geos);
    if (stamp) {
      parts.push({ name: 'Stamp', geo: stamp });
      if (s.grip) {
        // printed on its own and glued (or pressed) onto the back of the plate
        stamp.computeBoundingBox();
        const b = stamp.boundingBox, r = Math.max(6, Math.min(b.max.x - b.min.x, b.max.y - b.min.y) * 0.16), gh = Math.max(10, r * 1.3);
        const grip = new THREE.CylinderGeometry(r * 0.8, r, gh, 48).rotateX(Math.PI / 2).toNonIndexed();
        grip.translate(b.max.x + r + 6, (b.min.y + b.max.y) / 2, gh / 2);
        parts.push({ name: 'Stamp grip', geo: grip });
      }
    }
  }
  for (const p of parts) { p.geo.computeVertexNormals(); }
  return parts;
}
function merge(list) {
  const geos = list.filter(Boolean).map(g => { const c = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(c.attributes)) if (k !== 'position') c.deleteAttribute(k); return c; });
  if (!geos.length) return null;
  return geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
}

/* =====================================================================
   The page
   ===================================================================== */
let H = null, root = null, s = defaults(), image = null, parts = [], started = false;
let renderer, scene, camera, orbit, group, needs = true, firstFit = true;

export function init(hooks) { H = hooks; }
/** What the design keeps: the settings and the picture (as a small data URL). */
export function getDoc() { return touched ? { settings: s, image: imageURL } : null; }
let touched = false, imageURL = null;
export async function setDoc(d) {
  s = { ...defaults(), ...(d?.settings || {}) };
  imageURL = d?.image || null; image = null; touched = !!d;
  if (imageURL) image = await loadImage(imageURL).catch(() => null);
  if (started) { renderPanel(); rebuild(true); firstFit = true; }
}
function loadImage(url) {
  return new Promise((res, rej) => { const img = new Image(); img.onload = () => res(toImageData(img)); img.onerror = rej; img.src = url; });
}
function toImageData(img) { const d = KC.readImage(img, 900); return d; }

export function show() {
  root = $('#cookiePane');
  root.hidden = false;
  if (!started) { started = true; initView(); bindTop(); renderPanel(); }
  needs = true; rebuild(true);
}
export function hide() { if (root) root.hidden = true; }

function changed(now = false) { touched = true; H?.onChange?.(); rebuild(now); }
let timer = 0, building = false;
function rebuild(now) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const t0 = performance.now();
    setStatus('Working…');
    setTimeout(() => { // a moment for "Working…" to show (not requestAnimationFrame: it stalls in background tabs)
      try {
        parts = build(s, image);
        showParts();
        const sizes = parts.map(p => { p.geo.computeBoundingBox(); const z = p.geo.boundingBox.getSize(new THREE.Vector3()); return `${p.name}: ${z.x.toFixed(1)} × ${z.y.toFixed(1)} × ${z.z.toFixed(1)} mm`; });
        setStatus(sizes.join(' · ') + ` · ${Math.round(performance.now() - t0)} ms`);
      } catch (e) { console.error(e); setStatus('Could not make this: ' + e.message, true); }
    }, 20);
  }, now ? 0 : 250);
}
function setStatus(t, bad) { const el = $('#cookieStatus'); if (el) { el.textContent = t; el.classList.toggle('bad', !!bad); } }

function renderPanel() {
  const box = $('#cookieSettings');
  const vis = ([, , , , , show]) => !show || show(s);
  box.innerHTML = SECTIONS.map(sec => {
    const fields = F.filter(f => f[4] === sec && vis(f));
    if (!fields.length) return '';
    return `<details class="cksec" ${sec === 'Essentials' || sec === 'Blade' || openSecs.has(sec) ? 'open' : ''} data-sec="${sec}"><summary>${sec}</summary>${fields.map(field).join('')}</details>`;
  }).join('') + `<p class="muted small">${esc(KINDS[s.kind].hint)}.</p>
    <div class="ckdefaults"><button type="button" class="btn small" data-ckact="save" title="New cookie designs start with these settings">Save as my default</button>
      <button type="button" class="btn small" data-ckact="reset" title="Put back your default settings (the picture stays)">Reset to my default</button>
      ${myDefaults() ? `<button type="button" class="hib small" data-ckact="factory" title="Forget your default and use the built-in settings">Use built-in settings</button>` : ''}</div>`;
  $$('[data-k]', box).forEach(el => {
    const k = el.dataset.k;
    const set = () => { s[k] = el.type === 'checkbox' ? el.checked : el.tagName === 'SELECT' ? el.value : +el.value; const out = el.parentElement.querySelector('output'); if (out) out.textContent = el.value; };
    el.addEventListener('input', () => { set(); if (el.type === 'range') changed(); });
    el.addEventListener('change', () => { set(); changed(true); if (el.type !== 'range') renderPanel(); });
    el.addEventListener('keydown', e => e.stopPropagation());
  });
  $$('[data-ckact]', box).forEach(b => b.addEventListener('click', () => {
    const keep = { src: s.src, shape: s.shape };
    if (b.dataset.ckact === 'save') {
      try { localStorage.setItem(MY_DEFAULTS, JSON.stringify(Object.fromEntries(F.map(([k]) => [k, s[k]])))); H.toast('Saved: new cookie designs start with these settings'); }
      catch { H.toast('Could not save the default in this browser', 'error'); }
      renderPanel(); return;
    }
    if (b.dataset.ckact === 'factory') { try { localStorage.removeItem(MY_DEFAULTS); } catch { } }
    s = { ...defaults(), ...keep };
    H.toast(b.dataset.ckact === 'factory' ? 'Built-in settings back' : 'Your default settings are back');
    renderPanel(); changed(true);
  }));
  $$('details.cksec', box).forEach(d => d.addEventListener('toggle', () => { d.open ? openSecs.add(d.dataset.sec) : openSecs.delete(d.dataset.sec); }));
  $$('#cookieShapes [data-shape]').forEach(b => b.classList.toggle('on', s.src === 'shape' && b.dataset.shape === s.shape));
}
const openSecs = new Set();
function field([k, label, def, type]) {
  const v = s[k] ?? def;
  if (type === 'bool') return `<label class="ckf chk"><input type="checkbox" data-k="${k}" ${v ? 'checked' : ''}><span>${label}</span></label>`;
  if (type.startsWith('sel:')) return `<label class="ckf"><span>${label}</span><select data-k="${k}">${type.slice(4).split('|').map(o => { const [a, b] = o.split('='); return `<option value="${a}" ${a === v ? 'selected' : ''}>${esc(b)}</option>`; }).join('')}</select></label>`;
  const [, min, max, step] = type.split(':');
  return `<label class="ckf"><span>${label} <output>${v}</output></span><input type="range" data-k="${k}" min="${min}" max="${max}" step="${step}" value="${v}"></label>`;
}

function bindTop() {
  $('#cookieShapes').innerHTML = Object.entries(SHAPES).map(([k, l]) => `<button type="button" class="btn small" data-shape="${k}">${l}</button>`).join('');
  $$('#cookieShapes [data-shape]').forEach(b => b.onclick = () => { s.src = 'shape'; s.shape = b.dataset.shape; firstFit = true; renderPanel(); changed(true); });
  const file = $('#cookieFile');
  $('#cookieUpload').onclick = () => file.click();
  file.onchange = () => { const f = file.files[0]; if (f) useFile(f); file.value = ''; };
  const drop = $('#cookieView');
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('drag'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
  drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('drag'); const f = e.dataTransfer.files[0]; if (f) useFile(f); });
  window.addEventListener('paste', e => { if (!root || root.hidden) return; const f = [...(e.clipboardData?.files || [])].find(x => x.type.startsWith('image/')); if (f) useFile(f); });
  $('#cookieStl').onclick = download;
  $('#cookieSend').onclick = sendToShapes;
  $('#cookieFit').onclick = fit;
}
async function useFile(f) {
  if (!f.type.startsWith('image/')) { H.toast('That is not a picture', 'error'); return; }
  const url = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(f); });
  // keep a smaller copy in the design
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
  const c = document.createElement('canvas'), k = Math.min(1, 1000 / Math.max(img.naturalWidth, img.naturalHeight));
  c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  imageURL = c.toDataURL('image/png');
  image = toImageData(img);
  s.src = 'image'; firstFit = true;
  renderPanel(); changed(true);
}

function initView() {
  const canvas = $('#cookieCanvas'), view = $('#cookieView');
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  scene = new THREE.Scene(); scene.background = new THREE.Color(0x1d3961);
  camera = new THREE.PerspectiveCamera(35, 1, 0.5, 5000); camera.up.set(0, 0, 1); camera.position.set(90, -150, 140);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x3a4458, 1.2));
  const sun = new THREE.DirectionalLight(0xffffff, 2); sun.position.set(100, -150, 250); scene.add(sun);
  const grid = new THREE.GridHelper(400, 40, 0x4a6a9a, 0x2a4a76); grid.rotation.x = Math.PI / 2; scene.add(grid);
  group = new THREE.Group(); scene.add(group);
  orbit = new OrbitControls(camera, canvas); orbit.enableDamping = true;
  orbit.addEventListener('change', () => { needs = true; });
  const loop = () => {
    requestAnimationFrame(loop);
    if (!root || root.hidden) return;
    const moved = orbit.update(), w = view.clientWidth, h = view.clientHeight;
    if (canvas.width !== Math.floor(w * renderer.getPixelRatio()) || canvas.height !== Math.floor(h * renderer.getPixelRatio())) { renderer.setSize(w, h, false); camera.aspect = w / Math.max(h, 1); camera.updateProjectionMatrix(); needs = true; }
    if (!needs && !moved) return; needs = false; renderer.render(scene, camera);
  };
  loop();
}
const COLOURS = [0xf4645a, 0xffc94a];
function showParts() {
  group.children.slice().forEach(m => { group.remove(m); m.geometry.dispose(); });
  parts.forEach((p, i) => group.add(new THREE.Mesh(p.geo, new THREE.MeshStandardMaterial({ color: COLOURS[i % 2], roughness: 0.5, metalness: 0.05 }))));
  needs = true;
  if (firstFit) { firstFit = false; fit(); }
}
function fit() {
  if (!group.children.length) return;
  const b = new THREE.Box3().setFromObject(group), c = b.getCenter(new THREE.Vector3()), r = Math.max(b.getSize(new THREE.Vector3()).length() / 2, 10);
  const dir = new THREE.Vector3(0.45, -0.8, 0.75).normalize();
  orbit.target.copy(c); camera.position.copy(c).addScaledVector(dir, r / Math.sin(camera.fov * Math.PI / 360) * 1.1); needs = true;
}
function download() {
  if (!parts.length) return;
  const g = new THREE.Group(); parts.forEach(p => g.add(new THREE.Mesh(p.geo)));
  const data = new STLExporter().parse(g, { binary: true });
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type: 'model/stl' }));
  a.download = ((H.name?.() || 'cookie') + ' ' + KINDS[s.kind].label).replace(/[^\w-]+/g, '-') + '.stl'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function sendToShapes() {
  if (!parts.length) return;
  H.sendToShapes(parts.map(p => ({ name: p.name, geo: p.geo.clone() })));
}
