// Parametric parts: a part described by named sizes (L = 60, wall = 2) and a list of steps
// (add a box, cut a cylinder, ...). Every number can be a formula of the sizes, so changing one size
// rebuilds the whole part. Shapeyard's own code; no outside CAD engine.
import * as THREE from 'three';
import { Brush, Evaluator, ADDITION, SUBTRACTION, INTERSECTION } from 'three-bvh-csg';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { repairMesh } from './repair.js?v=__BUILD__';

/* ---------------- formulas ---------------- */
const D2R = Math.PI / 180;
const FUNCS = {
  sin: a => Math.sin(a * D2R), cos: a => Math.cos(a * D2R), tan: a => Math.tan(a * D2R),
  asin: a => Math.asin(a) / D2R, acos: a => Math.acos(a) / D2R, atan: a => Math.atan(a) / D2R,
  atan2: (y, x) => Math.atan2(y, x) / D2R,
  sqrt: Math.sqrt, abs: Math.abs, min: Math.min, max: Math.max, pow: Math.pow,
  round: Math.round, floor: Math.floor, ceil: Math.ceil,
  clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)),
};
const CONSTS = { pi: Math.PI, inch: 25.4 };
export const FUNC_NAMES = Object.keys(FUNCS);

function tokenize(s) {
  const out = [], re = /\s*(?:(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?)|([A-Za-z_][A-Za-z0-9_]*)|(\*\*|[-+*/%^(),]))/y;
  let i = 0;
  s = String(s ?? '');
  while (i < s.length) {
    if (/^\s*$/.test(s.slice(i))) break;
    re.lastIndex = i;
    const m = re.exec(s);
    if (!m) throw new Error(`can't read "${s.slice(i).trim()}"`);
    i = re.lastIndex;
    if (m[1] !== undefined) out.push({ t: 'n', v: parseFloat(m[1]) });
    else if (m[2] !== undefined) out.push({ t: 'id', v: m[2] });
    else out.push({ t: m[3] === '**' ? '^' : m[3] });
  }
  return out;
}

/** Work out a formula. `vars` holds the sizes already known. Throws a readable Error. */
export function evalExpr(src, vars = {}) {
  if (typeof src === 'number') return src;
  const tk = tokenize(src);
  if (!tk.length) throw new Error('empty');
  let p = 0;
  const peek = () => tk[p], take = t => { if (tk[p]?.t !== t) throw new Error(`expected "${t}"`); return tk[p++]; };
  const expr = () => { let v = term(); while (peek() && (peek().t === '+' || peek().t === '-')) { const o = tk[p++].t; const r = term(); v = o === '+' ? v + r : v - r; } return v; };
  const term = () => { let v = unary(); while (peek() && '*/%'.includes(peek().t)) { const o = tk[p++].t; const r = unary(); v = o === '*' ? v * r : o === '/' ? v / r : v % r; } return v; };
  const unary = () => { if (peek()?.t === '-') { p++; return -unary(); } if (peek()?.t === '+') { p++; return unary(); } return power(); };
  const power = () => { const b = atom(); if (peek()?.t === '^') { p++; return Math.pow(b, unary()); } return b; };
  const atom = () => {
    const t = tk[p++];
    if (!t) throw new Error('unfinished formula');
    if (t.t === 'n') return t.v;
    if (t.t === '(') { const v = expr(); take(')'); return v; }
    if (t.t === 'id') {
      if (peek()?.t === '(') {
        const f = FUNCS[t.v.toLowerCase()]; if (!f) throw new Error(`no function "${t.v}"`);
        p++; const args = [];
        if (peek()?.t !== ')') { args.push(expr()); while (peek()?.t === ',') { p++; args.push(expr()); } }
        take(')');
        return f(...args);
      }
      if (t.v in vars) return vars[t.v];
      if (t.v.toLowerCase() in CONSTS) return CONSTS[t.v.toLowerCase()];
      throw new Error(`unknown size "${t.v}"`);
    }
    throw new Error(`unexpected "${t.t}"`);
  };
  const v = expr();
  if (p < tk.length) throw new Error(`unexpected "${tk[p].v ?? tk[p].t}"`);
  if (!Number.isFinite(v)) throw new Error('not a number (divide by zero?)');
  return v;
}

/** Split "a, b; c, max(d, e)" into points: ';' between points, ',' between x and y (not inside brackets). */
export function splitPoints(s) {
  const pts = [];
  for (const part of String(s || '').split(';')) {
    if (!part.trim()) continue;
    let depth = 0, cur = '', xy = [];
    for (const ch of part) {
      if (ch === '(') depth++; else if (ch === ')') depth--;
      if (ch === ',' && depth === 0) { xy.push(cur); cur = ''; } else cur += ch;
    }
    xy.push(cur);
    pts.push(xy.map(x => x.trim()));
  }
  return pts;
}

/* ---------------- step kinds ---------------- */
// Every field is a formula. Placement: x, y = middle of the shape, z = its bottom.
const PLACE = [['x', 'X', '0'], ['y', 'Y', '0'], ['z', 'Z (bottom)', '0']];
const TURN = [['rx', 'Turn X°', '0'], ['ry', 'Turn Y°', '0'], ['rz', 'Turn Z°', '0']];
const MIRROR = [['mx', 'Mirror copy across X = 0 (1 = yes)', '0'], ['my', 'Mirror copy across Y = 0 (1 = yes)', '0']];
const COPIES = [['nx', 'Copies along X', '1'], ['dx', 'X spacing', '10'], ['ny', 'Copies along Y', '1'], ['dy', 'Y spacing', '10']];
export const KINDS = {
  box: { label: 'Box', fields: [['w', 'Width (X)', '20'], ['d', 'Depth (Y)', '20'], ['h', 'Height (Z)', '20'], ['r', 'Round corners', '0'], ...PLACE] },
  cylinder: { label: 'Cylinder', fields: [['dia', 'Diameter', '10'], ['h', 'Height', '20'], ['sides', 'Sides', '64'], ...PLACE] },
  cone: { label: 'Cone', fields: [['d1', 'Bottom diameter', '20'], ['d2', 'Top diameter', '0'], ['h', 'Height', '20'], ['sides', 'Sides', '64'], ...PLACE] },
  sphere: { label: 'Sphere', fields: [['dia', 'Diameter', '20'], ...PLACE] },
  tube: { label: 'Tube', fields: [['dia', 'Outside diameter', '20'], ['wall', 'Wall', '2'], ['h', 'Height', '20'], ['sides', 'Sides', '64'], ...PLACE] },
  polygon: { label: 'Polygon (n sides)', fields: [['n', 'Sides', '6'], ['dia', 'Corner-to-corner', '20'], ['h', 'Height', '10'], ...PLACE] },
  screw: { label: 'Screw hole (use with Cut)', fields: [['dia', 'Hole diameter', '3.4'], ['head', 'Head diameter', '6.5'], ['hd', 'Head depth', '3'], ['cs', 'Countersunk (1 = yes)', '0'], ['h', 'Total depth', '10'], ...PLACE] },
  slot: { label: 'Slot (rounded ends)', fields: [['len', 'Length (end to end)', '20'], ['w', 'Width', '5'], ['h', 'Height', '10'], ...PLACE] },
  sketch: { label: 'Sketch outline, pulled up', fields: [['pts', 'Corners x, y; x, y; ...', '0, 0; 30, 0; 30, 10; 0, 20', 'wide'], ['h', 'Height', '10'], ['z', 'Z (bottom)', '0']] },
};
for (const k of Object.values(KINDS)) k.fields.push(...TURN, ...COPIES, ...MIRROR);
export const OPS = [['add', 'Add'], ['cut', 'Cut away'], ['intersect', 'Keep overlap']];

export function newStep(kind = 'box', op = 'add') {
  const f = {};
  for (const [k, , def] of KINDS[kind].fields) f[k] = def;
  return { id: Math.random().toString(36).slice(2, 9), kind, op, name: KINDS[kind].label, on: true, f };
}

/* ---------------- templates ---------------- */
const st = (kind, op, name, f) => ({ ...newStep(kind, op), name, f: { ...newStep(kind).f, ...f } });
export const TEMPLATES = {
  openBox: {
    label: 'Open box',
    make: () => ({
      params: [{ name: 'L', expr: '60' }, { name: 'W', expr: '40' }, { name: 'H', expr: '25' }, { name: 'wall', expr: '2' }, { name: 'corner', expr: '4' }],
      steps: [
        st('box', 'add', 'Outside', { w: 'L', d: 'W', h: 'H', r: 'corner' }),
        st('box', 'cut', 'Inside', { w: 'L - 2*wall', d: 'W - 2*wall', h: 'H', r: 'max(corner - wall, 0)', z: 'wall' }),
      ],
    }),
  },
  plate: {
    label: 'Mounting plate with 4 holes',
    make: () => ({
      params: [{ name: 'L', expr: '80' }, { name: 'W', expr: '50' }, { name: 'T', expr: '4' }, { name: 'hole', expr: '3.4' }, { name: 'inset', expr: '6' }],
      steps: [
        st('box', 'add', 'Plate', { w: 'L', d: 'W', h: 'T', r: '3' }),
        st('cylinder', 'cut', 'Screw holes', { dia: 'hole', h: 'T', x: '-(L/2 - inset)', y: '-(W/2 - inset)', nx: '2', dx: 'L - 2*inset', ny: '2', dy: 'W - 2*inset', sides: '32' }),
      ],
    }),
  },
  standoff: {
    label: 'Standoff / spacer',
    make: () => ({
      params: [{ name: 'D', expr: '8' }, { name: 'H', expr: '10' }, { name: 'bore', expr: '3.2' }],
      steps: [st('tube', 'add', 'Spacer', { dia: 'D', wall: '(D - bore)/2', h: 'H' })],
    }),
  },
  blank: {
    label: 'Just one box',
    make: () => ({ params: [{ name: 'size', expr: '20' }], steps: [st('box', 'add', 'Box', { w: 'size', d: 'size', h: 'size' })] }),
  },
};

/* ---------------- building ---------------- */
/** Work out every size in order. Returns { values, errors: { name: message } }. */
export function solveParams(params) {
  const values = {}, errors = {};
  let todo = [];
  for (const p of params || []) {
    const name = String(p.name || '').trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) { errors[p.name] = 'names use letters, digits and _ and start with a letter'; continue; }
    if (name in FUNCS || name.toLowerCase() in CONSTS) { errors[name] = `"${name}" is a built-in name`; continue; }
    if (todo.some(t => t.name === name)) { errors[name] = `"${name}" is used twice`; continue; }
    todo.push({ name, expr: p.expr });
  }
  // the order in the list doesn't matter: keep going round until nothing more can be worked out
  for (let progress = true; todo.length && progress;) {
    progress = false;
    todo = todo.filter(t => {
      try { values[t.name] = evalExpr(t.expr, values); progress = true; return false; } catch { return true; }
    });
  }
  for (const t of todo) {
    try { evalExpr(t.expr, values); } catch (e) {
      const m = /unknown size "(\w+)"/.exec(e.message);
      errors[t.name] = m && m[1] === t.name ? 'it uses itself' : m && todo.some(u => u.name === m[1]) ? `"${m[1]}" has a problem too (or they use each other)` : e.message;
    }
  }
  return { values, errors };
}

function shapeGeo(kind, v) {
  const pos = n => Math.max(n, 0.01);
  switch (kind) {
    case 'box': {
      const w = pos(v.w), d = pos(v.d), h = pos(v.h), r = Math.min(Math.max(v.r || 0, 0), Math.min(w, d) / 2 - 0.01);
      if (r <= 0.01) return new THREE.BoxGeometry(w, d, h).translate(0, 0, h / 2);
      // round only the upright corners (a rounded box rounds the top edges too and shaves thin rims)
      const s = new THREE.Shape(), x = w / 2, y = d / 2;
      s.moveTo(-x + r, -y); s.lineTo(x - r, -y); s.absarc(x - r, -y + r, r, -Math.PI / 2, 0);
      s.lineTo(x, y - r); s.absarc(x - r, y - r, r, 0, Math.PI / 2);
      s.lineTo(-x + r, y); s.absarc(-x + r, y - r, r, Math.PI / 2, Math.PI);
      s.lineTo(-x, -y + r); s.absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5);
      return new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments: 6 });
    }
    case 'cylinder': return new THREE.CylinderGeometry(pos(v.dia) / 2, pos(v.dia) / 2, pos(v.h), sides(v.sides)).rotateX(Math.PI / 2).translate(0, 0, pos(v.h) / 2);
    case 'cone': return new THREE.CylinderGeometry(Math.max(v.d2, 0) / 2, Math.max(v.d1, 0) / 2, pos(v.h), sides(v.sides)).rotateX(Math.PI / 2).translate(0, 0, pos(v.h) / 2);
    case 'sphere': return new THREE.SphereGeometry(pos(v.dia) / 2, 48, 24).translate(0, 0, pos(v.dia) / 2);
    case 'polygon': return new THREE.CylinderGeometry(pos(v.dia) / 2, pos(v.dia) / 2, pos(v.h), Math.max(3, Math.round(v.n)), 1).rotateX(Math.PI / 2).translate(0, 0, pos(v.h) / 2);
    case 'tube': {
      const ro = pos(v.dia) / 2, ri = ro - pos(v.wall);
      if (ri <= 0.01) return new THREE.CylinderGeometry(ro, ro, pos(v.h), sides(v.sides)).rotateX(Math.PI / 2).translate(0, 0, pos(v.h) / 2);
      const s = new THREE.Shape(); s.absarc(0, 0, ro, 0, Math.PI * 2, false);
      const hole = new THREE.Path(); hole.absarc(0, 0, ri, 0, Math.PI * 2, true); s.holes.push(hole);
      return new THREE.ExtrudeGeometry(s, { depth: pos(v.h), bevelEnabled: false, curveSegments: Math.ceil(sides(v.sides) / 4) });
    }
    case 'screw': { // one closed solid of revolution: shaft, then a flat or countersunk head at the top
      const h = pos(v.h), r = pos(v.dia) / 2, R = Math.max(pos(v.head) / 2, r), hd = Math.min(Math.max(v.hd, 0), h);
      const P = (x, y) => new THREE.Vector2(x, y);
      const prof = v.cs >= 0.5 ? [P(0, 0), P(r, 0), P(r, Math.max(0, h - (R - r))), P(R, h), P(0, h)]
        : [P(0, 0), P(r, 0), P(r, h - hd), P(R, h - hd), P(R, h), P(0, h)];
      return new THREE.LatheGeometry(prof, 64).rotateX(Math.PI / 2);
    }
    case 'slot': {
      const w = pos(v.w), L = Math.max(pos(v.len), w + 0.02), a = (L - w) / 2, r = w / 2, s = new THREE.Shape();
      s.moveTo(-a, -r); s.lineTo(a, -r); s.absarc(a, 0, r, -Math.PI / 2, Math.PI / 2); s.lineTo(-a, r); s.absarc(-a, 0, r, Math.PI / 2, Math.PI * 1.5);
      return new THREE.ExtrudeGeometry(s, { depth: pos(v.h), bevelEnabled: false, curveSegments: 16 });
    }
    case 'sketch': {
      const pts = v.pts.map(([x, y]) => new THREE.Vector2(x, y));
      if (pts.length < 3) throw new Error('an outline needs at least 3 corners');
      if (THREE.ShapeUtils.isClockWise(pts)) pts.reverse();
      return new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth: pos(v.h), bevelEnabled: false });
    }
  }
  throw new Error(`unknown step "${kind}"`);
}
const sides = n => Math.min(256, Math.max(3, Math.round(n || 64)));

function clean(g) {
  let n = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(n.attributes)) if (k !== 'position') n.deleteAttribute(k);
  n = mergeVertices(n).toNonIndexed(); // (uv seams gone)
  n.computeVertexNormals();
  n.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(n.attributes.position.count * 2), 2));
  return n;
}

const evaluator = new Evaluator();
evaluator.useGroups = false;
evaluator.attributes = ['position', 'normal', 'uv'];
const brushOf = (g, m) => { const b = new Brush(g); if (m) b.applyMatrix4(m); b.updateMatrixWorld(); return b; };
const grow = (g, e = 1e-4) => { g.computeBoundingBox(); const c = g.boundingBox.getCenter(new THREE.Vector3()); return g.translate(-c.x, -c.y, -c.z).scale(1 + e, 1 + e, 1 + e).translate(c.x, c.y, c.z); };

/** Build a step into one geometry in part space (all its copies), or throw. */
function stepGeometry(step, vars) {
  const kind = KINDS[step.kind]; if (!kind) throw new Error(`unknown step "${step.kind}"`);
  const v = {};
  for (const [k, label, def] of kind.fields) {
    const src = step.f?.[k] ?? def;
    try {
      v[k] = k === 'pts' ? splitPoints(src).map(xy => { if (xy.length !== 2) throw new Error('each corner is "x, y"'); return xy.map(e => evalExpr(e, vars)); }) : evalExpr(src, vars);
    } catch (e) { throw new Error(`${label}: ${e.message}`); }
  }
  const nx = Math.max(1, Math.min(50, Math.round(v.nx))), ny = Math.max(1, Math.min(50, Math.round(v.ny)));
  if (nx * ny > 400) throw new Error('more than 400 copies');
  const base = clean(shapeGeo(step.kind, v));
  const turn = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(v.rx * D2R, v.ry * D2R, v.rz * D2R, 'XYZ'));
  const parts = [];
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const m = new THREE.Matrix4().makeTranslation((v.x ?? 0) + i * v.dx, (v.y ?? 0) + j * v.dy, v.z ?? 0).multiply(turn);
    parts.push(base.clone().applyMatrix4(m));
  }
  // mirror copies across the X = 0 / Y = 0 planes (a mirror turns the faces inside out: swap two corners back)
  const mirrored = (g, sx, sy) => { const c = g.clone().scale(sx, sy, 1), a = c.attributes.position.array;
    for (let i = 0; i < a.length; i += 9) for (let k = 0; k < 3; k++) { const t = a[i + 3 + k]; a[i + 3 + k] = a[i + 6 + k]; a[i + 6 + k] = t; }
    c.computeVertexNormals(); return c; };
  const n0 = parts.length;
  if (v.mx >= 0.5) for (let i = 0; i < n0; i++) parts.push(mirrored(parts[i], -1, 1));
  if (v.my >= 0.5) for (let i = 0, n = parts.length; i < n; i++) parts.push(mirrored(parts[i], 1, -1));
  if (parts.length === 1) return parts[0];
  // copies may overlap (tight spacing): join them properly
  let acc = brushOf(parts[0]);
  for (let i = 1; i < parts.length; i++) acc = evaluator.evaluate(acc, brushOf(grow(parts[i])), ADDITION);
  return acc.geometry.clone().applyMatrix4(acc.matrixWorld);
}

/** Build a whole recipe. Never throws: problems come back per step and per size.
 *  Returns { geometry (or null), values, paramErrors, stepErrors: { stepId: message } }. */
export function buildRecipe(recipe) {
  const { values, errors: paramErrors } = solveParams(recipe?.params);
  const stepErrors = {};
  let solid = null;
  for (const step of recipe?.steps || []) {
    if (step.on === false) continue;
    let g;
    try { g = stepGeometry(step, values); } catch (e) { stepErrors[step.id] = e.message; continue; }
    try {
      if (step.op === 'add' || !solid) {
        if (step.op !== 'add') { stepErrors[step.id] = 'nothing to cut yet: add a shape first'; continue; }
        solid = solid ? evaluator.evaluate(solid, brushOf(grow(g)), ADDITION) : brushOf(g);
      } else solid = evaluator.evaluate(solid, brushOf(grow(g)), step.op === 'cut' ? SUBTRACTION : INTERSECTION);
    } catch (e) { stepErrors[step.id] = 'could not combine: ' + e.message; }
  }
  let geometry = null;
  if (solid) {
    geometry = solid.geometry.clone().applyMatrix4(solid.matrixWorld);
    if ((recipe.steps || []).filter(s => s.on !== false).length > 1) geometry = repairMesh(geometry);
    if (!geometry.attributes.position.count) geometry = null;
  }
  return { geometry, values, paramErrors, stepErrors };
}
