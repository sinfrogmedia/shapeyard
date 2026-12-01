// CAD engine worker: rebuilds a solid from a list of features with replicad (OpenCascade compiled to WebAssembly).
// The page works out every formula first and sends plain numbers; this file only builds geometry.
// Messages in:  {id, kind:'build', features} | {id, kind:'export', format:'stl'|'step', features}
// Messages out: {id, ok, mesh:{pos, nrm, idx, lines}, errors:{featureId: text}, volume, bbox} | {id, blob} | {id, fatal}
import opencascade from './vendor/replicad-opencascadejs/replicad_single.js?v=__BUILD__';
import * as R from './vendor/replicad/replicad.js?v=__BUILD__';

const ready = (async () => { R.setOC(await opencascade()); })();

const PLANES = { top: 'XY', front: 'XZ', right: 'YZ' };
const pos = n => Math.max(+n || 0, 0.01);

/** One flat outline, centred on (0,0) of its sketch plane. */
function outline(f) {
  switch (f.profile) {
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

function extrudeFeature(f) {
  const dist = +f.dist || 0;
  if (Math.abs(dist) < 0.001) throw new Error('the distance is 0');
  let solid = null;
  for (const c of copies(f)) {
    let d = outline(f);
    if (c.rot) d = d.rotate(c.rot, [0, 0]);
    d = d.translate(c.x, c.y);
    const start = (+f.offset || 0) - (f.both ? Math.abs(dist) / 2 : 0);
    const sk = d.sketchOnPlane(PLANES[f.plane] || 'XY', start);
    const s = sk.extrude(f.both ? Math.abs(dist) : dist, f.taper ? { extrusionProfile: { profile: 'linear', endFactor: Math.max(0.01, 1 - (+f.taper) / 100) } } : undefined);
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
  const [[, , z0], [, , z1]] = body.boundingBox.bounds;
  const r = pos(f.dia) / 2, through = !(+f.depth > 0), fromTop = f.from !== 'bottom';
  let tool = null;
  for (const c of copies(f)) {
    const len = through ? (z1 - z0) + 2 : +f.depth + 1;
    const base = through ? z0 - 1 : fromTop ? z1 - +f.depth : z0 - 1;
    let t = R.makeCylinder(r, len, [c.x, c.y, base], [0, 0, 1]);
    if (+f.cbDia > f.dia && +f.cbDepth > 0) {
      const cb = fromTop ? R.makeCylinder(+f.cbDia / 2, +f.cbDepth + 1, [c.x, c.y, z1 - +f.cbDepth], [0, 0, 1])
                         : R.makeCylinder(+f.cbDia / 2, +f.cbDepth + 1, [c.x, c.y, z0 - 1], [0, 0, 1]);
      t = t.fuse(cb);
    }
    tool = tool ? tool.fuse(t) : t;
  }
  return body.cut(tool);
}

/** Pick edges or faces by a simple word. */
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

function build(features) {
  let body = null;
  const errors = {};
  for (const f of features) {
    if (f.on === false) continue;
    try {
      let next = body;
      switch (f.kind) {
        case 'extrude': case 'revolve': {
          const s = f.kind === 'extrude' ? extrudeFeature(f) : revolveFeature(f);
          if (!body) { if (f.op === 'cut' || f.op === 'intersect') throw new Error('nothing to cut yet: the first shape must add'); next = s; }
          else next = f.op === 'cut' ? body.cut(s) : f.op === 'intersect' ? body.intersect(s) : body.fuse(s);
          break;
        }
        case 'hole': next = holeFeature(f, body); break;
        case 'fillet': case 'chamfer': {
          if (!body) throw new Error('make a solid first');
          const r = pos(f.r);
          next = f.kind === 'fillet' ? body.fillet(r, edgePick(f.edges, body)) : body.chamfer(r, edgePick(f.edges, body));
          break;
        }
        case 'shell': {
          if (!body) throw new Error('make a solid first');
          const [[, , z0], [, , z1]] = body.boundingBox.bounds;
          const z = f.open === 'bottom' ? z0 : z1;
          next = body.shell(pos(f.t), x => x.inPlane('XY', z));
          break;
        }
        case 'mirror': {
          if (!body) throw new Error('make a solid first');
          const m = body.clone().mirror(PLANES[f.plane] || 'YZ', [0, 0, 0]);
          next = body.fuse(m);
          break;
        }
        default: throw new Error('unknown feature');
      }
      if (!next) throw new Error('it made nothing');
      if (next !== body && R.measureVolume(next) < 1e-6) throw new Error('nothing is left of the solid after this step');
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
  if (occ && (kind === 'fillet' || kind === 'chamfer')) return 'the edges could not be rounded: try a smaller size';
  if (occ || /^\d+$/.test(m) || /BRep|Standard_|OCC|Failed/.test(m)) return 'the CAD engine could not do this step (try a smaller size or radius)';
  return m;
}

function meshOf(body) {
  const m = body.mesh({ tolerance: 0.02, angularTolerance: 0.15 });
  const l = body.meshEdges({ tolerance: 0.02, angularTolerance: 0.15 });
  return { pos: new Float32Array(m.vertices), nrm: new Float32Array(m.normals), idx: new Uint32Array(m.triangles), lines: new Float32Array(l.lines) };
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
      [mesh.pos.buffer, mesh.nrm.buffer, mesh.idx.buffer, mesh.lines.buffer]);
  } catch (e) {
    self.postMessage({ id, fatal: cleanError(e) });
  }
};
