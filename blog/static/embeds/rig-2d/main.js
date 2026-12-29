// 겹마다 그물을 씌우고, 그물의 점을 "잰 거리 × 돌린 정도" 만큼 옮긴다. 글에서 설명하는 원리만 남긴 것이다.
import { POINTS, STRANDS, faceTurn, hairTurn, rearTurn, table } from './turn.js';

const W = 864, H = 1152, CX = 432, $ = (id) => document.getElementById(id);
const show = new URLSearchParams(location.search).get('show') ?? 'net';
const VIEW = {
  layers: { label: '합치기와 분리하기', ends: ['합치기', '분리하기'], min: 0, max: 1, at: 1, alt: '뒷머리, 몸, 눈알, 얼굴, 머리카락, 안경 여섯 겹을 벌려 놓은 그림' },
  net: { label: '돌린 정도', min: -1, max: 1, at: 0.8, alt: '그물의 점이 옮겨 가면서 그림이 함께 휘는 모습' },
  goal: { label: '돌린 정도', min: 0, max: 1, at: 0.5, alt: '얼굴과 머리카락의 점마다 옮겨 갈 자리를 화살표로 그린 그림' },
  flat: { label: '돌린 정도', min: -1, max: 1, at: 1, alt: '왼쪽은 그림을 통째로 돌린 것, 오른쪽은 점마다 측정한 만큼 당긴 것' },
}[show];
const pic = $('pic'), ink = $('ink'), knob = $('k'), out = document.querySelector('output');
pic.setAttribute('aria-label', VIEW.alt); document.querySelector('label').textContent = VIEW.label;
Object.assign(knob, { min: VIEW.min, max: VIEW.max, step: 0.01 }); knob.value = VIEW.at;

// ── 겹 ──
const stand = (y) => 0.14 + 0.40 * Math.min(1, Math.max(0, (890 - y) / 120)), still = (x, y) => [14 * stand(y), 0, -14 * stand(y), 0];
/** 안경은 휘지 않는 물건이라 점마다 재지 않고 정말로 돌린다 */
const rigid = (x, y) => { const one = (a) => { const g = x - CX, d = 198 - 0.18 * (Math.hypot(g, 30) - 30), c = Math.cos(a), s = Math.sin(a), z = (d + 70) * c - g * s, m = 268 * s, k = (1 - (d - 198) / 1500) / (1 - (z - 268 * c) / 1500); return [m + (g * c + (d + 70) * s - m) * k - g, (y - 573) * (k - 1)]; }; return [...one(0.5), ...one(-0.5)]; };
/** 앞머리만 조금 늘인 것과 입을 조금 줄인 것(작품과 같은 값) */
const step = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const fringe = (x, y) => [x, y + 22 * (1 - step(196, 214, Math.abs(x - 430))) * Math.min(1, Math.max(0, (y - 230) / 200))];
const lips = (x, y) => { const k = 0.12 * Math.exp(-(((y - 722) / 44) ** 2) - ((x - CX) / 100) ** 4); return [x - k * (x - CX), y - k * (y - 721)]; };
// 얼굴 윤곽선의 [높이, 가운데에서 떨어진 거리]. 고개를 돌리면 먼 쪽 귀는 얼굴 뒤로 숨어야 해서, 윤곽 밖으로 얼마나 나갔는지 잰다
const wide = table([[163, 1], [166, 39], [180, 91], [194, 120], [208, 141], [222, 158], [250, 184], [278, 203], [306, 216], [334, 224], [362, 230], [390, 233], [432, 232], [460, 230], [502, 223], [544, 215], [572, 209], [600, 203], [642, 190], [670, 181], [698, 170], [712, 163], [726, 153], [740, 142], [754, 128], [768, 113], [782, 96], [796, 78], [810, 59], [824, 34], [832, 1]]), RIM = Array.from({ length: 170 }, (_, i) => { const y = 163 + i * 669 / 169; return [wide(y), y]; });
const beyond = (x, y) => { const dx = Math.abs(x - CX); let m = 1e9; for (const [a, b] of RIM) m = Math.min(m, (dx - a) ** 2 + (y - b) ** 2); return Math.sqrt(m) * (y > 163 && y < 832 && dx < wide(y) ? -1 : 1); };
const LAYERS = [
  { name: '뒷머리', file: 'rear', box: [100, 370, 764, 840], cell: 12, turn: rearTurn, head: true },
  { name: '몸', file: 'body', box: [0, 680, 864, 1152], cell: 24, turn: still },
  { name: '눈알', file: 'eyes', box: [225, 470, 640, 570], cell: 8, turn: faceTurn, head: true },
  { name: '얼굴', file: 'face', box: [130, 140, 734, 850], cell: 6, turn: faceTurn, at: lips, ears: beyond, head: true },
  { name: '머리카락', file: 'hair', box: [30, 90, 834, 880], cell: 4, turn: hairTurn, at: fringe, head: true },
  { name: '안경', file: 'glasses', box: [200, 470, 664, 680], cell: 12, turn: rigid, head: true },
];

// ── 그리기 ──
const gl = pic.getContext('webgl2', { antialias: true, premultipliedAlpha: true }), pen = ink.getContext('2d');
if (!gl) { document.querySelector('.stage').insertAdjacentHTML('beforeend', '<div class="fail">WebGL2를 쓸 수 없는 브라우저입니다.</div>'); throw new Error('WebGL2'); }
const shader = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
const prog = gl.createProgram();
gl.attachShader(prog, shader(gl.VERTEX_SHADER, `#version 300 es
in vec2 aAt, aFrom; in vec4 aTurn; in float aEar; uniform float uTurn, uFlat; uniform mat3 uPut; out vec2 vUv; out float vEar;
void main() {
  vec2 p = aAt + abs( uTurn ) * ( uTurn > 0.0 ? aTurn.xy : aTurn.zw );              // 원래 자리 + 돌린 정도 × 잰 거리
  if ( uFlat > 0.0 ) {                                                               // 비교: 그림을 판처럼 통째로 돌린다
    float a = 0.5 * uTurn, x = aAt.x - 432.0, k = 1.0 / ( 1.0 + x * sin( a ) / 1500.0 ); p = vec2( 432.0 + ( x * cos( a ) ) * k + 95.0 * uTurn, 560.0 + ( aAt.y - 560.0 ) * k );
  }
  vEar = uFlat < 0.5 && aFrom.y < 690.0 && ( aFrom.x - 432.0 ) * uTurn > 0.0 ? aEar * smoothstep( 0.10, 0.35, abs( uTurn ) ) : 0.0;
  vUv = aFrom / vec2( 864.0, 1152.0 ); gl_Position = vec4( ( uPut * vec3( p, 1.0 ) ).xy, 0.0, 1.0 );
}`));
gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, `#version 300 es
precision mediump float; in vec2 vUv; in float vEar; uniform sampler2D uMap; out vec4 o; void main() { o = texture( uMap, vUv ) * ( 1.0 - smoothstep( 3.0, 6.0, vEar ) ); }`));
gl.linkProgram(prog); gl.useProgram(prog);
const at = (n) => gl.getUniformLocation(prog, n), uTurn = at('uTurn'), uFlat = at('uFlat'), uPut = at('uPut');
gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);

function mesh({ box: [x0, y0, x1, y1], cell, turn, ears = () => 0, at: move = (x, y) => [x, y] }) {
  const nx = Math.ceil((x1 - x0) / cell), ny = Math.ceil((y1 - y0) / cell), v = [], idx = [];
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    const x = x0 + (x1 - x0) * i / nx, y = y0 + (y1 - y0) * j / ny; v.push(...move(x, y), x, y, ...turn(x, y), ears(x, y));
    if (i < nx && j < ny) { const a = j * (nx + 1) + i, b = a + nx + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  }
  const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(idx), gl.STATIC_DRAW);
  for (const [n, size, off] of [['aAt', 2, 0], ['aFrom', 2, 8], ['aTurn', 4, 16], ['aEar', 1, 32]]) { const l = gl.getAttribLocation(prog, n); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, gl.FLOAT, false, 36, off); }
  return { vao, count: idx.length };
}
const alpha = {};                                                                    // 그 자리에 그림이 있는지. 그물은 그림 위에만 그린다
async function load(l) {
  const im = new Image(); im.src = `${l.file}.webp`; await im.decode();
  const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im); gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  if (show !== 'layers' && (l.file === 'hair' || l.file === 'face')) { const c = document.createElement('canvas'); c.width = W / 2; c.height = H / 2; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0, W / 2, H / 2); alpha[l.file] = g.getImageData(0, 0, W / 2, H / 2).data; }
  Object.assign(l, mesh(l), { map: t });
}
const has = (f, x, y) => alpha[f][((y >> 1) * (W / 2) + (x >> 1)) * 4 + 3] > 128;

let w = 0, h = 0, dpr = 1;
/** 그림의 px → 화면의 px.  [a b c / d e f] */
function put(l, m, { turn = 0, flat = 0 } = {}) {
  const [a, b, c, d, e, f] = m, X = 2 / w, Y = -2 / h;
  gl.uniformMatrix3fv(uPut, false, [a * X, d * Y, 0, b * X, e * Y, 0, c * X - 1, f * Y + 1, 1]);
  gl.uniform1f(uTurn, turn); gl.uniform1f(uFlat, flat && l.head ? 1 : 0);
  gl.bindTexture(gl.TEXTURE_2D, l.map); gl.bindVertexArray(l.vao); gl.drawElements(gl.TRIANGLES, l.count, gl.UNSIGNED_INT, 0);
}
/** 그림의 네모 [x0, y0, x1, y1] 를 화면의 네모 안에 맞춘다 */
const fit = ([x0, y0, x1, y1], [u0, v0, u1, v1]) => { const s = Math.min((u1 - u0) / (x1 - x0), (v1 - v0) / (y1 - y0)); return [s, 0, (u0 + u1) / 2 - s * (x0 + x1) / 2, 0, s, (v0 + v1) / 2 - s * (y0 + y1) / 2]; };
const go = ([a, b, c, d, e, f], x, y) => [a * x + b * y + c, d * x + e * y + f];
const text = (s, x, y, size = 13, weight = 600) => { pen.font = `${weight} ${size}px system-ui, -apple-system, "Apple SD Gothic Neo", sans-serif`; pen.textAlign = 'center'; pen.lineJoin = 'round'; pen.lineWidth = 4; pen.strokeStyle = '#f3edf1'; pen.strokeText(s, x, y); pen.fillStyle = '#2b2233'; pen.fillText(s, x, y); };

const DRAW = {
  layers(k) {
    // 비스듬히 세운 판 여섯 장. 모으면 정면이 된다. 좁은 화면에서는 두 줄로 놓는다
    const e = k * k * (3 - 2 * k), rows = w < 560 ? 2 : 1, n = LAYERS.length / rows, base = fit([20, 80, 844, 1152], [0, 14, w, h - 14]), cw = w / n, ch = (h - 8) / rows, s = Math.min(cw * 1.34 / 864, (ch - 34) / 1210);
    LAYERS.forEach((l, i) => {
      const c = i % n, r = (i / n) | 0, open = [s * 0.74, 0, cw * (c + 0.5) - s * 0.74 * CX, s * 0.10, s, ch * r + 6 - s * 0.10 * CX - s * 20], m = base.map((v, j) => v + (open[j] - v) * e);
      if (e > 0.02) {                                                                // 겹이 놓인 투명한 판
        const q = [[10, 80], [854, 80], [854, 1152], [10, 1152]].map(([x, y]) => go(m, x, y)); pen.beginPath(); q.forEach(([x, y], j) => (j ? pen.lineTo(x, y) : pen.moveTo(x, y))); pen.closePath();
        pen.globalAlpha = e; pen.lineWidth = 1; pen.strokeStyle = 'rgba(43,34,51,.28)'; pen.stroke(); pen.globalAlpha = Math.max(0, e * 3 - 2); const [x, y] = go(m, CX, 1152); text(`${i + 1}. ${l.name}`, x, y + 24, w < 560 ? 12 : 13); pen.globalAlpha = 1;
      }
      put(l, m);
    });
  },
  net(t) {
    const m = fit([-10, 85, 874, 1010], [0, 8, w, h - 4]); for (const l of LAYERS) if (l.file !== 'glasses') put(l, m, { turn: t });
    // 보기 쉽게 성글게 그린 그물. 실제 그물은 4~12px 이다
    const spot = (x, y) => { const f = has('hair', x, y) ? 'hair' : has('face', x, y) ? 'face' : null; if (!f) return null; const g = (f === 'hair' ? hairTurn : faceTurn)(x, y), o = t > 0 ? 0 : 2, [a, b] = (f === 'hair' ? fringe : lips)(x, y); return [f, ...go(m, a + Math.abs(t) * g[o], b + Math.abs(t) * g[o + 1])]; };
    const line = (pts) => { let was = null; for (const p of pts) { const q = spot(...p); if (q && was === q[0]) pen.lineTo(q[1], q[2]); else if (q) pen.moveTo(q[1], q[2]); was = q && q[0]; } }, GAP = 32;
    pen.beginPath(); for (let x = 48; x < 830; x += GAP) line(Array.from({ length: 99 }, (_, i) => [x, 100 + i * 8])); for (let y = 100; y < 880; y += GAP) line(Array.from({ length: 101 }, (_, i) => [34 + i * 8, y]));
    pen.lineWidth = 1; pen.strokeStyle = 'rgba(24,46,120,.62)'; pen.stroke();
  },
  goal(t) {
    const m = fit([-10, 85, 874, 1010], [0, 8, w, h - 4]); for (const l of LAYERS) if (l.file !== 'glasses') put(l, m, { turn: t });
    pen.fillStyle = 'rgba(243,237,241,.5)'; pen.fillRect(0, 0, w, h);                       // 화살표가 보이게 그림을 옅게 덮는다
    const r = Math.max(2, w / 260), mark = (x, y, dx, dy, c) => {
      const a = go(m, x, y), b = go(m, x + dx, y + dy), p = go(m, x + dx * t, y + dy * t), L = Math.hypot(b[0] - a[0], b[1] - a[1]); pen.strokeStyle = pen.fillStyle = c; pen.lineWidth = 1.5;
      if (L > 6) { const u = (b[0] - a[0]) / L, v = (b[1] - a[1]) / L, z = 5; pen.beginPath(); pen.moveTo(...a); pen.lineTo(b[0] - u * z, b[1] - v * z); pen.stroke(); pen.beginPath(); pen.moveTo(...b); pen.lineTo(b[0] - u * z * 1.5 + v * z * 0.8, b[1] - v * z * 1.5 - u * z * 0.8); pen.lineTo(b[0] - u * z * 1.5 - v * z * 0.8, b[1] - v * z * 1.5 + u * z * 0.8); pen.fill(); }
      pen.beginPath(); pen.arc(...p, r, 0, 7); pen.fill();
    };
    for (const s of Object.values(STRANDS)) for (let y = 170; y <= Math.min(s.to, 840); y += 66) if (y >= s.from) { const [x, d] = s(y); mark(...fringe(x, y), d, 0, '#1f4fc4'); }
    for (const [x, y, dx, dy = 0] of POINTS) if (!has('hair', x, y) && y > 430) mark(...lips(x, y), dx, dy, '#b3123f');
  },
  flat(t) {
    const top = 34, half = w / 2, box = [2, 85, 862, 1010];                              // 액자는 움직이지 않는다. 고개만 돈다
    [[1, '통째로 돌리기'], [0, '측정한 만큼 당기기']].forEach(([flat, name], i) => { const m = fit(box, [half * i, top, half * (i + 1), h - 2]); for (const l of LAYERS) put(l, m, { turn: t, flat }); text(name, half * (i + 0.5), 24, w < 560 ? 13 : 15); });
  },
};
let asked = false, ready = false;
function draw() {
  asked = false; const box = pic.getBoundingClientRect(); dpr = Math.min(2, devicePixelRatio || 1); w = box.width; h = box.height; if (!w || !h) return;
  for (const c of [pic, ink]) if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
  gl.viewport(0, 0, pic.width, pic.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); pen.setTransform(dpr, 0, 0, dpr, 0, 0); pen.clearRect(0, 0, w, h);
  const k = +knob.value; out.textContent = k.toFixed(2); DRAW[show](k);
}
const ask = () => { if (ready && !asked) { asked = true; requestAnimationFrame(draw); } };
knob.addEventListener('input', () => { cancelAnimationFrame(sliding); ask(); });
// 양쪽 끝에 이름이 있으면 숫자 대신 그 이름을 단다. 누르면 손잡이가 그쪽 끝까지 미끄러진다.
let sliding = 0;
if (VIEW.ends) {
  knob.setAttribute('aria-label', VIEW.label);
  const ends = VIEW.ends.map((name, i) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: name });
    b.addEventListener('click', () => {
      cancelAnimationFrame(sliding);
      const from = +knob.value, to = i ? VIEW.max : VIEW.min, t0 = performance.now(), ms = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 700;
      const step = now => { const t = Math.min(1, Math.max(0, (now - t0) / ms)); knob.value = from + (to - from) * t * t * (3 - 2 * t); ask(); if (t < 1) sliding = requestAnimationFrame(step); };
      sliding = requestAnimationFrame(step);
    });
    return b;
  });
  document.querySelector('label').replaceWith(ends[0]); out.replaceWith(ends[1]);
}
await Promise.all(LAYERS.map(load)); ready = true;
new ResizeObserver(ask).observe(pic); ask();
