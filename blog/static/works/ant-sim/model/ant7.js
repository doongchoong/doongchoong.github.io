/* 개미 1명의 7축 심리 모델 (ant7)
 * 브라우저와 Node에서 같이 쓰는 순수 모듈. 시간 단위는 '일'.
 * 개미는 시세를 확인할 때(look)만 판단한다. 확인 간격은 '예민함'과 그때의 불안으로 정해진다.
 * 문서: docs/01-ant-personality.md
 */
(function (root) {
  // ---- 모든 개미가 공유하는 상수 (한 번 보정하고 개인차는 두지 않음) ----
  const K = {
    alpha: 0.88, lambda: 2.25, phi: 1.25, // 가치함수 곡률, 손실 회피, 하락 충격의 볼록성
    tau: 3,                                // 판단의 흐릿함 (시그모이드 온도)
    etaUp: 0.12, etaDn: 0.02, etaW: 0.013, // 한 번 볼 때 기준점이 새 가격 쪽으로 옮겨 가는 비율 (오를 때 / 내릴 때 / 관망 중)
    look0: 4,                              // 보통 사람의 하루 시세 확인 횟수
    theta0: 18, muG: 1.2, muL: 3, muS: 0.4, Ls: 6, cExp: 1.5, // 매도 문턱, 수익 실현의 끌림, 손실 확정의 거부감, 손절 라인
    c: 0.0004, d: 0.0007, rRec: 0.008,     // 인내력 소모(고통, 손실 깊이)와 회복
    rho: 0.3, obs: 0.3,                    // 사회 비교 가중치, 한 번 볼 때 남 소식을 접할 확률
    delta: 0.95, aF: 0.8, bM: 0.5, vW: 2,  // 모멘텀 기억 감쇠(일), 추세 끌림, 놓친 상승 끌림, 저가 끌림
    kW: 0.5, hD: 0.8, thetaW: 15,          // 칼날 공포, 꼭지 의심, 매수 문턱
    muW: 0.5, cW: 0.0008, rW: 0.008,       // 놓친 가격 앵커의 거부감과 그 인내력
    trauma: 15, traumaDecay: 0.98, cool: 3,// 손절 상처, 하루 감쇠, 매도 후 쉬는 기간(일)
    avgStep: 8,                            // 마지막 매수가보다 이만큼(%) 빠지면 물타기 후보
    kHold: 2, yBlend: 2,                   // 수익 인내·손실 고집이 버티는 문턱을 바꾸는 세기, 평단 근처에서 두 문턱을 섞는 폭(%p)
    kBuy: 2,                               // 과감함이 매수 문턱을 바꾸는 세기 (1/4~4배). 매도 쪽 kHold와 같은 이유: 1이면 유형 차이가 묻힘
    kF: 2, kCool: 2,                       // 예민함이 추세 끌림을 키우는 세기, 팔고 나서 쉬는 기간을 줄이는 세기 (자주 보는 사람은 작은 움직임에 반응하고 금방 돌아옴)
    mc: 1.4, fee: 0.002                    // 반대매매 담보비율, 왕복 비용
  };
  // 축 값 0~1 → 배율. 0.5가 보통(1배), 0이면 1/2^k배, 1이면 2^k배
  const m = (v, k = 1) => Math.pow(2, (2 * v - 1) * k);
  const sig = (x) => 1 / (1 + Math.exp(-x));
  const pw = Math.pow, clamp = (x, a, b) => Math.max(a, Math.min(b, x));

  const AXES = [
    ['bold', '과감함', '살 때 문턱이 낮고, 크게 걸고, 빚도 씀'],
    ['lossGrit', '손실 고집', '손실을 확정하기 싫어 버티고 물타기함'],
    ['gainPat', '수익 인내', '수익을 얼마나 오래 들고 가나'],
    ['fear', '겁', '빠질 때 얼마나 아프고, 칼날·꼭지를 얼마나 무서워하나'],
    ['sens', '예민함', '얼마나 자주 시세를 보나 (자주 볼수록 빨리 익숙해지고, 작은 움직임에 반응하고, 팔고 나서 금방 돌아옴)'],
    ['ear', '귀 얇음', '남의 수익에 얼마나 흔들리나'],
    ['style', '스타일', '0 저가형 ↔ 1 추세형'],
  ];

  function create(ax, Q, t = 0, cap = 1e7) {
    const lev = 1 + 2 * clamp((ax.bold - 0.7) / 0.3, 0, 1); // 과감함 0.7 넘으면 신용, 1이면 3배
    return { ax: { ...ax }, cap, cash: cap, sh: 0, C: 0, lev, lastLook: t, seen: Q,
      R: Q, E: 1, regret: 0, F: 0, Rb: Q, Hpk: Q, anchor: Q, Ew: 1, trauma: 0, cool: 0, lastBuy: Q,
      lastReal: null, d: {} };
  }

  // 시세를 한 번 확인하고 판단. 반환: {action:'buy'|'sell'|null, kind, qty|amount}
  function look(a, Q, t, env, rand) {
    const ax = a.ax, dt = Math.max(1e-6, t - a.lastLook), v = (x) => pw(x, K.alpha);
    a.lastLook = t;
    const eq = a.sh * Q + a.cash, my = (eq / a.cap - 1) * 100;
    if (rand() < clamp(K.obs * m(ax.ear), 0, 1)) a.regret = Math.max(0, (env.crowd ?? 0) - my);
    else a.regret *= pw(0.9, dt);
    const rg = K.rho * m(ax.ear) * a.regret;
    let out = { action: null };
    if (a.sh > 0) {
      // --- 보유 중 ---
      const x = (Q / a.R - 1) * 100;                         // 지난번 기준점 대비 (오랜만에 보면 한꺼번에 아픔)
      a.R += (Q > a.R ? K.etaUp : K.etaDn) * (Q - a.R);
      const pain = m(ax.fear) * K.lambda * pw(Math.max(0, -x), K.phi);
      const y = (Q / a.C - 1) * 100;
      const joy = y > 0 ? K.muG * v(y) : 0;
      const gainPull = joy;
      // 손실이 깊어질 때: 손실 고집이 높으면 확정하기 싫어 버티고(lossBr), 낮으면 손실 자체가 팔 이유가 됨(cut, 손절 라인)
      // 확정 거부감은 처음 몇 %에서 크게 늘다가 포화(Ls), 손절 라인은 깊을수록 가파르게(cExp>1) → 보통 사람은 매도 확률이 손익에 대해 V자
      const z = Math.max(0, -y), gL = m(ax.lossGrit, K.kHold);
      const lossBr = y < 0 ? K.muL * K.lambda * v(K.Ls * Math.tanh(z / K.Ls)) * gL : 0, cut = y < 0 ? K.muS * pw(z / 10, K.cExp) * 10 / gL : 0;
      a.E = clamp(a.E + (-(K.c * pain + K.d * Math.max(0, -y)) / m(ax.lossGrit) + K.rRec * (1 - a.E)) * dt, 0, 1);
      // 버티는 문턱: 수익 쪽으로 갈수록 수익 인내가 정함. 손실 쪽은 보통 문턱(손실 고집은 위의 lossBr·cut으로 들어감). 평단 근처는 ±2%p 폭으로 섞음
      const wG = sig(y / K.yBlend), th = K.theta0 * m(wG * ax.gainPat + (1 - wG) * 0.5, K.kHold);
      const A = pain + gainPull + cut + rg, B = a.E * (th + lossBr), pDay = sig((A - B) / K.tau);
      const pLook = 1 - pw(1 - pDay, dt);
      a.d = { mode: 'hold', x, y, pain, joy, gainPull, lossBr, cut, th, rg, A, B, pDay, E: a.E,
        emo: clamp((joy - pain - rg - 0.5 * lossBr) / 40, -1, 1) };
      const coll = a.cash < 0 ? a.sh * Q / -a.cash : Infinity;
      a.d.coll = coll;
      if (coll < K.mc) return { action: 'sell', kind: '반대매매', qty: a.sh };
      if (rand() < pLook) {
        const kind = y > 0 ? '익절' : rg >= 0.3 * A ? '비교 손절' : a.E < 0.5 ? '항복 손절' : '공포 손절';
        out = { action: 'sell', kind, qty: a.sh };
      } else {
        const power = a.cash + Math.max(0, a.cash + a.sh * Q) * (a.lev - 1), f = A / B; // 빚 한도는 지금 내 돈 기준
        a.d.avgZone = Q < a.lastBuy * (1 - K.avgStep / 100) && power > 0.05 * a.cap && f > 0.2 && f < 0.8;
        if (a.d.avgZone && rand() < clamp(0.25 * m(ax.lossGrit) * m(ax.bold) * dt, 0, 1))
          out = { action: 'buy', kind: '물타기', amount: Math.min(power, 0.3 * a.cap * a.lev) };
      }
    } else {
      // --- 관망 중 ---
      a.F = pw(K.delta, dt) * a.F + (Q / a.seen - 1) * 100;
      a.Rb += K.etaW * (Q - a.Rb); a.Hpk = Math.max(a.Hpk, Q);
      a.trauma *= pw(K.traumaDecay, dt); if (a.cool > 0) a.cool -= dt;
      const H = Math.max(0, (Q / a.Rb - 1) * 100), Gw = Math.max(0, (1 - Q / a.Rb) * 100);
      const Dd = Math.max(0, (1 - Q / a.Hpk) * 100), Ma = v(Math.max(0, (Q / a.anchor - 1) * 100));
      a.Ew = clamp(a.Ew + (-K.cW * Ma + K.rW * (1 - a.Ew)) * dt, 0, 1);
      const s = ax.style;
      const fw = s * K.aF * m(ax.sens, K.kF) * Math.max(0, a.F), mw = s * K.bM * Ma, vw = (1 - s) * K.vW * v(Dd);
      const want = fw + mw + vw + rg;
      const base = K.thetaW / m(ax.bold, K.kBuy), knife = m(ax.fear) * K.kW * K.lambda * pw(Gw, K.phi);
      const doubt = m(ax.fear) * K.hD * (1 - 0.5 * s) * pw(H, K.phi), anchorBr = s * a.Ew * K.muW * K.lambda * Ma;
      const Bw = base + knife + doubt + anchorBr + a.trauma;
      const pDay = a.cool > 0 ? 0 : sig((want - Bw) / K.tau), pLook = 1 - pw(1 - pDay, dt);
      a.d = { mode: 'watch', fw, mw, vw, rg, want, base, knife, doubt, anchorBr, trauma: a.trauma, B: Bw, pDay, Dd, Ew: a.Ew,
        cool: a.cool, emo: clamp(-(rg + mw * 0.5) / 60, -1, 0) };
      if (rand() < pLook) {
        const kind = vw >= Math.max(fw, mw, rg) && Dd > 5 ? '저가 매수' : a.Ew < 0.5 ? '항복 매수' : rg >= 0.4 * want ? '비교 매수' : Q < a.Hpk * 0.97 ? '눌림목 매수' : '추격 매수';
        out = { action: 'buy', kind, amount: a.cash * clamp(0.3 + 0.7 * ax.bold, 0, 1) + Math.max(0, a.cash) * (a.lev - 1) }; // 빚 한도는 지금 내 돈 기준 (처음 원금 기준이면 잃은 뒤엔 사자마자 반대매매)
      }
    }
    a.seen = Q;
    return out;
  }

  // 다음 시세 확인까지 걸리는 시간(일). 예민할수록, 불안할수록 자주 본다
  function nextGap(a, rand) {
    const d = a.d || {}, anx = d.mode === 'hold' ? Math.min(3, (d.pain || 0) / 25) : Math.min(2, (d.rg || 0) / 30);
    const rate = K.look0 * m(a.ax.sens, 2) * (1 + anx);
    return -Math.log(1 - rand()) / rate;
  }

  // 체결 반영 (시뮬레이터가 호출)
  function fill(a, side, Q, x, kind) {
    if (side > 0) {
      const q = Math.floor(x / (Q * (1 + K.fee / 2))); if (q <= 0) return 0;
      const first = a.sh === 0;
      a.C = (a.C * a.sh + Q * q) / (a.sh + q); a.sh += q; a.cash -= q * Q * (1 + K.fee / 2); a.lastBuy = Q;
      if (first) { a.R = Q; a.E = 1; }
      return q;
    }
    const q = Math.min(a.sh, x); a.cash += q * Q * (1 - K.fee / 2); a.sh -= q;
    if (a.sh === 0) {
      const real = (Q * (1 - K.fee) / a.C - 1) * 100; a.lastReal = real;
      if (real < 0) a.trauma = K.trauma * Math.min(1, -real / 10);
      a.cool = K.cool / m(a.ax.sens, K.kCool); a.anchor = Q; a.Rb = Q; a.Hpk = Q; a.F = 0; a.Ew = 1; a.C = 0;
    }
    return q;
  }

  // 지금 판단을 가장 크게 좌우하는 성격 축 2~3개와 설명
  // all=true면 걸러내지 않고 모든 후보와 점수를 돌려줌 (화면에서 부드럽게 보여 줄 때)
  function explain(a, all) {
    const d = a.d || {}, ax = a.ax, out = [];
    const add = (k, w, hi, lo) => { const dev = Math.abs(ax[k] - 0.5) * 2; if (w > 0) out.push({ k, score: dev * w, text: ax[k] >= 0.5 ? hi : lo }); };
    if (d.mode === 'hold') {
      if (d.y < 0) {
        add('lossGrit', Math.min(1, -d.y / 8), '손실 확정이 싫어서 버티는 중', '손실이 더 커지기 전에 자르려 함');
        add('fear', Math.min(1, d.pain / 25 + 0.2), '하락이 유난히 아프게 느껴짐', '빠져도 비교적 덤덤함');
        add('bold', d.avgZone ? 1 : 0.25, '물타기로 평단을 낮추고 싶어 함', '더 사서 버틸 생각은 없음');
      } else {
        add('gainPat', Math.min(1, d.y / 6 + 0.2), '수익을 더 키우려고 들고 있음', '조금 올랐는데 벌써 팔고 싶어 함');
        add('fear', Math.min(1, d.pain / 25), '수익이 줄어드는 게 불안함', '출렁여도 덤덤함');
      }
      add('sens', Math.min(1, Math.abs(d.x) / 6), '자주 봐서 가격 변화가 그때그때 체감됨', '가끔 봐서 아직 예전 가격을 기준으로 생각함');
      add('ear', Math.min(1, a.regret / 15), '남들은 벌었다는 소식에 더 괴로움', '남 수익엔 신경 안 씀');
    } else if (d.mode === 'watch') {
      const act = a.F > 1 || d.Dd > 5;
      add('style', act ? 1 : 0.5, '오르는 걸 보니 올라타고 싶음', '고점보다 싸져야 관심이 감');
      add('bold', 0.8, '조금만 확신이 생겨도 들어갈 준비', '웬만해선 안 들어감');
      add('fear', Math.min(1, (d.knife + d.doubt) / 20), '떨어지는 칼날·꼭지가 무서워 못 삼', '가격 움직임이 무섭진 않음');
      add('ear', Math.min(1, a.regret / 15), '남들 버는 걸 보니 조급함', '남 수익엔 신경 안 씀');
      add('sens', 0.3, '시세를 수시로 들여다봄', '가끔만 확인함');
    }
    out.sort((p, q) => q.score - p.score);
    const name = Object.fromEntries(AXES.map((x) => [x[0], x[1]]));
    const L = out.map((x) => ({ ...x, id: d.mode + ':' + x.k, name: name[x.k], v: ax[x.k] }));
    return all ? L : L.filter((x) => x.score > 0.12).slice(0, 3);
  }

  // pOverride: 화면에서 부드럽게 한 확률을 넘기면 그걸로 판정
  function headline(a, pOverride) {
    const d = { ...(a.d || {}) }; if (pOverride != null) d.pDay = pOverride;
    if (d.mode === 'hold') {
      if (d.coll < K.mc * 1.1) return '반대매매 직전';
      const p = d.pDay;
      if (d.y < 0) return p > 0.5 ? '팔기 직전' : p > 0.1 ? '흔들리는 중' : '버티는 중';
      return p > 0.5 ? '익절 직전' : p > 0.1 ? '팔까 고민 중' : '들고 가는 중';
    }
    if (d.mode === 'watch') {
      if (d.cool > 0) return '팔고 나서 쉬는 중';
      return d.pDay > 0.5 ? '사기 직전' : d.pDay > 0.1 ? '살까 고민 중' : '관망 중';
    }
    return '';
  }

  const PRESETS = {
    '보통 개미': { bold: .5, lossGrit: .5, gainPat: .5, fear: .5, sens: .5, ear: .5, style: .5 },
    '처분효과 개미': { bold: .6, lossGrit: .9, gainPat: .15, fear: .5, sens: .6, ear: .5, style: .6 },
    '물린 개미': { bold: .7, lossGrit: .85, gainPat: .5, fear: .9, sens: .7, ear: .6, style: .7 },
    '존버': { bold: .5, lossGrit: .9, gainPat: .9, fear: .2, sens: .15, ear: .2, style: .4 },
    '초단타': { bold: .8, lossGrit: .1, gainPat: .1, fear: .6, sens: .95, ear: .5, style: .9 },
    '프로 트레이더': { bold: .6, lossGrit: .1, gainPat: .85, fear: .3, sens: .7, ear: .1, style: .7 },
    '빚투 추격자': { bold: .95, lossGrit: .7, gainPat: .4, fear: .3, sens: .8, ear: .9, style: .95 },
    '저가 사냥꾼': { bold: .5, lossGrit: .6, gainPat: .6, fear: .3, sens: .4, ear: .2, style: .05 },
  };

  const api = { K, AXES, PRESETS, m, create, look, nextGap, fill, explain, headline };
  if (typeof module !== 'undefined') module.exports = api; else root.Ant7 = api;
})(typeof window !== 'undefined' ? window : globalThis);
