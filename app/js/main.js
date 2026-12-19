// Woodshop UI: load an assembly, pack its parts into the log, let the user move and turn them, preview.
import {m4, inv4, xf, T4, I4} from './mat.js';
import {genLog, PDEF, PROC, LOGR, LOGH} from './log.js';
import {SCALE, placement, viewFromLog, obb, obbBounds, check, axisRot, mul3, app3} from './layout.js';
import {makeRenderer, viewMat, invFull} from './render.js';
import {rayTri, rayBox, bounds} from './mesh.js';
import {sampleParts} from './sample.js';

const $ = id => document.getElementById(id);
const esc = t => String(t).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = v => String(+(+v).toFixed(2));
const LS = {get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
            set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } }};

// ---------- state ----------
// ASM: the loaded assembly (geometry, not in history). S: everything the user changes; S.place, S.k and S.proc
// are in the history. S.place[i] = {Q, t}: part i in the log's frame (layout.js); S.k = mm per log unit.
let ASM = null, LOG = null, logVer = 0, stamp = null;
let S = {place: [], k: SCALE, how: 'balanced', proc: {...PDEF}, sel: [0], explode: false, cam: {a: -1.1, e: .38, d: 300}, lcam: {a: -2.2, e: .5, d: 430}, boards: true, bark: true, cut: null};
const stampOf = () => JSON.stringify([S.k, S.proc, S.how]);   // what the last packing was made for

// ---------- worker (falls back to this thread) ----------
let W, seq = 0, inline = null; const pend = new Map();
async function work(op, args) {
  if (W === undefined) try {
    W = new Worker(new URL('./worker.js', import.meta.url), {type: 'module'});
    W.onmessage = e => { const p = pend.get(e.data.id); if (!p) return; pend.delete(e.data.id); e.data.error ? p.rej(new Error(e.data.error)) : p.res(e.data.result); };
    W.onerror = () => { W = null; for (const [, p] of pend) p.retry(); pend.clear(); };
  } catch { W = null; }
  if (W) return new Promise((res, rej) => { const id = ++seq; pend.set(id, {res, rej, retry: () => work(op, args).then(res, rej)}); W.postMessage({id, op, args}); });
  inline ||= await import('./tasks.js').then(t => ({t, parts: []}));
  if (op === 'import') { const a = await inline.t.importFile(args.name, args.buf); inline.parts = a.parts; return a; }
  if (op === 'setParts') { inline.parts = args.parts.map(p => ({...p})); inline.t.analyse(inline.parts); return inline.parts.map(p => ({box: p.box, axes: p.axes})); }
  if (op === 'pack') return inline.t.packTask(inline.parts, args.k, args.proc, args.how);
}

// ---------- status ----------
function status(t, err) { const s = $('status'); s.hidden = !t; s.textContent = t || ''; s.classList.toggle('err', !!err); }

// ---------- loading ----------
const PALETTE = ['#ff6b57','#5aa7ff','#ffa24a','#46d6e6','#7bd66a','#c49bff','#ffd84a','#ff7ac6','#9be15d','#6b8cff','#ffb38a','#4fe0b0'];
async function setAssembly(a) {   // a = {name, parts, sample?}
  curName = '';
  ASM = a; a.parts.forEach((p, i) => { p.color = PALETTE[i % PALETTE.length]; p.box ||= bounds(p.v); });
  // saved layouts hold part placements against the parts' world positions, so the key includes where every part is
  ASM.key = `${a.name}:${a.parts.length}:` + a.parts.map(p => `${p.f.length}@${[...p.box.min, ...p.box.max].map(x => x.toFixed(1)).join(',')}`).join(';');
  const B = a.parts.map(p => p.box), mn = [0,1,2].map(k => Math.min(...B.map(b => b.min[k]))), mx = [0,1,2].map(k => Math.max(...B.map(b => b.max[k])));
  ASM.centre = mn.map((x, k) => (x + mx[k])/2); ASM.size = Math.max(...mx.map((x, k) => x - mn[k]), 10);
  for (const R of [asmR, logR]) R.setParts(a.parts);
  $('plist').innerHTML = '';
  $('asmname').textContent = a.sample ? 'sample: kumiko box' : a.name;
  S.sel = [0]; S.cam = {a: -1.1, e: .38, d: ASM.size*2.1}; S.tgt = [...ASM.centre]; S.cut = null; S.ltgt = null;
  const last = LS.get(LASTK, null);
  if (last?.asm === ASM.key && last.state?.place?.length === a.parts.length) restore(last.state); else await repack();
  H = {list: [], idx: -1}; commit(); fitLog(); update(); status('');
}
async function repack() {
  status('Packing…');
  const r = await work('pack', {k: S.k, proc: S.proc, how: S.how});
  S.place = r.place; stamp = stampOf(); chkDirty = true; dirty = true;
  status('');
}
async function loadSample() {
  status('Loading the sample…');
  const meta = await (await fetch('meta.json')).json(), txt = await (await fetch('parts.b64.txt')).text();
  const bin = atob(txt.trim()), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  const parts = sampleParts(meta, u8.buffer);
  const r = await work('setParts', {parts: parts.map(p => ({name: p.name, v: p.v, f: p.f}))});
  parts.forEach((p, i) => Object.assign(p, r[i]));
  await setAssembly({name: 'kumiko box', parts, sample: true});
}
async function openFile(file) {
  if (!file) return;
  status(`Reading ${file.name}…`);
  try {
    const a = await work('import', {name: file.name, buf: await file.arrayBuffer()});
    if (a.parts.length > 400) throw new Error(`${a.parts.length} parts: the limit is 400.`);
    await setAssembly({name: a.name, parts: a.parts});
    if (a.fused) { status('One solid body: export the parts as separate bodies.', true); setTimeout(() => status(''), 9000); }
  } catch (err) { status('Could not open that file: ' + (err.message || err), true); console.error(err); }
}

// ---------- placement ----------
const placeOf = i => S.place[i] && placement(ASM.parts[i], S.place[i], S.k);
const isSel = i => S.sel.includes(i);
function explodeT(i) {
  if (!S.explode) return I4; const b = ASM.parts[i].box, c = ASM.centre;
  return T4([0,1,2].map(k => ((b.min[k] + b.max[k])/2 - c[k])*.45));
}

// ---------- drawing ----------
let asmR, logR, dirty = true, colors = {early: [0,0,0], late: [0,0,0]};
const TINT = (h, a) => [parseInt(h.slice(1,3),16)/255, parseInt(h.slice(3,5),16)/255, parseInt(h.slice(5,7),16)/255, a];
function asmItems() {
  const items = [];
  ASM.parts.forEach((p, i) => { const P = placeOf(i); if (!P) return; const T = explodeT(i);
    items.push({i, M: T, log: inv4(m4(T, P)), tint: isSel(i) ? TINT(p.color, .22) : null, draw: () => asmR.drawPart(i)}); });
  return items;
}
function drawAsm() {
  const v = viewMat(asmR.canvas, S.cam, S.tgt, ASM.size*20);
  asmR.lastView = v;
  asmR.render({...v, items: asmItems(), log: LOG, logVer, colors, cull: true});
}
function logItems() {
  const LB = viewFromLog(S.k), items = [];
  if (S.boards) ASM.parts.forEach((p, i) => { const P = placeOf(i); if (!P) return;
    items.push({i, M: m4(LB, inv4(P)), log: inv4(LB), tint: TINT(p.color, isSel(i) ? .5 : .2), draw: () => logR.drawPart(i)}); });
  return {LB, items};
}
function drawLog() {
  const {LB, items} = logItems();
  const v = viewMat(logR.canvas, S.lcam, S.ltgt || blockCentre(), 6000, true); logR.lastView = v;
  const rg = cutRange(), c = S.cut, q = [];
  const quad = (A, B, C, D) => q.push(...A, ...B, ...C, ...A, ...C, ...D);
  const [u0] = rg.u, [v0] = rg.v, [n0, n1] = rg.n, u1 = rg.u[1], v1 = rg.v[1];
  if (c) { // cutaway: the log is kept where u >= end cut, v >= edge cut and n <= face cut; each cut draws its face of that block
    const cu = c.on.u ? c.u : u0, cv = c.on.v ? c.v : v0, cn = c.on.n ? c.n : n1;
    if (c.on.u) quad([cu,cv,n0],[cu,v1,n0],[cu,v1,cn],[cu,cv,cn]);
    if (c.on.v) quad([cu,cv,n0],[u1,cv,n0],[u1,cv,cn],[cu,cv,cn]);
    if (c.on.n) quad([cu,cv,cn],[u1,cv,cn],[u1,v1,cn],[cu,v1,cn]);
  }
  if (q.length) { const gl = logR.gl; gl.bindBuffer(gl.ARRAY_BUFFER, logR.quads.vb); gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(q));
    items.push({M: I4, log: inv4(LB), cut: true, draw: () => { gl.bindVertexArray(logR.quads.vao); gl.drawArrays(gl.TRIANGLES, 0, q.length/3); }}); }
  logR.render({...v, items, log: LOG, logVer, colors, cull: false, shell: S.bark ? LB : null});
}
function frame() {
  if (dirty && ASM && S.place.length) { dirty = false;
    if (asmR.canvas.clientWidth) drawAsm(); if (logR.canvas.clientWidth) drawLog();
    if (chkDirty && performance.now() - chkAt > 120) panelsUI(); }
  requestAnimationFrame(frame);
}

// ---------- the log view's cut planes ----------
function cutRange() { const k = S.k, L = LOGH*k*1.05, H = LOGR*k*1.15; return {u: [-L, L], v: [-H, H], n: [-H, H]}; }
function partsBox() {   // the parts' extent in the log view frame
  const {LB} = logItems(), mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  ASM.parts.forEach((p, i) => { const P = placeOf(i); if (!P) return; const M = m4(LB, inv4(P)), b = p.box;
    for (let c = 0; c < 8; c++) { const x = xf(M, [c & 1 ? b.max[0] : b.min[0], c & 2 ? b.max[1] : b.min[1], c & 4 ? b.max[2] : b.min[2]]);
      for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], x[k]); mx[k] = Math.max(mx[k], x[k]); } } });
  return {mn, mx};
}
function blockCentre() { const {mn, mx} = partsBox(); return mn.map((x, k) => (x + mx[k])/2); }
function cutDefaults() { const {mn, mx} = partsBox(), r = x => Math.round(x*2)/2;
  return {u: r(mn[0] - 4), v: r((mn[1] + mx[1])/2), n: r(mn[2] - 1.5), on: {u: true, v: true, n: true}}; }
function fitLog() {
  const {mn, mx} = partsBox(); S.cut = cutDefaults(); S.ltgt = blockCentre();
  S.lcam = {a: -2.2, e: .5, d: Math.max(120, Math.hypot(mx[0]-mn[0], mx[1]-mn[1], mx[2]-mn[2])*2.6)};
}
// ---------- panels ----------
// depth counts down from the log's centre, so it is the up axis with its sign turned
const MOVE = [['0','Along'],['1','Across'],['2','Depth']], SGN = [1, 1, -1];
const SIZE = ['dia','Log diameter',80,600,1,'mm'];
const CUTS = [['u','End cut'],['v','Edge cut'],['n','Face cut']];
const unit = u => u === '×' ? '×' : u ? ' ' + u : '';
const slider = ([k,l,a,b,s,u], v, pre) => `<div class="row"><label for="${pre}${k}">${l}</label><input type="range" id="${pre}${k}" min="${a}" max="${b}" step="${s}" value="${v}"><output id="${pre}${k}o" tabindex="0" title="Click to type a value">${v}${unit(u)}</output></div>`;
$('pmove').innerHTML = MOVE.map(([k, l]) => slider([k, l, -100, 100, .5, 'mm'], 0, 'm_')).join('');
$('logsize').innerHTML = slider(SIZE, 2*LOGR*SCALE, 'g_');
$('procctl').innerHTML = PROC.map(g => slider(g, PDEF[g[0]], 'p_')).join('')
  + '<div class="split"><button class="btn" id="p_dice">New seed</button><button class="btn" id="p_reset">Reset log</button></div>';
$('cuts').innerHTML = CUTS.map(([k,l]) => `<div class="row"><label for="c_${k}"><input type="checkbox" id="c_${k}on" aria-label="Show the ${l.toLowerCase()}" checked>${l}</label><input type="range" id="c_${k}" step=".5"><output id="c_${k}o" tabindex="0" title="Click to type a value"></output></div>`).join('')
  + `<div class="row"><label for="c_boards"><input type="checkbox" id="c_boards" checked>Parts</label><label for="c_bark"><input type="checkbox" id="c_bark" checked>Bark outline</label><span></span></div>`;
// what is wrong with the placement (cached until something changes)
let CH = [], chkDirty = true, chkAt = 0;
function checks() { if (chkDirty) { CH = check(ASM.parts, S.place, S.k, LOG); chkDirty = false; chkAt = performance.now(); } return CH; }
const bad = c => c && (c.over > .05 || c.hits.length);
// the selection's box in the log frame
function selBox() { const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const i of S.sel) { const b = obbBounds(obb(ASM.parts[i], S.place[i])); for (let j = 0; j < 3; j++) { lo[j] = Math.min(lo[j], b.lo[j]); hi[j] = Math.max(hi[j], b.hi[j]); } }
  return {lo, hi, c: lo.map((x, j) => (x + hi[j])/2)}; }
function partsUI() {
  const C = checks(), all = S.sel.length === ASM.parts.length;
  if ($('plist').childElementCount !== ASM.parts.length) listParts();
  [...$('plist').children].forEach((li, i) => { const on = isSel(i);
    li.classList.toggle('on', on); li.querySelector('input').checked = on; li.querySelector('.bad').hidden = !bad(C[i]); });
  $('selall').disabled = all;
  const sb = selBox(), k = S.k, R = [LOGH*k + 60, LOGR*k + 60, LOGR*k + 60];
  for (const [j] of MOVE) { const el = $('m_'+j); el.min = -Math.ceil(R[j]); el.max = Math.ceil(R[j]);
    const v = SGN[j]*sb.c[j]; if (document.activeElement !== el) el.value = v; $('m_'+j+'o').textContent = fmt(v.toFixed(1)) + ' mm'; }
  $('repack').classList.toggle('acc', stampOf() !== stamp);
}
function listParts() {
  $('plist').innerHTML = ASM.parts.map((q, i) => `<li><input type="checkbox" data-p="${i}" aria-label="Select ${esc(q.name)} too"><button data-only="${i}"><i style="background:${q.color}"></i><b>${esc(q.name)}</b><span class="bad warn" hidden title="Outside the log or overlapping another part">⚠</span></button></li>`).join('');
}
function panelsUI() { if (ASM && S.place.length) partsUI(); }

function update() {
  if (!ASM || !S.place.length) return;
  $('how').value = S.how; $('g_dia').value = 2*LOGR*S.k; $('g_diao').textContent = fmt((2*LOGR*S.k).toFixed(0)) + ' mm';
  for (const [k,,,,,u] of PROC) { $('p_'+k).value = S.proc[k]; $('p_'+k+'o').textContent = fmt(S.proc[k]) + (u ? ' ' + u : ''); }
  $('explode').setAttribute('aria-pressed', S.explode);
  if (S.cut) { const rg = cutRange();
    for (const [k] of CUTS) { const el = $('c_'+k); el.min = rg[k][0]; el.max = rg[k][1]; el.value = S.cut[k]; el.disabled = !S.cut.on[k];
      $('c_'+k+'on').checked = S.cut.on[k]; $('c_'+k+'o').textContent = fmt(S.cut[k]) + ' mm'; } }
  $('c_boards').checked = S.boards; $('c_bark').checked = S.bark;
  chkDirty = true; dirty = true; panelsUI();
}
// ---------- events ----------
$('g_dia').addEventListener('input', e => { S.k = +e.target.value/(2*LOGR); $('g_diao').textContent = fmt(e.target.value) + ' mm'; chkDirty = true; dirty = true; });
$('g_dia').addEventListener('change', () => { update(); commit(); });
// move: the sliders hold the selection's centre; dragging one shifts every selected part
document.addEventListener('input', e => { const t = e.target; if (!t.id?.startsWith('m_') || !ASM) return; const j = +t.id.slice(2), d = SGN[j]*+t.value - selBox().c[j];
  for (const i of S.sel) S.place[i].t[j] += d; $('m_'+j+'o').textContent = fmt((+t.value).toFixed(1)) + ' mm'; chkDirty = true; dirty = true; });
document.addEventListener('change', e => { if (e.target.id?.startsWith('m_')) { update(); commit(); } });
// turn: about the selection's centre, by the chosen step
$('tp-parts').addEventListener('click', e => { const b = e.target.closest('[data-turn]'); if (!b || !ASM) return;
  const [ax, sg] = b.dataset.turn.split(',').map(Number), R = axisRot(ax, sg*+$('tstep').value), c = selBox().c;
  for (const i of S.sel) { const pl = S.place[i]; pl.Q = mul3(R, pl.Q); pl.t = app3(R, pl.t.map((x, j) => x - c[j])).map((x, j) => x + c[j]); }
  update(); commit(); });
$('tstep').addEventListener('change', e => { UI.tstep = e.target.value; LS.set(UIK, UI); });
for (const [k] of CUTS) {
  $('c_'+k).addEventListener('input', e => { if (S.cut) { S.cut[k] = +e.target.value; $('c_'+k+'o').textContent = fmt(S.cut[k]) + ' mm'; dirty = true; } });
  $('c_'+k+'on').addEventListener('change', e => { if (S.cut) { S.cut.on[k] = e.target.checked; update(); } }); }
function placeOpts() {   // just under the toolbar, which wraps on narrow panes
  const t = document.querySelector('#logpane .tools'), top = t.offsetTop + t.offsetHeight + 6, p = $('lopts');
  p.style.top = top + 'px'; p.style.maxHeight = `calc(100% - ${top + (p.parentElement.clientHeight > 500 ? 54 : 8)}px)`; }
new ResizeObserver(placeOpts).observe($('logpane'));
function showOpts(on) { placeOpts(); $('lopts').hidden = !on; $('lopt').setAttribute('aria-expanded', on); $('lopt').setAttribute('aria-pressed', on); UI.lopts = on; LS.set(UIK, UI); }
$('lopt').addEventListener('click', () => showOpts($('lopts').hidden));
$('lopts').addEventListener('keydown', e => { if (e.key === 'Escape') { showOpts(false); $('lopt').focus(); } });
$('c_boards').addEventListener('change', e => { S.boards = e.target.checked; dirty = true; });
$('c_bark').addEventListener('change', e => { S.bark = e.target.checked; dirty = true; });
for (const [k] of PROC) $('p_'+k).addEventListener('input', e => { S.proc[k] = +e.target.value; regen(); });
$('p_dice').addEventListener('click', () => { S.proc.seed = 1 + Math.floor(Math.random()*999); regen(); });
$('p_reset').addEventListener('click', () => { S.proc = {...PDEF}; regen(); });
function regen() { LOG = genLog(S.proc); logVer++; for (const [k,,,,,u] of PROC) $('p_'+k+'o').textContent = fmt(S.proc[k]) + (u ? ' ' + u : ''); chkDirty = true; dirty = true; panelsUI(); }
async function packNow() { $('repack').disabled = $('how').disabled = true; try { await repack(); fitLog(); commit(); update(); } finally { $('repack').disabled = $('how').disabled = false; } }
$('repack').addEventListener('click', packNow);
$('how').addEventListener('change', e => { S.how = e.target.value; packNow(); });
// select: a click picks one part; Shift, Ctrl or Cmd adds it to the selection or takes it out
function select(i, add) {
  if (i == null || !ASM.parts[i]) return;
  if (add) { S.sel = isSel(i) ? (S.sel.length > 1 ? S.sel.filter(j => j !== i) : S.sel) : [...S.sel, i]; } else S.sel = [i];
  dirty = true; panelsUI(); }
// the list: a name selects just that part; its box adds it to the selection or takes it out
$('plist').addEventListener('click', e => { const b = e.target.closest('[data-only]'); if (b) select(+b.dataset.only, e.shiftKey || e.ctrlKey || e.metaKey); });
$('plist').addEventListener('change', e => { const c = e.target.closest('[data-p]'); if (c) select(+c.dataset.p, true); });
$('selall').addEventListener('click', () => { S.sel = ASM.parts.map((_, i) => i); dirty = true; panelsUI(); });
$('explode').addEventListener('click', () => { S.explode = !S.explode; update(); });
const views = {'v-fr': {a: -1.1, e: .38}, 'v-bl': {a: 2.05, e: .38}, 'v-top': {a: -1.5708, e: 1.45}};
for (const id in views) $(id).addEventListener('click', () => { Object.assign(S.cam, views[id]); S.tgt = [...ASM.centre]; dirty = true; });
const lviews = {'l-34': {a: -2.2, e: .5}, 'l-end': {a: Math.PI, e: .001}, 'l-side': {a: -Math.PI/2, e: .001}, 'l-top': {a: -Math.PI/2, e: 1.5}};
for (const id in lviews) $(id).addEventListener('click', () => { Object.assign(S.lcam, lviews[id]); S.ltgt = blockCentre(); dirty = true; });
$('l-all').addEventListener('click', () => { Object.assign(S.lcam, {a: -2.2, e: .45, d: 1500*S.k}); S.ltgt = [0, 0, 0]; S.bark = true; update(); });

// open / drop
$('file').addEventListener('change', e => { openFile(e.target.files[0]); e.target.value = ''; });
let dragN = 0;
addEventListener('dragenter', e => { if (![...e.dataTransfer.types].includes('Files')) return; dragN++; $('drop').hidden = false; });
addEventListener('dragleave', () => { if (--dragN <= 0) { dragN = 0; $('drop').hidden = true; } });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); dragN = 0; $('drop').hidden = true; openFile(e.dataTransfer.files[0]); });

// ---------- picking: click a part in either view ----------
function pickAt(R, items, x, y) {
  const v = R.lastView; if (!v) return null; const r = R.canvas.getBoundingClientRect();
  const nx = (x - r.left)/r.width*2 - 1, ny = 1 - (y - r.top)/r.height*2, Vi = invFull(v.V);
  const un = (z) => { const p = [nx, ny, z, 1], o = [0,1,2,3].map(i => Vi[4*i]*p[0] + Vi[4*i+1]*p[1] + Vi[4*i+2]*p[2] + Vi[4*i+3]*p[3]); return o.slice(0, 3).map(t => t/o[3]); };
  const a = un(-1), b = un(1); let best = null;
  for (const it of items) { if (it.i == null) continue; const Mi = inv4(it.M), o = xf(Mi, a), e = xf(Mi, b), d = [e[0]-o[0], e[1]-o[1], e[2]-o[2]];
    const p = ASM.parts[it.i]; if (!rayBox(o, d, p.box)) continue;
    for (let t = 0; t < p.f.length; t += 3) { const h = rayTri(o, d, p.v, p.f, t); if (h < (best?.t ?? Infinity)) best = {t: h, i: it.i}; } }
  return best?.i ?? null;
}

// ---------- orbit / pan / zoom ----------
function orbit(c, cam, tgt, lim, onClick) {
  const pts = new Map(); let pinch = 0, mid = null, panning = false, moved = 0;
  const pan = (dx, dy) => { const C = cam(), T = tgt(), k = 2*C.d*Math.tan(.25)/c.clientHeight;
    const f = [-Math.cos(C.e)*Math.cos(C.a), -Math.cos(C.e)*Math.sin(C.a), -Math.sin(C.e)];
    let r = [f[1], -f[0], 0]; const rl = Math.hypot(...r) || 1; r = r.map(x => x/rl);
    const u = [r[1]*f[2]-r[2]*f[1], r[2]*f[0]-r[0]*f[2], r[0]*f[1]-r[1]*f[0]];
    for (let i = 0; i < 3; i++) T[i] += (-r[i]*dx + u[i]*dy)*k; };
  c.addEventListener('pointerdown', e => { if (e.button === 1) e.preventDefault(); c.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, [e.clientX, e.clientY]); panning = e.button === 1 || e.shiftKey; mid = null; pinch = 0; moved = 0; });
  c.addEventListener('pointermove', e => { if (!pts.has(e.pointerId)) return; const [x, y] = pts.get(e.pointerId), C = cam();
    moved += Math.abs(e.clientX - x) + Math.abs(e.clientY - y);
    if (pts.size === 1) { if (panning) pan(e.clientX-x, e.clientY-y); else { C.a -= (e.clientX-x)*.008; C.e = Math.min(1.5, Math.max(-1.5, C.e + (e.clientY-y)*.008)); } }
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (pts.size === 2) { const [p, q] = [...pts.values()], d = Math.hypot(p[0]-q[0], p[1]-q[1]), m = [(p[0]+q[0])/2, (p[1]+q[1])/2]; const [lo, hi] = lim();
      if (pinch) C.d = Math.min(hi, Math.max(lo, C.d*pinch/d)); pinch = d; if (mid) pan(m[0]-mid[0], m[1]-mid[1]); mid = m; }
    dirty = true; });
  const up = e => { if (pts.size === 1 && moved < 5 && e.type === 'pointerup' && e.button === 0) onClick(e.clientX, e.clientY, e); pts.delete(e.pointerId); pinch = 0; mid = null; };
  c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
  c.addEventListener('auxclick', e => e.preventDefault());
  c.addEventListener('wheel', e => { e.preventDefault(); const C = cam(), [lo, hi] = lim(); C.d = Math.min(hi, Math.max(lo, C.d*Math.exp(e.deltaY*.001))); dirty = true; }, {passive: false});
  new ResizeObserver(() => dirty = true).observe(c);
}

// ---------- layout: tabs and the view switch (remembered in this browser) ----------
const UIK = 'woodshop.ui.v2', UI = {tab: 'parts', view: matchMedia('(max-width:820px)').matches ? 'asm' : 'both', ...LS.get(UIK, {})};
const TABS = [...document.querySelectorAll('[role=tab]')];
function showTab(id, focus) {
  for (const t of TABS) { const on = t.id === 'tab-' + id; t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1; $(t.getAttribute('aria-controls')).hidden = !on; if (on && focus) t.focus(); }
  UI.tab = id; LS.set(UIK, UI); }
for (const t of TABS) {
  t.addEventListener('click', () => showTab(t.id.slice(4)));
  t.addEventListener('keydown', e => { const i = TABS.indexOf(t), d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (d) { e.preventDefault(); showTab(TABS[(i + d + TABS.length) % TABS.length].id.slice(4), true); } }); }
function showView(v) { $('views').dataset.view = v; for (const b of $('viewsw').children) b.setAttribute('aria-pressed', b.dataset.v === v); UI.view = v; LS.set(UIK, UI); dirty = true; }
for (const b of $('viewsw').children) b.addEventListener('click', () => showView(b.dataset.v));
if (UI.tstep) $('tstep').value = UI.tstep;
showTab(TABS.some(t => t.id === 'tab-' + UI.tab) ? UI.tab : 'parts'); showOpts(!!UI.lopts); showView(['asm', 'both', 'log'].includes(UI.view) ? UI.view : 'both');

// ---------- band colours: click a swatch in the key ----------
const COLDEF = {e: '#9a5a28', l: '#e6bd82'}, CK = 'woodshop.colors.v1';
const hexrgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i+2), 16)/255);
let COL = {...COLDEF}; { const c = LS.get(CK, LS.get('kumikoTuner.colors.v1', null)); if (c && /^#[0-9a-f]{6}$/i.test(c.e) && /^#[0-9a-f]{6}$/i.test(c.l)) COL = c; }
function setColours(c, keep = true) {
  COL = {...c}; colors = {early: hexrgb(COL.e), late: hexrgb(COL.l)};
  $('col_e').value = COL.e; $('col_l').value = COL.l; $('sw_e').style.background = COL.e; $('sw_l').style.background = COL.l;
  $('col_reset').hidden = COL.e === COLDEF.e && COL.l === COLDEF.l; if (keep) LS.set(CK, COL); dirty = true;
}
for (const k of ['e', 'l']) $('col_'+k).addEventListener('input', e => setColours({...COL, [k]: e.target.value}));
$('col_reset').addEventListener('click', () => setColours(COLDEF));
setColours(COL, false);

// ---------- menu and dialogs ----------
const menu = $('menu'), menub = $('menub');
// desktop: the actions sit in the header; phone: they fold into the menu button
const narrow = matchMedia('(max-width:820px)');
const menuShow = on => { menu.hidden = !on; menub.setAttribute('aria-expanded', on); if (on && narrow.matches) menu.querySelector('button').focus(); };
let opener = null;
menub.addEventListener('click', () => menuShow(menu.hidden));
menu.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; menuShow(false); opener = narrow.matches ? menub : b;
  if (b.dataset.act === 'open') return $('file').click();
  const d = $(b.dataset.open);
  if (d.id === 'dsave') { $('sname').value = curName; $('snames').innerHTML = savedList().map(x => `<option value="${esc(x.name)}">`).join(''); }
  if (d.id === 'dload') { armed = null; $('loadnote').textContent = ''; savedUI(); }
  d.showModal(); d.querySelector('input,#saved .pick,.btn')?.focus(); if (d.id === 'dsave') $('sname').select(); });
menu.addEventListener('keydown', e => { const it = [...menu.querySelectorAll('button')], i = it.indexOf(document.activeElement);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); it[(i + (e.key === 'ArrowDown' ? 1 : it.length-1)) % it.length].focus(); }
  else if (e.key === 'Escape') { menuShow(false); menub.focus(); } });
document.addEventListener('pointerdown', e => { if (!menu.hidden && !e.target.closest('#menu, #menub')) menuShow(false); });
for (const d of document.querySelectorAll('dialog')) {
  d.addEventListener('click', e => { const r = d.getBoundingClientRect();
    const out = e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom);
    if (out || e.target.closest('[data-close]')) d.close(); });
  d.addEventListener('close', () => opener?.focus()); }

// ---------- slider drags: Shift fine-tunes (10x slower) ----------
document.addEventListener('mousedown', e => {
  const r = e.target; if (e.button !== 0 || !r.matches?.('.row input[type=range]') || r.disabled) return;
  e.preventDefault(); r.focus();
  const min = +r.min, max = +r.max, st = r.step, box = r.getBoundingClientRect(), track = Math.max(box.width - 16, 1);
  let v = +r.value, lx = e.clientX;
  const put = () => { r.step = 'any'; r.value = v; r.dispatchEvent(new Event('input', {bubbles: true})); r.step = st; };
  if (!e.shiftKey) { const at = min + (e.clientX - box.left - 8)/track*(max - min), thumb = box.left + 8 + (v - min)/(max - min)*track;
    if (Math.abs(e.clientX - thumb) > 10) { v = Math.min(max, Math.max(min, +(Math.round(at/st)*st).toFixed(4))); put(); } }
  let raw = v;
  const move = m => { raw = Math.min(max, Math.max(min, raw + (m.clientX - lx)/track*(max - min)*(m.shiftKey ? .1 : 1))); lx = m.clientX;
    v = m.shiftKey ? raw : Math.min(max, Math.max(min, +(Math.round(raw/st)*st).toFixed(4))); put(); };
  const up = () => { removeEventListener('mousemove', move); removeEventListener('mouseup', up); r.dispatchEvent(new Event('change', {bubbles: true})); };
  addEventListener('mousemove', move); addEventListener('mouseup', up);
});
// type a value: click the number beside a slider
function editValue(out) {
  const r = $(out.id.slice(0, -1)); if (!r || r.disabled || out.hidden) return;
  const box = document.createElement('input'); box.type = 'number'; box.className = 'num'; box.step = 'any';
  box.value = +(+r.value).toFixed(3); box.setAttribute('aria-label', (r.labels?.[0]?.textContent || 'Value').trim() + ` (${r.min} to ${r.max})`);
  out.hidden = true; out.after(box); box.focus(); box.select();
  let done = false;
  const finish = ok => { if (done) return; done = true; const v = parseFloat(box.value); box.remove(); out.hidden = false;
    if (ok && isFinite(v)) { const st = r.step; r.step = 'any'; r.value = v; r.dispatchEvent(new Event('input', {bubbles: true})); r.dispatchEvent(new Event('change', {bubbles: true})); r.step = st; }
    out.focus(); };
  box.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); finish(true); } else if (e.key === 'Escape') { e.preventDefault(); finish(false); } });
  box.addEventListener('blur', () => finish(true));
}
document.addEventListener('click', e => { const o = e.target.closest('.row output'); if (o) editValue(o); });
document.addEventListener('keydown', e => { const o = e.target.closest?.('.row output'); if (o && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); editValue(o); } });

// ---------- history (this session) and saved layouts (this browser, per assembly) ----------
let curName = '';   // the saved layout this one came from (or was last saved as)
const SK = 'woodshop.saved.v3', LASTK = 'woodshop.last.v3', HMAX = 100;
let H = {list: [], idx: -1};
const snap = () => JSON.parse(JSON.stringify({place: S.place, k: S.k, how: S.how, proc: S.proc, stamp}));
function restore(st) { const c = JSON.parse(JSON.stringify(st)); S.place = c.place; S.k = c.k; S.how = c.how || 'balanced'; S.proc = {...PDEF, ...c.proc}; stamp = c.stamp;
  S.sel = S.sel.filter(i => i < S.place.length); if (!S.sel.length) S.sel = [0];
  LOG = genLog(S.proc); logVer++; chkDirty = true; }
function commit() {
  const st = snap(), js = JSON.stringify(st); if (H.list[H.idx] && JSON.stringify(H.list[H.idx]) === js) return;
  H.list = H.list.slice(0, H.idx + 1); H.list.push(st); if (H.list.length > HMAX) H.list.shift(); H.idx = H.list.length - 1;
  LS.set(LASTK, {asm: ASM.key, state: st}); histUI();
}
function step(d) { const i = H.idx + d; if (i < 0 || i >= H.list.length) return; H.idx = i; restore(H.list[i]); LS.set(LASTK, {asm: ASM.key, state: H.list[i]}); histUI(); update(); }
function histUI() { $('undo').disabled = H.idx <= 0; $('redo').disabled = H.idx >= H.list.length - 1; }
$('undo').addEventListener('click', () => step(-1)); $('redo').addEventListener('click', () => step(1));
addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.target.matches?.('input[type=text], input[type=number], textarea')) return;
  const k = e.key.toLowerCase(); if (k === 'z') { e.preventDefault(); step(e.shiftKey ? 1 : -1); } else if (k === 'y') { e.preventDefault(); step(1); }
});
const savedAll = () => LS.get(SK, []), savedList = () => savedAll().filter(x => x.asm === ASM?.key);
let armed = null;
function savedUI() {
  const L = savedList();
  $('saved').innerHTML = L.length ? L.map(x => `<li><button class="pick" data-load="${esc(x.name)}" title="Load this layout"><b>${esc(x.name)}</b><small>${esc(new Date(x.at).toLocaleString([], {dateStyle: 'medium', timeStyle: 'short'}))}</small></button>`
    + `<button class="ib del${armed === x.name ? ' armed' : ''}" data-del="${esc(x.name)}" aria-label="${armed === x.name ? 'Click again to delete' : 'Delete'} ${esc(x.name)}" title="${armed === x.name ? 'Click again to delete' : 'Delete'}"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg></button></li>`).join('')
    : '<li class="note">Nothing saved yet</li>';
}
$('saveform').addEventListener('submit', e => { e.preventDefault();
  const name = $('sname').value.trim(); if (!name) { $('sname').focus(); return; } curName = name;
  const L = savedAll().filter(x => !(x.asm === ASM.key && x.name === name)); L.unshift({name, asm: ASM.key, at: Date.now(), state: snap()});
  if (LS.set(SK, L)) $('dsave').close(); else $('savenote').textContent = 'This browser would not store it (storage is full or blocked).'; });
$('saved').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.load != null) { const x = savedList().find(x => x.name === b.dataset.load); if (x) { restore(x.state); curName = x.name; commit(); update(); armed = null; $('dload').close(); return; } }
  else if (b.dataset.del != null) { const nm = b.dataset.del;
    if (armed === nm) { LS.set(SK, savedAll().filter(x => !(x.asm === ASM.key && x.name === nm))); armed = null; if (curName === nm) curName = ''; $('loadnote').textContent = `Deleted “${nm}”.`; }
    else { armed = nm; setTimeout(() => { if (armed === nm) { armed = null; savedUI(); } }, 3000); } }
  savedUI(); });

// ---------- start ----------
try {
  asmR = makeRenderer($('gl')); logR = makeRenderer($('logv'));
  const mod = e => e.shiftKey || e.ctrlKey || e.metaKey;
  orbit($('gl'), () => S.cam, () => S.tgt ||= [...(ASM?.centre || [0,0,0])], () => [ASM ? ASM.size*.4 : 20, ASM ? ASM.size*10 : 3000], (x, y, e) => select(pickAt(asmR, asmItems(), x, y), mod(e)));
  orbit($('logv'), () => S.lcam, () => S.ltgt ||= blockCentre(), () => [40, 4000], (x, y, e) => { if (S.boards) select(pickAt(logR, logItems().items, x, y), mod(e)); });
  LOG = genLog(S.proc); requestAnimationFrame(frame);
  window.woodshop = {state: () => S, asm: () => ASM, checks: () => checks(), repack: () => repack().then(() => { commit(); update(); })};
  await loadSample();
} catch (err) { status('Could not start: ' + (err.message || err), true); console.error(err); }
