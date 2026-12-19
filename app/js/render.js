// WebGL2 preview: every visible surface works out its band from its own position in the log (FIELD_GLSL).
import {FIELD_GLSL, LOGR, LOGH, barkMesh} from './log.js';
import {m4} from './mat.js';

const VS = `#version 300 es
in vec3 p; uniform mat4 uV, uM; out vec3 dp;
void main(){ dp = (uM*vec4(p, 1.)).xyz; gl_Position = uV*vec4(dp, 1.); }`;
const LIGHT = `
vec3 shade(vec3 col, vec3 dp, vec3 eye) {
  vec3 n = normalize(cross(dFdx(dp), dFdy(dp))); if (dot(n, eye-dp) < 0.) n = -n;
  vec3 L = normalize(vec3(.45,-.6,.75)); float df = .55+.45*max(dot(n,L),0.)+.15*max(dot(n,normalize(vec3(-.6,.4,.3))),0.);
  return pow(col*df, vec3(1./1.1));
}`;
const FS = `#version 300 es
precision highp float; precision highp int;
in vec3 dp; uniform vec3 uEye, uEarly, uLate, uOut; uniform vec4 uTint; uniform mat4 uLogInv; uniform float uCut, uDpr, uPlain, uId; uniform int uPat;
out vec4 o;
${FIELD_GLSL}
${LIGHT}
// overlay patterns, in screen pixels: 1 stripes, 2 cross-hatch, 3 dots; the wood shows between the marks
bool mark(int k) {
  vec2 q = gl_FragCoord.xy/uDpr;
  if (k == 1) return mod(q.x + q.y, 9.) < 3.;
  if (k == 2) return mod(q.x + q.y, 9.) < 1.6 || mod(q.x - q.y, 9.) < 1.6;
  vec2 c = mod(q, 7.) - 3.5; return dot(c, c) < 3.2;
}
void main(){
  if (uPat > 0 && !mark(uPat)) discard;
  vec3 p = (uLogInv*vec4(dp, 1.)).xyz;
  float rho = rhoOf(p); bool out_ = rho > uR || abs(p.z) > uHalf;
  if (out_ && uCut > .5) discard;
  if (uId >= 0.) { o = vec4(mod(uId, 256.)/255., floor(uId/256.)/255., 0., 1.); return; }   // the outline's id pass
  vec2 b = bandOf(rho); float fw = max(fwidth(rho), 1e-4);
  bool early = int(b.x) % 2 == 1;
  vec3 a = early ? uEarly : uLate, c = early ? uLate : uEarly;
  vec3 col = out_ ? uOut : mix(c, a, .5 + .5*clamp(b.y/fw, 0., 1.));   // band edges antialiased over one pixel
  if (uPlain > .5) col = mix(uLate, uEarly, .3);   // an untreated surface: the material, no figure
  col *= uCut > .5 ? .8 : 1.; col = mix(col, uTint.rgb, uTint.a);
  o = vec4(shade(col, dp, uEye), 1.);
}`;
const SFS = `#version 300 es
precision highp float;
in vec3 dp; uniform vec3 uEye; out vec4 o;
void main(){   // the bark: see-through, stronger where the surface turns away (the log's outline)
  vec3 n = normalize(cross(dFdx(dp), dFdy(dp))); float g = 1. - abs(dot(n, normalize(uEye-dp)));
  o = vec4(vec3(.93,.78,.58), .07 + .55*g*g*g);
}`;

// part outlines: a pass draws each part's id (0: no part), then a screen pass darkens the pixels whose neighbours
// hold another id, so only the edges between parts (and their silhouettes) are drawn, not the parts' own details
const QVS = `#version 300 es
void main(){ vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1)*4. - 1.; gl_Position = vec4(q, 0., 1.); }`;
const OFS = `#version 300 es
precision highp float;
uniform sampler2D uIds; uniform vec4 uLine; out vec4 o;
void main(){
  ivec2 q = ivec2(gl_FragCoord.xy), m = textureSize(uIds, 0) - 1; vec4 c = texelFetch(uIds, q, 0); float n = 0.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++)
    if (texelFetch(uIds, clamp(q + ivec2(x, y), ivec2(0), m), 0) != c) n += (x == 0 || y == 0) ? 1. : .5;
  if (n == 0.) discard;
  o = vec4(uLine.rgb, uLine.a*min(n/2., 1.));
}`;
const LINE = [.05, .035, .025, .6];

export function makeRenderer(canvas) {
  const gl = canvas.getContext('webgl2', {antialias: true});
  if (!gl) throw new Error('This browser has no WebGL2.');
  const sh = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
  const prog = fs => { const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const locs = {}; return {p, U: n => locs[n] ??= gl.getUniformLocation(p, n)}; };
  const P = prog(FS), B = prog(SFS), btex = gl.createTexture();
  const qprog = () => { const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, QVS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, OFS)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); return p; };
  let O = null, ids = null;   // made on first use: only the log view draws outlines
  let vaos = [], overs = new Map(), logVer = -1, barkVer = -1, bark = null;
  const R = {gl, canvas,
    setParts(parts) {
      for (const x of vaos) { gl.deleteVertexArray(x.vao); gl.deleteBuffer(x.vb); gl.deleteBuffer(x.ib); }
      vaos = parts.map(p => { const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
        const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, p.v, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
        const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, p.f, gl.STATIC_DRAW);
        gl.bindVertexArray(null); return {vao, vb, ib, n: p.f.length}; });
    },
    drawPart(i) { const x = vaos[i]; if (!x) return; gl.bindVertexArray(x.vao); gl.drawElements(gl.TRIANGLES, x.n, gl.UNSIGNED_INT, 0); },
    // extra meshes drawn over the parts (joints, excluded faces): key -> {v, f}, or null to drop it
    setOverlay(key, m) {
      const o = overs.get(key); if (o) { gl.deleteVertexArray(o.vao); gl.deleteBuffer(o.vb); gl.deleteBuffer(o.ib); overs.delete(key); }
      if (!m || !m.f.length) return;
      const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
      const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, m.v, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.f, gl.STATIC_DRAW);
      gl.bindVertexArray(null); overs.set(key, {vao, vb, ib, n: m.f.length});
    },
    hasOverlay: key => overs.has(key),
    drawOverlay(key) { const x = overs.get(key); if (!x) return; gl.bindVertexArray(x.vao); gl.drawElements(gl.TRIANGLES, x.n, gl.UNSIGNED_INT, 0); },
    quads: (() => { const vao = gl.createVertexArray(); gl.bindVertexArray(vao); const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb);
      gl.bufferData(gl.ARRAY_BUFFER, 18*3*4, gl.DYNAMIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      gl.bindVertexArray(null); return {vao, vb}; })(),
    // items: [{i: part, M: source -> display, draw(), tint, cut, log: display -> log}]; shell: log -> display, or null; outline: draw the parts' outlines
    render({V, eye, items, shell, log, logVer: ver, colors, cull, outline}) {
      begin(gl, canvas);
      gl.useProgram(P.p); const U = P.U;
      if (logVer !== ver) { logVer = ver; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, btex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, log.B.length, 1, 0, gl.RED, gl.FLOAT, log.B); }
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, btex); gl.uniform1i(U('uB'), 0); gl.uniform1i(U('uN'), log.B.length);
      gl.uniform3fv(U('uH'), log.H); gl.uniform3fv(U('uP'), log.P); gl.uniform1f(U('uKink'), log.kink); gl.uniform1f(U('uR'), LOGR); gl.uniform1f(U('uHalf'), LOGH);
      gl.uniform3fv(U('uEarly'), colors.early); gl.uniform3fv(U('uLate'), colors.late); gl.uniform3fv(U('uOut'), colors.out);
      gl.uniformMatrix4fv(U('uV'), true, new Float32Array(V)); gl.uniform3fv(U('uEye'), eye); gl.uniform1f(U('uDpr'), Math.min(devicePixelRatio, 2));
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.depthFunc(gl.LESS); cull ? gl.enable(gl.CULL_FACE) : gl.disable(gl.CULL_FACE);
      const pass = idPass => { for (const it of items) { if (idPass && it.over) continue;
        gl.uniformMatrix4fv(U('uM'), true, new Float32Array(it.M)); gl.uniformMatrix4fv(U('uLogInv'), true, new Float32Array(it.log));
        gl.uniform4fv(U('uTint'), it.tint || [0,0,0,0]); gl.uniform1f(U('uCut'), it.cut ? 1 : 0); gl.uniform1i(U('uPat'), it.pat || 0); gl.uniform1f(U('uPlain'), it.plain ? 1 : 0);
        gl.uniform1f(U('uId'), idPass ? (it.i ?? -1) + 1 : -1);
        if (it.over) { gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-1, -2); gl.depthFunc(gl.LEQUAL); }
        it.draw();
        if (it.over) { gl.disable(gl.POLYGON_OFFSET_FILL); gl.depthFunc(gl.LESS); } } };
      if (outline) {
        const W = canvas.width, H = canvas.height;
        if (!ids) { O = qprog(); ids = {fb: gl.createFramebuffer(), tex: gl.createTexture(), depth: gl.createRenderbuffer(), vao: gl.createVertexArray(), W: 0, H: 0}; }
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, ids.tex);
        if (ids.W !== W || ids.H !== H) { ids.W = W; ids.H = H;
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
          gl.bindRenderbuffer(gl.RENDERBUFFER, ids.depth); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, W, H);
          gl.bindFramebuffer(gl.FRAMEBUFFER, ids.fb);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, ids.tex, 0);
          gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, ids.depth); }
        gl.bindFramebuffer(gl.FRAMEBUFFER, ids.fb); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        pass(true);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      }
      pass(false);
      if (outline) {
        gl.useProgram(O); gl.uniform1i(gl.getUniformLocation(O, 'uIds'), 1); gl.uniform4fv(gl.getUniformLocation(O, 'uLine'), LINE);
        gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.bindVertexArray(ids.vao); gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST);
      }
      if (shell) {
        if (barkVer !== ver) { const b = barkMesh(log); barkVer = ver;
          if (!bark) { bark = {vao: gl.createVertexArray(), vb: gl.createBuffer(), ib: gl.createBuffer()}; gl.bindVertexArray(bark.vao);
            gl.bindBuffer(gl.ARRAY_BUFFER, bark.vb); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bark.ib); }
          gl.bindVertexArray(bark.vao); gl.bindBuffer(gl.ARRAY_BUFFER, bark.vb); gl.bufferData(gl.ARRAY_BUFFER, b.v, gl.STATIC_DRAW);
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bark.ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, b.i, gl.STATIC_DRAW); bark.n = b.i.length; }
        gl.useProgram(B.p); gl.uniformMatrix4fv(B.U('uV'), true, new Float32Array(V)); gl.uniform3fv(B.U('uEye'), eye);
        gl.uniformMatrix4fv(B.U('uM'), true, new Float32Array(shell));
        gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); gl.disable(gl.CULL_FACE);
        gl.bindVertexArray(bark.vao); gl.drawElements(gl.TRIANGLES, bark.n, gl.UNSIGNED_INT, 0);
        gl.disable(gl.BLEND); gl.depthMask(true);
      }
      gl.bindVertexArray(null);
    }};
  return R;
}
function begin(gl, c) {
  const dpr = Math.min(devicePixelRatio, 2), W = Math.round(c.clientWidth*dpr), H = Math.round(c.clientHeight*dpr);
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  gl.viewport(0, 0, W, H); gl.clearColor(.106, .082, .067, 1); gl.depthMask(true); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
}

// Orbit camera. cam = {a: azimuth, e: elevation, d: distance}; ortho keeps the eye outside the log.
export function viewMat(canvas, cam, tgt, far, ortho) {
  const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1, {a, e, d} = cam, de = ortho ? Math.max(1500, 4*d) : d;
  const eye = [tgt[0]+de*Math.cos(e)*Math.cos(a), tgt[1]+de*Math.cos(e)*Math.sin(a), tgt[2]+de*Math.sin(e)];
  const f = [tgt[0]-eye[0], tgt[1]-eye[1], tgt[2]-eye[2]], fl = Math.hypot(...f); f.forEach((x, i) => f[i] = x/fl);
  let s = [f[1], -f[0], 0]; const sl = Math.hypot(...s) || 1; s = s.map(x => x/sl);
  const u = [s[1]*f[2]-s[2]*f[1], s[2]*f[0]-s[0]*f[2], s[0]*f[1]-s[1]*f[0]];
  const V = [s[0],s[1],s[2],-(s[0]*eye[0]+s[1]*eye[1]+s[2]*eye[2]), u[0],u[1],u[2],-(u[0]*eye[0]+u[1]*eye[1]+u[2]*eye[2]), -f[0],-f[1],-f[2],(f[0]*eye[0]+f[1]*eye[1]+f[2]*eye[2]), 0,0,0,1];
  const asp = w/h, t = 1/Math.tan(.25)*Math.min(1, asp/1.4), n = Math.max(1, d/200);   // narrow panes keep the width in view
  if (ortho) { const o = t/d, nn = 10, ff = de*2 + 2000;
    return {V: m4([o/asp,0,0,0, 0,o,0,0, 0,0,-2/(ff-nn),-(ff+nn)/(ff-nn), 0,0,0,1], V), eye, ortho: true, f}; }
  return {V: m4([t/asp,0,0,0, 0,t,0,0, 0,0,(far+n)/(n-far),2*far*n/(n-far), 0,0,-1,0], V), eye, f};
}

// general 4x4 inverse (for unprojecting clicks)
export function invFull(m) {
  const a = m, inv = new Array(16);
  inv[0] = a[5]*a[10]*a[15]-a[5]*a[11]*a[14]-a[9]*a[6]*a[15]+a[9]*a[7]*a[14]+a[13]*a[6]*a[11]-a[13]*a[7]*a[10];
  inv[4] = -a[4]*a[10]*a[15]+a[4]*a[11]*a[14]+a[8]*a[6]*a[15]-a[8]*a[7]*a[14]-a[12]*a[6]*a[11]+a[12]*a[7]*a[10];
  inv[8] = a[4]*a[9]*a[15]-a[4]*a[11]*a[13]-a[8]*a[5]*a[15]+a[8]*a[7]*a[13]+a[12]*a[5]*a[11]-a[12]*a[7]*a[9];
  inv[12] = -a[4]*a[9]*a[14]+a[4]*a[10]*a[13]+a[8]*a[5]*a[14]-a[8]*a[6]*a[13]-a[12]*a[5]*a[10]+a[12]*a[6]*a[9];
  inv[1] = -a[1]*a[10]*a[15]+a[1]*a[11]*a[14]+a[9]*a[2]*a[15]-a[9]*a[3]*a[14]-a[13]*a[2]*a[11]+a[13]*a[3]*a[10];
  inv[5] = a[0]*a[10]*a[15]-a[0]*a[11]*a[14]-a[8]*a[2]*a[15]+a[8]*a[3]*a[14]+a[12]*a[2]*a[11]-a[12]*a[3]*a[10];
  inv[9] = -a[0]*a[9]*a[15]+a[0]*a[11]*a[13]+a[8]*a[1]*a[15]-a[8]*a[3]*a[13]-a[12]*a[1]*a[11]+a[12]*a[3]*a[9];
  inv[13] = a[0]*a[9]*a[14]-a[0]*a[10]*a[13]-a[8]*a[1]*a[14]+a[8]*a[2]*a[13]+a[12]*a[1]*a[10]-a[12]*a[2]*a[9];
  inv[2] = a[1]*a[6]*a[15]-a[1]*a[7]*a[14]-a[5]*a[2]*a[15]+a[5]*a[3]*a[14]+a[13]*a[2]*a[7]-a[13]*a[3]*a[6];
  inv[6] = -a[0]*a[6]*a[15]+a[0]*a[7]*a[14]+a[4]*a[2]*a[15]-a[4]*a[3]*a[14]-a[12]*a[2]*a[7]+a[12]*a[3]*a[6];
  inv[10] = a[0]*a[5]*a[15]-a[0]*a[7]*a[13]-a[4]*a[1]*a[15]+a[4]*a[3]*a[13]+a[12]*a[1]*a[7]-a[12]*a[3]*a[5];
  inv[14] = -a[0]*a[5]*a[14]+a[0]*a[6]*a[13]+a[4]*a[1]*a[14]-a[4]*a[2]*a[13]-a[12]*a[1]*a[6]+a[12]*a[2]*a[5];
  inv[3] = -a[1]*a[6]*a[11]+a[1]*a[7]*a[10]+a[5]*a[2]*a[11]-a[5]*a[3]*a[10]-a[9]*a[2]*a[7]+a[9]*a[3]*a[6];
  inv[7] = a[0]*a[6]*a[11]-a[0]*a[7]*a[10]-a[4]*a[2]*a[11]+a[4]*a[3]*a[10]+a[8]*a[2]*a[7]-a[8]*a[3]*a[6];
  inv[11] = -a[0]*a[5]*a[11]+a[0]*a[7]*a[9]+a[4]*a[1]*a[11]-a[4]*a[3]*a[9]-a[8]*a[1]*a[7]+a[8]*a[3]*a[5];
  inv[15] = a[0]*a[5]*a[10]-a[0]*a[6]*a[9]-a[4]*a[1]*a[10]+a[4]*a[2]*a[9]+a[8]*a[1]*a[6]-a[8]*a[2]*a[5];
  const det = a[0]*inv[0]+a[1]*inv[4]+a[2]*inv[8]+a[3]*inv[12];
  return inv.map(x => x/det);
}
