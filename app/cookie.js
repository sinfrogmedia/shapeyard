// Cookie mode: turn a picture (or a basic shape) into cookie cutters, imprint cutters and stamps.
// Everything is worked out on a fine pixel grid: the outline is a mask, distance maps give exact wall
// widths at any point, and the bands are traced back into smooth outlines and extruded. Runs in the browser.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as KC from './keychain.js?v=__BUILD__';
import { openPictureEditor } from './cookieedit.js?v=__BUILD__';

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
  stencil: { label: 'Stencil', hint: 'A thin sheet with the picture cut out, for dusting sugar or cocoa, or airbrushing' },
  practice: { label: 'Practice cookie', hint: 'A printed cookie, the shape your cutter makes, to try a design without baking' },
  topper: { label: 'Cake topper', hint: 'The picture as a flat plaque with raised lines, on a stick' },
sandwich: { label: 'Sandwich cutter', hint: 'Cuts two layers of dough and seals the edge with a blunt ring inside the blade; a matching sealer stamp presses the top' },  roller: { label: 'Texture roller', hint: 'A roller that presses the picture into dough, repeated all the way round (slide it on a dowel)' },
cakepop: { label: 'Cake pop mold', hint: 'A blunt mold ring with a slot for the stick, and a plunger that presses the shape and its picture' },
};
const CUTS = ['cutter', 'imprint', 'cutterStamp', 'sandwich', 'cakepop'];        // things with a blade
const STAMPS = ['stamp', 'cutterStamp', 'sandwich', 'cakepop'];
export const SHAPES = { circle: 'Circle', oval: 'Oval', square: 'Square', heart: 'Heart', star: 'Star', cloud: 'Cloud' };
// [key, label, default, type, section, show?]  type: num:min:max:step | bool | sel:a=A|b=B
const F = [
  ['kind', 'Thing to make', 'cutter', 'sel:' + Object.entries(KINDS).map(([k, v]) => `${k}=${v.label}`).join('|'), 'Essentials'],
  ['size', 'Size (mm)', 75, 'num:10:400:1', 'Essentials'],
  ['sizeOf', 'Size is the', 'long', 'sel:long=Longest side|w=Width|h=Height', 'Essentials'],
  ['mirror', 'Mirror the picture', false, 'bool', 'Essentials'],
['set', 'One per separate shape in the picture', false, 'bool', 'Copies', s => s.src === 'image'],  ['pair', 'Also make a mirrored copy (left and right)', false, 'bool', 'Copies'],  ['multiX', 'Copies across (multi-cutter)', 1, 'num:1:6:1', 'Copies', s => s.kind === 'cutter' || s.kind === 'imprint'],  ['multiY', 'Copies down (multi-cutter)', 1, 'num:1:6:1', 'Copies', s => s.kind === 'cutter' || s.kind === 'imprint'],  ['multiGap', 'Gap between copies (mm)', 4, 'num:1:20:0.5', 'Copies', s => (s.kind === 'cutter' || s.kind === 'imprint') && s.multiX * s.multiY > 1],
  // blade
  ['bladeH', 'Blade height (mm)', 12.5, 'num:3:40:0.1', 'Blade', s => CUTS.includes(s.kind)],
  ['bladeT', 'Blade thickness (mm)', 1.2, 'num:0.4:4:0.05', 'Blade', s => CUTS.includes(s.kind) || s.kind === 'practice'],
  ['bladeAt', 'Blade sits', 'in', 'sel:in=Inside the outline|mid=Centred on the outline|out=Outside the outline', 'Blade', s => CUTS.includes(s.kind) || s.kind === 'practice'],
  ['sharp', 'Sharp cutting edge', true, 'bool', 'Blade', s => CUTS.includes(s.kind)],
  ['tipT', 'Edge tip width (mm)', 0.45, 'num:0.2:2:0.05', 'Blade', s => CUTS.includes(s.kind) && s.sharp],
  ['tipH', 'Edge taper height (mm)', 3, 'num:0.4:10:0.1', 'Blade', s => CUTS.includes(s.kind) && s.sharp],
  ['symmetric', 'Taper both sides', false, 'bool', 'Blade', s => CUTS.includes(s.kind) && s.sharp],
['fondant', 'Fondant blade (thin, tapered all the way, almost no flange)', false, 'bool', 'Blade', s => CUTS.includes(s.kind)],
['extraBlade', 'Extra blade inside (a double outline)', false, 'bool', 'Blade', s => CUTS.includes(s.kind) && s.kind !== 'sandwich'],  ['extraGap', 'Gap to the extra blade (mm)', 3, 'num:0.8:20:0.1', 'Blade', s => CUTS.includes(s.kind) && s.extraBlade],  ['extraDrop', 'Extra blade shorter by (mm)', 0, 'num:0:10:0.1', 'Blade', s => CUTS.includes(s.kind) && s.extraBlade],  ['stickD', 'Stick slot width (mm)', 4.5, 'num:2:10:0.1', 'Blade', s => s.kind === 'cakepop'],
  // handle
  ['baseH', 'Handle height (mm)', 2, 'num:0.6:10:0.1', 'Handle', s => CUTS.includes(s.kind)],
  ['baseW', 'Handle width (mm)', 4, 'num:0:20:0.1', 'Handle', s => CUTS.includes(s.kind)],
['roundEdge', 'Rounded handle edge', false, 'bool', 'Handle', s => CUTS.includes(s.kind)],
  // imprint
  ['lineT', 'Imprint line width (mm)', 1, 'num:0.4:5:0.05', 'Imprint', s => s.kind === 'imprint' || s.kind === 'practice'],
  ['imprintD', 'Imprint depth (mm)', 3, 'num:0.5:15:0.1', 'Imprint', s => s.kind === 'imprint'],
  ['imprintBase', 'Plate behind the lines', true, 'bool', 'Imprint', s => s.kind === 'imprint'],
  ['imprintBaseW', 'Plate around each line (mm)', 2.5, 'num:0.5:20:0.1', 'Imprint', s => s.kind === 'imprint' && s.imprintBase],
  ['bars', 'Centre bars to hold loose lines', false, 'bool', 'Imprint', s => s.kind === 'imprint'],
['depthCurve', 'Line tip shape (depth curve)', 'flat', 'sel:flat=Flat|round=Rounded|v=Pointed', 'Imprint', s => s.kind === 'imprint'],
  // stamp
  ['gap', 'Gap to the cutter wall (mm)', 0.6, 'num:0:5:0.05', 'Stamp', s => STAMPS.includes(s.kind)],
  ['plateH', 'Stamp plate thickness (mm)', 2.4, 'num:0.8:10:0.1', 'Stamp', s => STAMPS.includes(s.kind) || s.kind === 'topper'],
  ['reliefH', 'Raised picture height (mm)', 2, 'num:0.3:10:0.1', 'Stamp', s => STAMPS.includes(s.kind) || s.kind === 'topper'],
  ['reliefT', 'Raised line width (mm)', 1, 'num:0.4:5:0.05', 'Stamp', s => STAMPS.includes(s.kind) || s.kind === 'topper' || s.kind === 'roller'],
  ['grip', 'Grip on the back', true, 'bool', 'Stamp', s => STAMPS.includes(s.kind)],
['crimpInset', 'Sealing ring inside the blade (mm)', 3, 'num:1:10:0.25', 'Sandwich', s => s.kind === 'sandwich'],  ['crimpW', 'Sealing ring width (mm)', 1.6, 'num:0.8:5:0.1', 'Sandwich', s => s.kind === 'sandwich'],  ['crimpDrop', 'Sealing ring shorter than the blade by (mm)', 2.5, 'num:0.5:8:0.1', 'Sandwich', s => s.kind === 'sandwich'],  ['sealer', 'Sealer stamp for the top', true, 'bool', 'Sandwich', s => s.kind === 'sandwich'],  ['rollerD', 'Roller diameter (mm)', 35, 'num:15:120:1', 'Texture roller', s => s.kind === 'roller'],  ['rollerL', 'Roller length (mm)', 70, 'num:20:250:1', 'Texture roller', s => s.kind === 'roller'],  ['rollerH', 'Pattern depth (mm)', 1.5, 'num:0.4:5:0.1', 'Texture roller', s => s.kind === 'roller'],  ['rollerGap', 'Space between repeats (mm)', 4, 'num:0:30:0.5', 'Texture roller', s => s.kind === 'roller'],  ['brick', 'Brick layout (every other row shifted)', true, 'bool', 'Texture roller', s => s.kind === 'roller'],  ['rollerInvert', 'Pattern sunk in (presses raised shapes)', false, 'bool', 'Texture roller', s => s.kind === 'roller'],  ['axleD', 'Hole for a dowel (mm, 0 = solid)', 9, 'num:0:40:0.5', 'Texture roller', s => s.kind === 'roller'],  ['wallText', 'Text round the handle', '', 'text', 'Text', s => CUTS.includes(s.kind)],  ['textSize', 'Text size (mm)', 3.5, 'num:1.5:15:0.1', 'Text', s => CUTS.includes(s.kind) && String(s.wallText).trim()],  ['textPos', 'Text position round the outline (%)', 0, 'num:0:100:1', 'Text', s => CUTS.includes(s.kind) && String(s.wallText).trim()],  ['plateText', 'Name plate text (Enter for a new line)', '', 'text', 'Text', s => CUTS.includes(s.kind)],  ['plateFont', 'Name plate letter size (mm)', 6, 'num:2:20:0.5', 'Text', s => CUTS.includes(s.kind) && String(s.plateText).trim()],  ['platePos', 'Name plate position round the outline (%)', 0, 'num:0:100:1', 'Text', s => CUTS.includes(s.kind) && String(s.plateText).trim()],  ['textH', 'Raised letter height (mm)', 0.8, 'num:0.3:4:0.1', 'Text', s => CUTS.includes(s.kind) && (String(s.wallText).trim() || String(s.plateText).trim())],  ['font', 'Font', 'fredoka', 'font', 'Text', s => CUTS.includes(s.kind) && (String(s.wallText).trim() || String(s.plateText).trim())],
['sheetH', 'Sheet thickness (mm)', 1.2, 'num:0.4:4:0.1', 'Stencil', s => s.kind === 'stencil'],  ['sheetMargin', 'Margin round the picture (mm)', 8, 'num:2:30:0.5', 'Stencil', s => s.kind === 'stencil'],  ['sheetShape', 'Sheet shape', 'rect', 'sel:rect=Rectangle|outline=Follows the outline', 'Stencil', s => s.kind === 'stencil'],  ['rim', 'Raised rim width (mm, 0 = none)', 3, 'num:0:10:0.5', 'Stencil', s => s.kind === 'stencil'],  ['cookieH', 'Cookie thickness (mm)', 6, 'num:2:15:0.1', 'Practice cookie', s => s.kind === 'practice'],  ['cookieRecess', 'Imprint depth in the cookie (mm)', 1.5, 'num:0.3:5:0.1', 'Practice cookie', s => s.kind === 'practice'],  ['topperBorder', 'Border round the picture (mm)', 2, 'num:0:10:0.5', 'Cake topper', s => s.kind === 'topper'],  ['stickW', 'Stick width (mm)', 8, 'num:3:20:0.5', 'Cake topper', s => s.kind === 'topper'],  ['stickL', 'Stick length (mm)', 45, 'num:10:120:1', 'Cake topper', s => s.kind === 'topper'],
  // picture
  ['bgTol', 'Background tolerance', 40, 'num:0:160:1', 'Picture', s => s.src === 'image'],
['imprintFrom', 'Lines come from', 'dark', 'sel:dark=Dark lines in the picture|edges=Where colours meet|both=Both', 'Picture', s => s.src === 'image'],  ['edgeThr', 'Colour difference for an edge', 60, 'num:10:200:1', 'Picture', s => s.src === 'image' && s.imprintFrom !== 'dark'],
  ['lineThr', 'Dark lines threshold', 110, 'num:10:240:1', 'Picture', s => s.src === 'image' && s.imprintFrom !== 'edges'],
  ['fillGaps', 'Close small gaps in the outline (mm)', 0.6, 'num:0:5:0.1', 'Picture', s => s.src === 'image'],
  ['detail', 'Smallest detail kept (mm)', 0.4, 'num:0:3:0.05', 'Picture'],
];
const factory = () => Object.fromEntries([['src', 'shape'], ['shape', 'heart'], ...F.map(([k, , d]) => [k, d])]);
/** Your own starting settings (blade, handle, imprint…), kept in this browser. The picture and shape aren't part of them. */
const MY_DEFAULTS = 'shapeyard.cookie.defaults';
const myDefaults = () => { try { return JSON.parse(localStorage.getItem(MY_DEFAULTS) || 'null'); } catch { return null; } };
/** Named settings profiles (also kept in this browser). */
const PROFILES = 'shapeyard.cookie.profiles';
const profiles = () => { try { return JSON.parse(localStorage.getItem(PROFILES) || '{}') || {}; } catch { return {}; } };
const saveProfiles = all => { try { localStorage.setItem(PROFILES, JSON.stringify(all)); } catch { H?.toast?.('Could not save profiles in this browser', 'error'); } };
export const defaults = () => {
  const d = factory(), mine = myDefaults();
  if (mine) for (const [k] of F) if (k in mine) d[k] = mine[k];
  return d;
};
const SECTIONS = ['Essentials', 'Copies', 'Blade', 'Handle', 'Imprint', 'Sandwich', 'Stamp', 'Texture roller', 'Stencil', 'Practice cookie', 'Cake topper', 'Text', 'Picture'];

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
  const pad = Math.ceil((Math.max(s.baseW, s.kind === 'stencil' ? s.sheetMargin : 0, s.topperBorder || 0) + s.bladeT + 4) / res);
  let sil, lines = null, w, h;
  if (s.src === 'image' && image) {
    const img = image; // an ImageData
    // crop to the drawing itself (not the empty margin round it), so the size you set is the outline's size
    const sd0 = img.data, W0 = img.width, H0 = img.height, tol0 = s.bgTol * s.bgTol * 3;
    const r0 = [sd0[0], sd0[1], sd0[2]];
    let bx0 = W0, bx1 = -1, by0 = H0, by1 = -1;
    for (let y = 0; y < H0; y++) for (let x = 0; x < W0; x++) {
      const i = (x + y * W0) * 4; if (sd0[i + 3] < 128) continue;
      const a = sd0[i] - r0[0], b = sd0[i + 1] - r0[1], e = sd0[i + 2] - r0[2];
      if (sd0[3] >= 128 && a * a + b * b + e * e <= tol0) continue;
      if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y;
    }
    if (bx1 < bx0) { bx0 = 0; by0 = 0; bx1 = W0 - 1; by1 = H0 - 1; }
    const iw = bx1 - bx0 + 1, ih = by1 - by0 + 1;
    // scale: the part's size in px
    const long = Math.max(iw, ih);
    const target = s.sizeOf === 'w' ? s.size / res * (long / iw) : s.sizeOf === 'h' ? s.size / res * (long / ih) : s.size / res;
    const k = target / long;
    w = Math.round(iw * k) + pad * 2; h = Math.round(ih * k) + pad * 2;
    const src = document.createElement('canvas'); src.width = iw; src.height = ih;
    src.getContext('2d').putImageData(img, -bx0, -by0);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
    g.imageSmoothingQuality = 'high';
    if (s.mirror) { g.translate(w, 0); g.scale(-1, 1); }
    g.drawImage(src, pad, pad, w - pad * 2, h - pad * 2);
    const d = g.getImageData(0, 0, w, h).data;
    // background: near the corner colour (white here), flood-filled in from the edges
    const n = w * h, bg = new Uint8Array(n), tol = s.bgTol * s.bgTol * 3;
    // the background colour: the original picture's corner (white where the picture is see-through)
    const ref = sd0[3] < 128 ? [255, 255, 255] : r0;
    const inPad = p => { const x = p % w, y = (p / w) | 0; return x < pad || y < pad || x >= w - pad || y >= h - pad; };
    const isBg = p => { if (inPad(p)) return true; const i = p * 4; if (d[i + 3] < 128) return true; const a = d[i] - ref[0], b = d[i + 1] - ref[1], e = d[i + 2] - ref[2]; return a * a + b * b + e * e <= tol; };
    const stack = [];
    for (let x = 0; x < w; x++) { stack.push(x, x + (h - 1) * w); }
    for (let y = 0; y < h; y++) { stack.push(y * w, y * w + w - 1); }
    while (stack.length) { const p = stack.pop(); if (bg[p] || !isBg(p)) continue; bg[p] = 1; const x = p % w, y = (p / w) | 0; if (x > 0) stack.push(p - 1); if (x < w - 1) stack.push(p + 1); if (y > 0) stack.push(p - w); if (y < h - 1) stack.push(p + w); }
    sil = new Uint8Array(n); for (let p = 0; p < n; p++) sil[p] = bg[p] ? 0 : 1;
    // close small gaps (dilate then erode), fill holes so the outline is one solid
    if (s.fillGaps > 0) sil = closeMask(sil, w, h, s.fillGaps / res);
    sil = fillHoles(sil, w, h);
    lines = new Uint8Array(n);
    const from = s.imprintFrom || 'dark';
    if (from !== 'edges') for (let p = 0; p < n; p++) { const i = p * 4; lines[p] = sil[p] && (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) < s.lineThr ? 1 : 0; }
    if (from !== 'dark') {
      // where one colour meets another inside the outline: for pictures drawn as coloured areas, not outlines
      const t2 = s.edgeThr * s.edgeThr, diff = (a, b) => { const i = a * 4, j = b * 4, x = d[i] - d[j], y = d[i + 1] - d[j + 1], z = d[i + 2] - d[j + 2]; return x * x + y * y + z * z; };
      // compare pixels 3 apart: scaling softens a colour change over a few pixels
      const k = 3;
      for (let y = 0; y < h - k; y++) for (let x = 0; x < w - k; x++) {
        const p = x + y * w;
        if (sil[p] && sil[p + k] && sil[p + k * w] && (diff(p, p + k) > t2 || diff(p, p + k * w) > t2)) lines[p + ((k / 2) | 0) * (1 + w)] = 1;
      }
    }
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
  return { sil, lines, w, h, res, pad };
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
/** A mask as a layer between z0 and z1 (mm): its outlines (holes included), not yet a mesh. Every layer of a
 *  part is unioned into one watertight solid at the end (see solidify). Pixel (0,0) is the top-left; y is flipped
 *  so the part reads the right way up. */
function extrudeMask(mask, M, z0, z1, ox = 0, oy = 0, detail = 0.4) {
  if (z1 - z0 < 1e-4) return null;
  const loops = KC.traceMask(mask, M.w, M.h);
  if (!loops.length) return null;
  const toMM = ([x, y]) => [x * M.res + ox, -y * M.res + oy];
  const shapes = KC.loopsToShapes(loops, toMM, { simplify: Math.max(0.35, detail / M.res * 0.35), smooth: true, minArea: Math.max(detail * detail, 0.05) });
  if (!shapes.length) return null;
  const polys = [];
  for (const sh of shapes) { const e = sh.extractPoints(4); polys.push(e.shape.map(v => [v.x, v.y]), ...e.holes.map(h => h.map(v => [v.x, v.y]))); }
  return { layers: [{ polys, z0, z1 }] };
}
const layerOf = (pts, z0, z1) => ({ layers: [{ polys: [pts], z0, z1 }] });
/** Bounds of a part that is still layers. */
function boundsOf(part) {
  const b = new THREE.Box3();
  for (const l of part.layers || []) for (const poly of l.polys) for (const [x, y] of poly) { b.expandByPoint(new THREE.Vector3(x, y, l.z0)); b.expandByPoint(new THREE.Vector3(x, y, l.z1)); }
  for (const g of part.geos || []) { g.computeBoundingBox(); b.union(g.boundingBox); }
  return b;
}

/** The outline itself (signed distance 0) as polygons in mm, for exact offsets. */
function outlinePolys(M, ox, oy, detail) {
  const loops = KC.traceMask(M.sil, M.w, M.h); if (!loops.length) return [];
  const toMM = ([x, y]) => [x * M.res + ox, -y * M.res + oy];
  const shapes = KC.loopsToShapes(loops, toMM, { simplify: Math.max(0.35, detail / M.res * 0.35), smooth: true, minArea: Math.max(detail * detail, 0.05) });
  const polys = [];
  for (const sh of shapes) { const e = sh.extractPoints(4); polys.push(e.shape.map(v => [v.x, v.y]), ...e.holes.map(h => h.map(v => [v.x, v.y]))); }
  return polys;
}

/** A smooth solid made from exact offsets of the outline, as ONE closed mesh with no seams. Across the band its top
 *  is a height map given by `rings`: [{ d (offset from the outline, inner to outer), z (top height there) }];
 *  it stands on zb. Faces: the bottom, the inner face (first ring), the top strips between neighbouring rings,
 *  and the outer face (last ring). Used for blades (flat tip, straight slope) and rounded handles (a quarter circle). */
function profileManifold(W, polys, rings, zb) {
  const { CrossSection, Manifold, Mesh } = W;
  const base = new CrossSection(polys, 'EvenOdd');
  const R = rings.map(r => { const c = base.offset(r.d, 'Round', 2, 96), s2 = c.simplify(0.01); c.delete(); const loops = s2.toPolygons().filter(p => p.length >= 3); s2.delete(); return loops; });
  base.delete();
  const verts = [], tris = [], cache = new Map();
  const at = (n, z) => { const k = n + '@' + z; if (!cache.has(k)) cache.set(k, R[n].map(loop => loop.map(([x, y]) => { verts.push(x, y, z); return verts.length / 3 - 1; }))); return cache.get(k); };
  const area = p => p.reduce((a, q, i) => { const r = p[(i + 1) % p.length]; return a + q[0] * r[1] - r[0] * q[1]; }, 0) / 2;
  const inside = (pt, poly) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) c = !c; } return c; };
  /** The top between two neighbouring rings as even strips: walk along both edges together, always joining a point
   *  on one to a point on the other, so every triangle spans the band (no flat dips). Needs each loop of one ring to
   *  have a partner in the other; returns false when it hasn't (then the general fill is used). */
  const strips = (o, zo, i, zi) => {
    const O = R[o], I = R[i];
    if (O.length !== I.length) return false;
    const d2 = (p, q) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2;
    const used = new Set(), pairs = [];
    for (let li = 0; li < I.length; li++) {
      let best = -1, bd = Infinity;
      for (let lo = 0; lo < O.length; lo++) {
        if (used.has(lo) || Math.sign(area(O[lo])) !== Math.sign(area(I[li]))) continue;
        const p = I[li][0]; let m = Infinity; for (const q of O[lo]) m = Math.min(m, d2(p, q));
        if (m < bd) { bd = m; best = lo; }
      }
      if (best < 0) return false;
      used.add(best); pairs.push([best, li]);
    }
    const oi = at(o, zo), ii = at(i, zi);
    for (const [lo, li] of pairs) {
      const A = O[lo], B = I[li], ia = oi[lo], ib = ii[li], n = A.length, m = B.length;
      let j0 = 0, bd = Infinity; B.forEach((q, j) => { const d = d2(A[0], q); if (d < bd) { bd = d; j0 = j; } });
      let a = 0, b = 0;
      while (a < n || b < m) {
        const stepA = b >= m || (a < n && d2(A[(a + 1) % n], B[(j0 + b) % m]) <= d2(A[a % n], B[(j0 + b + 1) % m]));
        // the band is left of the outer loop and right of the inner one, so this order faces up
        if (stepA) { tris.push(ia[a % n], ia[(a + 1) % n], ib[(j0 + b) % m]); a++; }
        else { tris.push(ia[a % n], ib[(j0 + b + 1) % m], ib[(j0 + b) % m]); b++; }
      }
    }
    return true;
  };
  /** The general fill of the band between ring o (at zo) and ring i (at zi), facing up or down. */
  const region = (o, zo, i, zi, up) => {
    if (up && strips(o, zo, i, zi)) return;
    const contours = [];
    R[o].forEach((loop, k) => contours.push({ pts: loop, idx: at(o, zo)[k] }));
    R[i].forEach((loop, k) => contours.push({ pts: loop.slice().reverse(), idx: at(i, zi)[k].slice().reverse() }));
    const outs = contours.filter(c => area(c.pts) > 0).map(c => ({ ...c, a: area(c.pts), holes: [] })).sort((p, q) => p.a - q.a);
    for (const h of contours.filter(c => area(c.pts) <= 0)) outs.find(ot => inside(h.pts[0], ot.pts))?.holes.push(h);
    for (const ot of outs) {
      const v2 = p => p.map(([x, y]) => new THREE.Vector2(x, y));
      const faces = THREE.ShapeUtils.triangulateShape(v2(ot.pts), ot.holes.map(h => v2(h.pts)));
      const all = [...ot.idx, ...ot.holes.flatMap(h => h.idx)], pts = [...ot.pts, ...ot.holes.flatMap(h => h.pts)];
      for (const [a, b2, c] of faces) {
        const cz = (pts[b2][0] - pts[a][0]) * (pts[c][1] - pts[a][1]) - (pts[b2][1] - pts[a][1]) * (pts[c][0] - pts[a][0]);
        if ((cz > 0) === up) tris.push(all[a], all[b2], all[c]); else tris.push(all[a], all[c], all[b2]);
      }
    }
  };
  /** A vertical face along every loop of a ring. Material on the loop's left (outer face) or right (inner face). */
  const wall = (n, z0, z1, outerFace) => {
    if (z1 - z0 < 1e-6) return;
    const bot = at(n, z0), top = at(n, z1);
    bot.forEach((B, li) => {
      const T = top[li], m = B.length;
      for (let i = 0; i < m; i++) {
        const j = (i + 1) % m;
        if (outerFace) tris.push(T[i], B[i], B[j], T[i], B[j], T[j]); else tris.push(T[i], B[j], B[i], T[i], T[j], B[j]);
      }
    });
  };
  const last = rings.length - 1;
  region(last, zb, 0, zb, false);                                   // bottom
  wall(0, zb, rings[0].z, false);                                   // inner face
  wall(last, zb, rings[last].z, true);                              // outer face
  for (let k = 0; k < last; k++) region(k + 1, rings[k + 1].z, k, rings[k].z, true); // the top, ring to ring
  try {
    const m = new Manifold(new Mesh({ numProp: 3, vertProperties: new Float32Array(verts), triVerts: new Uint32Array(tris) }));
    const st = m.status?.();
    if (st && st !== 'NoError') { console.warn('smooth solid not closed:', st); m.delete(); return null; }
    return m;
  } catch (e) { console.warn('smooth solid', e); return null; }
}
/** A blade with a smooth sloped cutting edge: flat on the tip, then a straight slope down to the outer face (and to
 *  the inner face too when it tapers on both sides). b: { polys, wi, wo, tip, symmetric, z0, zt (slope starts), z1 } */
function bladeManifold(W, b) {
  if (b.straight) return profileManifold(W, b.polys, [{ d: b.wi, z: b.z1 }, { d: b.wo, z: b.z1 }], b.z0); // a plain wall
  const mid = (b.wi + b.wo) / 2;
  const rings = b.symmetric
    ? [{ d: b.wi, z: b.zt }, { d: mid - b.tip / 2, z: b.z1 }, { d: mid + b.tip / 2, z: b.z1 }, { d: b.wo, z: b.zt }]
    : [{ d: b.wi, z: b.z1 }, { d: b.wi + b.tip, z: b.z1 }, { d: b.wo, z: b.zt }];
  return profileManifold(W, b.polys, rings, b.z0);
}
/** The handle (flange) with its outer top edge rounded as a smooth quarter circle. h: { polys, din, dout, H, r } */
function roundHandleManifold(W, h) {
  if (!(h.r > 0.01)) return profileManifold(W, h.polys, [{ d: h.din, z: h.H }, { d: h.dout, z: h.H }], 0); // a flat handle
  const rings = [{ d: h.din, z: h.H }], steps = 10;
  for (let k = 0; k <= steps; k++) {
    const a = k / steps * Math.PI / 2;
    rings.push({ d: h.dout - h.r + h.r * Math.sin(a), z: h.H - h.r + h.r * Math.cos(a) });
  }
  return profileManifold(W, h.polys, rings, 0);
}

/** If the rounded handle can't be made, a plain flat one. */
function plainHandle(W, h) {
  const base = new W.CrossSection(h.polys, 'EvenOdd'), a = base.offset(h.dout, 'Round', 2, 96), c = base.offset(h.din, 'Round', 2, 96), ring = a.subtract(c);
  const m = ring.extrude(h.H);
  [base, a, c, ring].forEach(x => x.delete());
  return m;
}
/** If the smooth blade can't be made (very fiddly outlines), a plain straight wall to the full height instead. */
function plainBlade(W, b) {
  const base = new W.CrossSection(b.polys, 'EvenOdd'), a = base.offset(b.wo, 'Round', 2, 96), c = base.offset(b.wi, 'Round', 2, 96), ring = a.subtract(c);
  const m = ring.extrude(b.z1 - b.z0).translate([0, 0, b.z0]);
  [base, a, c, ring].forEach(x => x.delete());
  return m;
}

/* --- manifold-3d (Apache-2.0): unions the layers of a part into one closed solid, so slicers see a clean mesh --- */
let MF = null;
const manifold = () => MF ||= import('./vendor/manifold/manifold.js?v=__BUILD__').then(async m => { const w = await m.default(); w.setup(); return w; });
async function solidify(part) {
  if (!part) return null;
  const geos = part.geos || [];
  let out = null;
  if (part.layers?.length || part.cyls?.length || part.blades?.length || part.handles?.length) {
    const { CrossSection, Manifold } = await manifold();
    const solids = [];
    for (const l of part.layers || []) {
      const raw = new CrossSection(l.polys, 'EvenOdd'), cs = raw.simplify(0.03); raw.delete(); // 0.03 mm: far finer than a printer, far fewer points
      solids.push(cs.extrude(l.z1 - l.z0).translate([0, 0, l.z0])); cs.delete();
    }
    for (const c of part.cyls || []) solids.push(Manifold.cylinder(c.h, c.r1, c.r2, 64).translate([c.x || 0, c.y || 0, 0]));
    for (const b of part.blades || []) { const W = await manifold(); solids.push(bladeManifold(W, b) || plainBlade(W, b)); }
    for (const h of part.handles || []) { const W = await manifold(); solids.push(roundHandleManifold(W, h) || plainHandle(W, h)); }
    const all = solids.length === 1 ? solids[0] : Manifold.union(solids);
    const mesh = all.getMesh();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(mesh.numProp === 3 ? mesh.vertProperties : (() => { const v = new Float32Array(mesh.vertProperties.length / mesh.numProp * 3); for (let i = 0, j = 0; i < mesh.vertProperties.length; i += mesh.numProp) { v[j++] = mesh.vertProperties[i]; v[j++] = mesh.vertProperties[i + 1]; v[j++] = mesh.vertProperties[i + 2]; } return v; })(), 3));
    g.setIndex(new THREE.BufferAttribute(mesh.triVerts, 1));
    out = g.toNonIndexed();
    if (solids.length > 1) all.delete();
    solids.forEach(x => x.delete());
  }
  // things already made as meshes (the roller) join as they are
  const list = [out, ...geos].filter(Boolean).map(g => { const c = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(c.attributes)) if (k !== 'position') c.deleteAttribute(k); return c; });
  return list.length ? (list.length === 1 ? list[0] : mergeGeometries(list, false)) : null;
}

/** The parts for one outline (cutter, stamp…), centred on the origin, standing on z = 0. */
function buildOne(M, s) {
  const n = M.w * M.h, sd = signedDist(M);
  if (s.kind === 'stencil') return buildStencil(M, s, sd);
  if (s.kind === 'practice') return buildPractice(M, s, sd);
  if (s.kind === 'topper') return buildTopper(M, s, sd);
  if (s.kind === 'roller') return buildRoller(M, s);
  const cx = -M.w * M.res / 2, cy = M.h * M.res / 2; // centre the part on the origin
  const parts = [];
  const t = s.bladeT;
  // where the wall sits across the outline: [inner edge, outer edge] in signed mm
  const [wi, wo] = s.bladeAt === 'out' ? [0, t] : s.bladeAt === 'mid' ? [-t / 2, t / 2] : [-t, 0];
  const cutterGeos = [];
  if (s.kind !== 'stamp') {
    // handle (flange) at the bottom: the wall plus the handle width outside it
    const flange = s.fondant ? Math.min(s.baseW, 1.5) : s.baseW; // a fondant blade has almost no flange
    // an extra blade further in shares the handle: the handle reaches in to it
    // Blade and handle are built from the same exact offsets of the outline (except a cake pop mold, whose wall
    // has a slot), so where the blade's inner face runs down into the handle the two faces are exactly the same
    // and join cleanly: no lip, so a stamp keeps its full gap
    const exact = s.kind !== 'cakepop';
    // the handle reaches in to an extra blade, or to a sandwich cutter's sealing ring, and holds it
    const inEdge = s.extraBlade ? wi - s.extraGap - t : s.kind === 'sandwich' ? wi - s.crimpInset - s.crimpW : wi;
    const polys = exact || s.roundEdge ? outlinePolys(M, cx, cy, s.detail) : null;
    // the handle's top outer edge can be a smooth quarter circle, kind to the hand (it prints fine: it only curves
    // inwards); the radius leaves a flat strip of at least 0.3 mm inside it
    const r = s.roundEdge && flange > 0.6 ? Math.min(s.baseH * 0.8, flange, 2, Math.max(0.2, wo + flange - inEdge - 0.3)) : 0;
    if (exact || r) cutterGeos.push({ handles: [{ polys, din: inEdge, dout: wo + flange, H: s.baseH, r }] });
    else cutterGeos.push(extrudeMask(band(n, p => sd[p] >= inEdge && sd[p] <= wo + flange), M, 0, s.baseH, cx, cy, s.detail));
    if (s.extraBlade) cutterGeos.push(extrudeMask(band(n, p => sd[p] >= wi - s.extraGap - t && sd[p] <= wi - s.extraGap), M, s.baseH, s.bladeH - s.extraDrop, cx, cy, s.detail));
    // a cake pop mold has a slot in its wall, at the bottom of the outline, for the stick
    let slot = null;
    if (s.kind === 'cakepop') {
      let by = 0, bx = 0, cnt = 0;
      for (let p = 0; p < n; p++) if (M.sil[p]) { const y = (p / M.w) | 0; if (y > by) by = y; }
      for (let p = 0; p < n; p++) if (M.sil[p] && ((p / M.w) | 0) >= by - 1) { bx += p % M.w; cnt++; }
      bx /= cnt; const half = s.stickD / 2 / M.res, reach = (t + 2) / M.res;
      slot = band(n, p => { const x = p % M.w, y = (p / M.w) | 0; return Math.abs(x - bx) <= half && y >= by - reach; });
    }
    if (M.extraHandle) cutterGeos.push(extrudeMask(band(n, p => M.extraHandle[p] && sd[p] >= wi), M, 0, s.baseH, cx, cy, s.detail));
    // the wall: full width up to where the edge starts to taper, then thinner layers to the tip
    // (a fondant blade tapers over its whole height, for a thin delicate edge)
    const taperH = s.kind === 'cakepop' ? 0 : s.fondant ? s.bladeH - s.baseH - 0.4 : s.sharp ? Math.min(s.tipH, s.bladeH - s.baseH - 0.4) : 0;
    const wallTop = s.bladeH - taperH;
    const smooth = exact && !slot;
    if (smooth) {
      // the wall (and its sloped edge, if it has one) as one smooth piece, built in solidify from exact offsets
      cutterGeos.push({ blades: [{ polys, wi, wo, tip: Math.min(s.tipT, t), symmetric: !!s.symmetric, straight: taperH <= 0, z0: s.baseH / 2, zt: Math.max(wallTop, s.baseH + 0.05), z1: s.bladeH }] });
    } else cutterGeos.push(extrudeMask(band(n, p => sd[p] >= wi && sd[p] <= wo && !(slot && slot[p])), M, s.baseH, wallTop, cx, cy, s.detail));
    if (taperH > 0 && !smooth) {
      // 0.2 mm steps, a print layer each, so the slope prints smooth
      const steps = Math.min(20, Math.max(4, Math.round(taperH / 0.2))), tip = Math.min(s.tipT, t);
      // the inner face (the one that shapes the cookie) runs straight up to the edge and the slope is on the
      // outside; "both sides" keeps the edge in the middle of the wall
      const mid = (wi + wo) / 2;
      for (let i = 0; i < steps; i++) {
        const f = (i + 1) / steps, width = t + (tip - t) * f;
        const [a, b] = s.symmetric ? [mid - width / 2, mid + width / 2] : [wi, wi + width];
        cutterGeos.push(extrudeMask(band(n, p => sd[p] >= a && sd[p] <= b && !(slot && slot[p])), M, wallTop + taperH * i / steps, wallTop + taperH * (i + 1) / steps, cx, cy, s.detail));
      }
    }
    if (s.kind === 'imprint' && M.lines) {
      // the picture's lines, thickened to an even width, kept clear of the outer wall
      const lt = s.lineT, lineDist = KC.edt(M.lines, M.w, M.h);
      const lineM = band(n, p => lineDist[p] * M.res <= lt / 2 && sd[p] < wi - 0.2);
      const imprintTop = Math.max(s.baseH + 0.6, s.bladeH - s.imprintD);
      if (s.depthCurve === 'flat') cutterGeos.push(extrudeMask(lineM, M, s.baseH, imprintTop, cx, cy, s.detail));
      else {
        // a depth curve: the line's tip is rounded (or pointed), so it presses a soft groove instead of a sharp step
        const curveH = Math.min(Math.max(lt * (s.depthCurve === 'v' ? 1 : 0.6), 0.6), imprintTop - s.baseH - 0.2);
        const flatTop = imprintTop - curveH, steps = Math.max(3, Math.round(curveH / 0.2));
        cutterGeos.push(extrudeMask(lineM, M, s.baseH, flatTop, cx, cy, s.detail));
        for (let i = 0; i < steps; i++) {
          const t = (i + 1) / steps, half = lt / 2 * (s.depthCurve === 'v' ? 1 - t * 0.85 : Math.sqrt(Math.max(0.02, 1 - t * t)));
          cutterGeos.push(extrudeMask(band(n, p => lineDist[p] * M.res <= half && sd[p] < wi - 0.2), M, flatTop + curveH * i / steps, flatTop + curveH * (i + 1) / steps, cx, cy, s.detail));
        }
      }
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
    if (s.kind === 'sandwich') {
      // the sealing ring: a blunt wall a little inside the blade and a little shorter, so it presses the two
      // layers together all the way round instead of cutting them
      // (exact offsets like the blade; the handle already reaches in to it, which ties the two together)
      const a = wi - s.crimpInset - s.crimpW, b = wi - s.crimpInset;
      cutterGeos.push({ blades: [{ polys, wi: a, wo: b, straight: true, z0: s.baseH / 2, z1: s.bladeH - s.crimpDrop }] });
    }
    const deco = decorations(M, s, sd, wo);
    if (deco.plate) cutterGeos.push(extrudeMask(deco.plate, M, 0, s.baseH, cx, cy, s.detail));
    if (deco.text) cutterGeos.push(extrudeMask(deco.text, M, s.baseH, s.baseH + s.textH, cx, cy, Math.min(s.detail, 0.2)));
    const g = merge(cutterGeos);
    if (g) parts.push({ name: s.kind === 'cakepop' ? 'Cake pop mold' : KINDS[s.kind === 'cutterStamp' ? 'cutter' : s.kind].label, geo: g });
  }
  if (STAMPS.includes(s.kind) && (s.kind !== 'sandwich' || s.sealer)) {
    // the stamp fits inside the cutter's wall with a gap; for a lone stamp it follows the outline itself
    const inner = s.kind === 'stamp' ? -s.gap : s.kind === 'sandwich' ? wi - s.crimpInset - s.crimpW - s.gap : wi - s.gap;
    const off = 0; // the layout step sets it beside the cutter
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
        const b = boundsOf(stamp), r = Math.max(6, Math.min(b.max.x - b.min.x, b.max.y - b.min.y) * 0.16), gh = Math.max(10, r * 1.3);
        parts.push({ name: 'Stamp grip', geo: { cyls: [{ h: gh, r1: r, r2: r * 0.8 }] } });
      }
    }
  }
  return parts;
}

/* --- text: a name plate on the handle, and words running round the handle --- */
export const FONTS = { fredoka: 'Fredoka', anton: 'Anton', 'bebas-neue': 'Bebas Neue', bungee: 'Bungee', 'luckiest-guy': 'Luckiest Guy', righteous: 'Righteous', orbitron: 'Orbitron', 'black-ops-one': 'Black Ops One', 'roboto-slab': 'Roboto Slab', 'permanent-marker': 'Permanent Marker', caveat: 'Caveat', pacifico: 'Pacifico', lobster: 'Lobster', 'press-start-2p': 'Press Start 2P' };
const fontLoads = {};
export function ensureFont(key) {
  if (!FONTS[key]) key = 'fredoka';
  return fontLoads[key] ||= (async () => { const f = new FontFace('ck-' + key, `url(vendor/textfonts/${key}.woff)`); await f.load(); document.fonts.add(f); })().catch(() => { });
}
const fontCss = (s, px) => `${px}px "ck-${FONTS[s.font] ? s.font : 'fredoka'}", sans-serif`;
const canvasMask = (M, draw) => {
  const c = document.createElement('canvas'); c.width = M.w; c.height = M.h;
  const g = c.getContext('2d', { willReadFrequently: true }); g.fillStyle = '#000'; draw(g);
  const d = g.getImageData(0, 0, M.w, M.h).data, m = new Uint8Array(M.w * M.h);
  let any = false; for (let p = 0; p < m.length; p++) if (d[p * 4 + 3] > 110) { m[p] = 1; any = true; }
  return any ? m : null;
};
/** The outline as a smooth loop of pixel points, walking left to right along the bottom. */
function outlinePath(M) {
  const loops = KC.traceMask(M.sil, M.w, M.h); if (!loops.length) return null;
  const loop = loops.reduce((a, b) => (b.length > a.length ? b : a));
  let p = KC.smoothLoop(KC.densify(KC.simplify(KC.midsClosed(loop), 1), 4, true), 2);
  let bot = 0; p.forEach((q, i) => { if (q[1] > p[bot][1]) bot = i; });
  p = [...p.slice(bot), ...p.slice(0, bot)];
  if (p[1][0] < p[0][0]) p = [p[0], ...p.slice(1).reverse()];
  return p;
}
function decorations(M, s, sd, wo) {
  const out = { plate: null, text: null }, res = M.res, flange = s.fondant ? Math.min(s.baseW, 1.5) : s.baseW;
  const onHandle = m => { if (m) for (let p = 0; p < m.length; p++) if (sd[p] < wo - s.bladeT - 0.2 || sd[p] > wo + flange) m[p] = 0; return m; };
  if (String(s.wallText || '').trim()) {
    // letters standing on the handle, following the outline round from where you choose
    const path = outlinePath(M);
    if (path) {
      const off = (wo + flange / 2) / res, n = path.length;
      const pts = path.map((q, i) => {
        const a = path[(i - 1 + n) % n], b = path[(i + 1) % n], tx = b[0] - a[0], ty = b[1] - a[1], l = Math.hypot(tx, ty) || 1;
        let nx = ty / l, ny = -tx / l;
        const probe = Math.round(q[0] + nx * 3) + Math.round(q[1] + ny * 3) * M.w;
        if (M.sil[probe]) { nx = -nx; ny = -ny; }
        return [q[0] + nx * off, q[1] + ny * off];
      });
      const cum = [0]; for (let i = 1; i <= n; i++) cum.push(cum[i - 1] + Math.hypot(pts[i % n][0] - pts[i - 1][0], pts[i % n][1] - pts[i - 1][1]));
      const total = cum[n], at = L => { L = ((L % total) + total) % total; let i = 1; while (cum[i] < L) i++; const a = pts[i - 1], b = pts[i % n], f = (L - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1); return [[a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], Math.atan2(b[1] - a[1], b[0] - a[0])]; };
      let px = Math.min(s.textSize, flange * 0.95) / res;
      // long text: shrink it to go round the outline at most once, so it never runs over itself
      { const mc = document.createElement('canvas').getContext('2d'); mc.font = fontCss(s, px); const len = [...String(s.wallText)].reduce((a, c) => a + mc.measureText(c).width + px * 0.08, 0); if (len > total * 0.95) px *= total * 0.95 / len; }
      out.text = onHandle(canvasMask(M, g => {
        g.font = fontCss(s, px); g.textBaseline = 'middle';
        const chars = [...String(s.wallText)], widths = chars.map(c => g.measureText(c).width), gap = px * 0.08;
        const len = widths.reduce((a, b) => a + b + gap, 0);
        let L = total * (s.textPos / 100) - len / 2;
        chars.forEach((c, i) => {
          const [q, ang] = at(L + widths[i] / 2);
          g.save(); g.translate(q[0], q[1]); g.rotate(ang); g.fillText(c, -widths[i] / 2, 0); g.restore();
          L += widths[i] + gap;
        });
      }));
    }
  }
  if (String(s.plateText || '').trim()) {
    // a plate sticking out from the handle with the words raised on it
    let cxp = 0, cyp = 0, cnt = 0;
    for (let p = 0; p < M.sil.length; p++) if (M.sil[p]) { cxp += p % M.w; cyp += (p / M.w) | 0; cnt++; }
    cxp /= cnt; cyp /= cnt;
    const th = Math.PI / 2 + s.platePos / 100 * Math.PI * 2, dx = Math.cos(th), dy = Math.sin(th);
    let r = 0; for (let k = 0; k < Math.max(M.w, M.h); k++) { const x = Math.round(cxp + dx * k), y = Math.round(cyp + dy * k); if (x < 0 || y < 0 || x >= M.w || y >= M.h) break; if (M.sil[x + y * M.w]) r = k; }
    const px = s.plateFont / res, padH = 2 / res, padV = 1.4 / res;
    const lines = String(s.plateText).split('\n').slice(0, 3);
    // where it attaches: the point of the outline in that direction, and the outline's direction there, so a long
    // plate runs along the edge instead of sticking across the cookie
    const ex = cxp + dx * r, ey = cyp + dy * r;
    let ux = -dy, uy = dx;                                         // fallback: square to the ray
    const path = outlinePath(M);
    if (path) {
      let bi = 0, bd = Infinity; path.forEach((q, i) => { const d = (q[0] - ex) ** 2 + (q[1] - ey) ** 2; if (d < bd) { bd = d; bi = i; } });
      const k = Math.max(2, Math.round(3 / res)), a = path[(bi - k + path.length) % path.length], b = path[(bi + k) % path.length];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; ux = (b[0] - a[0]) / l; uy = (b[1] - a[1]) / l;
    }
    let vx = uy, vy = -ux;                                         // outward: away from the shape
    if (M.sil[Math.round(ex + vx * 4) + Math.round(ey + vy * 4) * M.w]) { vx = -vx; vy = -vy; }
    let rot = Math.atan2(uy, ux);
    if (Math.abs(rot) > Math.PI / 2) rot += rot > 0 ? -Math.PI : Math.PI; // keep the words the right way up
    const sgn = Math.sign(-Math.sin(rot) * vx + Math.cos(rot) * vy) || 1;  // which way local y points: outward or in
    const measure = document.createElement('canvas').getContext('2d'); measure.font = fontCss(s, px);
    const tw = Math.max(...lines.map(l => measure.measureText(l).width)), ph = lines.length * px * 1.15 + padV * 2, pw = tw + padH * 2;
    const dist0 = (wo + flange) / res + ph / 2 - Math.min(flange, 2) / res; // overlap the handle a little so it holds
    const draw = (g, what, dist) => {
      g.translate(ex + vx * dist, ey + vy * dist); g.rotate(rot);
      if (what === 'plate') {
        // the plate, plus a fill back towards the handle when it had to move out, so it stays attached
        const ext = dist - dist0, y0 = sgn > 0 ? -ph / 2 - ext : -ph / 2, rr = Math.min(ph / 2, 1.5 / res);
        g.beginPath(); g.roundRect(-pw / 2, y0, pw, ph + ext, rr); g.fill();
      } else { g.font = fontCss(s, px); g.textAlign = 'center'; g.textBaseline = 'middle'; lines.forEach((l, i) => g.fillText(l, 0, (i - (lines.length - 1) / 2) * px * 1.15)); }
    };
    // move it out until no letter lands on the wall or inside the cutter
    let dist = dist0, textMask = null;
    for (let tries = 0; tries < 80; tries++) {
      textMask = canvasMask(M, g => draw(g, 'text', dist));
      if (!textMask || !textMask.some((v, p) => v && sd[p] < wo + 0.3)) break;
      dist += 0.5 / res;
    }
    const plateMask = canvasMask(M, g => draw(g, 'plate', dist));
    // nothing of it reaches inside the cutter
    const clip = m => { if (m) for (let p = 0; p < m.length; p++) if (sd[p] < wo - 0.05) m[p] = 0; return m; };
    if (plateMask) out.plate = clip(plateMask);
    if (textMask) { clip(textMask); out.text = out.text ? out.text.map((v, i) => v | textMask[i]) : textMask; }
  }
  return out;
}

/* --- texture roller: the picture repeated round a cylinder (a height map) --- */
function buildRoller(M, s) {
  // the pattern: the picture's lines (thickened), or its whole shape when it has none
  let P = M.sil;
  if (M.lines && M.lines.some(Boolean)) { const ld = KC.edt(M.lines, M.w, M.h); P = band(M.w * M.h, p => ld[p] * M.res <= s.reliefT / 2); }
  let x0 = M.w, x1 = 0, y0 = M.h, y1 = 0;
  for (let p = 0; p < P.length; p++) if (P[p]) { const x = p % M.w, y = (p / M.w) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  if (x1 < x0) throw new Error('the picture has nothing to put on the roller');
  const res = M.res, tw = (x1 - x0 + 1) * res, th = (y1 - y0 + 1) * res;
  const R = s.rollerD / 2, C = 2 * Math.PI * R, Lr = s.rollerL;
  const around = Math.max(1, Math.floor(C / (tw + s.rollerGap))), cellW = C / around, cellH = th + s.rollerGap;
  const rows = Math.max(1, Math.floor((Lr + s.rollerGap) / cellH)), v0 = (Lr - rows * cellH + s.rollerGap) / 2;
  const Na = Math.min(1800, Math.ceil(C / 0.22)), Nl = Math.min(1400, Math.ceil(Lr / 0.22) + 1);
  const H = s.rollerH, rIn = s.axleD > 0 ? Math.min(s.axleD / 2, R - 2) : 0;
  const heightAt = (u, v) => {
    const row = Math.floor((v - v0) / cellH); if (row < 0 || row >= rows) return 0;
    const ly = v - v0 - row * cellH; if (ly > th) return 0;
    let uu = u + (s.brick && row % 2 ? cellW / 2 : 0); uu = ((uu % cellW) + cellW) % cellW;
    const lx = uu - (cellW - tw) / 2; if (lx < 0 || lx > tw) return 0;
    // mirrored like a stamp, so the dough shows the picture the right way round
    const px = x0 + Math.min(x1 - x0, Math.floor((tw - lx) / res)), py = y0 + Math.min(y1 - y0, Math.floor((th - ly) / res));
    return P[px + py * M.w] ? 1 : 0;
  };
  const outer = new Float32Array(Na * Nl * 3);
  for (let j = 0; j < Nl; j++) {
    const v = j / (Nl - 1) * Lr;
    for (let i = 0; i < Na; i++) {
      const a = i / Na * Math.PI * 2, h = heightAt(i / Na * C, v);
      const r = s.rollerInvert ? R + H * (1 - h) : R + H * h;
      outer.set([r * Math.cos(a), r * Math.sin(a), v], (j * Na + i) * 3);
    }
  }
  const tris = [], O = (i, j) => (j * Na + (i % Na)) * 3, push = (...ps) => { for (const p of ps) tris.push(p[0], p[1], p[2]); };
  const ov = (i, j) => { const k = O(i, j); return [outer[k], outer[k + 1], outer[k + 2]]; };
  const ring = (r, z, i) => { const a = (i % Na) / Na * Math.PI * 2; return [r * Math.cos(a), r * Math.sin(a), z]; };
  for (let j = 0; j < Nl - 1; j++) for (let i = 0; i < Na; i++) push(ov(i, j), ov(i + 1, j), ov(i + 1, j + 1), ov(i, j), ov(i + 1, j + 1), ov(i, j + 1));
  for (let i = 0; i < Na; i++) {
    if (rIn > 0) {
      push(ov(i, 0), ring(rIn, 0, i), ov(i + 1, 0), ov(i + 1, 0), ring(rIn, 0, i), ring(rIn, 0, i + 1));                       // bottom ring
      push(ov(i + 1, Nl - 1), ring(rIn, Lr, i), ov(i, Nl - 1), ring(rIn, Lr, i + 1), ring(rIn, Lr, i), ov(i + 1, Nl - 1)); // top ring
      push(ring(rIn, 0, i + 1), ring(rIn, 0, i), ring(rIn, Lr, i), ring(rIn, 0, i + 1), ring(rIn, Lr, i), ring(rIn, Lr, i + 1)); // the hole
    } else {
      push(ov(i, 0), [0, 0, 0], ov(i + 1, 0));
      push(ov(i + 1, Nl - 1), [0, 0, Lr], ov(i, Nl - 1));
    }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(tris), 3));
  return [{ name: 'Texture roller', geo: { geos: [g] } }];
}

/* --- flat things: stencil, practice cookie, cake topper --- */
function buildStencil(M, s, sd) {
  const n = M.w * M.h, cx = -M.w * M.res / 2, cy = M.h * M.res / 2;
  // holes: the picture's dark areas, or the whole shape when there are none
  let holes = M.lines && M.lines.some(Boolean) ? M.lines : M.sil;
  // the sheet: a rectangle round the outline with a margin (or the outline grown by the margin)
  const marginPx = s.sheetMargin / M.res;
  let x0 = M.w, x1 = 0, y0 = M.h, y1 = 0;
  for (let p = 0; p < n; p++) if (M.sil[p]) { const x = p % M.w, y = (p / M.w) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const sheet = s.sheetShape === 'outline'
    ? band(n, p => sd[p] <= s.sheetMargin)
    : band(n, p => { const x = p % M.w, y = (p / M.w) | 0; return x >= x0 - marginPx && x <= x1 + marginPx && y >= y0 - marginPx && y <= y1 + marginPx; });
  const geos = [extrudeMask(band(n, p => sheet[p] && !holes[p]), M, 0, s.sheetH, cx, cy, s.detail)];
  // a raised rim stiffens the sheet and gives you something to hold
  if (s.rim > 0) {
    const inner = s.sheetShape === 'outline' ? band(n, p => sd[p] <= s.sheetMargin - s.rim) : band(n, p => { const x = p % M.w, y = (p / M.w) | 0, r = s.rim / M.res; return x >= x0 - marginPx + r && x <= x1 + marginPx - r && y >= y0 - marginPx + r && y <= y1 + marginPx - r; });
    geos.push(extrudeMask(band(n, p => sheet[p] && !inner[p]), M, s.sheetH, s.sheetH + 1.6, cx, cy, s.detail));
  }
  return [{ name: 'Stencil', geo: merge(geos) }];
}
function buildPractice(M, s, sd) {
  // the cookie as it comes out of the cutter: try a design out without baking
  const n = M.w * M.h, cx = -M.w * M.res / 2, cy = M.h * M.res / 2;
  const inner = s.bladeAt === 'out' ? 0 : s.bladeAt === 'mid' ? -s.bladeT / 2 : -s.bladeT;
  const body = band(n, p => sd[p] <= inner);
  const geos = [extrudeMask(body, M, 0, s.cookieH - s.cookieRecess, cx, cy, s.detail)];
  let top = body;
  if (M.lines) { const ld = KC.edt(M.lines, M.w, M.h); top = band(n, p => body[p] && !(ld[p] * M.res <= s.lineT / 2)); }
  geos.push(extrudeMask(top, M, s.cookieH - s.cookieRecess, s.cookieH, cx, cy, s.detail));
  return [{ name: 'Practice cookie', geo: merge(geos) }];
}
function buildTopper(M, s, sd) {
  // the picture as a flat plaque with its lines raised, on a stick that goes into the cake
  const n = M.w * M.h, cx = -M.w * M.res / 2, cy = M.h * M.res / 2;
  const plate = band(n, p => sd[p] <= s.topperBorder);
  // the stick: from inside the plaque's bottom edge, straight down
  let ymax = 0, xs = 0, cnt = 0;
  for (let p = 0; p < n; p++) if (plate[p]) { const y = (p / M.w) | 0; if (y > ymax) ymax = y; }
  for (let p = 0; p < n; p++) if (plate[p] && ((p / M.w) | 0) >= ymax - 2) { xs += p % M.w; cnt++; }
  const sx = xs / Math.max(cnt, 1), half = s.stickW / 2 / M.res, overlap = Math.min(10, s.size * 0.15) / M.res;
  const geos = [extrudeMask(plate, M, 0, s.plateH, cx, cy, s.detail)];
  if (M.lines) { const ld = KC.edt(M.lines, M.w, M.h); geos.push(extrudeMask(band(n, p => plate[p] && ld[p] * M.res <= s.reliefT / 2), M, s.plateH, s.plateH + s.reliefH, cx, cy, s.detail)); }
  // stick drawn in mm below the plaque (it runs off the mask, so it's made directly)
  const topY = cy - (ymax - overlap) * M.res, len = s.stickL + overlap * M.res, x = cx + sx * M.res;
  const stick = [[x - half * M.res, topY], [x + half * M.res, topY], [x + half * M.res * 0.35, topY - len], [x - half * M.res * 0.35, topY - len]];
  geos.push(layerOf(stick, 0, s.plateH));
  return [{ name: 'Cake topper', geo: merge(geos) }];
}

/* --- several outlines: sets, multi-cutters, mirrored pairs --- */
/** Separate shapes in the outline mask, each cropped to its own mask (same scale). */
function splitShapes(M, minMM2 = 25) {
  const { w, h, sil, lines, res } = M, n = w * h, lab = new Int32Array(n), comps = [];
  for (let p0 = 0; p0 < n; p0++) {
    if (!sil[p0] || lab[p0]) continue;
    const id = comps.length + 1, st = [p0]; let x0 = w, x1 = 0, y0 = h, y1 = 0, c = 0;
    lab[p0] = id;
    while (st.length) {
      const p = st.pop(), x = p % w, y = (p / w) | 0; c++;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) if (q >= 0 && sil[q] && !lab[q]) { lab[q] = id; st.push(q); }
    }
    comps.push({ id, x0, x1, y0, y1, c });
  }
  const pad = M.pad;
  return comps.filter(k => k.c * res * res >= minMM2).map(k => {
    const W = k.x1 - k.x0 + 1 + pad * 2, Hh = k.y1 - k.y0 + 1 + pad * 2, s2 = new Uint8Array(W * Hh), l2 = lines ? new Uint8Array(W * Hh) : null;
    for (let y = k.y0; y <= k.y1; y++) for (let x = k.x0; x <= k.x1; x++) {
      const p = x + y * w, q = (x - k.x0 + pad) + (y - k.y0 + pad) * W;
      if (lab[p] === k.id) { s2[q] = 1; if (l2) l2[q] = lines[p]; }
    }
    return { sil: s2, lines: l2, w: W, h: Hh, res, pad };
  });
}
/** Copies of one outline in a grid, joined by bars over the handle (a multi-cutter). */
function tileShapes(M, nx, ny, gapMM, barW) {
  const { w, h, sil, lines, res, pad } = M;
  let x0 = w, x1 = 0, y0 = h, y1 = 0;
  for (let p = 0; p < w * h; p++) if (sil[p]) { const x = p % w, y = (p / w) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1, gap = Math.round(gapMM / res);
  const W = pad * 2 + nx * bw + (nx - 1) * gap, Hh = pad * 2 + ny * bh + (ny - 1) * gap;
  const s2 = new Uint8Array(W * Hh), l2 = lines ? new Uint8Array(W * Hh) : null, bars = new Uint8Array(W * Hh);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const ox = pad + i * (bw + gap), oy = pad + j * (bh + gap);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const p = x + y * w; if (!sil[p]) continue; const q = (ox + x - x0) + (oy + y - y0) * W; s2[q] = 1; if (l2) l2[q] = lines[p]; }
  }
  // bars along every row and column of copies, through their middles
  const half = Math.max(1, Math.round(barW / 2 / res));
  for (let j = 0; j < ny; j++) { const yc = Math.round(pad + j * (bw * 0 + bh + gap) + bh / 2); for (let y = yc - half; y <= yc + half; y++) for (let x = pad; x < W - pad; x++) bars[x + y * W] = 1; }
  for (let i = 0; i < nx; i++) { const xc = Math.round(pad + i * (bw + gap) + bw / 2); for (let y = pad; y < Hh - pad; y++) for (let x = xc - half; x <= xc + half; x++) bars[x + y * W] = 1; }
  return { sil: s2, lines: l2, w: W, h: Hh, res, pad, extraHandle: nx * ny > 1 ? bars : null };
}
const mirrorM = M => {
  const f = m => { if (!m) return m; const o = new Uint8Array(M.w * M.h); for (let y = 0; y < M.h; y++) for (let x = 0; x < M.w; x++) o[y * M.w + x] = m[y * M.w + (M.w - 1 - x)]; return o; };
  return { ...M, sil: f(M.sil), lines: f(M.lines), extraHandle: f(M.extraHandle) };
};
/** Set the parts out in rows on the bed with a gap between them. */
function layout(parts, gap = 6) {
  const boxes = parts.map(p => { p.geo.computeBoundingBox(); return p.geo.boundingBox.clone(); });
  const total = boxes.reduce((a, b) => a + (b.max.x - b.min.x + gap) * (b.max.y - b.min.y + gap), 0), rowW = Math.max(Math.sqrt(total) * 1.3, ...boxes.map(b => b.max.x - b.min.x));
  let x = 0, y = 0, rowH = 0;
  parts.forEach((p, i) => {
    const b = boxes[i], bw = b.max.x - b.min.x, bh = b.max.y - b.min.y;
    if (x > 0 && x + bw > rowW) { x = 0; y -= rowH + gap; rowH = 0; }
    p.geo.translate(x - b.min.x, y - b.max.y, -b.min.z);
    x += bw + gap; rowH = Math.max(rowH, bh);
  });
  // centre the whole layout on the origin
  const all = new THREE.Box3(); parts.forEach(p => { p.geo.computeBoundingBox(); all.union(p.geo.boundingBox); });
  const c = all.getCenter(new THREE.Vector3());
  parts.forEach(p => p.geo.translate(-c.x, -c.y, 0));
}

/** Build every part. Returns [{name, geo}] laid out on the bed, in mm, standing on z = 0. */
export async function build(s, image) {
  let M = buildMasks(s, image);
  const multi = s.multiX * s.multiY > 1 && ['cutter', 'imprint'].includes(s.kind);
  let outlines = s.set ? splitShapes(M) : [M];
  if (!outlines.length) outlines = [M];
  if (multi) outlines = outlines.map(m => tileShapes(m, s.multiX, s.multiY, s.multiGap, Math.max(3, s.baseW)));
  const parts = [];
  outlines.forEach((m, i) => {
    const tag = outlines.length > 1 ? ` ${i + 1}` : '';
    for (const p of buildOne(m, s)) if (p.geo) parts.push({ ...p, name: p.name + tag });
    if (s.pair) for (const p of buildOne(mirrorM(m), s)) if (p.geo) parts.push({ ...p, name: p.name + tag + ' (mirrored)' });
  });
  // each part becomes one closed solid (manifold-3d), then they are set out on the bed
  for (const p of parts) p.geo = await solidify(p.geo);
  const done = parts.filter(p => p.geo);
  layout(done);
  for (const p of done) p.geo.computeVertexNormals();
  return done;
}
/** Gather the layers (and any ready meshes) of one part. */
function merge(list) {
  const out = { layers: [], geos: [], cyls: [], blades: [], handles: [] };
  for (const x of list) if (x) for (const k of Object.keys(out)) out[k].push(...(x[k] || []));
  return Object.values(out).some(a => a.length) ? out : null;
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
let docToken = 0;
export async function setDoc(d) {
  const my = ++docToken;
  s = { ...defaults(), ...(d?.settings || {}) };
  imageURL = d?.image || null; image = null; touched = !!d;
  if (s.src === 'image' && !imageURL) s.src = 'shape';
  if (imageURL) {
    const im = await loadImage(imageURL).catch(() => null);
    if (my !== docToken) return; // a newer design was opened meanwhile
    image = im; if (!im) s.src = 'shape'; // an unreadable picture: fall back to the shape
  }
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
let buildToken = 0, busy = false, idleWaiters = [];
const settle = () => { busy = false; idleWaiters.splice(0).forEach(f => f()); };
/** Resolves once no build is waiting or running (so an export right after a change gets the new parts). */
const whenIdle = () => (busy ? new Promise(r => idleWaiters.push(r)) : Promise.resolve());
function rebuild(now) {
  clearTimeout(timer);
  if (s.src === 'image' && !image) { setStatus('Loading the picture…'); return; } // setDoc rebuilds once it has loaded
  busy = true;
  timer = setTimeout(() => {
    const t0 = performance.now();
    setStatus('Working…');
    setTimeout(async () => { // a moment for "Working…" to show (not requestAnimationFrame: it stalls in background tabs)
      const my = ++buildToken;
      if (String(s.wallText || "").trim() || String(s.plateText || "").trim()) await ensureFont(s.font);
      if (my !== buildToken) return; // a newer build is on its way
      try {
        const built = await build(s, image);
        if (my !== buildToken) return; // a newer build started while this one ran
        parts = built;
        showParts();
        const sizes = parts.map(p => { p.geo.computeBoundingBox(); const z = p.geo.boundingBox.getSize(new THREE.Vector3()); return `${p.name}: ${z.x.toFixed(1)} × ${z.y.toFixed(1)} × ${z.z.toFixed(1)} mm`; });
        setStatus(sizes.join(' · ') + ` · ${Math.round(performance.now() - t0)} ms`);
      } catch (e) { console.error(e); setStatus('Could not make this: ' + e.message, true); }
      if (my === buildToken) settle();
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
      ${myDefaults() ? `<button type="button" class="hib small" data-ckact="factory" title="Forget your default and use the built-in settings">Use built-in settings</button>` : ''}</div>
    <div class="ckdefaults"><label class="ckf" style="flex:1;margin:0"><span>Settings profiles</span>
      <select data-ckprofile><option value="">Choose a profile to use…</option>${Object.keys(profiles()).sort().map(nm => `<option value="${esc(nm)}">${esc(nm)}</option>`).join('')}</select></label>
      <button type="button" class="btn small" data-ckact="psave" title="Keep these settings under a name, e.g. 'Fondant thin' or 'Big chunky'">Save as profile…</button>
      ${Object.keys(profiles()).length ? `<button type="button" class="hib small" data-ckact="pdel" title="Delete a saved profile">Delete a profile…</button>` : ''}</div>`;
  $$('[data-k]', box).forEach(el => {
    const k = el.dataset.k;
    const set = () => { s[k] = el.type === 'checkbox' ? el.checked : el.type === 'range' ? +el.value : el.value; const out = el.parentElement.querySelector('output'); if (out) out.textContent = el.value; };
    el.addEventListener('input', () => { set(); if (el.type === 'range' || el.tagName === 'TEXTAREA') changed(); });
    el.addEventListener('change', () => { set(); changed(true); if (el.type !== 'range' && el.tagName !== 'TEXTAREA') renderPanel(); });
    if (el.tagName === 'TEXTAREA') el.addEventListener('blur', () => renderPanel()); // shows the size boxes once there is text
    el.addEventListener('keydown', e => e.stopPropagation());
  });
  $$('[data-ckact]', box).forEach(b => b.addEventListener('click', () => {
    const keep = { src: s.src, shape: s.shape };
    if (b.dataset.ckact === 'psave') {
      const nm = (prompt('Name for this settings profile:', '') || '').trim().slice(0, 40);
      if (!nm) return;
      const all = profiles(); all[nm] = Object.fromEntries(F.map(([k]) => [k, s[k]]));
      saveProfiles(all); H.toast(`Profile "${nm}" saved`); renderPanel(); return;
    }
    if (b.dataset.ckact === 'pdel') {
      const all = profiles(), nm = (prompt('Delete which profile? Type its name:\n' + Object.keys(all).join(', '), '') || '').trim();
      if (!nm || !all[nm]) return;
      delete all[nm]; saveProfiles(all); H.toast(`Profile "${nm}" deleted`); renderPanel(); return;
    }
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
  $('[data-ckprofile]', box)?.addEventListener('change', e => {
    const p = profiles()[e.target.value]; if (!p) return;
    s = { ...s, ...p, src: s.src, shape: s.shape };
    H.toast(`Using profile "${e.target.value}"`); renderPanel(); changed(true);
  });
  $$('details.cksec', box).forEach(d => d.addEventListener('toggle', () => { d.open ? openSecs.add(d.dataset.sec) : openSecs.delete(d.dataset.sec); }));
  $$('#cookieShapes [data-shape]').forEach(b => b.classList.toggle('on', s.src === 'shape' && b.dataset.shape === s.shape));
}
const openSecs = new Set();
function field([k, label, def, type]) {
  const v = s[k] ?? def;
  if (type === 'bool') return `<label class="ckf chk"><input type="checkbox" data-k="${k}" ${v ? 'checked' : ''}><span>${label}</span></label>`;
  if (type.startsWith('sel:')) return `<label class="ckf"><span>${label}</span><select data-k="${k}">${type.slice(4).split('|').map(o => { const [a, b] = o.split('='); return `<option value="${a}" ${a === v ? 'selected' : ''}>${esc(b)}</option>`; }).join('')}</select></label>`;
  if (type === 'font') return `<label class="ckf"><span>${label}</span><select data-k="${k}">${Object.entries(FONTS).map(([a, b]) => `<option value="${a}" ${a === v ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select></label>`;
  if (type === 'text') return `<label class="ckf"><span>${label}</span><textarea data-k="${k}" rows="1" spellcheck="false" placeholder="(none)">${esc(v)}</textarea></label>`;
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
  $('#cookieFit').onclick = fit;
  $('#cookieEdit').onclick = editPicture;
}
let editing = null;
function editPicture() {
  if (editing) return;
  // a basic shape becomes a picture first, so it can be drawn on too
  const src = s.src === 'image' && imageURL ? imageURL : shapePicture();
  editing = openPictureEditor($('#cookieView'), src, {
    lineThr: s.lineThr, bgTol: s.bgTol, toast: H.toast,
    onDone: (url, canvas) => {
      editing = null; imageURL = url; image = toImageData(canvas);
      s.src = 'image'; firstFit = true; renderPanel(); changed(true);
    },
    onCancel: () => { editing = null; },
  });
}
function shapePicture() {
  const poly = s.shape === 'star' ? starPoly() : shapePoly(s.shape), side = 800, m = 50;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of poly) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const k = (side - 2 * m) / Math.max(x1 - x0, y1 - y0), w = Math.round((x1 - x0) * k + 2 * m), h = Math.round((y1 - y0) * k + 2 * m);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.fillStyle = '#c9c9c9';
  g.beginPath(); poly.forEach(([x, y], i) => { const X = m + (x - x0) * k, Y = m + (y - y0) * k; i ? g.lineTo(X, Y) : g.moveTo(X, Y); }); g.closePath(); g.fill();
  return c.toDataURL('image/png');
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
/** A freshly drawn view of the parts, for the design's thumbnail. */
export function thumbCanvas() { if (!renderer) return null; renderer.render(scene, camera); return renderer.domElement; }
/** The parts as they are now, for the Export menu. */
/** The parts for the Export menu, after any build that's still on its way. */
export async function exportParts() { await whenIdle(); return partList(); }
export const partCount = () => parts.length;
function partList() { return parts.map((p, i) => ({ name: p.name, geo: p.geo, hex: '#' + COLOURS[i % COLOURS.length].toString(16).padStart(6, '0').toUpperCase() })); }
