// Sketches for CAD mode: lines, arcs and circles held in place by dimensions and rules (horizontal, parallel,
// tangent, ...). A small least-squares solver moves the points until every rule holds. Dimensions are formulas,
// so a sketch follows the part's named sizes.
//
// Stored sketch: { pts:[{id,x,y}], ents:[{id,t:'line',a,b,cs?}|{id,t:'circle',c,r,cs?}|{id,t:'arc',c,a,b,cs?}],
//                  cons:[{id,t,refs:[...],v?:formula,sign?,x?,y?}] }
// 'O' is the origin: a fixed point at (0, 0) that every sketch has.
import * as PM from './param.js?v=__BUILD__';

const sid = () => Math.random().toString(36).slice(2, 8);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = v => String(+(+v).toFixed(2));
const D2R = Math.PI / 180;

export const emptySketch = () => ({ pts: [], ents: [], cons: [] });

/* =====================================================================
   Solver
   ===================================================================== */
const DIMS = new Set(['dist', 'hdist', 'vdist', 'len', 'rad', 'dia', 'angle', 'pldist']);
export const CON_LABEL = {
  coin: 'Joined', horiz: 'Horizontal', vert: 'Vertical', par: 'Parallel', perp: 'Square (90°)', equal: 'Equal', tan: 'Tangent',
  onLine: 'On the line', onCirc: 'On the circle', mid: 'Midpoint', fix: 'Fixed',
  dist: 'Distance', hdist: 'Horizontal distance', vdist: 'Vertical distance', len: 'Length', rad: 'Radius', dia: 'Diameter', angle: 'Angle', pldist: 'Distance to line',
};
const GLYPH = { horiz: 'H', vert: 'V', par: '∥', perp: '⊥', equal: '=', tan: 'T', onLine: '•', onCirc: '•', mid: 'M', fix: '📌', coin: '•' };

/** Build the equation system for a sketch: variables (point x/y, circle radii) and residual functions. */
function system(sk, values, drag) {
  const vars = [], pIdx = {}, rIdx = {};
  for (const p of sk.pts) { pIdx[p.id] = vars.length; vars.push(p.x, p.y); }
  for (const e of sk.ents) if (e.t === 'circle') { rIdx[e.id] = vars.length; vars.push(e.r); }
  const ent = Object.fromEntries(sk.ents.map(e => [e.id, e]));
  const P = (x, id) => id === 'O' ? [0, 0] : [x[pIdx[id]], x[pIdx[id] + 1]];
  const radius = (x, e) => e.t === 'circle' ? x[rIdx[e.id]] : Math.hypot(...sub(P(x, e.a), P(x, e.c)));
  const centre = (x, e) => P(x, e.c);
  const ends = (x, e) => [P(x, e.a), P(x, e.b)];
  const len = (x, e) => Math.hypot(...sub(...ends(x, e).reverse()));
  const dir = (x, e) => { const [a, b] = ends(x, e); const d = sub(b, a), l = Math.hypot(...d) || 1e-9; return [d[0] / l, d[1] / l]; };
  const errs = []; // { con, f(x) -> number }
  const valOf = c => { try { return PM.evalExpr(c.v, values); } catch (e) { throw new Error(`${CON_LABEL[c.t]}: ${e.message}`); } };
  // built in: an arc's two ends are the same distance from its centre
  for (const e of sk.ents) if (e.t === 'arc') errs.push({ con: null, f: x => Math.hypot(...sub(P(x, e.a), P(x, e.c))) - Math.hypot(...sub(P(x, e.b), P(x, e.c))) });
  const bad = [];
  for (const c of sk.cons) {
    const R = c.refs.map(id => ent[id]);
    const need = (ok) => { if (!ok) { bad.push(c.id); return false; } return true; };
    switch (c.t) {
      case 'coin': errs.push({ con: c, f: x => P(x, c.refs[1])[0] - P(x, c.refs[0])[0] }, { con: c, f: x => P(x, c.refs[1])[1] - P(x, c.refs[0])[1] }); break;
      case 'horiz': case 'vert': {
        const k = c.t === 'horiz' ? 1 : 0;
        if (R[0]?.t === 'line') errs.push({ con: c, f: x => { const [a, b] = ends(x, R[0]); return b[k] - a[k]; } });
        else errs.push({ con: c, f: x => P(x, c.refs[1])[k] - P(x, c.refs[0])[k] });
        break;
      }
      case 'dist': case 'hdist': case 'vdist': {
        const v = valOf(c), s = c.sign || 1;
        if (c.t === 'dist') errs.push({ con: c, f: x => Math.hypot(...sub(P(x, c.refs[1]), P(x, c.refs[0]))) - v });
        else { const k = c.t === 'hdist' ? 0 : 1; errs.push({ con: c, f: x => (P(x, c.refs[1])[k] - P(x, c.refs[0])[k]) * s - v }); }
        break;
      }
      case 'len': { if (!need(R[0]?.t === 'line')) break; const v = valOf(c); errs.push({ con: c, f: x => len(x, R[0]) - v }); break; }
      case 'rad': case 'dia': { if (!need(R[0] && R[0].t !== 'line')) break; const v = valOf(c) / (c.t === 'dia' ? 2 : 1); errs.push({ con: c, f: x => radius(x, R[0]) - v }); break; }
      case 'angle': {
        if (!need(R[0]?.t === 'line' && R[1]?.t === 'line')) break;
        const v = valOf(c) * D2R, s = c.sign || 1;
        errs.push({ con: c, f: x => { const u = dir(x, R[0]), w = dir(x, R[1]); return Math.atan2(u[0] * w[1] - u[1] * w[0], u[0] * w[0] + u[1] * w[1]) * s - v; } });
        break;
      }
      case 'par': case 'perp': {
        if (!need(R[0]?.t === 'line' && R[1]?.t === 'line')) break;
        errs.push({ con: c, f: x => { const u = dir(x, R[0]), w = dir(x, R[1]); return c.t === 'par' ? u[0] * w[1] - u[1] * w[0] : u[0] * w[0] + u[1] * w[1]; } });
        break;
      }
      case 'equal': {
        if (!need(R[0] && R[1] && (R[0].t === 'line') === (R[1].t === 'line'))) break;
        errs.push({ con: c, f: x => R[0].t === 'line' ? len(x, R[0]) - len(x, R[1]) : radius(x, R[0]) - radius(x, R[1]) });
        break;
      }
      case 'tan': {
        const L = R.find(e => e?.t === 'line'), C = R.find(e => e && e.t !== 'line');
        if (L && C) errs.push({ con: c, f: x => { const [a] = ends(x, L), d = dir(x, L), q = sub(centre(x, C), a); return Math.abs(d[0] * q[1] - d[1] * q[0]) - radius(x, C); } });
        else if (need(R[0] && R[1] && R[0].t !== 'line' && R[1].t !== 'line')) // two circles touching (outside)
          errs.push({ con: c, f: x => Math.hypot(...sub(centre(x, R[0]), centre(x, R[1]))) - radius(x, R[0]) - radius(x, R[1]) });
        break;
      }
      case 'onLine': case 'pldist': {
        const L = ent[c.refs[1]]; if (!need(L?.t === 'line')) break;
        const v = c.t === 'pldist' ? valOf(c) : 0;
        errs.push({ con: c, f: x => { const [a] = ends(x, L), d = dir(x, L), q = sub(P(x, c.refs[0]), a); return Math.abs(d[0] * q[1] - d[1] * q[0]) - v; } });
        break;
      }
      case 'onCirc': { const C = ent[c.refs[1]]; if (!need(C && C.t !== 'line')) break; errs.push({ con: c, f: x => Math.hypot(...sub(P(x, c.refs[0]), centre(x, C))) - radius(x, C) }); break; }
      case 'mid': {
        const L = ent[c.refs[1]]; if (!need(L?.t === 'line')) break;
        for (const k of [0, 1]) errs.push({ con: c, f: x => { const [a, b] = ends(x, L); return P(x, c.refs[0])[k] - (a[k] + b[k]) / 2; } });
        break;
      }
      case 'fix': for (const k of [0, 1]) errs.push({ con: c, f: x => P(x, c.refs[0])[k] - (k ? c.y : c.x) }); break;
    }
  }
  const soft = [];
  if (drag) for (const k of [0, 1]) { const i = drag.id === 'O' ? -1 : pIdx[drag.id] + k; if (i >= 0) soft.push({ i, t: drag.to[k], w: 0.05 }); }
  return { vars, errs, soft, pIdx, rIdx, bad };
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];

/** Levenberg–Marquardt: rules are hard, a dragged point pulls softly, and every variable is tied very lightly
 *  to where it was (so a sketch that isn't fully pinned down stays put instead of jumping). */
function lm(S) {
  const x0 = S.vars.slice(), n = x0.length;
  if (!n) return { x: x0, ok: S.errs.every(e => Math.abs(e.f(x0)) < 1e-6) };
  const res = x => {
    const r = S.errs.map(e => e.f(x));
    for (const s of S.soft) r.push((x[s.i] - s.t) * s.w);
    for (let i = 0; i < n; i++) r.push((x[i] - x0[i]) * 1e-3);
    return r;
  };
  let x = x0.slice(), r = res(x), cost = dot(r, r), lambda = 1e-3;
  for (let it = 0; it < 200; it++) {
    const J = jac(res, x, r), m = r.length;
    const A = Array.from({ length: n }, () => new Float64Array(n)), g = new Float64Array(n);
    for (let k = 0; k < m; k++) { const Jk = J[k]; if (!Jk) continue; for (let i = 0; i < n; i++) { if (!Jk[i]) continue; g[i] += Jk[i] * r[k]; for (let j = 0; j < n; j++) A[i][j] += Jk[i] * Jk[j]; } }
    let improved = false;
    for (let tries = 0; tries < 12; tries++) {
      const M = A.map((row, i) => { const c = Float64Array.from(row); c[i] += lambda * (row[i] + 1e-9); return c; });
      const d = gauss(M, Array.from(g, v => -v));
      if (!d) { lambda *= 10; continue; }
      const xn = x.map((v, i) => v + d[i]), rn = res(xn), cn = dot(rn, rn);
      if (cn < cost) { const step = Math.hypot(...d); x = xn; r = rn; cost = cn; lambda = Math.max(lambda / 3, 1e-12); improved = true; if (step < 1e-11) it = 1e9; break; }
      lambda *= 6;
    }
    if (!improved || cost < 1e-24) break;
  }
  return { x };
}
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
function jac(f, x, r0) {
  const n = x.length, J = r0.map(() => new Float64Array(n));
  for (let i = 0; i < n; i++) {
    const h = 1e-7 * Math.max(1, Math.abs(x[i])), xs = x.slice(); xs[i] += h;
    const r = f(xs);
    for (let k = 0; k < r.length; k++) J[k][i] = (r[k] - r0[k]) / h;
  }
  return J;
}
function gauss(A, b) {
  const n = b.length;
  for (let c = 0; c < n; c++) {
    let p = c; for (let i = c + 1; i < n; i++) if (Math.abs(A[i][c]) > Math.abs(A[p][c])) p = i;
    if (Math.abs(A[p][c]) < 1e-300) return null;
    [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
    for (let i = c + 1; i < n; i++) { const f = A[i][c] / A[c][c]; if (!f) continue; for (let j = c; j < n; j++) A[i][j] -= f * A[c][j]; b[i] -= f * b[c]; }
  }
  const x = new Array(n);
  for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let j = i + 1; j < n; j++) s -= A[i][j] * x[j]; x[i] = s / A[i][i]; }
  return x;
}
/** Rank of the rules' Jacobian: how many ways the sketch can still move = variables - rank. */
function rank(J, n) {
  const M = J.map(r => Float64Array.from(r)); let rk = 0;
  const rows = M.length;
  for (let c = 0; c < n && rk < rows; c++) {
    let p = rk; for (let i = rk + 1; i < rows; i++) if (Math.abs(M[i][c]) > Math.abs(M[p][c])) p = i;
    if (Math.abs(M[p][c]) < 1e-7) continue;
    [M[rk], M[p]] = [M[p], M[rk]];
    for (let i = rk + 1; i < rows; i++) { const f = M[i][c] / M[rk][c]; if (f) for (let j = c; j < n; j++) M[i][j] -= f * M[rk][j]; }
    rk++;
  }
  return rk;
}

/** Solve a sketch. Returns a solved copy plus {dof, conflicts:[con ids], ok}. */
export function solve(sk, values = {}, drag = null) {
  const out = JSON.parse(JSON.stringify(sk));
  const S = system(out, values, drag);
  let { x } = lm(S);
  // the light pull towards the old positions leaves a tiny error: re-anchor at the answer and polish
  if (!drag) for (let pass = 0; pass < 4; pass++) {
    if (S.errs.every(e => Math.abs(e.f(x)) < 1e-10)) break;
    S.vars = x; x = lm(S).x;
  }
  for (const p of out.pts) { const i = S.pIdx[p.id]; p.x = x[i]; p.y = x[i + 1]; }
  for (const e of out.ents) if (e.t === 'circle') e.r = Math.abs(x[S.rIdx[e.id]]);
  const conflicts = [...new Set([...S.bad, ...S.errs.filter(e => e.con && Math.abs(e.f(x)) > 1e-5).map(e => e.con.id)])];
  const ok = S.errs.every(e => Math.abs(e.f(x)) <= 1e-5);
  let dof = 0;
  if (!drag && x.length) {
    const Jfull = jac(xx => S.errs.map(e => e.f(xx)), x, S.errs.map(e => e.f(x)));
    dof = x.length - rank(Jfull, x.length);
  }
  return { sketch: out, dof, conflicts, ok };
}

/* =====================================================================
   Outlines: closed loops of lines and arcs → regions (outer + holes)
   ===================================================================== */
export function regions(sk) {
  const pt = Object.fromEntries(sk.pts.map(p => [p.id, [p.x, p.y]])); pt.O = [0, 0];
  // points joined by a "Joined" rule count as one
  const parent = {}; const find = a => (parent[a] && parent[a] !== a ? (parent[a] = find(parent[a])) : a);
  for (const c of sk.cons) if (c.t === 'coin') parent[find(c.refs[1])] = find(c.refs[0]);
  const loops = [];
  const segs = [];
  for (const e of sk.ents) {
    if (e.cs) continue;
    if (e.t === 'circle') { loops.push({ circle: [...pt[e.c], e.r] }); continue; }
    if (e.t === 'line') segs.push({ e, a: find(e.a), b: find(e.b) });
    if (e.t === 'arc') segs.push({ e, a: find(e.a), b: find(e.b) });
  }
  const at = {}; for (const s of segs) { (at[s.a] ||= []).push(s); (at[s.b] ||= []).push(s); }
  for (const k in at) {
    if (at[k].length === 1) throw new Error('the outline has an open end: join every line end to another');
    if (at[k].length > 2) throw new Error('three or more lines meet at one point: an outline must be a simple loop (make extra lines construction lines)');
  }
  const used = new Set();
  for (const s0 of segs) {
    if (used.has(s0)) continue;
    const loop = []; let s = s0, from = s0.a;
    while (s && !used.has(s)) {
      used.add(s);
      const fwd = s.a === from, to = fwd ? s.b : s.a;
      loop.push(segOut(s.e, pt, fwd));
      from = to;
      s = at[to].find(x => x !== s);
    }
    loops.push({ segs: loop });
  }
  if (!loops.length) throw new Error('the sketch has no closed outline yet');
  // nesting: a loop inside an odd number of others is a hole
  const polys = loops.map(polyOf);
  const area = polys.map(p => Math.abs(polyArea(p)));
  const inside = (i, j) => i !== j && area[j] > area[i] && pointIn(polys[i][0], polys[j]) && pointIn(polys[i][Math.floor(polys[i].length / 2)], polys[j]);
  const depth = loops.map((_, i) => loops.filter((__, j) => inside(i, j)).length);
  const out = [];
  loops.forEach((l, i) => { if (depth[i] % 2 === 0) out.push({ outer: l, holes: [], i }); });
  loops.forEach((l, i) => {
    if (depth[i] % 2 === 0) return;
    const owner = out.filter(r => inside(i, r.i) && depth[r.i] === depth[i] - 1).sort((a, b) => area[a.i] - area[b.i])[0];
    owner?.holes.push(l);
  });
  return out.map(({ outer, holes }) => ({ outer, holes }));
}
function segOut(e, pt, fwd) {
  const a = pt[e.a], b = pt[e.b];
  if (e.t === 'line') return fwd ? { t: 'l', a, b } : { t: 'l', a: b, b: a };
  const c = pt[e.c], r = Math.hypot(a[0] - c[0], a[1] - c[1]);
  let a0 = Math.atan2(a[1] - c[1], a[0] - c[0]), a1 = Math.atan2(b[1] - c[1], b[0] - c[0]);
  if (a1 <= a0) a1 += Math.PI * 2;
  const am = (a0 + a1) / 2, m = [c[0] + r * Math.cos(am), c[1] + r * Math.sin(am)];
  return fwd ? { t: 'a', a, b, m } : { t: 'a', a: b, b: a, m };
}
function polyOf(l) {
  if (l.circle) { const [cx, cy, r] = l.circle; return Array.from({ length: 48 }, (_, i) => [cx + r * Math.cos(i / 48 * Math.PI * 2), cy + r * Math.sin(i / 48 * Math.PI * 2)]); }
  const out = [];
  for (const s of l.segs) {
    if (s.t === 'l') { out.push(s.a); continue; }
    // sample the arc through a, m, b
    const c = circumcentre(s.a, s.m, s.b); if (!c) { out.push(s.a); continue; }
    const r = Math.hypot(s.a[0] - c[0], s.a[1] - c[1]);
    let t0 = Math.atan2(s.a[1] - c[1], s.a[0] - c[0]), tm = Math.atan2(s.m[1] - c[1], s.m[0] - c[0]), t1 = Math.atan2(s.b[1] - c[1], s.b[0] - c[0]);
    const norm = t => (t - t0 + Math.PI * 4) % (Math.PI * 2);
    let sweep = norm(t1); if (norm(tm) > sweep) sweep -= Math.PI * 2;
    for (let i = 0; i < 16; i++) { const t = t0 + sweep * i / 16; out.push([c[0] + r * Math.cos(t), c[1] + r * Math.sin(t)]); }
  }
  return out;
}
function circumcentre(a, b, c) {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1])); if (Math.abs(d) < 1e-12) return null;
  const A = a[0] ** 2 + a[1] ** 2, B = b[0] ** 2 + b[1] ** 2, C = c[0] ** 2 + c[1] ** 2;
  return [(A * (b[1] - c[1]) + B * (c[1] - a[1]) + C * (a[1] - b[1])) / d, (A * (c[0] - b[0]) + B * (a[0] - c[0]) + C * (b[0] - a[0])) / d];
}
const polyArea = p => p.reduce((s, q, i) => { const r = p[(i + 1) % p.length]; return s + q[0] * r[1] - r[0] * q[1]; }, 0) / 2;
function pointIn(pt, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Everything the page needs from a sketch: solved, outlines, and a short description. */
export function evaluateSketch(sk, values) {
  if (!sk || !sk.ents?.length) throw new Error('the sketch is empty: open it and draw an outline');
  const s = solve(sk, values);
  if (s.conflicts.length) throw new Error('some sketch rules or dimensions fight each other: open the sketch to fix them');
  return { regions: regions(s.sketch), dof: s.dof };
}
export function describe(sk, values) {
  if (!sk?.ents?.length) return 'Empty';
  const n = sk.ents.filter(e => !e.cs).length;
  try { const s = solve(sk, values); return `${n} piece${n === 1 ? '' : 's'} · ${s.conflicts.length ? 'rules fight each other' : s.dof ? `${s.dof} more dimension${s.dof === 1 ? '' : 's'} or rule${s.dof === 1 ? '' : 's'} to pin it down` : 'fully defined'}`; }
  catch (e) { return e.message; }
}

/* =====================================================================
   The sketch editor (a 2D drawing board laid over the 3D view)
   ===================================================================== */
const TOOLS = [
  ['select', 'Select', 'Select and drag (S)', 's'], ['line', 'Line', 'Lines: click, click, … Esc ends (L)', 'l'], ['rect', 'Rectangle', 'Rectangle: two corners (R)', 'r'],
  ['circle', 'Circle', 'Circle: centre, then size (C)', 'c'], ['arc', 'Arc', 'Arc: centre, start, end, going anticlockwise (A)', 'a'], ['dim', 'Dimension', 'Dimension: click a line, circle, or two points (D)', 'd'],
];
const RULES = [
  ['horiz', 'H', 'Horizontal: lines, or two points'], ['vert', 'V', 'Vertical: lines, or two points'], ['coin', 'Join', 'Join two points, or put a point on a line or circle'],
  ['par', '∥', 'Parallel: two lines'], ['perp', '⊥', 'Square (90°): two lines'], ['equal', '=', 'Equal: lines, or circles/arcs'], ['tan', 'Tangent', 'Tangent: a line and a circle/arc'],
  ['mid', 'Mid', 'Midpoint: a point and a line'], ['angle', '∠', 'Angle between two lines'], ['fix', 'Fix', 'Fix points where they are'], ['cs', 'Construction', 'Construction: lines that help but are not part of the outline'],
];

export function openEditor(host, input, { values = {}, onDone, onCancel, toast = () => { }, title = 'Sketch' }) {
  let sk = JSON.parse(JSON.stringify(input || emptySketch()));
  const undo = [JSON.stringify(sk)], redo = [];
  let tool = 'select', sel = new Set(), hover = null, chain = null, temp = [], mouse = [0, 0], status = { dof: 0, conflicts: [] };
  let view = { s: 4, ox: 0, oy: 0 }, panning = null, dragging = null, editing = null;

  const el = document.createElement('div');
  el.className = 'skedit';
  el.innerHTML = `<div class="sktop"><b>${esc(title)}</b>
      <div class="sktools">${TOOLS.map(([k, l, t]) => `<button type="button" class="btn small" data-tool="${k}" title="${esc(t)}">${l}</button>`).join('')}</div>
      <div class="skrules">${RULES.map(([k, l, t]) => `<button type="button" class="btn small" data-rule="${k}" title="${esc(t)}">${l}</button>`).join('')}
        <button type="button" class="btn small" data-act="del" title="Delete what is selected (Del)">Delete</button></div>
      <div class="skend"><button type="button" class="btn small" data-act="undo" title="Undo (Ctrl+Z)">↶</button><button type="button" class="btn small" data-act="redo" title="Redo (Ctrl+Y)">↷</button>
        <button type="button" class="btn small" data-act="fit">Fit</button><button type="button" class="btn small" data-act="cancel">Cancel</button><button type="button" class="btn accent small" data-act="done">Finish sketch</button></div></div>
    <svg class="sksvg"></svg><div class="skstat"></div><input class="skin" hidden spellcheck="false">`;
  host.appendChild(el);
  const svg = el.querySelector('svg'), stat = el.querySelector('.skstat'), inp = el.querySelector('.skin');

  /* --- coordinates --- */
  const W = () => svg.clientWidth, Hh = () => svg.clientHeight;
  const toS = ([x, y]) => [view.ox + x * view.s, view.oy - y * view.s];
  const toW = (sx, sy) => [(sx - view.ox) / view.s, (view.oy - sy) / view.s];
  const ptOf = id => id === 'O' ? [0, 0] : (p => [p.x, p.y])(sk.pts.find(p => p.id === id));
  const ent = id => sk.ents.find(e => e.id === id);
  const gridStep = () => { const raw = 12 / view.s, p = 10 ** Math.floor(Math.log10(raw)); return [1, 2, 5, 10].map(k => k * p).find(v => v >= raw); };
  function fit() {
    const xs = [0], ys = [0];
    for (const p of sk.pts) { xs.push(p.x); ys.push(p.y); }
    for (const e of sk.ents) if (e.t === 'circle') { const [cx, cy] = ptOf(e.c); xs.push(cx - e.r, cx + e.r); ys.push(cy - e.r, cy + e.r); }
    let [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    if (x1 - x0 < 20) { x0 -= 30; x1 += 30; } if (y1 - y0 < 20) { y0 -= 30; y1 += 30; }
    view.s = Math.min((W() - 80) / (x1 - x0), (Hh() - 120) / (y1 - y0));
    view.ox = W() / 2 - (x0 + x1) / 2 * view.s; view.oy = Hh() / 2 + (y0 + y1) / 2 * view.s + 20;
    draw();
  }

  /* --- editing helpers --- */
  const commit = () => { const s = JSON.stringify(sk); if (undo[undo.length - 1] !== s) { undo.push(s); redo.length = 0; } };
  const resolve = (drag = null) => {
    const r = solve(sk, values, drag);
    sk = r.sketch; if (!drag) status = { dof: r.dof, conflicts: r.conflicts };
  };
  const addPt = (x, y) => { const p = { id: 'p' + sid(), x, y }; sk.pts.push(p); return p.id; };
  const addCon = c => { const k = { id: 'c' + sid(), ...c }; sk.cons.push(k); return k; };
  /** Snap: an existing point under the cursor (or the origin), else the grid. */
  function snapAt(sx, sy, exclude = new Set()) {
    let best = null, bd = 10;
    for (const p of [{ id: 'O', x: 0, y: 0 }, ...sk.pts]) {
      if (exclude.has(p.id)) continue;
      const [px, py] = toS([p.x, p.y]), d = Math.hypot(px - sx, py - sy);
      if (d < bd) { bd = d; best = p.id; }
    }
    if (best) return { id: best, at: ptOf(best) };
    const g = gridStep() / 2, [x, y] = toW(sx, sy);
    return { id: null, at: [Math.round(x / g) * g, Math.round(y / g) * g] };
  }
  const usePt = s => s.id || addPt(...s.at);

  /* --- picking things under the cursor --- */
  function itemAt(sx, sy) {
    for (const p of [{ id: 'O', x: 0, y: 0 }, ...sk.pts]) { const [px, py] = toS([p.x, p.y]); if (Math.hypot(px - sx, py - sy) < 7) return { k: 'pt', id: p.id }; }
    const lab = [...svg.querySelectorAll('[data-con]')].find(n => { const b = n.getBoundingClientRect(), o = svg.getBoundingClientRect(); return sx >= b.left - o.left - 2 && sx <= b.right - o.left + 2 && sy >= b.top - o.top - 2 && sy <= b.bottom - o.top + 2; });
    if (lab) return { k: 'con', id: lab.dataset.con };
    let best = null, bd = 6;
    for (const e of sk.ents) {
      let d;
      if (e.t === 'line') d = segDist([sx, sy], toS(ptOf(e.a)), toS(ptOf(e.b)));
      else {
        const c = toS(ptOf(e.c)), r = (e.t === 'circle' ? e.r : Math.hypot(...sub(ptOf(e.a), ptOf(e.c)))) * view.s;
        d = Math.abs(Math.hypot(sx - c[0], sy - c[1]) - r);
        if (e.t === 'arc' && d < bd && !onArc(e, toW(sx, sy))) d = Infinity;
      }
      if (d < bd) { bd = d; best = { k: 'ent', id: e.id }; }
    }
    return best;
  }
  const onArc = (e, w) => { const c = ptOf(e.c), a = ptOf(e.a), b = ptOf(e.b); const t = ang(c, w), t0 = ang(c, a), t1 = ang(c, b); const n = v => (v - t0 + Math.PI * 4) % (Math.PI * 2); return n(t) <= n(t1); };
  const ang = (c, p) => Math.atan2(p[1] - c[1], p[0] - c[0]);
  function segDist(p, a, b) { const d = sub(b, a), L = d[0] ** 2 + d[1] ** 2; let t = L ? ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / L : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(p[0] - a[0] - t * d[0], p[1] - a[1] - t * d[1]); }
  const key = it => it ? it.k + ':' + it.id : '';

  /* --- drawing the board --- */
  function draw() {
    const w = W(), h = Hh(), g = gridStep();
    const defined = !status.conflicts.length && status.dof === 0 && sk.ents.length;
    const col = id => sel.has('ent:' + id) ? '#ffc94a' : hover === 'ent:' + id ? '#ff8f86' : defined ? '#ffffff' : '#7cc4ff';
    const bad = new Set(status.conflicts);
    let o = '';
    // grid
    const [wx0, wy1] = toW(0, 0), [wx1, wy0] = toW(w, h);
    for (let x = Math.ceil(wx0 / g) * g; x <= wx1; x += g) { const [sx] = toS([x, 0]); o += `<line x1="${sx}" y1="0" x2="${sx}" y2="${h}" class="${Math.abs(x / g / 5 - Math.round(x / g / 5)) < 1e-6 ? 'g2' : 'g1'}"/>`; }
    for (let y = Math.ceil(wy0 / g) * g; y <= wy1; y += g) { const [, sy] = toS([0, y]); o += `<line x1="0" y1="${sy}" x2="${w}" y2="${sy}" class="${Math.abs(y / g / 5 - Math.round(y / g / 5)) < 1e-6 ? 'g2' : 'g1'}"/>`; }
    const [ox, oy] = toS([0, 0]);
    o += `<line x1="${ox}" y1="0" x2="${ox}" y2="${h}" class="ay"/><line x1="0" y1="${oy}" x2="${w}" y2="${oy}" class="ax"/>`;
    // pieces
    for (const e of sk.ents) {
      const st = `stroke="${col(e.id)}" class="ent ${e.cs ? 'cs' : ''}"`;
      if (e.t === 'line') { const [a, b] = [toS(ptOf(e.a)), toS(ptOf(e.b))]; o += `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" ${st}/>`; }
      else if (e.t === 'circle') { const c = toS(ptOf(e.c)); o += `<circle cx="${c[0]}" cy="${c[1]}" r="${e.r * view.s}" fill="none" ${st}/>`; }
      else { const c = ptOf(e.c), a = toS(ptOf(e.a)), b = toS(ptOf(e.b)), r = Math.hypot(...sub(ptOf(e.a), c)) * view.s; let sw = ang(c, ptOf(e.b)) - ang(c, ptOf(e.a)); if (sw <= 0) sw += Math.PI * 2; o += `<path d="M${a[0]} ${a[1]} A${r} ${r} 0 ${sw > Math.PI ? 1 : 0} 0 ${b[0]} ${b[1]}" fill="none" ${st}/>`; }
    }
    // preview of what is being drawn
    for (const t of temp) {
      if (t.t === 'line') o += `<line x1="${toS(t.a)[0]}" y1="${toS(t.a)[1]}" x2="${toS(t.b)[0]}" y2="${toS(t.b)[1]}" class="tmp"/>`;
      if (t.t === 'circle') { const c = toS(t.c); o += `<circle cx="${c[0]}" cy="${c[1]}" r="${t.r * view.s}" class="tmp" fill="none"/>`; }
      if (t.t === 'label') { const s = toS(t.at); o += `<text x="${s[0] + 12}" y="${s[1] - 10}" class="tlab">${esc(t.text)}</text>`; }
    }
    // dimensions and rule badges
    const slots = {};
    const badge = (c, at, text) => {
      const k = Math.round(at[0] / 14) + ',' + Math.round(at[1] / 14); const n = slots[k] = (slots[k] || 0) + 1;
      const x = at[0] + 8 + (n - 1) * 15, y = at[1] - 8;
      o += `<g data-con="${c.id}" class="badge ${sel.has('con:' + c.id) ? 'on' : ''} ${bad.has(c.id) ? 'bad' : ''}"><rect x="${x - 6}" y="${y - 7}" width="13" height="13" rx="3"/><text x="${x + 0.5}" y="${y + 3.5}">${text}</text></g>`;
    };
    for (const c of sk.cons) {
      const cls = `${sel.has('con:' + c.id) ? 'on' : ''} ${bad.has(c.id) ? 'bad' : ''}`;
      if (DIMS.has(c.t)) {
        let val; try { val = PM.evalExpr(c.v, values); } catch { val = NaN; }
        const shown = String(c.v).trim() === fmt(val) ? fmt(val) : `${c.v} = ${isNaN(val) ? '?' : fmt(val)}`;
        const label = (c.t === 'dia' ? '⌀' : c.t === 'rad' ? 'R' : '') + shown + (c.t === 'angle' ? '°' : '');
        let a, b, at;
        if (c.t === 'len') { const e = ent(c.refs[0]); a = toS(ptOf(e.a)); b = toS(ptOf(e.b)); }
        else if (c.t === 'rad' || c.t === 'dia') { const e = ent(c.refs[0]); const cc = ptOf(e.c), r = e.t === 'circle' ? e.r : Math.hypot(...sub(ptOf(e.a), cc)); a = toS(cc); b = toS([cc[0] + r * Math.SQRT1_2, cc[1] + r * Math.SQRT1_2]); }
        else if (c.t === 'angle') { const e = ent(c.refs[0]), f = ent(c.refs[1]); at = toS(ptOf(e.b)); a = toS(ptOf(f.a)); b = at; }
        else if (c.t === 'pldist') { const L = ent(c.refs[1]); a = toS(ptOf(c.refs[0])); const la = ptOf(L.a), lb = ptOf(L.b), p = ptOf(c.refs[0]), d = sub(lb, la), l2 = d[0] ** 2 + d[1] ** 2, t = ((p[0] - la[0]) * d[0] + (p[1] - la[1]) * d[1]) / l2; b = toS([la[0] + t * d[0], la[1] + t * d[1]]); }
        else { a = toS(ptOf(c.refs[0])); b = toS(ptOf(c.refs[1])); if (c.t === 'hdist') b = [b[0], a[1]]; if (c.t === 'vdist') b = [a[0], b[1]]; }
        // offset the dimension line to the side
        const d = sub(b, a), L = Math.hypot(...d) || 1, nrm = [-d[1] / L * 16, d[0] / L * 16];
        const isRad = c.t === 'rad' || c.t === 'dia';
        const A = isRad || c.t === 'angle' ? a : [a[0] + nrm[0], a[1] + nrm[1]], B = isRad || c.t === 'angle' ? b : [b[0] + nrm[0], b[1] + nrm[1]];
        const mid = at || [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
        if (c.t !== 'angle') o += `<line x1="${A[0]}" y1="${A[1]}" x2="${B[0]}" y2="${B[1]}" class="dimln ${cls}"/>`;
        o += `<g data-con="${c.id}" class="dim ${cls}"><rect x="${mid[0] - label.length * 3.6 - 5}" y="${mid[1] - 9}" width="${label.length * 7.2 + 10}" height="18" rx="4"/><text x="${mid[0]}" y="${mid[1] + 4}">${esc(label)}</text></g>`;
      } else if (GLYPH[c.t] && c.t !== 'coin') {
        let at;
        const e0 = ent(c.refs[0]);
        if (c.t === 'fix') at = toS(ptOf(c.refs[0]));
        else if (c.t === 'onLine' || c.t === 'onCirc' || c.t === 'mid') at = toS(ptOf(c.refs[0]));
        else if (e0?.t === 'line') at = toS(mid2(ptOf(e0.a), ptOf(e0.b)));
        else if (e0) { const cc = ptOf(e0.c), r = e0.t === 'circle' ? e0.r : Math.hypot(...sub(ptOf(e0.a), cc)); at = toS([cc[0], cc[1] + r]); }
        else at = toS(ptOf(c.refs[0]));
        badge(c, at, GLYPH[c.t]);
        if (c.refs[1] && (c.t === 'par' || c.t === 'perp' || c.t === 'equal' || c.t === 'tan')) {
          const e1 = ent(c.refs[1]);
          if (e1?.t === 'line') badge(c, toS(mid2(ptOf(e1.a), ptOf(e1.b))), GLYPH[c.t]);
          else if (e1) { const cc = ptOf(e1.c), r = e1.t === 'circle' ? e1.r : Math.hypot(...sub(ptOf(e1.a), cc)); badge(c, toS([cc[0], cc[1] + r]), GLYPH[c.t]); }
        }
      } else if (c.t === 'horiz' || c.t === 'vert') {
        badge(c, toS(mid2(ptOf(c.refs[0]), ptOf(c.refs[1]))), GLYPH[c.t]);
      }
    }
    // points on top
    for (const p of [{ id: 'O', x: 0, y: 0 }, ...sk.pts]) {
      const [x, y] = toS([p.x, p.y]), on = sel.has('pt:' + p.id), hv = hover === 'pt:' + p.id;
      o += `<circle cx="${x}" cy="${y}" r="${hv || on ? 4.5 : 3}" class="pt ${p.id === 'O' ? 'origin' : ''} ${on ? 'on' : ''} ${hv ? 'hv' : ''}"/>`;
    }
    svg.innerHTML = o;
    // status line
    const nb = sk.ents.filter(e => !e.cs).length;
    let msg;
    if (status.conflicts.length) msg = `<span class="bad">Some rules or dimensions fight each other (shown in red). Undo, or delete one of them.</span>`;
    else if (!nb) msg = 'Draw an outline: pick Line, Rectangle, Circle or Arc above. The cross is the sketch origin.';
    else if (status.dof) msg = `${status.dof} more dimension${status.dof === 1 ? '' : 's'} or rule${status.dof === 1 ? '' : 's'} needed to pin the sketch down (blue lines can still move). That's allowed: it just won't follow your sizes fully.`;
    else msg = '<span class="ok">Fully defined: every line is pinned down (white).</span>';
    let loopsMsg = '';
    try { if (nb) { const r = regions(sk); loopsMsg = ` · ${r.length} closed outline${r.length === 1 ? '' : 's'}${r.some(x => x.holes.length) ? ' with holes' : ''}`; } }
    catch (e) { loopsMsg = ` · <span class="bad">${esc(e.message)}</span>`; }
    stat.innerHTML = `<b>${TOOLS.find(t => t[0] === tool)[2]}</b><br>${msg}${loopsMsg}`;
    el.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('accent', b.dataset.tool === tool));
  }
  const mid2 = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

  /* --- the value box for dimensions --- */
  function askValue(c, sx, sy, isNew) {
    editing = { c, isNew };
    inp.hidden = false;
    inp.style.left = Math.min(sx + 10, W() - 140) + 'px'; inp.style.top = Math.max(sy - 34, 50) + 'px';
    inp.value = c.v; inp.focus(); inp.select();
    setTimeout(() => { if (editing?.c === c && document.activeElement !== inp) { inp.focus(); inp.select(); } }, 0);
  }
  inp.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      const v = inp.value.trim();
      try { PM.evalExpr(v, values); } catch (er) { toast('That value doesn\'t work: ' + er.message, 'error'); return; }
      // look the dimension up again: solving swaps in a fresh copy of the sketch
      const c = sk.cons.find(x => x.id === editing.c.id); if (c) c.v = v;
      inp.hidden = true; editing = null; resolve(); commit(); draw();
    } else if (e.key === 'Escape') {
      if (editing.isNew) sk.cons = sk.cons.filter(x => x.id !== editing.c.id);
      inp.hidden = true; editing = null; resolve(); draw();
    }
  });
  inp.addEventListener('blur', () => { if (editing) inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); });

  /* --- tools --- */
  function setTool(t) { tool = t; chain = null; temp = []; dimFirst = null; if (t !== 'select') sel.clear(); draw(); }
  let dimFirst = null;
  function addDimension(c, sx, sy) {
    const k = addCon(c);
    // start from the current measurement, so nothing jumps until you type a new value
    const cur = measure(k); k.v = fmt(cur);
    if (k.t === 'hdist' || k.t === 'vdist') { if (cur < 0) { k.sign = -1; k.v = fmt(-cur); } }
    if (k.t === 'angle') { if (cur < 0) { k.sign = -1; k.v = fmt(-cur); } }
    resolve(); draw(); askValue(k, sx, sy, true);
  }
  function measure(c) {
    const P = ptOf;
    switch (c.t) {
      case 'len': { const e = ent(c.refs[0]); return Math.hypot(...sub(P(e.b), P(e.a))); }
      case 'rad': case 'dia': { const e = ent(c.refs[0]); const r = e.t === 'circle' ? e.r : Math.hypot(...sub(P(e.a), P(e.c))); return c.t === 'dia' ? 2 * r : r; }
      case 'dist': return Math.hypot(...sub(P(c.refs[1]), P(c.refs[0])));
      case 'hdist': return P(c.refs[1])[0] - P(c.refs[0])[0];
      case 'vdist': return P(c.refs[1])[1] - P(c.refs[0])[1];
      case 'angle': { const e = ent(c.refs[0]), f = ent(c.refs[1]); const u = sub(P(e.b), P(e.a)), w = sub(P(f.b), P(f.a)); return Math.atan2(u[0] * w[1] - u[1] * w[0], u[0] * w[0] + u[1] * w[1]) / D2R; }
      case 'pldist': { const L = ent(c.refs[1]), a = P(L.a), b = P(L.b), p = P(c.refs[0]), d = sub(b, a), l = Math.hypot(...d); return Math.abs(d[0] * (p[1] - a[1]) - d[1] * (p[0] - a[0])) / l; }
    }
    return 0;
  }
  /** Lines drawn nearly level or upright get the rule straight away. */
  function inferHV(lineId) {
    const e = ent(lineId), a = ptOf(e.a), b = ptOf(e.b), d = sub(b, a), t = Math.abs(Math.atan2(d[1], d[0])) / D2R;
    if (Math.hypot(...d) < 1e-6) return;
    if (t < 3 || t > 177) addCon({ t: 'horiz', refs: [lineId] });
    else if (Math.abs(t - 90) < 3) addCon({ t: 'vert', refs: [lineId] });
  }

  function onDown(e) {
    const r = svg.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    e.preventDefault(); // keep the keyboard focus where it is (the dimension value box)
    if (e.button === 1 || e.button === 2) { panning = [e.clientX, e.clientY, view.ox, view.oy]; svg.setPointerCapture(e.pointerId); if (e.button === 2 && chain) { chain = null; temp = []; draw(); } return; }
    if (editing) return;
    const snap = snapAt(sx, sy);
    switch (tool) {
      case 'select': {
        const it = itemAt(sx, sy);
        if (it?.k === 'pt' && it.id !== 'O') { dragging = { id: it.id, moved: false }; svg.setPointerCapture(e.pointerId); }
        else if (!it) { panning = [e.clientX, e.clientY, view.ox, view.oy]; svg.setPointerCapture(e.pointerId); panning.clearSel = !e.shiftKey; return; }
        const k = key(it);
        if (!e.shiftKey && !sel.has(k)) sel.clear();
        if (e.shiftKey && sel.has(k)) sel.delete(k); else sel.add(k);
        draw(); break;
      }
      case 'line': {
        if (!chain) { chain = { start: usePt(snap) }; chain.last = chain.start; draw(); break; }
        const last = ptOf(chain.last);
        if (Math.hypot(snap.at[0] - last[0], snap.at[1] - last[1]) < 1e-6) break;
        const end = usePt(snap), id = 'e' + sid();
        sk.ents.push({ id, t: 'line', a: chain.last, b: end }); inferHV(id);
        resolve(); commit();
        if (snap.id) { chain = null; temp = []; } else chain.last = end; // ends when it joins an existing point
        draw(); break;
      }
      case 'rect': {
        if (!chain) { chain = { a: snap }; break; }
        const a = chain.a.at, b = snap.at; if (Math.abs(a[0] - b[0]) < 1e-6 || Math.abs(a[1] - b[1]) < 1e-6) break;
        const p1 = usePt(chain.a), p3 = usePt(snap), p2 = addPt(b[0], a[1]), p4 = addPt(a[0], b[1]);
        const L = [[p1, p2], [p2, p3], [p3, p4], [p4, p1]].map(([x, y]) => { const id = 'e' + sid(); sk.ents.push({ id, t: 'line', a: x, b: y }); return id; });
        addCon({ t: 'horiz', refs: [L[0]] }); addCon({ t: 'horiz', refs: [L[2]] }); addCon({ t: 'vert', refs: [L[1]] }); addCon({ t: 'vert', refs: [L[3]] });
        chain = null; temp = []; resolve(); commit(); draw(); break;
      }
      case 'circle': {
        if (!chain) { chain = { c: snap }; break; }
        const c = chain.c.at, rr = Math.hypot(snap.at[0] - c[0], snap.at[1] - c[1]); if (rr < 1e-6) break;
        sk.ents.push({ id: 'e' + sid(), t: 'circle', c: usePt(chain.c), r: rr });
        chain = null; temp = []; resolve(); commit(); draw(); break;
      }
      case 'arc': {
        if (!chain) { chain = { c: snap }; break; }
        if (!chain.a) { chain.a = snap; break; }
        const c = chain.c.at, a = chain.a.at, rr = Math.hypot(a[0] - c[0], a[1] - c[1]), t = ang(c, snap.at);
        const bAt = snap.id ? snap.at : [c[0] + rr * Math.cos(t), c[1] + rr * Math.sin(t)];
        const cid = usePt(chain.c), aid = usePt(chain.a), bid = snap.id || addPt(...bAt);
        sk.ents.push({ id: 'e' + sid(), t: 'arc', c: cid, a: aid, b: bid });
        chain = null; temp = []; resolve(); commit(); draw(); break;
      }
      case 'dim': {
        const it = itemAt(sx, sy); if (!it) { dimFirst = null; draw(); break; }
        if (it.k === 'ent' && !dimFirst) {
          const en = ent(it.id);
          if (en.t === 'line') addDimension({ t: 'len', refs: [it.id] }, sx, sy);
          else addDimension({ t: en.t === 'circle' ? 'dia' : 'rad', refs: [it.id] }, sx, sy);
          break;
        }
        if (it.k === 'pt' && !dimFirst) { dimFirst = it.id; sel = new Set(['pt:' + it.id]); draw(); break; }
        if (dimFirst && it.k === 'pt' && it.id !== dimFirst) {
          // straight across, level, or upright: whichever the two points are closest to
          const a = ptOf(dimFirst), b = ptOf(it.id), dx = Math.abs(b[0] - a[0]), dy = Math.abs(b[1] - a[1]);
          const t = dy < dx * 0.15 ? 'hdist' : dx < dy * 0.15 ? 'vdist' : e.shiftKey ? 'dist' : dx >= dy ? 'hdist' : 'vdist';
          addDimension({ t, refs: [dimFirst, it.id] }, sx, sy); dimFirst = null; sel.clear(); break;
        }
        if (dimFirst && it.k === 'ent' && ent(it.id).t === 'line') { addDimension({ t: 'pldist', refs: [dimFirst, it.id] }, sx, sy); dimFirst = null; sel.clear(); break; }
        break;
      }
    }
  }
  function onMove(e) {
    const r = svg.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    mouse = [sx, sy];
    if (panning) { view.ox = panning[2] + e.clientX - panning[0]; view.oy = panning[3] + e.clientY - panning[1]; panning.moved = true; draw(); return; }
    if (dragging) { dragging.moved = true; resolve({ id: dragging.id, to: toW(sx, sy) }); draw(); return; }
    const snap = snapAt(sx, sy);
    temp = [];
    if (tool === 'line' && chain) { const a = ptOf(chain.last); temp.push({ t: 'line', a, b: snap.at }, { t: 'label', at: snap.at, text: fmt(Math.hypot(snap.at[0] - a[0], snap.at[1] - a[1])) }); }
    if (tool === 'rect' && chain) { const a = chain.a.at, b = snap.at; temp.push({ t: 'line', a, b: [b[0], a[1]] }, { t: 'line', a: [b[0], a[1]], b }, { t: 'line', a: b, b: [a[0], b[1]] }, { t: 'line', a: [a[0], b[1]], b: a }, { t: 'label', at: b, text: `${fmt(Math.abs(b[0] - a[0]))} × ${fmt(Math.abs(b[1] - a[1]))}` }); }
    if (tool === 'circle' && chain) { const c = chain.c.at, rr = Math.hypot(snap.at[0] - c[0], snap.at[1] - c[1]); temp.push({ t: 'circle', c, r: rr }, { t: 'label', at: snap.at, text: '⌀' + fmt(rr * 2) }); }
    if (tool === 'arc' && chain) { const c = chain.c.at; if (!chain.a) temp.push({ t: 'line', a: c, b: snap.at }); else { const a = chain.a.at; temp.push({ t: 'circle', c, r: Math.hypot(a[0] - c[0], a[1] - c[1]) }); } }
    const it = tool === 'select' || tool === 'dim' ? itemAt(sx, sy) : (snap.id ? { k: 'pt', id: snap.id } : null);
    hover = key(it);
    draw();
  }
  function onUp(e) {
    if (panning) { if (!panning.moved && panning.clearSel) { sel.clear(); draw(); } panning = null; }
    if (dragging) { if (dragging.moved) { resolve(); commit(); } dragging = null; draw(); }
  }
  svg.addEventListener('pointerdown', onDown);
  svg.addEventListener('pointermove', onMove);
  svg.addEventListener('pointerup', onUp);
  svg.addEventListener('contextmenu', e => e.preventDefault());
  svg.addEventListener('wheel', e => {
    e.preventDefault();
    const r = svg.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top, [wx, wy] = toW(sx, sy);
    view.s = Math.min(Math.max(view.s * Math.exp(-e.deltaY * 0.0015), 0.05), 400);
    view.ox = sx - wx * view.s; view.oy = sy + wy * view.s; draw();
  }, { passive: false });
  svg.addEventListener('dblclick', e => {
    const r = svg.getBoundingClientRect(), it = itemAt(e.clientX - r.left, e.clientY - r.top);
    const c = it?.k === 'con' && sk.cons.find(x => x.id === it.id);
    if (c && DIMS.has(c.t)) askValue(c, e.clientX - r.left, e.clientY - r.top, false);
  });

  /* --- rules on the selection --- */
  function applyRule(t) {
    const pts = [...sel].filter(k => k.startsWith('pt:')).map(k => k.slice(3));
    const ents = [...sel].filter(k => k.startsWith('ent:')).map(k => ent(k.slice(4)));
    const lines = ents.filter(e => e.t === 'line'), circs = ents.filter(e => e.t !== 'line');
    const fail = m => toast(m, 'warn');
    switch (t) {
      case 'horiz': case 'vert':
        if (lines.length) lines.forEach(l => addCon({ t, refs: [l.id] }));
        else if (pts.length === 2) addCon({ t, refs: pts });
        else return fail('Select one or more lines, or two points');
        break;
      case 'coin':
        if (pts.length === 2 && !ents.length) addCon({ t: 'coin', refs: pts });
        else if (pts.length === 1 && lines.length === 1 && !circs.length) addCon({ t: 'onLine', refs: [pts[0], lines[0].id] });
        else if (pts.length === 1 && circs.length === 1 && !lines.length) addCon({ t: 'onCirc', refs: [pts[0], circs[0].id] });
        else return fail('Select two points, or a point and a line or circle');
        break;
      case 'par': case 'perp': if (lines.length !== 2) return fail('Select two lines'); addCon({ t, refs: lines.map(l => l.id) }); break;
      case 'equal':
        if (lines.length >= 2 && !circs.length) lines.slice(1).forEach(l => addCon({ t, refs: [lines[0].id, l.id] }));
        else if (circs.length >= 2 && !lines.length) circs.slice(1).forEach(c => addCon({ t, refs: [circs[0].id, c.id] }));
        else return fail('Select two or more lines, or two or more circles/arcs');
        break;
      case 'tan': if (ents.length !== 2 || !circs.length) return fail('Select a line and a circle/arc, or two circles'); addCon({ t, refs: ents.map(x => x.id) }); break;
      case 'mid': if (pts.length !== 1 || lines.length !== 1) return fail('Select a point and a line'); addCon({ t, refs: [pts[0], lines[0].id] }); break;
      case 'angle': if (lines.length !== 2) return fail('Select two lines'); { const [a, b] = toS(ptOf(lines[0].b)); addDimension({ t: 'angle', refs: lines.map(l => l.id) }, a, b); } sel.clear(); return;
      case 'fix': if (!pts.length) return fail('Select points to fix'); pts.filter(p => p !== 'O').forEach(p => { const [x, y] = ptOf(p); addCon({ t, refs: [p], x, y }); }); break;
      case 'cs': if (!ents.length) return fail('Select lines, arcs or circles'); { const on = !ents.every(e => e.cs); ents.forEach(e => { e.cs = on; }); } break;
    }
    sel.clear(); resolve(); commit(); draw();
  }
  function deleteSel() {
    const cons = new Set([...sel].filter(k => k.startsWith('con:')).map(k => k.slice(4)));
    const ents = new Set([...sel].filter(k => k.startsWith('ent:')).map(k => k.slice(4)));
    const pts = new Set([...sel].filter(k => k.startsWith('pt:')).map(k => k.slice(3)).filter(p => p !== 'O'));
    // removing a point removes the pieces that use it
    sk.ents.forEach(e => { if ([e.a, e.b, e.c].some(p => pts.has(p))) ents.add(e.id); });
    sk.ents = sk.ents.filter(e => !ents.has(e.id));
    const usedPts = new Set(sk.ents.flatMap(e => [e.a, e.b, e.c].filter(Boolean)));
    sk.pts = sk.pts.filter(p => usedPts.has(p.id) || (!pts.has(p.id) && sk.cons.some(c => c.refs.includes(p.id) && !cons.has(c.id))));
    const live = new Set([...sk.pts.map(p => p.id), ...sk.ents.map(e => e.id), 'O']);
    sk.cons = sk.cons.filter(c => !cons.has(c.id) && c.refs.every(r => live.has(r)));
    // points nothing uses any more
    const usedNow = new Set([...sk.ents.flatMap(e => [e.a, e.b, e.c].filter(Boolean)), ...sk.cons.flatMap(c => c.refs)]);
    sk.pts = sk.pts.filter(p => usedNow.has(p.id));
    sel.clear(); resolve(); commit(); draw();
  }

  el.querySelectorAll('[data-tool]').forEach(b => b.onclick = () => setTool(b.dataset.tool));
  el.querySelectorAll('[data-rule]').forEach(b => b.onclick = () => applyRule(b.dataset.rule));
  const doUndo = () => { if (undo.length < 2) return; redo.push(undo.pop()); sk = JSON.parse(undo[undo.length - 1]); sel.clear(); resolve(); draw(); };
  const doRedo = () => { if (!redo.length) return; const s = redo.pop(); undo.push(s); sk = JSON.parse(s); sel.clear(); resolve(); draw(); };
  const close = () => { window.removeEventListener('keydown', onKey, true); ro.disconnect(); el.remove(); };
  el.querySelector('[data-act=del]').onclick = deleteSel;
  el.querySelector('[data-act=undo]').onclick = doUndo;
  el.querySelector('[data-act=redo]').onclick = doRedo;
  el.querySelector('[data-act=fit]').onclick = fit;
  el.querySelector('[data-act=cancel]').onclick = () => { close(); onCancel?.(); };
  el.querySelector('[data-act=done]').onclick = () => { resolve(); close(); onDone?.(sk); };
  function onKey(e) {
    if (editing || e.target.closest?.('input, textarea, select')) return;
    const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    e.stopPropagation();
    if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); return; }
    if (mod && k === 'y') { e.preventDefault(); doRedo(); return; }
    if (mod) return;
    if (e.key === 'Escape') { if (chain || dimFirst) { chain = null; dimFirst = null; temp = []; draw(); } else if (tool !== 'select') setTool('select'); else { sel.clear(); draw(); } return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSel(); return; }
    const t = TOOLS.find(x => x[3] === k); if (t) setTool(t[0]);
  }
  window.addEventListener('keydown', onKey, true);
  const ro = new ResizeObserver(() => draw()); ro.observe(svg);
  resolve();
  requestAnimationFrame(() => { fit(); if (!sk.ents.length) setTool('line'); });
  return { close };
}
