// CAD mode: a feature-based modeler (sketch outlines, extrude, revolve, holes, fillets, shell, mirror) driven by
// named sizes and formulas. The geometry engine is replicad (OpenCascade) running in cadworker.js.
// The design keeps the CAD document as plain JSON: { params:[{name,expr}], features:[{id,kind,name,on,f:{}}] }.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import * as PM from './param.js?v=__BUILD__';
import * as SK from './sketch.js?v=__BUILD__';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = v => String(+(+v).toFixed(2));
const fid = () => 'f' + Math.random().toString(36).slice(2, 9);
const clone = o => JSON.parse(JSON.stringify(o));

/* ---------------- feature kinds ---------------- */
// [key, label, default, type, show?]  type: 'num' (formula), 'sel:<a|b|..>', 'pts', 'bool'
const isRect = f => (f.profile || 'rect') === 'rect';
const COPY = [
  ['nx', 'Copies along X', '1', 'num'], ['dx', 'X spacing', '20', 'num', f => +f.nx > 1 || String(f.nx).trim() !== '1'],
  ['ny', 'Copies along Y', '1', 'num'], ['dy', 'Y spacing', '20', 'num', f => +f.ny > 1 || String(f.ny).trim() !== '1'],
  ['pn', 'Copies round the centre', '1', 'num'],
];
const EDGESEL = 'sel:picked=Edges I click|vertical=All upright edges|top=All top edges|bottom=All bottom edges|topbottom=Top and bottom|all=Every edge';
const PICK_TYPES = new Set(['face', 'edges', 'faces']);
const OPSEL =['op', 'Does', 'join', 'sel:join=Add|cut=Cut away|intersect=Keep overlap'];
export const KINDS = {
  extrude: {
    label: 'Extrude', hint: 'Draw an outline on a plane and pull it out',
    fields: [
      OPSEL,
      ['plane', 'Sketch on', 'top', 'sel:top=Top (pulls up)|front=Front (pulls toward you)|right=Right side (pulls right)|face=A face I click (pulls out of it, cuts into it)'],
      ['face', 'Face', null, 'face', f => f.plane === 'face'],
      ['profile', 'Outline', 'rect', 'sel:sketch=My sketch (draw it)|rect=Rectangle|circle=Circle|polygon=Polygon|slot=Slot|points=Points (typed in)'],
      ['sketch', 'Sketch', null, 'sketch', f => f.profile === 'sketch'],
      ['w', 'Width', '40', 'num', f => isRect(f) || f.profile === 'slot'], ['d', 'Depth', '30', 'num', isRect],
      ['r', 'Corner radius', '0', 'num', isRect],
      ['dia', 'Diameter', '20', 'num', f => f.profile === 'circle' || f.profile === 'polygon'],
      ['sides', 'Sides', '6', 'num', f => f.profile === 'polygon'],
      ['len', 'Length', '30', 'num', f => f.profile === 'slot'],
      ['pts', 'Points (x, y; x, y; …)', '0,0; 30,0; 0,20', 'pts', f => f.profile === 'points'],
      ['dist', 'Distance', '10', 'num'], ['both', 'Both ways (centred on the plane)', false, 'bool'],
      ['offset', 'Plane offset', '0', 'num'], ['taper', 'Taper % (0 = straight)', '0', 'num'],
      ['x', 'Centre X on plane', '0', 'num'], ['y', 'Centre Y on plane', '0', 'num'], ['rot', 'Turn°', '0', 'num'],
      ...COPY,
    ],
  },
  revolve: {
    label: 'Revolve', hint: 'Spin a side outline round the Z axis (vases, knobs, pins)',
    fields: [OPSEL, ['pts', 'Side outline (distance from axis, height; …)', '0,0; 15,0; 15,5; 8,12; 8,30; 0,30', 'pts'],
      ['angle', 'Angle°', '360', 'num'], ['x', 'Axis X', '0', 'num'], ['y', 'Axis Y', '0', 'num']],
  },
  hole: {
    label: 'Hole', hint: 'Drill into the top, the bottom or a face you click, with an optional counterbore',
    fields: [['dia', 'Diameter', '3.2', 'num'], ['depth', 'Depth (0 = all the way through)', '0', 'num'],
      ['from', 'From', 'top', 'sel:top=Top|bottom=Bottom|face=A face I click'], ['face', 'Face', null, 'face', f => f.from === 'face'],
      ['x', 'X (from the face middle)', '0', 'num'], ['y', 'Y (from the face middle)', '0', 'num'],
      ['cbDia', 'Counterbore diameter (0 = none)', '0', 'num'], ['cbDepth', 'Counterbore depth', '3', 'num', f => String(f.cbDia).trim() !== '0'],
      ...COPY],
  },
  fillet: { label: 'Round edges', hint: 'Round off edges', fields: [['r', 'Radius', '2', 'num'], ['edges', 'Which edges', 'picked', EDGESEL], ['picks', 'Edges', null, 'edges', f => f.edges === 'picked']] },
  chamfer: { label: 'Chamfer', hint: 'Cut a 45° bevel on edges', fields: [['r', 'Size', '1', 'num'], ['edges', 'Which edges', 'picked', EDGESEL], ['picks', 'Edges', null, 'edges', f => f.edges === 'picked']] },
  shell: { label: 'Shell', hint: 'Hollow it out, leaving walls, open on one face', fields: [['t', 'Wall thickness', '2', 'num'], ['open', 'Open face', 'top', 'sel:top=Top|bottom=Bottom|picked=Faces I click'], ['faces', 'Open faces', null, 'faces', f => f.open === 'picked']] },
  mirror: { label: 'Mirror', hint: 'Add a mirrored copy of everything so far', fields: [['plane', 'Across', 'right', 'sel:right=Left ↔ right (X = 0)|front=Front ↔ back (Y = 0)|top=Up ↔ down (Z = 0)']] },
};

export function newFeature(kind, extra = {}) {
  const f = {};
  for (const [k, , def] of KINDS[kind].fields) f[k] = def;
  return { id: fid(), kind, name: KINDS[kind].label, on: true, f: { ...f, ...extra } };
}

export const TEMPLATES = {
  blank: { label: 'Empty', make: () => ({ params: [], features: [] }) },
  box: {
    label: 'Box with rounded corners', make: () => ({
      params: [{ name: 'L', expr: '80' }, { name: 'W', expr: '60' }, { name: 'H', expr: '35' }, { name: 'wall', expr: '2' }, { name: 'corner', expr: '6' }],
      features: [
        { ...newFeature('extrude', { w: 'L', d: 'W', r: 'corner', dist: 'H' }), name: 'Body' },
        { ...newFeature('shell', { t: 'wall', open: 'top' }), name: 'Hollow' },
        { ...newFeature('fillet', { r: '1.5', edges: 'bottom' }), name: 'Soft bottom' },
      ],
    }),
  },
  plate: {
    label: 'Mounting plate', make: () => ({
      params: [{ name: 'L', expr: '90' }, { name: 'W', expr: '50' }, { name: 'T', expr: '4' }, { name: 'screw', expr: '3.4' }, { name: 'inset', expr: '7' }],
      features: [
        { ...newFeature('extrude', { w: 'L', d: 'W', r: '4', dist: 'T' }), name: 'Plate' },
        { ...newFeature('hole', { dia: 'screw', nx: '2', dx: 'L - 2*inset', ny: '2', dy: 'W - 2*inset', cbDia: 'screw*1.9', cbDepth: 'T/2' }), name: 'Screw holes' },
        { ...newFeature('chamfer', { r: '0.6', edges: 'top' }), name: 'Edge break' },
      ],
    }),
  },
  knob: {
    label: 'Knob', make: () => ({
      params: [{ name: 'D', expr: '30' }, { name: 'H', expr: '18' }, { name: 'shaft', expr: '6.2' }],
      features: [
        { ...newFeature('revolve', { pts: '0,0; D/2,0; D/2,H*0.7; D/2-3,H; 0,H' }), name: 'Body' },
        { ...newFeature('extrude', { op: 'cut', profile: 'circle', dia: '4', dist: 'H', x: 'D/2+0.8', pn: '12' }), name: 'Grip' },
        { ...newFeature('hole', { dia: 'shaft', depth: 'H*0.7', from: 'bottom' }), name: 'Shaft' },
      ],
    }),
  },
};

/* ---------------- formulas → numbers ---------------- */
function evaluate(doc) {
  const { values, errors: paramErrors } = PM.solveParams(doc.params);
  const errs = {}, out = [];
  for (const ft of doc.features) {
    const n = { id: ft.id, kind: ft.kind, on: ft.on !== false };
    try {
      for (const [k, label, def, type, show] of KINDS[ft.kind].fields) {
        const raw = ft.f[k] ?? def;
        if (type === 'num') {
          if (show && !show(ft.f)) { n[k] = 0; continue; }
          try { n[k] = PM.evalExpr(String(raw).trim() === '' ? '0' : raw, values); } catch (e) { throw new Error(`${label}: ${e.message}`); }
        } else if (type === 'pts') {
          if (show && !show(ft.f)) { n[k] = []; continue; }
          n[k] = PM.splitPoints(raw).map((xy, i) => {
            if (xy.length !== 2) throw new Error(`point ${i + 1} needs two numbers`);
            try { return xy.map(v => PM.evalExpr(v, values)); } catch (e) { throw new Error(`point ${i + 1}: ${e.message}`); }
          });
        } else if (type === 'sketch') {
          n[k] = null;
          if (!show || show(ft.f)) n.regions = SK.evaluateSketch(raw, values).regions;
        } else if (PICK_TYPES.has(type)) n[k] = show && !show(ft.f) ? null : raw;
        else n[k] = raw;
      }
      out.push(n);
    } catch (e) { errs[ft.id] = e.message; out.push({ ...n, on: false }); }
  }
  return { values, paramErrors, featErrors: errs, features: out };
}

/* ---------------- the CAD workspace ---------------- */
let H = null;          // hooks from main.js
let doc = TEMPLATES.box.make();
let sel = null;        // selected feature id
let worker = null, reqId = 0, latest = 0, pending = new Map();
let lastResult = null, evalCache = null, curMesh = null;
let pick = null;       // clicking on the model: { ft: feature id, key: field, type: 'face'|'faces'|'edges' }
let hlObj = null, markObj = null;
const undoStack = [], redoStack = [];
let root, view, renderer, scene, camera, orbit, meshObj, edgeObj, needs = true, started = false, firstFit = true;

function call(kind, extra = {}) {
  if (!worker) {
    worker = new Worker(new URL('./cadworker.js?v=__BUILD__', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => { const p = pending.get(data.id); if (p) { pending.delete(data.id); p(data); } };
    worker.onerror = e => { setStatus('The CAD engine could not load: ' + (e.message || 'unknown error'), true); };
  }
  const id = ++reqId;
  return new Promise(res => { pending.set(id, res); worker.postMessage({ id, kind, ...extra }); });
}

let buildTimer = 0;
function rebuild(now = false) {
  clearTimeout(buildTimer);
  const go = async () => {
    evalCache = evaluate(doc);
    renderLists();
    setStatus('Building…');
    const id = latest = reqId + 1;
    // while clicking on the model for a step, show the part as it was just before that step
    const upto = pick ? evalCache.features.findIndex(f => f.id === pick.ft) : -1;
    const r = await call('build', { features: upto >= 0 ? evalCache.features.slice(0, upto) : evalCache.features });
    if (id !== latest) return; // a newer build is on its way
    if (r.fatal) { setStatus(r.fatal, true); return; }
    curMesh = r.mesh;
    showMesh(r.mesh);
    if (pick) { pickStatus(); return; }
    lastResult = r;
    renderLists();
    const n = Object.keys(r.errors).length + Object.keys(evalCache.featErrors).length;
    if (!r.mesh) setStatus(doc.features.length ? 'Nothing built yet: the first step must add a shape' : 'Empty: add an Extrude or Revolve step to start', !!doc.features.length);
    else {
      const [a, b] = r.bbox;
      setStatus(`${fmt(b[0] - a[0])} × ${fmt(b[1] - a[1])} × ${fmt(b[2] - a[2])} mm · ${fmt(r.volume / 1000)} cm³` + (n ? ` · ${n} step${n > 1 ? 's' : ''} with a problem` : ''), n > 0);
    }
  };
  if (now) go(); else buildTimer = setTimeout(go, 300);
}

/** Record an edit: undo point, save, rebuild. */
function changed({ lists = true, now = false } = {}) {
  const s = JSON.stringify(doc);
  if (undoStack[undoStack.length - 1] !== s) { undoStack.push(s); if (undoStack.length > 200) undoStack.shift(); redoStack.length = 0; }
  H?.onChange?.();
  if (lists) renderLists();
  rebuild(now);
}
export function undo() { if (undoStack.length < 2) return; redoStack.push(undoStack.pop()); doc = JSON.parse(undoStack[undoStack.length - 1]); afterJump(); }
export function redo() { if (!redoStack.length) return; const s = redoStack.pop(); undoStack.push(s); doc = JSON.parse(s); afterJump(); }
function afterJump() { endPick(false); if (!doc.features.some(f => f.id === sel)) sel = doc.features.at(-1)?.id || null; H?.onChange?.(); renderAll(); rebuild(true); }

function setStatus(t, bad = false) { const s = $('#cadStatus'); if (s) { s.textContent = t; s.classList.toggle('bad', bad); } }

/* --- panels --- */
function renderAll() { if (pick && pick.ft !== sel) endPick(false); renderLists(); renderEditor(); }
function renderLists() {
  if (!root) return;
  const ev = evalCache || { values: {}, paramErrors: {}, featErrors: {} };
  $('#cadParams').innerHTML = doc.params.map((p, i) => {
    const err = ev.paramErrors[p.name], v = ev.values[p.name];
    const shown = err ? '!' : (v === undefined || String(p.expr).trim() === fmt(v) ? '' : '= ' + fmt(v));
    return `<div class="cprow ${err ? 'bad' : ''}" title="${esc(err || '')}"><input class="cpn" data-pn="${i}" value="${esc(p.name)}" spellcheck="false" title="Name">
      <input class="cpe" data-pe="${i}" value="${esc(p.expr)}" spellcheck="false" title="Number or formula"><em>${esc(shown)}</em>
      <button type="button" class="hib" data-pdel="${i}" title="Remove size">✕</button></div>`;
  }).join('') || '<p class="muted small">No sizes yet. Sizes let you change the part later by typing one number.</p>';
  const errs = { ...(lastResult?.errors || {}), ...ev.featErrors };
  $('#cadTimeline').innerHTML = doc.features.map((ft, i) => `<div class="ctl ${ft.id === sel ? 'on' : ''} ${errs[ft.id] ? 'bad' : ''} ${ft.on === false ? 'off' : ''} ${ft.f.op || ''}" data-fsel="${ft.id}" title="${esc(errs[ft.id] || KINDS[ft.kind].hint)}">
      <input type="checkbox" data-fon="${ft.id}" ${ft.on !== false ? 'checked' : ''} title="Use this step">
      <span class="n">${i + 1}</span><span class="nm">${esc(ft.name)}</span><span class="k">${KINDS[ft.kind].label}${ft.f.op === 'cut' ? ' · cut' : ''}</span>
      ${errs[ft.id] ? '<b class="warn">!</b>' : ''}</div>`).join('') || '<p class="muted small">No steps yet.</p>';
  bindLists();
  // keep the editor's problem line current without rebuilding its inputs
  const pe = $('#cadFeatErr'); if (pe) { const m = pick ? '' : errs[sel]; // while clicking, the old problem may not apply any more
pe.hidden = !m; pe.textContent = m || ''; }
}

function bindLists() {
  const stopKeys = i => i.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') i.blur(); });
  $$('#cadParams input').forEach(stopKeys);
  $$('[data-pe]').forEach(i => i.addEventListener('change', () => { doc.params[+i.dataset.pe].expr = i.value.trim(); changed(); }));
  $$('[data-pn]').forEach(i => i.addEventListener('change', () => {
    const p = doc.params[+i.dataset.pn], old = p.name, nu = i.value.trim();
    p.name = nu;
    if (old && /^[A-Za-z_]\w*$/.test(nu) && /^[A-Za-z_]\w*$/.test(old)) { // rename it in every formula that used it
      const re = new RegExp(`\\b${old}\\b(?!\\s*\\()`, 'g');
      doc.params.forEach(q => { q.expr = String(q.expr).replace(re, nu); });
      doc.features.forEach(ft => { for (const k in ft.f) if (typeof ft.f[k] === 'string') ft.f[k] = ft.f[k].replace(re, nu); });
      renderEditor();
    }
    changed();
  }));
  $$('[data-pdel]').forEach(b => b.addEventListener('click', () => { doc.params.splice(+b.dataset.pdel, 1); changed(); }));
  $$('[data-fsel]').forEach(r => r.addEventListener('click', e => { if (e.target.matches('input')) return; sel = r.dataset.fsel; renderAll(); }));
  $$('[data-fon]').forEach(c => c.addEventListener('change', () => { const ft = doc.features.find(x => x.id === c.dataset.fon); ft.on = c.checked; changed(); }));
}

function renderEditor() {
  const box = $('#cadEditor'); if (!box) return;
  const ft = doc.features.find(x => x.id === sel);
  if (!ft) { box.innerHTML = `<p class="muted small">Pick a step in the list to change it, or add one with the buttons on the left.</p>`; return; }
  const i = doc.features.indexOf(ft);
  const fields = KINDS[ft.kind].fields.filter(([, , , , show]) => !show || show(ft.f)).map(([k, label, def, type]) => {
    const v = ft.f[k] ?? def;
    if (type === 'bool') return `<label class="cf chk"><input type="checkbox" data-fk="${k}" ${v ? 'checked' : ''}><span>${label}</span></label>`;
    if (type.startsWith('sel:')) {
      const opts = type.slice(4).split('|').map(o => { const [val, l] = o.split('='); return `<option value="${val}" ${val === v ? 'selected' : ''}>${esc(l)}</option>`; }).join('');
      return `<label class="cf"><span>${label}</span><select data-fk="${k}">${opts}</select></label>`;
    }
    if (type === 'pts') return `<label class="cf wide"><span>${label}</span><textarea data-fk="${k}" rows="3" spellcheck="false">${esc(v)}</textarea></label>`;
    if (type === 'sketch') {
      return `<div class="cf wide cpick ${v?.ents?.length ? 'set' : ''}"><span>${label}</span><div class="cpickrow">
        <b>${esc(SK.describe(v, evalCache?.values || {}))}</b>
        <button type="button" class="btn small accent" data-sketch="${k}">${v?.ents?.length ? 'Edit sketch' : 'Draw sketch'}</button></div></div>`;
    }
    if (PICK_TYPES.has(type)) {
      const n = type === 'face' ? (v?.p ? 1 : 0) : (v?.length || 0);
      const what = type === 'edges' ? 'edge' : 'face';
      const active = pick && pick.ft === ft.id && pick.key === k;
      return `<div class="cf wide cpick ${n ? 'set' : ''}"><span>${label}</span><div class="cpickrow">
        <b>${n ? (type === 'face' ? '1 face clicked' : `${n} ${what}${n > 1 ? 's' : ''} clicked`) : `No ${what} clicked yet`}</b>
        <button type="button" class="btn small ${active ? '' : 'accent'}" data-pick="${k}" data-ptype="${type}">${active ? 'Done' : type === 'face' ? (n ? 'Click another face' : 'Click a face') : `Click ${what}s`}</button>
        ${n && type !== 'face' ? `<button type="button" class="btn small" data-pclear="${k}">Clear</button>` : ''}</div></div>`;
    }
    return `<label class="cf"><span>${label}</span><input data-fk="${k}" value="${esc(v)}" spellcheck="false"></label>`;
  }).join('');
  box.innerHTML = `<div class="cehead"><input class="cename" data-fname value="${esc(ft.name)}" spellcheck="false" title="Step name">
      <span class="sbtns"><button type="button" class="hib" data-fup title="Move earlier">↑</button><button type="button" class="hib" data-fdown title="Move later">↓</button>
      <button type="button" class="hib" data-fdup title="Duplicate step">⧉</button><button type="button" class="hib" data-fdel title="Delete step">✕</button></span></div>
    <p class="muted small">${esc(KINDS[ft.kind].hint)}. Any box takes a number or a formula using your sizes.</p>
    <p class="perr small" id="cadFeatErr" hidden></p>
    <div class="cfields">${fields}</div>`;
  $$('input, textarea, select', box).forEach(x => x.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter' && x.tagName === 'INPUT') x.blur(); }));
  $('[data-fname]', box).addEventListener('change', e => { ft.name = e.target.value.trim() || KINDS[ft.kind].label; changed(); });
  $$('[data-fk]', box).forEach(x => {
    const k = x.dataset.fk;
    if (x.type === 'checkbox') x.addEventListener('change', () => { ft.f[k] = x.checked; changed(); });
    else if (x.tagName === 'SELECT') x.addEventListener('change', () => { // some choices show other boxes
      ft.f[k] = x.value; changed(); renderEditor();
      // a choice that needs clicks on the model: start clicking straight away
      const need = KINDS[ft.kind].fields.find(([pk, , , type, show]) => PICK_TYPES.has(type) && (!show || show(ft.f)) && !(type === 'face' ? ft.f[pk]?.p : ft.f[pk]?.length));
      if (need) startPick(ft.id, need[0], need[3]);
      else if (k === 'profile' && x.value === 'sketch' && !ft.f.sketch?.ents?.length) openSketch(ft, 'sketch');
    });
    else {
      x.addEventListener('input', () => { ft.f[k] = x.value; rebuild(); });
      x.addEventListener('change', () => { ft.f[k] = x.value; changed(); if (k === 'nx' || k === 'ny' || k === 'cbDia') renderEditor(); });
    }
  });
  $$('[data-pick]', box).forEach(b => b.addEventListener('click', () => {
    if (pick && pick.ft === ft.id && pick.key === b.dataset.pick) endPick(); else startPick(ft.id, b.dataset.pick, b.dataset.ptype);
  }));
  $$('[data-pclear]', box).forEach(b => b.addEventListener('click', () => { ft.f[b.dataset.pclear] = []; changed(); renderEditor(); }));
  $$('[data-sketch]', box).forEach(b => b.addEventListener('click', () => openSketch(ft, b.dataset.sketch)));
  const move = d => { const j = i + d; if (j < 0 || j >= doc.features.length) return; [doc.features[i], doc.features[j]] = [doc.features[j], doc.features[i]]; changed(); renderEditor(); };
  $('[data-fup]', box).onclick = () => move(-1);
  $('[data-fdown]', box).onclick = () => move(1);
  $('[data-fdup]', box).onclick = () => { const c = clone(ft); c.id = fid(); c.name += ' copy'; doc.features.splice(i + 1, 0, c); sel = c.id; changed(); renderEditor(); };
  $('[data-fdel]', box).onclick = () => { doc.features.splice(i, 1); sel = doc.features[Math.min(i, doc.features.length - 1)]?.id || null; changed(); renderEditor(); };
  renderLists();
}

/* --- 3D view --- */
function initView() {
  view = $('#cadView');
  const canvas = $('#cadCanvas');
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x24282f);
  camera = new THREE.PerspectiveCamera(35, 1, 0.5, 8000);
  camera.up.set(0, 0, 1);
  camera.position.set(140, -190, 150);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x404858, 1.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.9); sun.position.set(120, -160, 260); scene.add(sun);
  const back = new THREE.DirectionalLight(0xc8d8ff, 0.6); back.position.set(-160, 140, 80); scene.add(back);
  const grid = new THREE.GridHelper(400, 40, 0x5a6475, 0x363c47); grid.rotation.x = Math.PI / 2; scene.add(grid);
  const axes = new THREE.AxesHelper(30); axes.position.z = 0.01; scene.add(axes);
  orbit = new OrbitControls(camera, canvas);
  orbit.enableDamping = true; orbit.dampingFactor = 0.12;
  orbit.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN };
  orbit.addEventListener('change', () => { needs = true; });
  // clicking faces / edges: a click is a press and release without dragging (dragging still turns the view)
  let down = null;
  canvas.addEventListener('pointermove', onPickMove);
  canvas.addEventListener('pointerdown', e => { down = e.button === 0 ? [e.clientX, e.clientY] : null; });
  canvas.addEventListener('pointerup', e => { if (pick && down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 5) onPickClick(e); down = null; });
  window.addEventListener('keydown', e => { if (pick && e.key === 'Escape' && isOpen()) { e.preventDefault(); endPick(); } });
  new ResizeObserver(() => { needs = true; }).observe(view);
  const loop = () => {
    requestAnimationFrame(loop);
    if (!root || root.hidden) return;
    const moved = orbit.update();
    const w = view.clientWidth, h = view.clientHeight;
    if (renderer.domElement.width !== Math.floor(w * renderer.getPixelRatio()) || renderer.domElement.height !== Math.floor(h * renderer.getPixelRatio())) {
      renderer.setSize(w, h, false); camera.aspect = w / Math.max(h, 1); camera.updateProjectionMatrix(); needs = true;
    }
    if (!needs && !moved) return;
    needs = false;
    renderer.render(scene, camera);
  };
  loop();
}

function showMesh(m) {
  clearObj(hlObj); hlObj = null;
  if (meshObj) { scene.remove(meshObj); meshObj.geometry.dispose(); meshObj = null; }
  if (edgeObj) { scene.remove(edgeObj); edgeObj.geometry.dispose(); edgeObj = null; }
  needs = true;
  if (!m) return;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(m.pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(m.nrm, 3));
  g.setIndex(new THREE.BufferAttribute(m.idx, 1));
  meshObj = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x9fb4cc, roughness: 0.55, metalness: 0.08, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
  scene.add(meshObj);
  const e = new THREE.BufferGeometry();
  e.setAttribute('position', new THREE.BufferAttribute(m.lines, 3));
  edgeObj = new THREE.LineSegments(e, new THREE.LineBasicMaterial({ color: 0x1a1f27 }));
  scene.add(edgeObj);
  if (firstFit) { firstFit = false; fit(); }
  showPicked();
}

/* --- clicking faces and edges --- */
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
const HL = 0xf4645a, MARK = 0xffc94a;
const groupOf = (g, i) => { for (let k = 0; k < g.length; k += 2) if (i >= g[k] && i < g[k] + g[k + 1]) return k / 2; return -1; };
const r4 = a => a.map(v => Math.round(v * 1e4) / 1e4);
function triNormal(m, t) { // t = position in the index list of a triangle's first corner
  const P = i => new THREE.Vector3().fromArray(m.pos, m.idx[i] * 3);
  const a = P(t), b = P(t + 1), c = P(t + 2);
  return b.sub(a).cross(c.sub(a)).normalize();
}
function faceIsFlat(m, gi) {
  const s = m.fg[gi * 2], n = m.fg[gi * 2 + 1], ref = triNormal(m, s);
  for (let t = s + 3; t < s + n; t += Math.max(3, Math.floor(n / 60) * 3)) if (triNormal(m, t).dot(ref) < 0.999) return false;
  return true;
}
function edgeMid(m, gi) {
  const s = m.eg[gi * 2], n = m.eg[gi * 2 + 1], k = s + Math.floor(n / 4) * 2; // middle segment of the edge
  return [0, 1, 2].map(j => (m.lines[k * 3 + j] + m.lines[(k + 1) * 3 + j]) / 2);
}
/** The face group nearest to a stored face pick (same direction), or the edge group nearest to a point. */
function nearestFace(m, pk) {
  const p = new THREE.Vector3(...pk.p), n = new THREE.Vector3(...(pk.n || [0, 0, 1])), tri = new THREE.Triangle(), q = new THREE.Vector3();
  let best = -1, bd = Infinity;
  for (let gi = 0; gi < m.fg.length / 2; gi++) {
    const s = m.fg[gi * 2], c = m.fg[gi * 2 + 1];
    if (triNormal(m, s).dot(n) < 0.985) continue;
    for (let t = s; t < s + c; t += 3) {
      tri.set(...[0, 1, 2].map(j => new THREE.Vector3().fromArray(m.pos, m.idx[t + j] * 3)));
      const d = tri.closestPointToPoint(p, q).distanceTo(p); if (d < bd) { bd = d; best = gi; }
    }
  }
  return best;
}
function nearestEdge(m, pt) {
  const p = new THREE.Vector3(...pt), seg = new THREE.Line3(), q = new THREE.Vector3();
  let best = -1, bd = Infinity;
  for (let gi = 0; gi < m.eg.length / 2; gi++) {
    const s = m.eg[gi * 2], c = m.eg[gi * 2 + 1];
    for (let k = s; k < s + c; k += 2) {
      seg.start.fromArray(m.lines, k * 3); seg.end.fromArray(m.lines, (k + 1) * 3);
      const d = seg.closestPointToPoint(p, true, q).distanceTo(p); if (d < bd) { bd = d; best = gi; }
    }
  }
  return best;
}
function groupObject(m, list, color, opacity) { // list: [{kind:'face'|'edge', gi}]
  const grp = new THREE.Group();
  for (const it of list) {
    if (it.gi < 0) continue;
    if (it.kind === 'face') {
      const s = m.fg[it.gi * 2], c = m.fg[it.gi * 2 + 1], tri = new Float32Array(c * 3);
      for (let i = 0; i < c; i++) tri.set(m.pos.subarray(m.idx[s + i] * 3, m.idx[s + i] * 3 + 3), i * 3);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(tri, 3));
      grp.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })));
    } else {
      const s = m.eg[it.gi * 2], c = m.eg[it.gi * 2 + 1];
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(m.lines.slice(s * 3, (s + c) * 3), 3));
      // lines are 1 px in WebGL: draw a thin tube along the edge so it stands out
      const pts = [];
      for (let k = 0; k < c; k += 2) pts.push([new THREE.Vector3().fromArray(m.lines, (s + k) * 3), new THREE.Vector3().fromArray(m.lines, (s + k + 1) * 3)]);
      const rad = camera.position.distanceTo(orbit.target) * 0.0035;
      for (const [a, b] of pts) {
        const len = a.distanceTo(b); if (len < 1e-6) continue;
        const cyl = new THREE.Mesh(new THREE.CylinderGeometry(rad, rad, len, 6, 1, true), new THREE.MeshBasicMaterial({ color }));
        cyl.position.copy(a).add(b).multiplyScalar(0.5);
        cyl.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
        grp.add(cyl);
      }
    }
  }
  return grp;
}
function clearObj(o) { if (!o) return; scene.remove(o); o.traverse(x => { x.geometry?.dispose?.(); x.material?.dispose?.(); }); }
/** Show what the selected step has clicked (gold). */
function showPicked() {
  clearObj(markObj); markObj = null; needs = true;
  const ft = doc.features.find(x => x.id === sel), m = curMesh;
  if (!ft || !m || !meshObj) return;
  const list = [];
  for (const [k, , , type, show] of KINDS[ft.kind].fields) {
    if (!PICK_TYPES.has(type) || (show && !show(ft.f))) continue;
    const v = ft.f[k];
    if (type === 'face' && v?.p) list.push({ kind: 'face', gi: nearestFace(m, v) });
    if (type === 'faces') (v || []).forEach(pk => list.push({ kind: 'face', gi: nearestFace(m, pk) }));
    if (type === 'edges') (v || []).forEach(p => list.push({ kind: 'edge', gi: nearestEdge(m, p) }));
  }
  // on the finished part the picks may have been used up by the step itself: only show them while clicking
  if (!list.length || !pick) return;
  markObj = groupObject(m, list, MARK, 0.55); scene.add(markObj);
}
function pickStatus() {
  const what = pick.type === 'edges' ? 'Click the edges to use (click again to drop one)' : pick.type === 'faces' ? 'Click the faces to leave open (click again to drop one)' : 'Click a flat face';
  setStatus(`${what}. Showing the part before this step. Press Esc or Done when finished.`);
}
function startPick(ftId, key, type) {
  pick = { ft: ftId, key, type };
  sel = ftId;
  canvasEl().style.cursor = 'crosshair';
  renderEditor(); rebuild(true);
}
function endPick(rerender = true) {
  if (!pick) return;
  pick = null; clearObj(hlObj); hlObj = null; clearObj(markObj); markObj = null;
  canvasEl().style.cursor = '';
  if (rerender) { renderEditor(); rebuild(true); }
}
const canvasEl = () => $('#cadCanvas');
function hitAt(e) {
  if (!curMesh || !meshObj) return null;
  const rc = canvasEl().getBoundingClientRect();
  ndc.set(((e.clientX - rc.left) / rc.width) * 2 - 1, -((e.clientY - rc.top) / rc.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  if (pick.type === 'edges') {
    ray.params.Line.threshold = camera.position.distanceTo(orbit.target) * 0.012;
    // the nearest edge in front of the surface (edges behind the part don't count)
    const front = ray.intersectObject(meshObj)[0]?.distance ?? Infinity;
    const h = ray.intersectObject(edgeObj).find(x => x.distance <= front + 0.5); if (!h) return null;
    const gi = groupOf(curMesh.eg, h.index);
    return gi < 0 ? null : { kind: 'edge', gi, p: edgeMid(curMesh, gi) };
  }
  const h = ray.intersectObject(meshObj)[0]; if (!h) return null;
  const gi = groupOf(curMesh.fg, h.faceIndex * 3);
  if (gi < 0) return null;
  return { kind: 'face', gi, p: h.point.toArray(), n: triNormal(curMesh, curMesh.fg[gi * 2]).toArray(), flat: faceIsFlat(curMesh, gi) };
}
function onPickMove(e) {
  if (!pick) return;
  const h = hitAt(e);
  clearObj(hlObj); hlObj = null; needs = true;
  if (h) { hlObj = groupObject(curMesh, [h], h.kind === 'face' && !h.flat ? 0x888888 : HL, 0.45); scene.add(hlObj); }
}
function onPickClick(e) {
  const h = hitAt(e); if (!h) return;
  const ft = doc.features.find(x => x.id === pick.ft); if (!ft) return endPick();
  if (h.kind === 'face' && !h.flat) { H.toast('Pick a flat face: curved faces can\'t be sketched on or left open yet', 'warn'); return; }
  if (pick.type === 'face') {
    ft.f[pick.key] = { p: r4(h.p), n: r4(h.n) };
    pick = null; canvasEl().style.cursor = ''; clearObj(hlObj); hlObj = null;
    changed(); renderEditor();
    return;
  }
  const list = Array.isArray(ft.f[pick.key]) ? ft.f[pick.key].slice() : [];
  const same = pick.type === 'edges' ? list.findIndex(p => nearestEdge(curMesh, p) === h.gi) : list.findIndex(pk => nearestFace(curMesh, pk) === h.gi);
  if (same >= 0) list.splice(same, 1);
  else list.push(pick.type === 'edges' ? r4(h.p) : { p: r4(h.p), n: r4(h.n) });
  ft.f[pick.key] = list;
  changed(); renderEditor();
}

function fit() {
  if (!meshObj) return;
  const b = new THREE.Box3().setFromObject(meshObj), c = b.getCenter(new THREE.Vector3()), r = Math.max(b.getSize(new THREE.Vector3()).length() / 2, 10);
  const dir = camera.position.clone().sub(orbit.target).normalize();
  orbit.target.copy(c);
  camera.position.copy(c).addScaledVector(dir, r / Math.sin(camera.fov * Math.PI / 360) * 1.15);
  needs = true;
}
function viewFrom(d) { const dist = camera.position.distanceTo(orbit.target); camera.position.copy(orbit.target).addScaledVector(new THREE.Vector3(...d).normalize(), dist); needs = true; }

/* --- sketches --- */
let sketchOpen = null;
function openSketch(ft, key) {
  if (sketchOpen) return;
  endPick(false);
  const planeName = { top: 'the top plane (seen from above)', front: 'the front plane (seen from the front)', right: 'the right plane (seen from the right)', face: 'the clicked face (its middle is the origin)' }[ft.f.plane] || 'the top plane';
  sketchOpen = SK.openEditor($('#cadView'), ft.f.sketch, {
    values: evaluate(doc).values,
    title: `${ft.name}: sketch on ${planeName}`,
    toast: (m, k) => H.toast(m, k),
    onDone: s => { sketchOpen = null; ft.f.sketch = s; changed({ now: true }); renderEditor(); },
    onCancel: () => { sketchOpen = null; renderEditor(); },
  });
}

/* --- actions --- */
function addFeature(kind) {
  const extra = kind === 'extrude' && doc.features.length ? { op: 'join', offset: '0' } : {};
  const ft = newFeature(kind, extra);
  // put it after the selected step
  const i = doc.features.findIndex(x => x.id === sel);
  doc.features.splice(i < 0 ? doc.features.length : i + 1, 0, ft);
  sel = ft.id; changed(); renderEditor();
}
function addParam() {
  let n = 1; while (doc.params.some(p => p.name === 'size' + n)) n++;
  doc.params.push({ name: 'size' + n, expr: '10' }); changed();
  $(`[data-pn="${doc.params.length - 1}"]`)?.select();
}

async function exportAs(format) {
  if (!lastResult?.mesh) { H.toast('Nothing to export yet', 'error'); return; }
  setStatus('Exporting…');
  const r = await call('export', { format, features: evaluate(doc).features });
  if (r.fatal || !r.blob) { setStatus(r.fatal || 'Export failed', true); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(r.blob); a.download = (H.name() || 'part').replace(/[^\w-]+/g, '-') + (format === 'step' ? '.step' : '.stl');
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  rebuild(true);
}

function sendToShapes() {
  const m = lastResult?.mesh;
  if (!m) { H.toast('Nothing to send yet: build a solid first', 'error'); return; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(m.pos.slice(), 3));
  g.setIndex(new THREE.BufferAttribute(m.idx.slice(), 1));
  H.sendToShapes(g.toNonIndexed(), (H.name() || 'CAD part') + ' (CAD)');
}

function pickTemplate() {
  const keys = Object.keys(TEMPLATES);
  const m = $('#cadTplMenu');
  m.innerHTML = keys.map(k => `<button type="button" data-tpl="${k}">${esc(TEMPLATES[k].label)}</button>`).join('');
  m.classList.toggle('hidden');
  $$('[data-tpl]', m).forEach(b => b.onclick = () => {
    m.classList.add('hidden');
    if (doc.features.length && !confirm('Replace the current CAD part with this one? (Undo brings it back)')) return;
    doc = TEMPLATES[b.dataset.tpl].make(); sel = doc.features[0]?.id || null; firstFit = true; changed({ now: true }); renderEditor();
  });
}

/* ---------------- public ---------------- */
export function init(hooks) { H = hooks; }

export function show() {
  root = $('#cadPane');
  if (!started) {
    started = true;
    initView();
    $('#cadAddParam').onclick = addParam;
    $$('[data-cadadd]').forEach(b => b.onclick = () => addFeature(b.dataset.cadadd));
    $('#cadFit').onclick = fit;
    $$('[data-cadview]').forEach(b => b.onclick = () => viewFrom(b.dataset.cadview.split(',').map(Number)));
    $('#cadStl').onclick = () => exportAs('stl');
    $('#cadStep').onclick = () => exportAs('step');
    $('#cadSend').onclick = sendToShapes;
    $('#cadTpl').onclick = e => { e.stopPropagation(); pickTemplate(); };
    document.addEventListener('click', e => { if (!e.target.closest('#cadTplMenu')) $('#cadTplMenu')?.classList.add('hidden'); });
  }
  root.hidden = false;
  if (!sel) sel = doc.features[0]?.id || null;
  if (!undoStack.length) undoStack.push(JSON.stringify(doc));
  renderAll(); needs = true; rebuild(true);
}
export function hide() { endPick(false); if (root) root.hidden = true; }
export const isOpen = () => !!root && !root.hidden;

/** The CAD part kept in the design (null if the user never made one). */
export function getDoc() { return touched() ? clone(doc) : null; }
function touched() { return undoStack.length > 1 || loadedFromDesign; }
let loadedFromDesign = false;
export function setDoc(d) {
  loadedFromDesign = !!d;
  doc = d && Array.isArray(d.features) ? clone(d) : TEMPLATES.box.make();
  doc.params ||= [];
  doc.features = doc.features.filter(f => KINDS[f.kind]);
  sel = doc.features[0]?.id || null;
  undoStack.length = 0; redoStack.length = 0; undoStack.push(JSON.stringify(doc));
  lastResult = null; firstFit = true;
  if (isOpen()) { renderAll(); rebuild(true); }
}
