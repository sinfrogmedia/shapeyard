// Cookie mode's picture editor: clean a picture up before it becomes a cutter. Draw imprint lines, add to or
// cut away from the outline, rub out specks. Shows what will become the cutter while you work.
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const TOOLS = [
  ['pen', 'Line', 'Draw lines: they become imprint lines (P)', 'p'],
  ['shape', 'Add shape', 'Paint shape without lines: grows the outline (A)', 'a'],
  ['erase', 'Erase', 'Rub out: removes lines and shape (E)', 'e'],
  ['straight', 'Straight line', 'Drag a straight line (S); hold Shift for the eraser colour', 's'],
];

/** Open the editor over `host`. `src` is a data URL; `onDone(dataURL)` gets the edited picture. */
export function openPictureEditor(host, src, { onDone, onCancel, lineThr = 110, bgTol = 40, toast = () => { } }) {
  const el = document.createElement('div');
  el.className = 'ckedit';
  el.innerHTML = `<div class="ckedtop">
      <div class="ckedtools">${TOOLS.map(([k, l, t]) => `<button type="button" class="btn small" data-t="${k}" title="${esc(t)}">${l}</button>`).join('')}</div>
      <label class="ckedsize">Size <input type="range" min="1" max="80" value="8" data-size><output>8</output></label>
      <label class="ckedchk"><input type="checkbox" data-overlay checked> Show the cutter</label>
      <div class="ckedend"><button type="button" class="btn small" data-a="undo" title="Undo (Ctrl+Z)">↶</button><button type="button" class="btn small" data-a="redo" title="Redo (Ctrl+Y)">↷</button>
        <button type="button" class="btn small" data-a="fit">Fit</button><button type="button" class="btn small" data-a="cancel">Cancel</button><button type="button" class="btn accent small" data-a="done">Use this picture</button></div></div>
    <div class="ckedstage"><canvas class="ckedcanvas"></canvas><canvas class="ckedover"></canvas></div>
    <div class="ckedhint muted small">Red: the cutter's outline. Gold: imprint lines. Dimmed: background (not part of the cutter). Wheel to zoom, right-drag to move, [ and ] change the size.</div>`;
  host.appendChild(el);
  const stage = el.querySelector('.ckedstage'), view = el.querySelector('.ckedcanvas'), over = el.querySelector('.ckedover');
  const pic = document.createElement('canvas'), pg = pic.getContext('2d', { willReadFrequently: true });
  let tool = 'pen', size = 8, zoom = 1, ox = 0, oy = 0, drawing = null, panning = null, overlayOn = true;
  const undo = [], redo = [];
  let bg = [255, 255, 255], seeThrough = false;

  const img = new Image();
  img.onload = () => {
    pic.width = img.naturalWidth; pic.height = img.naturalHeight;
    pg.drawImage(img, 0, 0);
    const c = pg.getImageData(0, 0, 1, 1).data; seeThrough = c[3] < 128; if (!seeThrough) bg = [c[0], c[1], c[2]];
    undo.push(pg.getImageData(0, 0, pic.width, pic.height));
    fit(); refreshOverlay();
  };
  img.src = src;

  /* --- view --- */
  function fit() {
    const w = stage.clientWidth, h = stage.clientHeight;
    zoom = Math.min((w - 30) / pic.width, (h - 30) / pic.height); ox = (w - pic.width * zoom) / 2; oy = (h - pic.height * zoom) / 2; draw();
  }
  function draw() {
    const w = stage.clientWidth, h = stage.clientHeight, dpr = Math.min(devicePixelRatio, 2);
    for (const c of [view, over]) { if (c.width !== Math.round(w * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); } c.style.width = w + 'px'; c.style.height = h + 'px'; }
    const g = view.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    // a checker shows see-through parts
    g.fillStyle = '#e9e4da'; g.fillRect(ox, oy, pic.width * zoom, pic.height * zoom);
    g.imageSmoothingEnabled = zoom < 2;
    g.drawImage(pic, ox, oy, pic.width * zoom, pic.height * zoom);
    const o = over.getContext('2d');
    o.setTransform(dpr, 0, 0, dpr, 0, 0); o.clearRect(0, 0, w, h);
    if (overlayOn && overlay) { o.globalAlpha = 0.85; o.imageSmoothingEnabled = false; o.drawImage(overlay, ox, oy, pic.width * zoom, pic.height * zoom); o.globalAlpha = 1; }
    if (cursor) { o.strokeStyle = tool === 'erase' ? '#ff6b6b' : '#ffc94a'; o.lineWidth = 1.5; o.beginPath(); o.arc(cursor[0], cursor[1], Math.max(2, size * zoom / 2), 0, 7); o.stroke(); }
    if (drawing?.line) { o.strokeStyle = '#ffc94a'; o.setLineDash([5, 4]); o.beginPath(); o.moveTo(...toS(drawing.line[0])); o.lineTo(...toS(drawing.line[1])); o.stroke(); o.setLineDash([]); }
  }
  const toP = (sx, sy) => [(sx - ox) / zoom, (sy - oy) / zoom];
  const toS = ([x, y]) => [ox + x * zoom, oy + y * zoom];
  let cursor = null;

  /* --- what becomes the cutter: background flood-filled from the edges, dark pixels as lines --- */
  let overlay = null, overlayTimer = 0;
  function refreshOverlay() {
    clearTimeout(overlayTimer);
    overlayTimer = setTimeout(() => {
      const k = Math.min(1, 500 / Math.max(pic.width, pic.height)), w = Math.max(1, Math.round(pic.width * k)), h = Math.max(1, Math.round(pic.height * k));
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(pic, 0, 0, w, h);
      const d = g.getImageData(0, 0, w, h), px = d.data, n = w * h, out = new Uint8Array(n), tol = bgTol * bgTol * 3;
      const isBg = p => { const i = p * 4; if (px[i + 3] < 128) return true; if (seeThrough) return false; const a = px[i] - bg[0], b = px[i + 1] - bg[1], e = px[i + 2] - bg[2]; return a * a + b * b + e * e <= tol; };
      const st = []; for (let x = 0; x < w; x++) st.push(x, x + (h - 1) * w); for (let y = 0; y < h; y++) st.push(y * w, y * w + w - 1);
      while (st.length) { const p = st.pop(); if (out[p] || !isBg(p)) continue; out[p] = 1; const x = p % w, y = (p / w) | 0; if (x > 0) st.push(p - 1); if (x < w - 1) st.push(p + 1); if (y > 0) st.push(p - w); if (y < h - 1) st.push(p + w); }
      const o = g.createImageData(w, h);
      const put = (i, r, g2, b, a) => { o.data[i] = r; o.data[i + 1] = g2; o.data[i + 2] = b; o.data[i + 3] = a; };
      for (let p = 0; p < n; p++) {
        const i = p * 4;
        if (out[p]) { put(i, 18, 34, 59, 170); continue; }                     // background: dimmed
        const x = p % w, y = (p / w) | 0;
        const edge = x === 0 || y === 0 || x === w - 1 || y === h - 1 || out[p - 1] || out[p + 1] || out[p - w] || out[p + w];
        if (edge) { put(i, 255, 70, 60, 255); continue; }                       // the cutter's outline: bold red
        if (px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114 < lineThr) put(i, 255, 201, 74, 235); // imprint lines: gold
      }
      // thicken the red outline a little so it reads at any zoom
      const red = new Uint8Array(n); for (let p = 0; p < n; p++) red[p] = o.data[p * 4] === 255 && o.data[p * 4 + 1] === 70 ? 1 : 0;
      for (let p = 0; p < n; p++) if (red[p]) for (const q of [p - 1, p + 1, p - w, p + w]) if (q >= 0 && q < n && !out[q] && !red[q]) put(q * 4, 255, 70, 60, 255);
      g.putImageData(o, 0, 0); overlay = c; draw();
    }, 60);
  }

  /* --- painting --- */
  const colourFor = (t, shift) => t === 'erase' || (t === 'straight' && shift) ? 'erase' : t === 'shape' ? '#c9c9c9' : '#111111';
  function stroke(a, b, colour) {
    pg.save();
    pg.lineCap = 'round'; pg.lineJoin = 'round'; pg.lineWidth = size;
    if (colour === 'erase') {
      if (seeThrough) { pg.globalCompositeOperation = 'destination-out'; pg.strokeStyle = '#000'; }
      else pg.strokeStyle = `rgb(${bg[0]},${bg[1]},${bg[2]})`;
    } else pg.strokeStyle = colour;
    pg.beginPath(); pg.moveTo(a[0], a[1]); pg.lineTo(b[0], b[1]); pg.stroke();
    pg.restore();
  }
  const commit = () => { undo.push(pg.getImageData(0, 0, pic.width, pic.height)); if (undo.length > 25) undo.shift(); redo.length = 0; refreshOverlay(); };

  stage.addEventListener('pointerdown', e => {
    const r = stage.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    stage.setPointerCapture(e.pointerId); e.preventDefault();
    if (e.button === 1 || e.button === 2) { panning = [e.clientX, e.clientY, ox, oy]; return; }
    const p = toP(sx, sy);
    if (tool === 'straight') { drawing = { line: [p, p], shift: e.shiftKey }; return; }
    drawing = { last: p, colour: colourFor(tool) };
    stroke(p, p, drawing.colour); draw();
  });
  stage.addEventListener('pointermove', e => {
    const r = stage.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    cursor = [sx, sy];
    if (panning) { ox = panning[2] + e.clientX - panning[0]; oy = panning[3] + e.clientY - panning[1]; draw(); return; }
    if (drawing?.line) { drawing.line[1] = toP(sx, sy); draw(); return; }
    if (drawing) { const p = toP(sx, sy); stroke(drawing.last, p, drawing.colour); drawing.last = p; }
    draw();
  });
  stage.addEventListener('pointerup', () => {
    if (panning) { panning = null; return; }
    if (drawing?.line) stroke(drawing.line[0], drawing.line[1], colourFor('straight', drawing.shift));
    if (drawing) { drawing = null; commit(); draw(); }
  });
  stage.addEventListener('pointerleave', () => { cursor = null; draw(); });
  stage.addEventListener('contextmenu', e => e.preventDefault());
  stage.addEventListener('wheel', e => {
    e.preventDefault();
    const r = stage.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top, [px, py] = toP(sx, sy);
    zoom = Math.min(Math.max(zoom * Math.exp(-e.deltaY * 0.0015), 0.05), 30);
    ox = sx - px * zoom; oy = sy - py * zoom; draw();
  }, { passive: false });

  /* --- controls --- */
  const setTool = t => { tool = t; el.querySelectorAll('[data-t]').forEach(b => b.classList.toggle('accent', b.dataset.t === t)); };
  el.querySelectorAll('[data-t]').forEach(b => b.onclick = () => setTool(b.dataset.t));
  setTool('pen');
  const sizeIn = el.querySelector('[data-size]');
  sizeIn.oninput = () => { size = +sizeIn.value; sizeIn.nextElementSibling.textContent = size; draw(); };
  el.querySelector('[data-overlay]').onchange = e => { overlayOn = e.target.checked; draw(); };
  const doUndo = () => { if (undo.length < 2) return; redo.push(undo.pop()); pg.putImageData(undo[undo.length - 1], 0, 0); refreshOverlay(); draw(); };
  const doRedo = () => { if (!redo.length) return; const s = redo.pop(); undo.push(s); pg.putImageData(s, 0, 0); refreshOverlay(); draw(); };
  const close = () => { window.removeEventListener('keydown', onKey, true); ro.disconnect(); el.remove(); };
  el.querySelector('[data-a=undo]').onclick = doUndo;
  el.querySelector('[data-a=redo]').onclick = doRedo;
  el.querySelector('[data-a=fit]').onclick = fit;
  el.querySelector('[data-a=cancel]').onclick = () => { close(); onCancel?.(); };
  el.querySelector('[data-a=done]').onclick = () => { const url = pic.toDataURL('image/png'); close(); onDone?.(url, pic); };
  function onKey(e) {
    if (e.target.closest?.('input, textarea, select')) return;
    const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    e.stopPropagation();
    if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); return; }
    if (mod && k === 'y') { e.preventDefault(); doRedo(); return; }
    if (mod) return;
    if (k === '[') { sizeIn.value = Math.max(1, size - 2); sizeIn.oninput(); return; }
    if (k === ']') { sizeIn.value = Math.min(80, size + 2); sizeIn.oninput(); return; }
    if (e.key === 'Escape') { el.querySelector('[data-a=cancel]').click(); return; }
    const t = TOOLS.find(x => x[3] === k); if (t) setTool(t[0]);
  }
  window.addEventListener('keydown', onKey, true);
  const ro = new ResizeObserver(() => draw()); ro.observe(stage);
  return { close };
}
