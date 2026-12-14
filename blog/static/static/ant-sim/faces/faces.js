/* 개미의 표정. 상태 문장(Ant7.headline)과 매매 종류(kind)를 표정 이름으로 바꾸고, 그 이름의 그림 파일을 보여 준다.
 *
 * 그림 세트 바꾸기 (예: 페페콘)
 *   1. faces/pepe/ 폴더를 만들고, 아래 FACES의 이름으로 파일을 넣는다. 예: faces/pepe/hold_loss_shaky.png
 *   2. 아래 SETS.pepe의 ext를 파일 확장자에 맞춘다. 이름이나 확장자가 다른 파일은 files에 적는다.
 *   3. use를 'pepe'로 바꾼다. 주소 뒤에 ?faces=pepe 를 붙이면 코드를 안 고치고 시험해 볼 수 있다.
 *   없는 파일은 자동으로 human 세트 그림이 대신 나온다. 그래서 몇 개만 먼저 넣어도 된다.
 *   전체를 한눈에 보려면 faces.html을 연다.
 */
(function (root) {
  const SETS = {
    human: { dir: 'faces/human', ext: 'svg' },
    pepe: { dir: 'faces/pepe', ext: 'png', files: { /* ev_take_profit: 'pepe-happy.gif' */ } },
    clojjang: { dir: 'faces/clojjang', ext: 'png' },   // 스티커 시트 한 장을 tools/slice-sheet.js로 자른 것
  };
  let use = 'clojjang';
  let base = '';            // 페이지가 faces 폴더와 다른 위치에 있으면 setBase('../')처럼 맞춘다
  const FALLBACK = 'human';
  const EVENT_DAYS = 1;     // 매매 직후 이만큼(시뮬 일) 동안은 매매 표정을 보여 준다

  // [이름, 언제, 표정]
  const FACES = [
    ['hold_gain_ride', '들고 가는 중', '흐뭇'],
    ['hold_gain_think', '팔까 고민 중', '입꼬리 올라간 채 망설임'],
    ['hold_gain_ready', '익절 직전', '들뜸'],
    ['hold_loss_endure', '버티는 중', '이 악묾'],
    ['hold_loss_shaky', '흔들리는 중', '식은땀'],
    ['hold_loss_ready', '팔기 직전', '패닉'],
    ['hold_margin', '반대매매 직전', '절망'],
    ['wait_idle', '관망 중', '무표정'],
    ['wait_think', '살까 고민 중', '곁눈질'],
    ['wait_ready', '사기 직전', '눈 돌아감'],
    ['wait_cool', '팔고 나서 쉬는 중', '넋 나감'],
    ['ev_take_profit', '익절', '환호'],
    ['ev_fear_cut', '공포 손절', '비명'],
    ['ev_capitulate_cut', '항복 손절', '눈물·체념'],
    ['ev_envy', '비교 손절 · 비교 매수', '질투·조급'],
    ['ev_margin_call', '반대매매', '멘붕'],
    ['ev_average_down', '물타기', '비장'],
    ['ev_chase', '추격 매수 · 항복 매수', '흥분'],
    ['ev_dip_buy', '저가 매수 · 눌림목 매수', '음흉한 미소'],
  ];
  const LABEL = Object.fromEntries(FACES.map(([k, when, look]) => [k, `${when} (${look})`]));

  // Ant7.headline()이 돌려주는 문장 → 표정
  const BY_HEAD = {
    '들고 가는 중': 'hold_gain_ride', '팔까 고민 중': 'hold_gain_think', '익절 직전': 'hold_gain_ready',
    '버티는 중': 'hold_loss_endure', '흔들리는 중': 'hold_loss_shaky', '팔기 직전': 'hold_loss_ready',
    '반대매매 직전': 'hold_margin',
    '관망 중': 'wait_idle', '살까 고민 중': 'wait_think', '사기 직전': 'wait_ready', '팔고 나서 쉬는 중': 'wait_cool',
  };
  // Ant7.look()이 돌려주는 kind → 표정
  const BY_KIND = {
    '익절': 'ev_take_profit', '공포 손절': 'ev_fear_cut', '항복 손절': 'ev_capitulate_cut',
    '비교 손절': 'ev_envy', '비교 매수': 'ev_envy', '반대매매': 'ev_margin_call', '물타기': 'ev_average_down',
    '추격 매수': 'ev_chase', '항복 매수': 'ev_chase', '저가 매수': 'ev_dip_buy', '눌림목 매수': 'ev_dip_buy',
  };

  // headline: 지금 상태 문장. kind, sinceTrade: 마지막 매매의 종류와 그 뒤 지난 시간(일). 매매가 없었으면 생략
  function key({ headline, kind, sinceTrade } = {}) {
    if (kind && sinceTrade != null && sinceTrade < EVENT_DAYS && BY_KIND[kind]) return BY_KIND[kind];
    return BY_HEAD[headline] || 'wait_idle';
  }
  function url(k, set = use) {
    const s = SETS[set] || SETS[FALLBACK];
    return base + s.dir + '/' + ((s.files && s.files[k]) || k + '.' + s.ext);
  }
  // <img>에 표정을 건다. 같은 표정이면 아무것도 안 한다. 파일이 없으면 human 세트로 대신한다
  function show(img, k) {
    const tag = use + ':' + k;
    if (img.dataset.face === tag) return;
    img.dataset.face = tag;
    img.alt = LABEL[k] || k;
    img.onerror = () => { img.onerror = null; img.src = url(k, FALLBACK); };
    img.src = url(k);
  }
  const setUse = (name) => { if (SETS[name]) use = name; return use; };
  const setBase = (b) => { base = b; };

  if (typeof location !== 'undefined') setUse(new URLSearchParams(location.search).get('faces'));

  const api = { SETS, FACES, LABEL, BY_HEAD, BY_KIND, EVENT_DAYS, key, url, show, setUse, setBase, get use() { return use; } };
  if (typeof module !== 'undefined') module.exports = api; else root.Faces = api;
})(typeof window !== 'undefined' ? window : globalThis);
