// CAD engine worker: rebuilds a solid from a list of features with replicad (OpenCascade compiled to WebAssembly).
// The page works out every formula first and sends plain numbers; this file only builds geometry.
// Messages in:  {id, kind:'build', features} | {id, kind:'export', format:'stl'|'step', features}
// Messages out: {id, ok, mesh:{pos, nrm, idx, lines, fg, eg}, errors:{featureId: text}, volume, bbox} | {id, blob} | {id, fatal}
// Clicked faces and edges are kept as a point on the model (plus the face's direction). After any change the
// nearest matching face or edge is found again, so a pick keeps following its face when sizes change.
import opencascade from './vendor/replicad-opencascadejs/replicad_single.js?v=__BUILD__';
import * as R from './vendor/replicad/replicad.js?v=__BUILD__';

const ready = (async () => { R.setOC(await opencascade()); })();

const PLANES = { top: 'XY', front: 'XZ', right: 'YZ' };
const pos = n => Math.max(+n || 0, 0.01);

/* --- small vector helpers (plain [x, y, z] arrays) --- */
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const l = Math.hypot(...a) || 1; return mul(a, 1 / l); };
const arr = v => [v.x, v.y, v.z];

/** The flat face a click points at: same direction, nearest to the clicked spot. */
function resolveFace(body, pick) {
  if (!body) throw new Error('make a solid first');
  if (!pick?.p) throw new Error('click a face on the model first (the button under this step)');
  const v = R.makeVertex(pick.p), n0 = unit(pick.n || [0, 0, 1]);
  let best = null, bd = Infinity;
  for (const F of body.faces) {
    if (F.geomType !== 'PLANE') continue;
    if (dot(arr(F.normalAt()), n0) < 0.985) continue;
    const d = R.measureDistanceBetween(F, v);
    if (d < bd) { bd = d; best = F; }
  }
  if (!best) throw new Error('the clicked face is gone: click a flat face again');
  return best;
}

/** A sketch plane on a flat face: origin at the face's middle, X along the world's X (or level, on a wall). */
function facePlane(F) {
  const n = unit(arr(F.normalAt()));
  const o = arr(F.center);
  const x = Math.abs(n[2]) > 0.9 ? [1, 0, 0] : unit(cross([0, 0, 1], n));
  return { o, n, x, y: cross(n, x) };
}

/** Clicked edges: the nearest edge to each clicked spot. */
function resolveEdges(body, picks) {
  if (!picks?.length) throw new Error('click the edges on the model first (the button under this step)');
  const all = body.edges, out = [];
  for (const p of picks) {
    const v = R.makeVertex(p);
    let best = null, bd = Infinity;
    for (const E of all) { const d = R.measureDistanceBetween(E, v); if (d < bd) { bd = d; best = E; } }
    if (best && !out.some(e => e.isSame(best))) out.push(best);
  }
  return out;
}

/** One flat outline, centred on (0,0) of its sketch plane. */
/** A closed loop from a sketch: a circle, or lines and arcs end to end. */
function loopDrawing(l) {
  if (l.circle) { const [cx, cy, r] = l.circle; return R.drawCircle(pos(r)).translate(cx, cy); }
  let pen = R.draw(l.segs[0].a);
  l.segs.forEach((s, i) => {
    if (i === l.segs.length - 1 && s.t === 'l') return; // close() draws the last straight line
    pen = s.t === 'a' ? pen.threePointsArcTo(s.b, s.m) : pen.lineTo(s.b);
  });
  return pen.close();
}

function outline(f) {
  switch (f.profile) {
    case 'sketch': {
      if (!f.regions?.length) throw new Error('the sketch has no closed outline');
      let all = null;
      for (const rg of f.regions) {
        let d = loopDrawing(rg.outer);
        for (const h of rg.holes) d = d.cut(loopDrawing(h));
        all = all ? all.fuse(d) : d;
      }
      return all;
    }
    case 'circle': return R.drawCircle(pos(f.dia) / 2);
    case 'polygon': return R.drawPolysides(pos(f.dia) / 2, Math.max(3, Math.round(f.sides || 6)));
    case 'slot': { const L = pos(f.len), W = pos(f.w); return R.drawRoundedRectangle(Math.max(L, W + 0.02), W, W / 2 - 0.005); }
    case 'points': {
      const p = f.pts || [];
      if (p.length < 3) throw new Error('an outline needs at least 3 points');
      let pen = R.draw(p[0]);
      for (let i = 1; i < p.length; i++) pen = pen.lineTo(p[i]);
      return pen.close();
    }
    default: { // rect
      const W = pos(f.w), D = pos(f.d), r = Math.min(Math.max(+f.r || 0, 0), Math.min(W, D) / 2 - 0.005);
      return r > 0.001 ? R.drawRoundedRectangle(W, D, r) : R.drawRectangle(W, D);
    }
  }
}

/** Every copy position for a feature (grid copies, then copies round the centre). */
function copies(f) {
  const out = [];
  const nx = Math.max(1, Math.round(f.nx || 1)), ny = Math.max(1, Math.round(f.ny || 1)), pn = Math.max(1, Math.round(f.pn || 1));
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const x = (+f.x || 0) + (i - (nx - 1) / 2) * (+f.dx || 0), y = (+f.y || 0) + (j - (ny - 1) / 2) * (+f.dy || 0);
    for (let k = 0; k < pn; k++) {
      const a = k * (360 / pn) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
      out.push({ x: x * c - y * s, y: x * s + y * c, rot: (+f.rot || 0) + k * 360 / pn });
    }
  }
  if (out.length > 400) throw new Error('more than 400 copies');
  return out;
}

function extrudeFeature(f, body) {
  const dist = +f.dist || 0;
  if (Math.abs(dist) < 0.001) throw new Error('the distance is 0');
  const fp = f.plane === 'face' ? facePlane(resolveFace(body, f.face)) : null;
  // on a clicked face a cut goes into the part; anything else grows out of it
  const len = f.both ? Math.abs(dist) : fp && f.op === 'cut' ? -Math.abs(dist) : dist;
  const taper = f.taper ? { extrusionProfile: { profile: 'linear', endFactor: Math.max(0.01, 1 - (+f.taper) / 100) } } : undefined;
  let solid = null;
  for (const c of copies(f)) {
    let d = outline(f);
    if (c.rot) d = d.rotate(c.rot, [0, 0]);
    d = d.translate(c.x, c.y);
    const start = (+f.offset || 0) - (f.both ? Math.abs(dist) / 2 : 0);
    const sk = fp ? d.sketchOnPlane(new R.Plane(add(fp.o, mul(fp.n, start)), fp.x, fp.n)) : d.sketchOnPlane(PLANES[f.plane] || 'XY', start);
    const s = sk.extrude(len, taper);
    solid = solid ? solid.fuse(s) : s;
  }
  return solid;
}

function revolveFeature(f) {
  const p = f.pts || [];
  if (p.length < 3) throw new Error('the side outline needs at least 3 points (distance from axis, height)');
  if (p.some(([r]) => r < 0)) throw new Error('distances from the axis cannot be negative');
  let pen = R.draw(p[0]);
  for (let i = 1; i < p.length; i++) pen = pen.lineTo(p[i]);
  const angle = Math.min(Math.max(+f.angle || 360, 1), 360);
  let s = pen.close().sketchOnPlane('XZ').revolve([0, 0, 1], { angle });
  if (f.x || f.y) s = s.translate([+f.x || 0, +f.y || 0, 0]);
  return s;
}

function holeFeature(f, body) {
  if (!body) throw new Error('make a solid first');
  const [lo, hi] = body.boundingBox.bounds;
  const r = pos(f.dia) / 2, through = !(+f.depth > 0), cb = +f.cbDia > f.dia && +f.cbDepth > 0;
  // drill along -n from a start point on the surface: the top, the bottom or a clicked face
  let fp;
  if (f.from === 'face') fp = facePlane(resolveFace(body, f.face));
  else if (f.from === 'bottom') fp = { o: [0, 0, lo[2]], n: [0, 0, -1], x: [1, 0, 0], y: [0, -1, 0] };
  else fp = { o: [0, 0, hi[2]], n: [0, 0, 1], x: [1, 0, 0], y: [0, 1, 0] };
  const span = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) * 2 + 2;
  const down = mul(fp.n, -1);
  let tool = null;
  for (const c of copies(f)) {
    const top = add(add(fp.o, mul(fp.x, c.x)), mul(fp.y, c.y));
    const start = add(top, mul(fp.n, 1));                       // start 1 mm above the surface
    let t = R.makeCylinder(r, through ? span : +f.depth + 1, start, down);
    if (cb) t = t.fuse(R.makeCylinder(+f.cbDia / 2, +f.cbDepth + 1, start, down));
    tool = tool ? tool.fuse(t) : t;
  }
  return body.cut(tool);
}

/** Pick edges by a simple word. */
function edgePick(which, body) {
  const [[, , z0], [, , z1]] = body.boundingBox.bounds;
  switch (which) {
    case 'top': return e => e.inPlane('XY', z1);
    case 'bottom': return e => e.inPlane('XY', z0);
    case 'vertical': return e => e.inDirection('Z');
    case 'topbottom': return e => e.either([x => x.inPlane('XY', z1), x => x.inPlane('XY', z0)]);
    default: return undefined; // all
  }
}

function roundEdges(f, body) {
  if (!body) throw new Error('make a solid first');
  const r = pos(f.r), op = (rad, filter) => f.kind === 'fillet' ? body.fillet(rad, filter) : body.chamfer(rad, filter);
  if (f.edges === 'picked') {
    const chosen = resolveEdges(body, f.picks);
    return op(e => (chosen.some(c => c.isSame(e)) ? r : null));
  }
  return op(r, edgePick(f.edges, body));
}

function shellFeature(f, body) {
  if (!body) throw new Error('make a solid first');
  if (f.open === 'picked') {
    if (!f.faces?.length) throw new Error('click the open face(s) on the model first (the button under this step)');
    const planes = f.faces.map(pk => { const p = facePlane(resolveFace(body, pk)); return new R.Plane(p.o, p.x, p.n); });
    return body.shell(pos(f.t), x => x.either(planes.map(pl => y => y.inPlane(pl))));
  }
  const [[, , z0], [, , z1]] = body.boundingBox.bounds;
  return body.shell(pos(f.t), x => x.inPlane('XY', f.open === 'bottom' ? z0 : z1));
}

function build(features) {
  let body = null;
  const errors = {};
  for (const f of features) {
    if (f.on === false) continue;
    try {
      let next = body;
      switch (f.kind) {
        case 'extrude': case 'revolve': {
          const s = f.kind === 'extrude' ? extrudeFeature(f, body) : revolveFeature(f);
          if (!body) { if (f.op === 'cut' || f.op === 'intersect') throw new Error('nothing to cut yet: the first shape must add'); next = s; }
          else next = f.op === 'cut' ? body.cut(s) : f.op === 'intersect' ? body.intersect(s) : body.fuse(s);
          break;
        }
        case 'hole': next = holeFeature(f, body); break;
        case 'fillet': case 'chamfer': next = roundEdges(f, body); break;
        case 'shell': next = shellFeature(f, body); break;
        case 'mirror': {
          if (!body) throw new Error('make a solid first');
          const m = body.clone().mirror(PLANES[f.plane] || 'YZ', [0, 0, 0]);
          next = body.fuse(m);
          break;
        }
        default: throw new Error('unknown feature');
      }
      if (!next) throw new Error('it made nothing');
      if (next !== body) {
        const v = R.measureVolume(next);
        if (v < 1e-6) throw new Error('nothing is left of the solid after this step');
        // the engine sometimes hands the part back untouched instead of failing: say so
        if (body && Math.abs(v - R.measureVolume(body)) < 1e-6) {
          if (f.kind === 'shell') throw new Error('the walls could not be made. Hollow before rounding the open edge, or use a thinner wall');
          if (f.kind === 'fillet' || f.kind === 'chamfer') throw new Error('no edges were changed: check which edges are chosen');
          if (f.kind === 'hole' || f.op === 'cut') throw new Error('this cut misses the part: check its position');
        }
      }
      body = next;
    } catch (e) {
      errors[f.id] = cleanError(e, f.kind);
    }
  }
  return { body, errors };
}

function cleanError(e, kind) {
  const m = String(e?.message ?? e);
  const occ = (typeof WebAssembly !== 'undefined' && WebAssembly.Exception && e instanceof WebAssembly.Exception) || m.startsWith('[object');
  if (occ && kind === 'shell') return 'the walls could not be made. If edges were rounded before this step, round them after it instead (or use a radius bigger than the wall)';
  if (occ && (kind === 'fillet' || kind === 'chamfer')) return 'the edges could not be rounded: try a smaller size, or click only sharp edges';
  if (occ || /^\d+$/.test(m) || /BRep|Standard_|OCC|Failed/.test(m)) return 'the CAD engine could not do this step (try a smaller size or radius)';
  return m;
}

function meshOf(body) {
  const m = body.mesh({ tolerance: 0.02, angularTolerance: 0.15 });
  const l = body.meshEdges({ tolerance: 0.02, angularTolerance: 0.15 });
  return {
    pos: new Float32Array(m.vertices), nrm: new Float32Array(m.normals), idx: new Uint32Array(m.triangles), lines: new Float32Array(l.lines),
    fg: new Int32Array(m.faceGroups.flatMap(g => [g.start, g.count])), eg: new Int32Array(l.edgeGroups.flatMap(g => [g.start, g.count])),
  };
}

self.onmessage = async ({ data }) => {
  const { id, kind, features } = data;
  try {
    await ready;
  } catch (e) {
    self.postMessage({ id, fatal: 'The CAD engine failed to start: ' + (e?.message || e) });
    return;
  }
  try {
    const { body, errors } = build(features || []);
    if (kind === 'export') {
      if (!body) throw new Error('there is no solid to export');
      const blob = data.format === 'step' ? body.blobSTEP() : body.blobSTL({ binary: true, tolerance: 0.01, angularTolerance: 0.1 });
      self.postMessage({ id, blob });
      return;
    }
    if (!body) { self.postMessage({ id, ok: true, mesh: null, errors, volume: 0, bbox: null }); return; }
    const mesh = meshOf(body);
    self.postMessage({ id, ok: true, mesh, errors, volume: R.measureVolume(body), bbox: body.boundingBox.bounds },
      [mesh.pos.buffer, mesh.nrm.buffer, mesh.idx.buffer, mesh.lines.buffer, mesh.fg.buffer, mesh.eg.buffer]);
  } catch (e) {
    self.postMessage({ id, fatal: cleanError(e) });
  }
};
