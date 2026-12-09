/*! stipple.js — 보로노이 점묘화(Weighted Voronoi Stippling)와 한붓그리기(TSP Art). Canvas 2D, 의존성 없음.
 * 원본: myart/stipple/stipple.js. 블로그의 blog/static/static/js/stipple.js는 이 파일을 그대로 복사한 것이니 원본을 고친다.
 *
 *   <div id="a"></div>
 *   <script src="/static/js/stipple.js"></script>
 *   <script>Stipple.mount('#a', { mode: 'relax', src: '/static/img/pied-shag.jpg', cells: true });</script>                로이드 완화 과정
 *   <script>Stipple.mount('#b', { mode: 'line', src: '/static/img/pied-shag.jpg', autoplay: true, style: 'tone' });</script>  점묘 → 한붓그리기
 *   style은 한붓그리기 색이다. ink(검은 선, 기본) / tone(명암 구간마다 선 색을 바꾼다. 어두운 쪽부터 파랑·빨강·초록·노랑)
 *   src는 기본 그림 주소다. 600×400 비율에 맞춰 넣고, 배경은 흰색일수록 좋다.
 *
 * 흐름
 *   1) 밝기 → 무게 w(어두운 정도). 무게에 비례하는 확률로 점을 뿌린다.
 *   2) 로이드 완화: 픽셀마다 가장 가까운 점을 찾아 보로노이 칸을 나누고,
 *      칸 안 픽셀들의 w로 가중 평균(무게중심)을 내서 점을 그리로 옮긴다. 반복하면 간격이 고르게 된다.
 *   3) 한붓그리기: 가장 가까운 점으로 이어 가는 경로를 만들고 2-opt로 꼬인 곳을 푼다.
 */
(() => {
  'use strict';
  if (window.Stipple) return;

  const W = 600, H = 400, P = W * H, S = 2;   // 밝기 격자 크기, 화면 배율
  const PAPER = '#fbf9f4', INK = '#1d1e20', INK_FAINT = 'rgba(29,30,32,.25)';
  // 한붓그리기 색. ink: 검은 선 하나, tone: 명암을 팔레트 칸 수만큼 나눠 구간마다 선 색을 바꾼다(점 수가 비슷하게)
  const STYLES = {
    ink: { bg: PAPER, line: INK, faint: INK_FAINT, lw: 0.2 },
    tone: { bg: PAPER, line: INK, faint: INK_FAINT, lw: 0.26, palette: ['#2f5bea', '#e8423f', '#2fa65a', '#f2b705'] },
  };
  const CUT = 0.04;                             // 이보다 밝은 곳은 종이로 남긴다

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const fmt = v => Math.round(v).toLocaleString('ko-KR');

  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---------------------------------------------------------------- 그림 불러오기
  function lumFromImage(img) {
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
    const sc = Math.min(W / img.naturalWidth, H / img.naturalHeight);
    const w = img.naturalWidth * sc, h = img.naturalHeight * sc;
    g.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
    const d = g.getImageData(0, 0, W, H).data, out = new Float32Array(P);
    for (let i = 0; i < P; i++) out[i] = (0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]) / 255;
    return out;
  }

  // 같은 주소는 한 번만 읽어서 데모끼리 같은 밝기 배열을 쓴다
  const loaded = new Map();
  function loadLum(url) {
    if (!loaded.has(url)) {
      loaded.set(url, new Promise((ok, fail) => {
        const img = new Image();
        img.onload = () => ok(lumFromImage(img));
        img.onerror = () => { loaded.delete(url); fail(new Error(url)); };
        img.src = url;
      }));
    }
    return loaded.get(url);
  }

  // ---------------------------------------------------------------- 격자
  // 점을 칸에 나눠 담아 가까운 점만 보게 한다. 칸 번호 순으로 정렬한 배열(CSR).
  function buildGrid(x, y, n, cs) {
    const gw = Math.ceil(W / cs), gh = Math.ceil(H / cs), G = gw * gh;
    const base = new Int32Array(G + 1), cell = new Int32Array(n), items = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const c = Math.min(gw - 1, Math.max(0, (x[i] / cs) | 0)) + Math.min(gh - 1, Math.max(0, (y[i] / cs) | 0)) * gw;
      cell[i] = c; base[c + 1]++;
    }
    for (let c = 0; c < G; c++) base[c + 1] += base[c];
    const fill = base.slice(0, G);
    for (let i = 0; i < n; i++) items[fill[cell[i]]++] = i;
    return { cs, gw, gh, base, cell, items };
  }

  // (cx, cy)에서 r칸 떨어진 테두리 칸들을 buf에 담는다
  function ring(cx, cy, r, gw, gh, buf) {
    if (r === 0) { buf[0] = cx + cy * gw; return 1; }
    let m = 0;
    for (let gx = cx - r; gx <= cx + r; gx++) {
      if (gx < 0 || gx >= gw) continue;
      if (cy - r >= 0) buf[m++] = gx + (cy - r) * gw;
      if (cy + r < gh) buf[m++] = gx + (cy + r) * gw;
    }
    for (let gy = cy - r + 1; gy <= cy + r - 1; gy++) {
      if (gy < 0 || gy >= gh) continue;
      if (cx - r >= 0) buf[m++] = cx - r + gy * gw;
      if (cx + r < gw) buf[m++] = cx + r + gy * gw;
    }
    return m;
  }

  // ---------------------------------------------------------------- 점묘 (로이드 완화)
  // 칸은 픽셀을 SS×SS로 쪼갠 표본으로 나눈다. 어두운 곳은 칸 하나가 몇 픽셀밖에 안 되어서
  // 픽셀 단위로 나누면 무게중심이 픽셀 중심에 달라붙고 점끼리 겹쳐 뭉친다.
  const SS = 3;

  // 밝기 → 무게. 같은 그림이면 한 번만 계산해서 같이 쓴다
  const prepared = new WeakMap();
  function prepare(lum, ss) {
    const old = prepared.get(lum);
    if (old && old.ss === ss) return old;
    const dark = L => { const d = 1 - L; return d <= CUT ? 0 : (d - CUT) / (1 - CUT); };
    const gw = W * ss, gh = H * ss, w = new Float32Array(gw * gh);
    let total = 0;
    for (let gy = 0, q = 0; gy < gh; gy++) {
      const fy = clamp((gy + 0.5) / ss - 0.5, 0, H - 1), y0 = fy | 0, y1 = Math.min(H - 1, y0 + 1), ty = fy - y0;
      for (let gx = 0; gx < gw; gx++, q++) {
        const fx = clamp((gx + 0.5) / ss - 0.5, 0, W - 1), x0 = fx | 0, x1 = Math.min(W - 1, x0 + 1), tx = fx - x0;
        const L = (lum[x0 + y0 * W] * (1 - tx) + lum[x1 + y0 * W] * tx) * (1 - ty) +
                  (lum[x0 + y1 * W] * (1 - tx) + lum[x1 + y1 * W] * tx) * ty;
        const v = dark(L);
        w[q] = v; total += v;
      }
    }
    const cdf = new Float64Array(P);   // 처음 점을 뽑을 때 쓰는 픽셀 단위 누적분포
    let acc = 0;
    for (let i = 0; i < P; i++) { acc += dark(lum[i]); cdf[i] = acc; }
    const m = { ss, gw, gh, w, total: total / (ss * ss), cdf };
    prepared.set(lum, m);
    return m;
  }

  class Stippler {
    constructor(lum, n, seed, ss = SS) {
      const m = prepare(lum, ss);
      this.ss = ss; this.gw = m.gw; this.gh = m.gh; this.w = m.w;
      this.total = m.total;   // 픽셀 넓이 단위
      if (this.total < 1) n = 0;
      this.n = n; this.iter = 0; this.moved = 0; this.assigned = false;
      this.x = new Float32Array(n); this.y = new Float32Array(n);
      this.sw = new Float64Array(n); this.sx = new Float64Array(n); this.sy = new Float64Array(n);
      this.owner = new Int32Array(m.gw * m.gh).fill(-1);
      this.cs = Math.max(2, Math.sqrt(P / Math.max(1, n)));
      this.rand = rng(seed);

      // 처음 위치: 어두운 픽셀일수록 잘 뽑히도록 누적분포에서 뽑는다
      const cdf = m.cdf, acc = cdf[P - 1], r = this.rand;
      for (let k = 0; k < n; k++) {
        const u = r() * acc;
        let lo = 0, hi = P - 1;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (cdf[mid] < u) lo = mid + 1; else hi = mid; }
        this.x[k] = (lo % W) + r(); this.y[k] = ((lo / W) | 0) + r();
      }
    }

    // 표본마다 가장 가까운 점(= 그 표본이 속한 보로노이 칸)을 찾고 칸별 무게와 무게중심 합을 모은다
    assign() {
      const { w, owner, x, y, n, sw, sx, sy, gw, gh, ss } = this;
      if (!n) return;
      const g = buildGrid(x, y, n, this.cs), { cs, base, items } = g, cw = g.gw, ch = g.gh;
      sw.fill(0); sx.fill(0); sy.fill(0);
      let last = 0;
      for (let qy = 0, p = 0; qy < gh; qy++) {
        const cy = (qy + 0.5) / ss;
        for (let qx = 0; qx < gw; qx++, p++) {
          const wt = w[p];
          if (wt === 0) continue;
          const cx = (qx + 0.5) / ss;
          // 지난번 주인(없으면 바로 앞 표본의 주인)까지의 거리 안에 걸치는 칸만 보면 된다
          let best = owner[p] >= 0 ? owner[p] : last;
          let ex = x[best] - cx, ey = y[best] - cy, bd = ex * ex + ey * ey;
          const rad = Math.sqrt(bd);
          const gx0 = Math.max(0, ((cx - rad) / cs) | 0), gx1 = Math.min(cw - 1, ((cx + rad) / cs) | 0);
          const gy0 = Math.max(0, ((cy - rad) / cs) | 0), gy1 = Math.min(ch - 1, ((cy + rad) / cs) | 0);
          for (let gy = gy0; gy <= gy1; gy++) {
            for (let c = gx0 + gy * cw, ce = gx1 + gy * cw; c <= ce; c++) {
              for (let k = base[c], e = base[c + 1]; k < e; k++) {
                const i = items[k];
                ex = x[i] - cx; ey = y[i] - cy;
                const d = ex * ex + ey * ey;
                if (d < bd) { bd = d; best = i; }
              }
            }
          }
          owner[p] = best; last = best;
          sw[best] += wt; sx[best] += wt * cx; sy[best] += wt * cy;
        }
      }
      this.assigned = true;
    }

    // 로이드 한 번: 칸을 나누고 점을 칸의 무게중심으로 옮긴다
    step() {
      this.assign();
      const { x, y, n, sw, sx, sy } = this, nudge = 0.3 * this.spacing();
      let moved = 0;
      for (let i = 0; i < n; i++) {
        if (sw[i] <= 0) {   // 표본을 하나도 못 받은 점은 이웃과 거의 겹친 것이다. 살짝 흔들어 둔다
          x[i] = clamp(x[i] + (this.rand() - 0.5) * nudge, 0, W - 0.01);
          y[i] = clamp(y[i] + (this.rand() - 0.5) * nudge, 0, H - 0.01);
          continue;
        }
        const nx = sx[i] / sw[i], ny = sy[i] / sw[i];
        moved += Math.hypot(nx - x[i], ny - y[i]);
        x[i] = nx; y[i] = ny;
      }
      this.iter++;
      this.moved = n ? moved / n : 0;
      return this.moved;
    }

    // 가장 어두운 곳의 점 간격. 점 크기와 선 굵기의 기준으로 쓴다
    spacing() { return Math.sqrt(this.total / Math.max(1, this.n)); }
  }

  // ---------------------------------------------------------------- 한붓그리기 1: 가까운 점 잇기
  class Walker {
    constructor(x, y, n, start = 0) {
      this.x = x; this.y = y; this.n = n;
      const g = buildGrid(x, y, n, Math.max(2, Math.sqrt(P / Math.max(1, n)) * 1.2));
      Object.assign(this, g);
      this.cnt = new Int32Array(g.gw * g.gh);
      this.slot = new Int32Array(n);
      for (let c = 0; c < g.gw * g.gh; c++) this.cnt[c] = g.base[c + 1] - g.base[c];
      for (let k = 0; k < n; k++) this.slot[g.items[k]] = k;
      this.buf = new Int32Array(8 * Math.max(g.gw, g.gh) + 8);
      this.tour = new Int32Array(n); this.len = 0;
      if (n) this.take(start);
    }
    get done() { return this.len >= this.n; }
    take(i) {   // 칸에서 빼고 경로에 붙인다
      const { cell, base, cnt, items, slot } = this, c = cell[i];
      const last = base[c] + --cnt[c], k = slot[i], j = items[last];
      items[k] = j; slot[j] = k; items[last] = i; slot[i] = last;
      this.tour[this.len++] = i; this.cur = i;
    }
    run(steps) {
      const { x, y, cs, gw, gh, base, cnt, items, buf } = this, R = Math.max(gw, gh);
      while (steps-- > 0 && this.len < this.n) {
        const px = x[this.cur], py = y[this.cur];
        const cx = Math.min(gw - 1, (px / cs) | 0), cy = Math.min(gh - 1, (py / cs) | 0);
        let best = -1, bd = Infinity;
        for (let r = 0; r <= R; r++) {
          const m = ring(cx, cy, r, gw, gh, buf);
          for (let q = 0; q < m; q++) {
            const c = buf[q];
            for (let k = base[c], e = base[c] + cnt[c]; k < e; k++) {
              const i = items[k], dx = x[i] - px, dy = y[i] - py, d = dx * dx + dy * dy;
              if (d < bd) { bd = d; best = i; }
            }
          }
          // 다음 테두리부터는 r*cs보다 가까울 수 없다
          if (best >= 0 && bd <= r * cs * r * cs) break;
        }
        this.take(best);
      }
    }
  }

  // 점마다 가까운 이웃 K개 (2-opt 후보)
  function knn(x, y, n, K) {
    const g = buildGrid(x, y, n, Math.max(2, Math.sqrt(P / Math.max(1, n)))), { cs, gw, gh, base, items } = g;
    const nb = new Int32Array(n * K).fill(-1), bd = new Float64Array(K), bi = new Int32Array(K);
    const buf = new Int32Array(8 * Math.max(gw, gh) + 8), R = Math.max(gw, gh);
    for (let i = 0; i < n; i++) {
      const px = x[i], py = y[i], cx = Math.min(gw - 1, (px / cs) | 0), cy = Math.min(gh - 1, (py / cs) | 0);
      let m = 0;
      for (let r = 0; r <= R; r++) {
        const cm = ring(cx, cy, r, gw, gh, buf);
        for (let q = 0; q < cm; q++) {
          const c = buf[q];
          for (let k = base[c], e = base[c + 1]; k < e; k++) {
            const j = items[k];
            if (j === i) continue;
            const dx = x[j] - px, dy = y[j] - py, d = dx * dx + dy * dy;
            if (m === K && d >= bd[K - 1]) continue;
            let s = m < K ? m++ : K - 1;
            while (s > 0 && bd[s - 1] > d) { bd[s] = bd[s - 1]; bi[s] = bi[s - 1]; s--; }
            bd[s] = d; bi[s] = j;
          }
        }
        if (m === K && bd[K - 1] <= r * cs * r * cs) break;
      }
      for (let k = 0; k < m; k++) nb[i * K + k] = bi[k];
    }
    return nb;
  }

  function tourLength(x, y, t) {
    let L = 0;
    for (let i = 0, n = t.length; i < n; i++) {
      const a = t[i], b = t[(i + 1) % n];
      L += Math.hypot(x[a] - x[b], y[a] - y[b]);
    }
    return L;
  }

  // ---------------------------------------------------------------- 한붓그리기 2: 2-opt
  // 두 간선 (p1,p2), (q1,q2)를 (p1,q1), (p2,q2)로 바꿔서 짧아지면 사이 구간을 뒤집는다.
  class TwoOpt {
    constructor(x, y, order, K = 8) {
      const n = (this.n = order.length);
      this.x = x; this.y = y; this.K = K;
      this.t = Int32Array.from(order); this.pos = new Int32Array(n);
      for (let i = 0; i < n; i++) this.pos[this.t[i]] = i;
      this.nb = knn(x, y, n, K);
      this.q = new Int32Array(n); this.qh = 0; this.qn = 0; this.inq = new Uint8Array(n);
      for (let i = 0; i < n; i++) this.push(this.t[i]);
      this.length = this.start = tourLength(x, y, this.t);
      this.moves = 0;
    }
    get done() { return this.qn === 0; }
    push(c) { if (this.inq[c]) return; this.inq[c] = 1; this.q[(this.qh + this.qn) % this.n] = c; this.qn++; }
    pop() { const c = this.q[this.qh]; this.qh = (this.qh + 1) % this.n; this.qn--; this.inq[c] = 0; return c; }
    d(a, b) { const dx = this.x[a] - this.x[b], dy = this.y[a] - this.y[b]; return Math.sqrt(dx * dx + dy * dy); }
    // 개선을 moves번 하거나 더 볼 점이 없을 때까지
    run(moves) {
      const goal = this.moves + moves;
      while (this.qn > 0 && this.moves < goal) {
        const a = this.pop();
        if (this.improve(a)) this.push(a);
      }
    }
    improve(a) {
      const { n, t, pos, nb, K } = this;
      for (let dir = 0; dir < 2; dir++) {           // a 다음 간선, a 이전 간선
        const i = pos[a], x0 = dir === 0 ? i : (i + n - 1) % n;
        const p1 = t[x0], p2 = t[(x0 + 1) % n], dEdge = this.d(p1, p2);
        for (let k = 0; k < K; k++) {
          const c = nb[a * K + k];
          if (c < 0 || this.d(a, c) >= dEdge) break;  // 새 간선 (a,c)가 더 길면 이득이 없다
          const j = pos[c], y0 = dir === 0 ? j : (j + n - 1) % n;
          const q1 = t[y0], q2 = t[(y0 + 1) % n];
          const delta = this.d(p1, q1) + this.d(p2, q2) - dEdge - this.d(q1, q2);
          if (delta < -1e-9) {
            this.reverse((x0 + 1) % n, y0);
            this.length += delta; this.moves++;
            this.push(p1); this.push(p2); this.push(q1); this.push(q2);
            return true;
          }
        }
      }
      return false;
    }
    reverse(s, e) {   // 위치 s..e(앞으로, 원형)를 뒤집는다. 반대쪽이 짧으면 그쪽을 뒤집어도 같은 고리다
      const { n, t, pos } = this;
      let len = ((e - s + n) % n) + 1;
      if (len * 2 > n) { const ns = (e + 1) % n; e = (s + n - 1) % n; s = ns; len = n - len; }
      for (let k = 0, h = len >> 1; k < h; k++) {
        const i = (s + k) % n, j = (e - k + n) % n, a = t[i], b = t[j];
        t[i] = b; pos[b] = i; t[j] = a; pos[a] = j;
      }
    }
  }

  // ---------------------------------------------------------------- 명암 구간
  function boxBlur(src, r) {   // 가로·세로 상자 흐림을 세 번 = 가우시안 비슷
    const a = Float32Array.from(src), b = new Float32Array(P), n = 2 * r + 1;
    for (let pass = 0; pass < 3; pass++) {
      for (let y = 0; y < H; y++) {
        const o = y * W; let s = 0;
        for (let x = -r; x <= r; x++) s += a[o + clamp(x, 0, W - 1)];
        for (let x = 0; x < W; x++) { b[o + x] = s / n; s += a[o + Math.min(W - 1, x + r + 1)] - a[o + Math.max(0, x - r)]; }
      }
      for (let x = 0; x < W; x++) {
        let s = 0;
        for (let y = -r; y <= r; y++) s += b[x + clamp(y, 0, H - 1) * W];
        for (let y = 0; y < H; y++) { a[x + y * W] = s / n; s += b[x + Math.min(H - 1, y + r + 1) * W] - b[x + Math.max(0, y - r) * W]; }
      }
    }
    return a;
  }
  // 점마다 명암 구간(0 ~ k-1)을 정한다. 픽셀 하나로 정하면 색이 자글자글하니 조금 흐린 밝기를 쓴다.
  // 구간 경계는 0~1을 똑같이 자르지 않고, 점이 놓일 분포(어두운 정도로 가중한 밝기 분포)를 k등분한 곳에 둔다.
  // 그래서 어느 그림이든 색마다 점 수가 비슷하다.
  const tones = new WeakMap();
  function toneOf(lum, k) {
    let t = tones.get(lum);
    if (!t) {
      const b = boxBlur(lum, 3), hist = new Float64Array(256);
      let total = 0;
      for (let i = 0; i < P; i++) {
        const d = 1 - lum[i], w = d <= CUT ? 0 : (d - CUT) / (1 - CUT);   // prepare()의 무게와 같다
        hist[Math.min(255, (b[i] * 256) | 0)] += w; total += w;
      }
      t = { b, hist, total, cuts: {} };
      tones.set(lum, t);
    }
    if (!t.cuts[k]) {
      const c = [];
      for (let v = 0, acc = 0; v < 256 && c.length < k - 1; v++) {
        acc += t.hist[v];
        while (c.length < k - 1 && acc >= t.total * (c.length + 1) / k) c.push((v + 1) / 256);
      }
      while (c.length < k - 1) c.push(1);
      t.cuts[k] = c;
    }
    return t;
  }
  function bandsOf(lum, x, y, n, k, out) {
    const t = toneOf(lum, k), b = t.b, cuts = t.cuts[k];
    if (!out || out.length < n) out = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const v = b[clamp(Math.round(x[i]), 0, W - 1) + clamp(Math.round(y[i]), 0, H - 1) * W];
      let j = 0;
      while (j < cuts.length && v >= cuts[j]) j++;
      out[i] = j;
    }
    return out;
  }

  // ---------------------------------------------------------------- 그리기
  function dots(ctx, x, y, n, r, color, band, palette) {
    const one = (c, keep) => {
      ctx.fillStyle = c;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        if (keep && !keep(i)) continue;
        const X = x[i] * S, Y = y[i] * S;
        ctx.moveTo(X + r, Y); ctx.arc(X, Y, r, 0, 6.283185307179586);
      }
      ctx.fill();
    };
    if (!band) one(color);
    else palette.forEach((c, b) => one(c, i => band[i] === b));
  }

  function pastel(n) {   // 칸마다 다른 색. 황금각으로 색상을 돌린다
    const pal = new Uint8ClampedArray(n * 3), s = 0.5, l = 0.83, c = (1 - Math.abs(2 * l - 1)) * s, m = l - c / 2;
    for (let i = 0; i < n; i++) {
      const h = ((i * 137.508) % 360) / 60, x = c * (1 - Math.abs((h % 2) - 1));
      const [r, g, b] = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
      pal[i * 3] = (r + m) * 255; pal[i * 3 + 1] = (g + m) * 255; pal[i * 3 + 2] = (b + m) * 255;
    }
    return pal;
  }

  function cells(ctx, off, st, pal) {
    const gw = st.gw, gh = st.gh, G = gw * gh;
    if (off.width !== gw || off.height !== gh) { off.width = gw; off.height = gh; off.img = null; }
    const og = off.getContext('2d'), img = off.img || (off.img = og.createImageData(gw, gh));
    const d = img.data, o = st.owner, w = st.w;
    for (let p = 0, q = 0; p < G; p++, q += 4) {
      const i = o[p];
      if (w[p] === 0 || i < 0) { d[q] = 251; d[q + 1] = 249; d[q + 2] = 244; d[q + 3] = 255; continue; }
      const edge = ((p % gw) < gw - 1 && w[p + 1] > 0 && o[p + 1] !== i) || (p < G - gw && w[p + gw] > 0 && o[p + gw] !== i);
      const k = edge ? 0.68 : 1;
      d[q] = pal[i * 3] * k; d[q + 1] = pal[i * 3 + 1] * k; d[q + 2] = pal[i * 3 + 2] * k; d[q + 3] = 255;
    }
    og.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(off, 0, 0, W * S, H * S);
  }

  // 경로를 g(canvas 2D 문맥이나 아래 svgPen)에 긋는다. 곡선은 점 사이 중점을 지나는 2차 곡선이다.
  // keep이 있으면 keep(i)가 참인 점 둘레 조각만 따로따로 긋는다. 조각마다 색을 나눠 칠할 때 쓴다.
  function trace(g, x, y, o, m, closed, smooth, sc, keep) {
    const X = i => x[o[i]] * sc, Y = i => y[o[i]] * sc;
    const mx = (i, j) => (X(i) + X(j)) / 2, my = (i, j) => (Y(i) + Y(j)) / 2;
    if (!smooth || m < 3) {
      if (!keep) {
        g.moveTo(X(0), Y(0));
        for (let i = 1; i < m; i++) g.lineTo(X(i), Y(i));
        if (closed) g.closePath();
        return;
      }
      for (let i = 0, last = closed ? m : m - 1; i < last; i++) {
        if (!keep(i)) continue;
        const j = (i + 1) % m;
        g.moveTo(X(i), Y(i)); g.lineTo(X(j), Y(j));
      }
      return;
    }
    if (!keep) {
      if (closed) {
        g.moveTo(mx(m - 1, 0), my(m - 1, 0));
        for (let i = 0; i < m; i++) { const j = (i + 1) % m; g.quadraticCurveTo(X(i), Y(i), mx(i, j), my(i, j)); }
      } else {
        g.moveTo(X(0), Y(0));
        for (let i = 1; i < m - 1; i++) g.quadraticCurveTo(X(i), Y(i), mx(i, i + 1), my(i, i + 1));
        g.lineTo(X(m - 1), Y(m - 1));
      }
      return;
    }
    for (let i = 0; i < m; i++) {   // i번째 점 둘레: 앞 중점 → 점 → 뒤 중점
      if (!keep(i)) continue;
      const p = closed ? (i + m - 1) % m : i - 1, q = closed ? (i + 1) % m : i + 1;
      if (p < 0) { g.moveTo(X(i), Y(i)); g.lineTo(mx(i, q), my(i, q)); }
      else if (q >= m) { g.moveTo(mx(p, i), my(p, i)); g.lineTo(X(i), Y(i)); }
      else { g.moveTo(mx(p, i), my(p, i)); g.quadraticCurveTo(X(i), Y(i), mx(i, q), my(i, q)); }
    }
  }

  function path(ctx, x, y, o, m, closed, smooth, lw, color, band, palette) {
    if (m < 2) return;
    ctx.lineWidth = lw; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    const one = (c, keep) => { ctx.beginPath(); trace(ctx, x, y, o, m, closed, smooth, S, keep); ctx.strokeStyle = c; ctx.stroke(); };
    if (!band) one(color);
    else palette.forEach((c, b) => one(c, i => band[o[i]] === b));
  }

  function svgPen() {
    const f = v => v.toFixed(2);
    let d = '';
    return {
      moveTo(a, b) { d += `M${f(a)} ${f(b)}`; },
      lineTo(a, b) { d += `L${f(a)} ${f(b)}`; },
      quadraticCurveTo(a, b, c, e) { d += `Q${f(a)} ${f(b)} ${f(c)} ${f(e)}`; },
      closePath() { d += 'Z'; },
      get d() { return d; },
    };
  }

  function svgOf(x, y, t, smooth, lw, sty = STYLES.ink, band = null) {
    const n = t.length;
    const one = (c, keep) => {
      const g = svgPen();
      trace(g, x, y, t, n, true, smooth, 1, keep);
      return `<path d="${g.d}" fill="none" stroke="${c}" stroke-width="${lw.toFixed(2)}" stroke-linejoin="round" stroke-linecap="round"/>`;
    };
    const body = band ? sty.palette.map((c, b) => one(c, i => band[t[i]] === b)).join('') : one(sty.line);
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W * S}" height="${H * S}">` +
      `<rect width="${W}" height="${H}" fill="${sty.bg}"/>` + body + `</svg>`;
  }

  function download(blob, name) {
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const savePNG = (canvas, name) => canvas.toBlob(b => b && download(b, name), 'image/png');

  // ---------------------------------------------------------------- 화면
  const CSS = `
.stp { margin: 1.2rem 0 2rem; }
.stp-bar { display: flex; flex-wrap: wrap; align-items: center; gap: .45rem .9rem; margin: 0 0 .6rem; font-size: .9rem; color: var(--muted); }
.stp-sub { margin: .5rem 0 0; }
.stp-bar label { display: inline-flex; align-items: center; gap: .35rem; }
.stp-bar button { font: inherit; font-size: .85rem; padding: .28rem .85rem; border: 1px solid var(--line); border-radius: 999px; background: var(--code-panel); color: var(--text); cursor: pointer; }
.stp-bar button:disabled { opacity: .45; cursor: default; }
.stp-bar input[type=range] { width: 8.5rem; }
.stp-bar output { min-width: 3.4em; color: var(--text); font-variant-numeric: tabular-nums; }
.stp-file input { max-width: 12.5rem; font-size: .8rem; }
.stp-stage { position: relative; }
.stp-canvas { display: block; box-sizing: border-box; width: 100%; height: auto; border-radius: 10px; border: 1px solid var(--line-soft); background: ${PAPER}; }
.stp-thumb { position: absolute; right: 10px; top: 10px; width: 18%; max-width: 130px; height: auto; border-radius: 6px; border: 1px solid rgba(0,0,0,.12); box-shadow: 0 2px 10px rgba(0,0,0,.12); }
.stp-status { margin: .45rem 0 0; font-size: .85rem; color: var(--muted); font-variant-numeric: tabular-nums; }
:root[data-theme="dark"] .stp-canvas, :root[data-theme="dark"] .stp-thumb { filter: brightness(.9); }
`;
  function injectCSS() {
    if (document.getElementById('stp-css')) return;
    const s = document.createElement('style'); s.id = 'stp-css'; s.textContent = CSS;
    document.head.appendChild(s);
  }

  function shell(root, bar, label, extra) {
    root.classList.add('stp');
    root.innerHTML = `
<div class="stp-bar">${bar}</div>
<div class="stp-stage">
  <canvas class="stp-canvas" data-r="out" width="${W * S}" height="${H * S}" role="img" aria-label="${label}">${label}</canvas>
  <canvas class="stp-thumb" data-r="src" width="${W}" height="${H}" title="원본"></canvas>
</div>
<p class="stp-status" data-r="status" role="status" aria-live="polite"></p>
<div class="stp-bar stp-sub">
  <button type="button" data-r="def">기본 그림</button>
  <label class="stp-file">이미지 선택 <input data-r="file" type="file" accept="image/*"></label>
  <label><input data-r="thumb" type="checkbox" checked> 원본</label>
  <button type="button" data-r="png">PNG 저장</button>${extra}
</div>`;
    return r => root.querySelector(`[data-r="${r}"]`);
  }

  // 기본 그림과 고른 이미지를 밝기 배열로 바꾸고 썸네일에 보여준다
  function source(get, def, onChange, onError) {
    const thumb = get('src'), tg = thumb.getContext('2d');
    let loadID = 0;
    function show(lum) {
      const img = tg.createImageData(W, H), d = img.data;
      for (let i = 0; i < P; i++) { const v = lum[i] * 255; d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255; }
      tg.putImageData(img, 0, 0);
      onChange(lum);
    }
    async function loadDefault() {
      const id = ++loadID;
      if (!def) { onError('이미지를 골라 주세요.'); return; }
      onError('그림을 불러오는 중');
      try {
        const lum = await loadLum(def);
        if (id === loadID) show(lum);
      } catch (e) {
        if (id === loadID) onError('기본 그림을 불러오지 못했다.');
      }
    }
    get('def').onclick = () => { get('file').value = ''; loadDefault(); };
    get('file').onchange = async () => {
      const file = get('file').files[0];
      if (!file) return;
      const id = ++loadID, url = URL.createObjectURL(file), img = new Image();
      try {
        img.src = url; await img.decode();
        if (id === loadID) show(lumFromImage(img));
      } catch (e) {
        if (id === loadID) onError('이미지를 읽지 못했다. 다른 이미지 파일을 골라 주세요.');
      } finally { URL.revokeObjectURL(url); }
    };
    get('thumb').onchange = () => { thumb.hidden = !get('thumb').checked; };
    return loadDefault;
  }

  // 로이드 완화를 한 번씩 보여준다
  function mountRelax(root, opt) {
    const N0 = Math.min(opt.n || 2000, 4000), TOL = 0.01, MAX = 120;
    const gap = () => (st.iter < 8 ? 200 : 50);   // 처음 몇 번은 천천히 보여준다
    const get = shell(root, `
  <label>점 개수 <input data-r="n" type="range" min="500" max="4000" step="250" value="${N0}"> <output data-r="nv">${fmt(N0)}</output></label>
  <button type="button" data-r="play">시작</button>
  <button type="button" data-r="step">한 번</button>
  <button type="button" data-r="seed">다시 뿌리기</button>
  <label><input data-r="cells" type="checkbox"${opt.cells ? ' checked' : ''}> 보로노이 칸</label>`, '로이드 완화로 점 간격을 맞춰 가는 점묘화', '');
    const out = get('out'), ctx = out.getContext('2d'), play = get('play'), status = get('status'), cellBox = get('cells');
    const off = document.createElement('canvas');
    let lum = null, st = null, pal = null, seed = opt.seed || 1, running = false, raf = 0, timer = 0;

    const stop = () => { running = false; cancelAnimationFrame(raf); clearTimeout(timer); };
    function draw() {
      ctx.fillStyle = PAPER; ctx.fillRect(0, 0, out.width, out.height);
      const show = cellBox.checked && st.assigned;   // 칸을 볼 때는 칸이 가려지지 않게 점을 작게
      if (show) cells(ctx, off, st, pal);
      dots(ctx, st.x, st.y, st.n, Math.max(0.6, (show ? 0.26 : 0.42) * st.spacing() * S), INK);
    }
    function say(tail = '') {
      if (!st.n) { status.textContent = '점을 찍을 만큼 어두운 곳이 없다.'; return; }
      status.textContent = `점 ${fmt(st.n)}개 · 반복 ${st.iter}회` + (st.iter ? ` · 평균 이동 ${st.moved.toFixed(2)}px` : '') + tail;
    }
    function reset() {
      stop();
      if (!lum) return;
      st = new Stippler(lum, +get('n').value, seed);
      pal = pastel(st.n);
      if (cellBox.checked) st.assign();
      play.disabled = !st.n; play.textContent = '시작';
      draw(); say();
    }
    function tick() {
      if (!running) return;
      st.step(); draw();
      if (st.moved < TOL || st.iter >= MAX) {
        stop(); play.textContent = '시작'; play.disabled = true;
        say(' · 거의 움직이지 않아 멈췄다');
        return;
      }
      say(); timer = setTimeout(() => { raf = requestAnimationFrame(tick); }, gap());
    }
    play.onclick = () => {
      if (running) { stop(); play.textContent = '계속'; return; }
      running = true; play.textContent = '일시정지'; raf = requestAnimationFrame(tick);
    };
    get('step').onclick = () => {
      if (running) { stop(); play.textContent = '계속'; }
      if (!st || !st.n) return;
      st.step(); draw(); say();
    };
    get('seed').onclick = () => { seed++; reset(); };
    get('n').oninput = () => { get('nv').value = fmt(+get('n').value); };
    get('n').onchange = reset;
    cellBox.onchange = () => { if (!st) return; if (cellBox.checked && !st.assigned) st.assign(); draw(); };
    get('png').onclick = () => savePNG(out, 'stipple.png');
    document.addEventListener('visibilitychange', () => { if (document.hidden && running) { stop(); play.textContent = '계속'; } });

    play.disabled = true;
    const init = source(get, opt.src, l => { lum = l; reset(); }, msg => { status.textContent = msg; });
    init();
    return { reset };
  }

  // 점묘 → 가까운 점 잇기 → 2-opt 를 이어서 보여준다
  function mountLine(root, opt) {
    const N0 = opt.n || 3000;
    const get = shell(root, `
  <label>점 개수 <input data-r="n" type="range" min="500" max="8000" step="250" value="${N0}"> <output data-r="nv">${fmt(N0)}</output></label>
  <button type="button" data-r="go">그리기</button>
  <button type="button" data-r="pause" disabled>일시정지</button>
  <label><input data-r="smooth" type="checkbox"${opt.smooth ? ' checked' : ''}> 곡선</label>`,
      '점묘화의 점을 한 번에 이은 선 그림', `
  <button type="button" data-r="svg" disabled>SVG 저장</button>`);
    const out = get('out'), ctx = out.getContext('2d'), status = get('status');
    const pause = get('pause'), svgBtn = get('svg'), smooth = get('smooth');
    let lum = null, st = null, walk = null, two = null, phase = 'idle', running = false, raf = 0, started = false, wanted = false;
    const seed = opt.seed || 1;

    const stop = () => { running = false; cancelAnimationFrame(raf); };
    const sty = STYLES[opt.style] || STYLES.ink;
    const lineWidth = () => clamp(sty.lw * st.spacing(), 0.25, 1.4);
    const pal = sty.palette || null;
    let band = null;   // 점마다 명암 구간. 점이 움직이는 동안은 그릴 때마다 다시 정한다
    function draw() {
      ctx.fillStyle = sty.bg; ctx.fillRect(0, 0, out.width, out.height);
      if (pal && (phase === 'idle' || phase === 'stipple' || !band)) band = bandsOf(lum, st.x, st.y, st.n, pal.length, band);
      const r = Math.max(0.6, 0.42 * st.spacing() * S), lw = lineWidth() * S;
      if (phase === 'idle' || phase === 'stipple') dots(ctx, st.x, st.y, st.n, r, sty.line, band, pal);
      else if (phase === 'walk') {
        dots(ctx, st.x, st.y, st.n, r * 0.7, sty.faint);
        path(ctx, st.x, st.y, walk.tour, walk.len, false, smooth.checked, lw, sty.line, band, pal);
      } else path(ctx, st.x, st.y, two.t, st.n, true, smooth.checked, lw, sty.line, band, pal);
    }
    function say() {
      if (!st.n) { status.textContent = '점을 찍을 만큼 어두운 곳이 없다.'; return; }
      const pct = two ? ((1 - two.length / two.start) * 100).toFixed(1) : 0;
      status.textContent =
        phase === 'idle' ? `점 ${fmt(st.n)}개 · 그리기를 누르면 시작한다` :
        phase === 'stipple' ? `점 자리 잡는 중 · 반복 ${st.iter}회` :
        phase === 'walk' ? `가장 가까운 점으로 잇는 중 · ${fmt(walk.len)} / ${fmt(st.n)}` :
        phase === 'opt' ? `2-opt로 꼬인 곳 푸는 중 · 길이 ${fmt(two.length)}px (${pct}% 줄었다)` :
        `완료 · 점 ${fmt(st.n)}개를 지나는 선 하나, 길이 ${fmt(two.length)}px · 가까운 점 잇기보다 ${pct}% 짧다`;
    }
    function reset() {
      stop(); phase = 'idle'; walk = two = null;
      if (!lum) return;
      st = new Stippler(lum, +get('n').value, seed);
      pause.disabled = true; pause.textContent = '일시정지'; svgBtn.disabled = true;
      draw(); say();
    }
    function begin() {
      started = true;
      if (!lum) { wanted = true; return; }   // 그림이 오면 시작한다
      reset();
      if (!st.n) return;
      phase = 'stipple'; running = true; pause.disabled = false;
      raf = requestAnimationFrame(tick);
    }
    function tick() {
      if (!running) return;
      if (phase === 'stipple') {
        st.step();
        if (st.moved < 0.015 || st.iter >= 40) { phase = 'walk'; walk = new Walker(st.x, st.y, st.n, 0); }
      } else if (phase === 'walk') {
        walk.run(Math.max(15, Math.ceil(st.n / 100)));
        if (walk.done) { phase = 'opt'; two = new TwoOpt(st.x, st.y, walk.tour); }
      } else if (phase === 'opt') {
        two.run(Math.max(4, Math.ceil(st.n / 250)));
        if (two.done) phase = 'done';
      }
      draw(); say();
      if (phase === 'done') { stop(); pause.disabled = true; svgBtn.disabled = false; }
      else raf = requestAnimationFrame(tick);
    }
    get('go').onclick = begin;
    pause.onclick = () => {
      if (running) { stop(); pause.textContent = '계속'; }
      else if (phase !== 'idle' && phase !== 'done') { running = true; pause.textContent = '일시정지'; raf = requestAnimationFrame(tick); }
    };
    get('n').oninput = () => { get('nv').value = fmt(+get('n').value); };
    get('n').onchange = reset;
    smooth.onchange = () => { if (!running && st) draw(); };
    get('png').onclick = () => savePNG(out, 'stipple-line.png');
    svgBtn.onclick = () => {
      if (phase !== 'done') return;
      download(new Blob([svgOf(st.x, st.y, two.t, smooth.checked, lineWidth(), sty, pal ? band : null)], { type: 'image/svg+xml' }), 'stipple-line.svg');
    };
    document.addEventListener('visibilitychange', () => { if (document.hidden && running) { stop(); pause.textContent = '계속'; } });

    const init = source(get, opt.src, l => {
      lum = l; reset();
      if (wanted) { wanted = false; begin(); }
    }, msg => { status.textContent = msg; });
    init();
    // 화면에 처음 보일 때 한 번 저절로 그린다
    if (opt.autoplay && 'IntersectionObserver' in window) {
      const io = new IntersectionObserver(es => {
        if (es.some(e => e.isIntersecting) && !started) { io.disconnect(); begin(); }
      }, { threshold: 0.35 });
      io.observe(out);
    }
    return { begin, reset };
  }

  function mount(el, opt = {}) {
    if (typeof el === 'string') el = document.querySelector(el);
    if (!el) return null;
    injectCSS();
    return opt.mode === 'line' ? mountLine(el, opt) : mountRelax(el, opt);
  }

  window.Stipple = { mount, loadLum, Stippler, Walker, TwoOpt, tourLength, W, H };
})();
