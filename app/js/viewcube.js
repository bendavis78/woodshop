// A view cube, as in CAD programs: it turns with the camera; click a face, an edge or a corner to look from
// there, or drag it to turn the view. Each face is split 3×3 (a wider middle): the middle is the face, the sides its
// edges, the corners the cube's corners.
// names[k] = labels of the faces [+x, -x, +y, -y, +z, -z]; cam() = {a, e}; look(dir) turns the camera to look
// from direction dir; turn(dx, dy) orbits by pixels.
const FACES = [   // normal n, right fu, up fv as seen from outside (fu × fv = n)
  {n: [1,0,0], fu: [0,1,0], fv: [0,0,1]}, {n: [-1,0,0], fu: [0,-1,0], fv: [0,0,1]},
  {n: [0,1,0], fu: [-1,0,0], fv: [0,0,1]}, {n: [0,-1,0], fu: [1,0,0], fv: [0,0,1]},
  {n: [0,0,1], fu: [1,0,0], fv: [0,1,0]}, {n: [0,0,-1], fu: [1,0,0], fv: [0,-1,0]}];
const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
// the face's middle region reaches ±MID (of ±1): bigger than a third, so the face is the easiest target
const MID = .45;
// where a face region looks from (a face, an edge or a corner), as a key
const dirOf = (F, x, y) => F.n.map((v, i) => v + F.fu[i]*x + F.fv[i]*y).join();

export function makeCube(cv, names, cam, look, turn) {
  const ctx = cv.getContext('2d'); let hov = null, drawn = null;
  function basis() { const {a, e} = cam(), eye = [Math.cos(e)*Math.cos(a), Math.cos(e)*Math.sin(a), Math.sin(e)];
    let s = [-eye[1], eye[0], 0]; const l = Math.hypot(...s) || 1; s = s.map(x => x/l);   // same as viewMat's right
    const f = eye.map(x => -x), u = [s[1]*f[2]-s[2]*f[1], s[2]*f[0]-s[0]*f[2], s[0]*f[1]-s[1]*f[0]];
    return {eye, s, u}; }
  function draw() {
    const dpr = Math.min(devicePixelRatio, 2), W = cv.clientWidth, H = cv.clientHeight;
    if (cv.width !== Math.round(W*dpr)) { cv.width = Math.round(W*dpr); cv.height = Math.round(H*dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    const {eye, s, u} = basis(), K = W*.3, o = [W/2, H/2], P = p => [o[0] + K*dot(p, s), o[1] - K*dot(p, u)];
    drawn = [];
    FACES.forEach((F, k) => { const vis = dot(F.n, eye); if (vis < .02) return;
      const O = P(F.n), U = P(F.fu).map((x, i) => x - o[i]), V = P(F.fv).map((x, i) => x - o[i]);
      const at = (x, y) => [O[0] + U[0]*x + V[0]*y, O[1] + U[1]*x + V[1]*y];
      drawn.push({k, F, O, U, V});
      ctx.beginPath(); [[-1,-1],[1,-1],[1,1],[-1,1]].forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](...at(x, y))); ctx.closePath();
      const sh = Math.round(34 + 20*vis); ctx.fillStyle = `rgb(${sh + 8},${sh},${sh - 6})`; ctx.fill();
      ctx.strokeStyle = '#8a7462'; ctx.lineWidth = 1; ctx.stroke();
      // the hovered spot lit on every face it shows on (an edge on two faces, a corner on three)
      if (hov) for (const ry of [-1, 0, 1]) for (const rx of [-1, 0, 1]) { if (dirOf(F, rx, ry) !== hov.dir) continue;
        const ex = v => v < 0 ? [-1, -MID] : v > 0 ? [MID, 1] : [-MID, MID], [a0, a1] = ex(rx), [b0, b1] = ex(ry);
        ctx.beginPath(); [[a0,b0],[a1,b0],[a1,b1],[a0,b1]].forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](...at(x, y))); ctx.closePath();
        ctx.fillStyle = '#e0531fb0'; ctx.fill(); }
      // the label lies on the face
      ctx.save(); ctx.transform(U[0]/40, U[1]/40, -V[0]/40, -V[1]/40, O[0], O[1]);   // 40 units = half a face
      ctx.font = `600 ${names[k].length > 4 ? 21 : 25}px Inter, system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f1e7da'; ctx.fillText(names[k], 0, 1.5); ctx.restore(); });
  }
  // the face region under a point: {k, x, y} with x, y in -1, 0, 1
  function at(px, py) { if (!drawn) return null;
    for (const d of drawn) { const det = d.U[0]*d.V[1] - d.U[1]*d.V[0]; if (Math.abs(det) < 1e-6) continue;
      const qx = px - d.O[0], qy = py - d.O[1], x = (qx*d.V[1] - qy*d.V[0])/det, y = (d.U[0]*qy - d.U[1]*qx)/det;
      if (Math.abs(x) <= 1 && Math.abs(y) <= 1) { const r = v => v < -MID ? -1 : v > MID ? 1 : 0, h = {k: d.k, x: r(x), y: r(y), F: d.F}; h.dir = dirOf(d.F, h.x, h.y); return h; } }
    return null; }
  let down = null, moved = 0;
  const pos = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  cv.addEventListener('pointerdown', e => { if (e.button !== 0) return; cv.setPointerCapture(e.pointerId); down = [e.clientX, e.clientY]; moved = 0; });
  cv.addEventListener('pointermove', e => {
    if (down) { moved += Math.abs(e.clientX - down[0]) + Math.abs(e.clientY - down[1]); if (moved > 4) { turn(e.clientX - down[0], e.clientY - down[1]); hov = null; } down = [e.clientX, e.clientY]; return; }
    const h = at(...pos(e)); if (h?.dir !== hov?.dir) { hov = h; draw(); } });
  cv.addEventListener('pointerleave', () => { if (hov) { hov = null; draw(); } });
  const up = e => { if (!down) return; down = null; if (moved > 4 || e.type !== 'pointerup') return;
    const h = at(...pos(e)); if (!h) return; const {n, fu, fv} = h.F; look(n.map((x, i) => x + fu[i]*h.x + fv[i]*h.y)); };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  return {draw};
}

// turn a camera {a, e} toward look direction dir (from the target to the eye) over a moment
export function tween(cam, dir, redraw, ms = 220) {
  const l = Math.hypot(...dir), e1 = Math.max(-1.5, Math.min(1.5, Math.asin(dir[2]/l)));
  let a1 = Math.hypot(dir[0], dir[1]) < 1e-6 ? -Math.PI/2 : Math.atan2(dir[1], dir[0]);
  const a0 = cam.a, e0 = cam.e; a1 = a0 + ((a1 - a0 + 3*Math.PI) % (2*Math.PI) - Math.PI); const t0 = performance.now();
  const step = t => { const k = Math.min(1, (t - t0)/ms), q = k*k*(3 - 2*k); cam.a = a0 + (a1 - a0)*q; cam.e = e0 + (e1 - e0)*q; redraw(); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
