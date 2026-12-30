'use strict';
const C = window.Cal;
const $ = (id) => document.getElementById(id);
const WD = ['日', '月', '火', '水', '木', '金', '土'];
const CALS = [['my', '自分の予定'], ['class', '授業'], ['study', '勉強・書類'], ['deadline', '試験・締切・節目'], ['univ', '祝日・学年暦']];

// ---------------------------------------------------------------- 小さな道具
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style') Object.entries(v).forEach(([a, b]) => el.style.setProperty(a, b));
    else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(3).filter((x) => x != null && x !== false));
  return el;
}
const pad = C.pad;
const paths = () => (data.settings || {}).pathNames || {}; // 計画が複数あるときの名前（個人に関わるので calendar.json に置く）
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const nowMin = () => new Date().getHours() * 60 + new Date().getMinutes();
const localIso = () => { const d = new Date(); return `${today()}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}`; };
const rand = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (x) => 'abcdefghijklmnopqrstuvwxyz0123456789'[x % 36]).join('');
const stamp = () => localIso().slice(0, 19).replace(/[-:]/g, '').replace('T', '_');
const md = (d) => `${+d.slice(5, 7)}月${+d.slice(8)}日(${WD[C.dow(d)]})`;
const ymd = (d) => (d.slice(0, 4) === today().slice(0, 4) ? md(d) : `${d.slice(0, 4)}年${md(d)}`);
const tm = (m) => `${Math.floor(m / 60)}:${pad(m % 60)}`;
const hours = (m) => `${Math.round(m / 6) / 10}時間`;
function load(k, def) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? def : v; } catch (e) { return def; } }
function store(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
let toastTimer;
function toast(text, bad) {
  $('toast').textContent = text;
  $('toast').className = 'toast on' + (bad ? ' bad' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').className = 'toast'; }, bad ? 6000 : 2600);
}

// ---------------------------------------------------------------- 送り先と鍵（家計簿の受付ページと同じ考え方）
const CKEY = 'keikaku.conn.v1';
const EXEC_RE = /^https:\/\/script\.google\.com\/(?:a\/macros\/[A-Za-z0-9.-]+|macros)\/s\/[A-Za-z0-9_-]{10,200}\/exec$/;
const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);
let conn = null;
function validConn(exec, k) {
  const ok = EXEC_RE.test(exec || '') || (LOCAL && exec === `${location.origin}/exec`); // 手元で試すときだけ
  return ok && /^[0-9a-f]{32}$/.test(k || '') ? { exec, k } : null;
}
function parseConn(text) {
  const m = String(text || '').match(/https?:\/\/[^\s"'<>]+/);
  if (!m) return null;
  let u;
  try { u = new URL(m[0]); } catch (e) { return null; }
  if (u.hostname === 'script.google.com') return validConn(u.origin + u.pathname, u.searchParams.get('k'));
  const p = new URLSearchParams(u.hash.slice(1));
  return validConn(p.get('u'), p.get('k'));
}
const standalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
function initConn() {
  const p = new URLSearchParams(location.hash.slice(1));
  const hash = validConn(p.get('u'), p.get('k'));
  const v = load(CKEY, null);
  const saved = v ? validConn(v.exec, v.k) : null;
  // ホーム画面のアイコンは作ったときの # のまま開く。その後に貼り直した鍵があれば、そちらを使う
  if (hash && !(saved && v.pasted && standalone())) { store(CKEY, { ...hash, pasted: false }); return hash; }
  return saved;
}
function showSetup(msg) {
  $('setup').hidden = false;
  $('app').hidden = !conn;
  $('setupMsg').hidden = !msg;
  $('setupMsg').textContent = msg || '';
}
$('setupSave').addEventListener('click', () => {
  const c = parseConn($('setupUrl').value);
  if (!c) return showSetup('URLを読み取れませんでした。「https://script.google.com/…/exec?k=…」の形のURLを、全部貼り付けてください。');
  conn = c;
  store(CKEY, { ...c, pasted: true });
  history.replaceState(null, '', `${location.pathname}#u=${encodeURIComponent(c.exec)}&k=${c.k}`);
  $('setupUrl').value = '';
  $('setup').hidden = true;
  $('app').hidden = false;
  if (!standalone()) toast('保存しました。共有ボタンから「ホーム画面に追加」してください');
  render();
  sync();
});

// ---------------------------------------------------------------- データと同期
const BKEY = 'keikaku.base.v1';
const OKEY = 'keikaku.ops.v1';
let base = load(BKEY, null) || { version: '', events: [], sessions: [], proposals: [], notes: [], log: [], phases: [], health: [], applied: [], settings: {} };
let ops = load(OKEY, []); // この端末や別の端末で入れて、まだ Claude が取り込んでいない変更
let data;
let syncing = false;
let offline = false;
function remake() {
  data = C.overlay(base, ops);
  data.view = data.path || 'U';
}
function keepOps() {
  if (!store(OKEY, ops)) toast('端末に保存できませんでした。送信が終わるまで閉じないでください', true);
}
async function call(fn, arg) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 60000);
  try {
    // text/plain で送ると、Apps Script が答えられない事前確認（CORS のプリフライト）が起きない
    const res = await fetch(conn.exec, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ fn, key: conn.k, arg }), credentials: 'omit', cache: 'no-store', signal: ctrl.signal });
    if (!res.ok) throw new Error(`通信エラー (${res.status})`);
    const v = await res.json();
    if (!v || !v.ok) throw new Error((v && v.error) || '通信エラー');
    return v.result;
  } finally {
    clearTimeout(timer);
  }
}
function add(op) {
  ops.push({ id: `K_${stamp()}_${rand(6)}`, at: localIso(), ...op });
  keepOps();
  remake();
  render();
  sync();
}
let again = false;
async function sync() {
  if (!conn) return;
  if (syncing) { again = true; return; }
  syncing = true;
  renderSync();
  try {
    for (const op of ops.filter((o) => !o.sent)) {
      const { sent, ...body } = op;
      try {
        await call('saveOp', body);
        op.sent = true;
      } catch (err) {
        if (!String(err.message).includes('入力エラー')) throw err;
        ops = ops.filter((o) => o !== op); // 送り直しても通らないもの
        toast(err.message, true);
      }
      keepOps();
    }
    const r = await call('getState', { version: base.version, have: ops.map((o) => o.id) });
    if (r.calendar) { base = r.calendar; store(BKEY, base); }
    const applied = new Set(base.applied || []);
    const have = new Set(ops.map((o) => o.id));
    ops = ops.concat(r.pending.filter((o) => !have.has(o.id)).map((o) => ({ ...o, sent: true })));
    const old = C.addDays(today(), -14);
    ops = ops.filter((o) => !applied.has(o.id) && !(o.sent && !r.ids.includes(o.id) && o.at < old));
    keepOps();
    offline = false;
    remake();
    render();
  } catch (err) {
    offline = true;
    if (String(err.message).includes('鍵エラー')) showSetup('鍵が合いません。新しい鍵の付いたURLを貼り付けてください。');
  }
  syncing = false;
  renderSync();
  if (again) { again = false; sync(); }
}
function renderSync() {
  const unsent = ops.filter((o) => !o.sent).length;
  const wait = ops.length - unsent;
  const t = unsent && offline ? `未送信 ${unsent}件（電波が戻ると送ります）` : syncing && unsent ? '送信中…'
    : wait ? `Claudeの更新待ち ${wait}件` : !base.version ? (syncing ? '読み込み中…' : offline ? '読み込めませんでした。電波を確かめてください' : '計画がまだありません') : '';
  $('sync').textContent = t;
  $('sync').hidden = !t;
  const n = data.proposals.filter((p) => p.status === 'open').length;
  $('badge').textContent = n;
  $('badge').hidden = !n;
}

// ---------------------------------------------------------------- 画面（iPhone の標準カレンダーの動きに合わせる）
const MODES = {
  month: [['compact', 'コンパクト'], ['stack', 'スタック'], ['detail', '詳細'], ['list', 'リスト']],
  day: [['one', '1日'], ['two', '複数日'], ['list', 'リスト']],
};
const ICON = {
  back: 'M15 5l-7 7 7 7', plus: 'M12 5v14M5 12h14', x: 'M6.5 6.5l11 11M17.5 6.5l-11 11', check: 'M5 12.5l4.5 4.5L19 7.5',
  find: 'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0M15.3 15.3L20.5 20.5',
  cal: 'M5 6h14a1.5 1.5 0 0 1 1.5 1.5v11A1.5 1.5 0 0 1 19 20H5a1.5 1.5 0 0 1-1.5-1.5v-11A1.5 1.5 0 0 1 5 6M3.5 10.5h17M8 3.5V6M16 3.5V6',
  tray: 'M3.5 13.5L6.2 5h11.6l2.7 8.5V19h-17zM3.5 13.5h5l1.3 2.5h4.4l1.3-2.5h5',
  compact: 'M4 5h16M4 9.7h16M4 14.3h16M4 19h16', stack: 'M4 4.5h16v6H4zM4 13.5h16v6H4z', detail: 'M4 4.5h16v15H4zM7.5 9h9M7.5 12.5h9M7.5 16h5',
  list: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01', one: 'M6.5 4.5h11v15h-11z', two: 'M3.5 4.5h7.5v15H3.5zM13 4.5h7.5v15H13z',
};
function svg(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  p.setAttribute('d', ICON[name]);
  s.append(p);
  return s;
}
const mode = { month: 'detail', day: 'one' };
for (const [k, v] of Object.entries(load('keikaku.mode.v1', {}))) if (MODES[k] && MODES[k].some(([m]) => m === v)) mode[k] = v;
let view = 'month';
let sel = today();
let query = '';
let cur = { key: '' }; // いま出ている画面。refresh（中身だけ作り直す）と enter（sel の場所を出す）を持つ
const hidden = new Set(load('keikaku.hidden.v1', []));
function items(from, to) {
  const all = C.expand(data, from, to, data.view).filter((x) => !hidden.has(x.cal));
  // 予定と重なったままの勉強は、まだ組み直していないもの
  const block = C.expand({ events: data.events.filter((e) => !e.allDay || e.noStudy) }, from, to, data.view);
  for (const x of all) {
    if (x.kind === 'study' && !x.ses.state && x.date >= today()) {
      x.wait = C.onDay(block, x.date).some((b) => (b.ev.allDay ? true : b.s < x.e && x.s < b.e));
    }
  }
  return all;
}
const time = (x) => (x.allDay ? '終日' : `${tm(x.s)}〜${x.e === 1440 ? '24:00' : tm(x.e)}`);
const STATE = { done: 'できた', part: '一部', miss: 'できなかった' };
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function render(enter) {
  if (!conn) return;
  const key = mode[view] ? `${view} ${mode[view]}` : view;
  const fresh = key !== cur.key;
  if (fresh) {
    if (cur.leave) cur.leave();
    cur = { key, ...{ year: yearView, month: mode.month === 'list' ? monthList : monthScroll, day: mode.day === 'list' ? dayList : dayPages, find: findView }[view]() };
    $('main').className = key;
    $('main').replaceChildren(...cur.body);
    $('sub').replaceChildren(...(cur.head || []));
  }
  renderBar();
  if (fresh || enter) cur.enter(!fresh);
  else cur.refresh();
  renderSync();
}
const DEPTH = { year: 0, month: 1, day: 2 };
/** 画面を移る。el から移るときは、その場所から広がるように見せる */
function go(v, d, el) {
  const step = (DEPTH[v] ?? 1) - (DEPTH[view] ?? 1);
  const r = el && el.getBoundingClientRect();
  if (d) sel = d;
  view = v;
  render(true);
  if (step && !calm()) {
    const m = $('main').getBoundingClientRect();
    const x = r ? r.left + r.width / 2 - m.left : m.width / 2;
    const y = (r ? r.top + r.height / 2 : innerHeight / 2) - m.top;
    $('main').animate([{ opacity: 0, transform: `scale(${step > 0 ? 0.86 : 1.12})`, transformOrigin: `${x}px ${y}px` }, { opacity: 1, transform: 'none', transformOrigin: `${x}px ${y}px` }], { duration: 240, easing: 'cubic-bezier(.2,.8,.2,1)' });
  }
}
/** 保存した予定が見えるところへ移る。もう見えていれば動かさない */
function reveal(d) {
  if (!d || view === 'year' || view === 'find' || mode[view] === 'list' && view === 'day') return render();
  const far = view === 'month' && mode.month !== 'list' ? monthIndex(d) !== monthIndex(sel) : d !== sel;
  if (far) go(view, d); else render();
}
function renderBar() {
  const back = $('back');
  back.hidden = view === 'year';
  const t = { month: `${sel.slice(0, 4)}年`, day: `${+sel.slice(5, 7)}月`, find: '' }[view];
  back.replaceChildren(svg(view === 'find' ? 'x' : 'back'), ...(t ? [t] : []));
  back.setAttribute('aria-label', view === 'find' ? '検索を閉じる' : `${t}の表示に戻る`);
  $('mode').hidden = !mode[view];
  if (mode[view]) $('mode').replaceChildren(svg(mode[view]));
  $('find').hidden = view === 'find';
}
function openMenu() {
  $('menu').replaceChildren(...MODES[view].map(([k, t]) => h('button', { type: 'button', role: 'menuitemradio', 'aria-checked': String(mode[view] === k), onclick: () => {
    $('menu').hidePopover();
    mode[view] = k;
    store('keikaku.mode.v1', mode);
    render(true);
  } }, h('span', { class: 'tick' }, mode[view] === k && svg('check')), h('span', {}, t), svg(k))));
  $('menu').showPopover();
}

// 年と月は、前後に長く続く1枚の画面として並べる
const Y0 = +today().slice(0, 4) - 6;
const YN = 17;
const monthAt = (i) => `${Y0 + Math.floor(i / 12)}-${pad((i % 12) + 1)}-01`;
const monthIndex = (d) => Math.max(0, Math.min(YN * 12 - 1, (+d.slice(0, 4) - Y0) * 12 + +d.slice(5, 7) - 1));
const monthDays = (first) => C.diff(first, C.addDays(first, 31).slice(0, 8) + '01');
/** その月に移ったときに選ぶ日：いまの月なら今日、ほかは1日 */
const firstOf = (i) => (monthIndex(today()) === i ? today() : monthAt(i));

/** 区画を n 個並べる。高さは CSS で決まっているので、中身は画面の近くにあるものだけ作る */
function flow(n, make, fill, root) {
  const on = new Set();
  const secs = Array.from({ length: n }, (_, i) => make(i));
  const index = new Map(secs.map((s, i) => [s, i]));
  const put = (i) => { if (secs[i] && !on.has(i)) { on.add(i); secs[i].replaceChildren(...fill(i)); } };
  const io = new IntersectionObserver((es) => es.forEach((e) => {
    const i = index.get(e.target);
    if (e.isIntersecting) put(i);
    else if (on.delete(i)) e.target.replaceChildren();
  }), { root: root || null, rootMargin: '1000px 0px' });
  secs.forEach((s) => io.observe(s));
  return { secs, around: (i) => [i - 1, i, i + 1].forEach(put), again: () => on.forEach((i) => secs[i].replaceChildren(...fill(i))), stop: () => io.disconnect() };
}
/** 1枚ずつ止まるスクロールが止まったら、何枚目かを知らせる */
function settle(el, size, fn) {
  let timer;
  const check = () => {
    if (!el.isConnected) return; // もう別の画面に移っている
    const at = el.scrollTop / (size() || 1);
    if (Math.abs(at - Math.round(at)) * size() > 2) timer = setTimeout(check, 120); // まだ指で動かしている
    else fn(Math.round(at));
  };
  el.addEventListener('scroll', () => { clearTimeout(timer); timer = setTimeout(check, 90); }, { passive: true });
}
/** 横に1枚ずつ送る欄。1回のスワイプで進むのは1枚だけで、動いている途中でも次を送れる。
 * make(k) が k 枚目を作る。turn は半分を過ぎて見える枚が変わったとき、aim は指を離して行き先が決まったときに呼ぶ。
 * zone は指を受け取る範囲（なければ el） */
function slider(el, n, make, { turn, aim, held, zone = el }) {
  const track = h('div', { class: 'track' });
  const pages = new Map();
  let pos = 0; // 左端に見えている枚（小数は途中）
  let goal = 0; // 止まる枚
  let seen = 0;
  let raf = 0;
  let finger = false;
  let late = false;
  let mute = false;
  el.classList.add('slide');
  zone.classList.add('swipe');
  el.style.setProperty('--n', String(n));
  el.append(track);
  const build = (k) => { const p = make(k); p.style.left = `${k * 100 / n}%`; return p; };
  const rest = () => pages.forEach((p, k) => { p.inert = k < goal || k >= goal + n; });
  const show = (v) => {
    pos = v;
    track.style.transform = `translate3d(${-v * 100 / n}%, 0, 0)`;
    const c = Math.round(v);
    for (let k = c - 2; k < c + n + 2; k++) if (!pages.has(k)) { const p = build(k); p.inert = true; pages.set(k, p); track.append(p); }
    pages.forEach((p, k) => { if (k < c - 3 || k > c + n + 2) { p.remove(); pages.delete(k); } });
    if (c !== seen) { seen = c; if (turn) turn(c); }
  };
  const to = (k, smooth) => {
    cancelAnimationFrame(raf);
    goal = k;
    if (!smooth || calm()) { show(k); rest(); return; }
    const a = pos;
    const t0 = performance.now();
    const step = (t) => {
      const u = Math.min(1, Math.max(0, (t - t0) / 320));
      show(u < 1 ? a + (k - a) * (1 - (1 - u) ** 3) : k);
      if (u < 1) raf = requestAnimationFrame(step); else rest();
    };
    raf = requestAnimationFrame(step);
  };
  const redo = () => { // 中身だけ作り直す。指で動かしている間は、離すまで待つ
    late = finger;
    if (finger) return;
    pages.forEach((p, k) => { const q = build(k); q.inert = p.inert; p.replaceWith(q); pages.set(k, q); });
  };
  const send = (k) => { const was = goal; to(k, true); if (k !== was && aim) aim(k, was); };
  zone.addEventListener('touchmove', (e) => { if (finger && e.cancelable) e.preventDefault(); }, { passive: false }); // 横に動かし始めたら、たてには送らない
  zone.addEventListener('click', (e) => { if (mute) { e.stopPropagation(); e.preventDefault(); } }, true);
  zone.addEventListener('pointerdown', (e) => {
    if (e.button || !e.isPrimary) return;
    const at = goal; // 前のスワイプがまだ動いていても、その行き先から数える
    let grab = null;
    let marks = [{ t: e.timeStamp, x: e.clientX }];
    const move = (m) => {
      if (m.pointerId !== e.pointerId || (held && held())) return;
      if (!grab) {
        const dx = Math.abs(m.clientX - e.clientX);
        if (dx < 6 || dx < Math.abs(m.clientY - e.clientY)) return;
        cancelAnimationFrame(raf);
        grab = { x: m.clientX, pos };
        finger = true;
        try { zone.setPointerCapture(e.pointerId); } catch (err) { /* もう離れている */ }
      }
      marks = marks.filter((q) => m.timeStamp - q.t < 90).concat({ t: m.timeStamp, x: m.clientX });
      show(Math.max(Math.min(at - 1, grab.pos), Math.min(Math.max(at + 1, grab.pos), grab.pos - (m.clientX - grab.x) / (el.clientWidth / n))));
    };
    const end = (m) => {
      if (m.pointerId !== e.pointerId) return;
      removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end);
      if (!grab) return;
      finger = false;
      mute = true;
      setTimeout(() => { mute = false; }, 80);
      const near = marks.filter((q) => m.timeStamp - q.t < 90);
      const speed = near.length && m.timeStamp > near[0].t ? (near[0].x - m.clientX) / (m.timeStamp - near[0].t) : 0;
      const far = (e.clientX - m.clientX) / (el.clientWidth / n);
      const dir = Math.abs(speed) > 0.25 ? Math.sign(speed) : Math.abs(far) >= 0.5 ? Math.sign(far) : 0;
      send(m.type === 'pointerup' && dir === Math.sign(far) ? at + dir : at);
      if (late) redo();
    };
    addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end);
  });
  let sum = 0;
  let quiet;
  zone.addEventListener('wheel', (e) => { // パソコンの横スクロールでも、1回で1枚
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    e.preventDefault();
    clearTimeout(quiet);
    quiet = setTimeout(() => { sum = 0; }, 160);
    if (sum === null) return;
    sum += e.deltaX;
    if (Math.abs(sum) > 40) { send(goal + Math.sign(sum)); sum = null; }
  }, { passive: false });
  return { to, redo, goal: () => goal, stop: () => cancelAnimationFrame(raf) };
}
/** 遠いところへは、近くまで飛んでから滑らかに動かす */
function scrollNear(y, smooth) {
  const top = Math.max(0, y);
  if (!smooth || calm()) return scrollTo(0, top);
  const far = innerHeight * 1.5;
  if (Math.abs(top - scrollY) > far * 1.5) scrollTo(0, top + (scrollY > top ? far : -far));
  scrollTo({ top, behavior: 'smooth' });
}

function yearView() {
  const t = today();
  const f = flow(YN, (i) => h('section', { class: 'yr', 'aria-label': `${Y0 + i}年` }), (i) => {
    const y = Y0 + i;
    return [h('h1', { class: t.startsWith(String(y)) ? 'now' : '' }, `${y}年`), h('div', { class: 'minis' }, Array.from({ length: 12 }, (_, m) => {
      const first = monthAt(i * 12 + m);
      const now = t.startsWith(first.slice(0, 7));
      return h('button', { type: 'button', class: 'mini', 'aria-label': `${y}年${m + 1}月`, onclick: (e) => go('month', firstOf(i * 12 + m), e.currentTarget) },
        h('b', { class: now ? 'now' : '' }, `${m + 1}月`),
        h('span', { class: 'mg', 'aria-hidden': 'true' }, Array.from({ length: C.dow(first) }, () => h('i')),
          Array.from({ length: monthDays(first) }, (_, k) => h('i', { class: now && k + 1 === +t.slice(8) ? 'now' : '' }, String(k + 1)))));
    }))];
  });
  return { body: f.secs, refresh: f.again, leave: f.stop, enter: (smooth) => { const i = +sel.slice(0, 4) - Y0; f.around(i); if (f.secs[i]) scrollNear(f.secs[i].offsetTop - $('bar').offsetHeight, smooth); } };
}

const weekHead = () => h('div', { class: 'wds', 'aria-hidden': 'true' }, WD.map((w, i) => h('span', { class: i % 6 ? '' : 'we' }, w)));
/** 月の表の1日分：「詳細」では授業と勉強をまとめて、ほかは1件ずつ */
function summary(list, d) {
  const cls = list.filter((x) => x.cal === 'class');
  const st = list.filter((x) => x.kind === 'study');
  const out = [];
  if (cls.length) out.push({ cal: 'class', title: `授業 ${cls.length}`, date: d, last: d });
  if (st.length) out.push({ cal: 'study', title: `勉強 ${Math.round(st.reduce((a, x) => a + x.e - x.s, 0) / 6) / 10}h`, date: d, last: d, wait: st.some((x) => x.wait), done: st.every((x) => x.ses.state === 'done') });
  return out;
}
/** 1か月分の日付の欄。前後の月の日は出さない */
function monthCells(first, kind) {
  const n = monthDays(first);
  const lead = C.dow(first);
  const all = items(first, C.addDays(first, n - 1));
  const t = today();
  const rank = { my: 0, deadline: 1, univ: 2, class: 3, study: 4 };
  const max = { detail: 5, stack: 7 }[kind];
  const out = kind === 'list' ? [] : [h('b', { class: 'ml' + (t.startsWith(first.slice(0, 7)) ? ' now' : ''), style: { 'grid-column': String(lead + 1) } }, `${+first.slice(5, 7)}月`)];
  for (let w = 0; w * 7 < lead + n; w++) {
    const ws = C.addDays(first, w * 7 - lead);
    const lo = w ? 0 : lead;
    const hi = Math.min(6, lead + n - 1 - w * 7);
    const lanes = Array.from({ length: 7 }, () => []);
    if (max) {
      const put = (x) => {
        const s = Math.max(lo, C.diff(ws, x.date));
        const e = Math.min(hi, C.diff(ws, x.last));
        let l = 0;
        while (lanes.slice(s, e + 1).some((c) => c[l])) l++;
        for (let i = s; i <= e; i++) lanes[i][l] = { x, head: i === s, len: e - s + 1 };
      };
      all.filter((x) => (kind === 'stack' || (x.kind === 'event' && x.cal !== 'class')) && x.date <= C.addDays(ws, hi) && x.last >= C.addDays(ws, lo))
        .sort((p, q) => (q.last > q.date) - (p.last > p.date) || rank[p.cal] - rank[q.cal] || p.s - q.s).forEach(put);
      if (kind === 'detail') for (let i = lo; i <= hi; i++) summary(all.filter((x) => x.date === C.addDays(ws, i)), C.addDays(ws, i)).forEach(put);
    }
    for (let i = lo; i <= hi; i++) {
      const d = C.addDays(ws, i);
      const list = C.onDay(all, d);
      const col = lanes[i];
      const more = col.length > max ? col.slice(max - 1).filter(Boolean).length : 0;
      const picked = kind === 'list' && d === sel;
      out.push(h('button', { type: 'button', class: 'cell' + (picked ? ' sel' : '') + (d === t ? ' now' : '') + (i % 6 ? '' : ' we'), 'aria-label': `${md(d)} ${list.length}件`, 'aria-pressed': kind === 'list' ? String(picked) : null,
        style: i === lo ? { 'grid-column-start': String(i + 1) } : null, onclick: (e) => (kind === 'list' && !picked ? cur.pick(d) : go('day', d, e.currentTarget)) },
      h('b', {}, String(+d.slice(8))),
      max ? Array.from({ length: Math.min(max, col.length) }, (_, l) => {
        if (more && l === max - 1) return h('span', { class: 'more' }, kind === 'detail' ? `ほか${more}` : '');
        const c = col[l];
        if (!c || !c.head) return h('span', { class: 'pill gap' });
        return h('span', { class: `pill c-${c.x.cal}` + (c.x.wait ? ' wait' : '') + (c.x.done ? ' done' : ''), style: c.len > 1 ? { width: `calc(${c.len * 100}% + ${c.len - 1}px)` } : null }, kind === 'detail' && c.x.title);
      }) : h('span', { class: 'dots' }, [...new Set(list.map((x) => x.cal))].sort((p, q) => rank[p] - rank[q]).map((c) => h('i', { class: `c-${c}` })))));
    }
  }
  return out;
}
const monthSec = (kind) => (i) => h('section', { class: `mon ${kind}`, 'aria-label': `${monthAt(i).slice(0, 4)}年${(i % 12) + 1}月`, style: { '--w': String(Math.ceil((C.dow(monthAt(i)) + monthDays(monthAt(i))) / 7)) } });

const LAB = 41; // 月の名前の行の高さ（style.css の --lab とそろえる）
/** 月（コンパクト・スタック・詳細）：縦に続けてスクロールする */
function monthScroll() {
  const kind = mode.month;
  const title = h('h1');
  const f = flow(YN * 12, monthSec(kind), (i) => monthCells(monthAt(i), kind));
  let tops = [];
  let at = -1;
  let want = sel;
  let goal = -1; // 自動で動かしている間の行き先。途中の月では見出しを変えない
  let queued = false;
  let wide = innerWidth;
  const measure = () => { tops = f.secs.map((s) => s.offsetTop); };
  const see = () => { // 上に来ている月を、見出しと「戻る」に出す
    queued = false;
    const y = scrollY + $('bar').offsetHeight + 60;
    let i = tops.findIndex((v) => v > y) - 1;
    if (i < 0) i = tops[0] > y ? 0 : tops.length - 1;
    if (goal >= 0 && i !== goal) return;
    goal = -1;
    if (i === at) return;
    at = i;
    sel = monthIndex(want) === i ? want : firstOf(i);
    title.textContent = `${(i % 12) + 1}月`;
    renderBar();
  };
  const onScroll = () => { if (!queued) { queued = true; requestAnimationFrame(see); } };
  const enter = (smooth) => {
    want = sel;
    const i = monthIndex(sel);
    measure();
    f.around(i);
    scrollNear(tops[i] + LAB - $('bar').offsetHeight, smooth); // 月の名前は上の見出しにあるので、1週目から見せる
    title.textContent = `${(i % 12) + 1}月`;
    renderBar();
    at = -1;
    goal = i;
    see();
  };
  const free = () => { goal = -1; };
  const onResize = () => { if (innerWidth !== wide) { wide = innerWidth; enter(); } };
  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', onResize);
  addEventListener('touchstart', free, { passive: true });
  addEventListener('wheel', free, { passive: true });
  title.textContent = `${+sel.slice(5, 7)}月`;
  return { head: [title, weekHead()], body: f.secs, enter, refresh: f.again, leave: () => { f.stop(); removeEventListener('scroll', onScroll); removeEventListener('resize', onResize); removeEventListener('touchstart', free); removeEventListener('wheel', free); } };
}
/** 月（リスト）：上の表を1か月ずつ送り、下に選んだ日の予定を出す */
function monthList() {
  const title = h('h1');
  const box = h('div', { class: 'snapy' });
  const agenda = h('div', { class: 'agenda' });
  const f = flow(YN * 12, monthSec('list'), (i) => monthCells(monthAt(i), 'list'), box);
  box.append(...f.secs);
  const refresh = () => {
    const list = C.onDay(items(sel, sel), sel);
    title.textContent = `${+sel.slice(5, 7)}月`;
    agenda.replaceChildren(h('h2', { class: sel === today() ? 'now' : '' }, md(sel)), ...(list.length ? list.map(row) : [h('p', { class: 'none' }, '予定はありません')]));
    f.again();
    renderBar();
  };
  const pick = (d) => { sel = d; refresh(); scrollTo(0, 0); };
  const step = () => box.scrollHeight / f.secs.length; // clientHeight は端数が落ち、月の数だけずれる
  settle(box, step, (i) => { if (i !== monthIndex(sel)) pick(firstOf(i)); });
  return { head: [title, weekHead(), box], body: [agenda], refresh, pick, leave: f.stop, enter: (smooth) => {
    const i = monthIndex(sel);
    f.around(i);
    refresh();
    box.scrollTo({ top: i * step(), behavior: smooth && !calm() && Math.abs(box.scrollTop / step() - i) < 3 ? 'smooth' : 'auto' });
    scrollTo(0, 0);
  } };
}
function row(x) {
  const st = x.kind === 'study';
  const sub = [x.ev && x.ev.loc, x.wait ? '組み直し待ち' : '', st && x.ses.state ? STATE[x.ses.state] : '', x.prov ? '仮' : ''].filter(Boolean).join('・');
  return h('button', { type: 'button', class: `row c-${x.cal}` + (x.wait ? ' wait' : ''), onclick: () => (st ? studySheet(x.ses) : eventSheet(x)) },
    h('i'), h('span', { class: 'n' }, h('b', {}, (st && x.ses.state === 'done' ? '✓ ' : '') + x.title), sub && h('small', {}, sub)),
    h('span', { class: 't' }, x.allDay ? '終日' : [h('b', {}, tm(x.s)), h('br'), x.e === 1440 ? '24:00' : tm(x.e)]));
}

const PX = 52; // 1時間の高さ
/** 日（1日・複数日）：横に1回送ると1日進む。止まるのを待たずに次を送れて、上の日付は送っている間も一緒に動く。
 * 空いているところの長押しで追加、予定の長押しで時刻を動かす */
function dayPages() {
  const n = mode.day === 'two' ? 2 : 1;
  const who = new WeakMap();
  const strip = h('div', { class: 'strip' });
  const label = h('div', { class: 'dlabel' });
  const alls = h('div', { class: 'alls', style: { '--n': String(n) } });
  const hourCol = h('div', { class: 'hours', 'aria-hidden': 'true' });
  const pager = h('div', { class: 'pager', style: { height: `${24 * PX}px` } });
  let drag = null;
  const base = sel; // 0枚目の日
  const week0 = C.addDays(base, -C.dow(base));
  const weekOf = (d) => Math.floor(C.diff(week0, d) / 7);
  const shown = () => Array.from({ length: n }, (_, i) => C.addDays(sel, i));
  const block = (x) => {
    const st = x.kind === 'study';
    const el = h('button', { type: 'button', class: `ev c-${x.cal}` + (x.wait ? ' wait' : '') + (x.prov ? ' prov' : ''), onclick: () => (st ? studySheet(x.ses) : eventSheet(x)) },
      h('b', {}, (st && x.ses.state === 'done' ? '✓ ' : '') + x.title), h('small', {}, [time(x), x.ev && x.ev.loc, x.wait && '組み直し待ち'].filter(Boolean).join('　')));
    who.set(el, x);
    return el;
  };
  const place = (el, s, e) => { el.style.top = `${s / 60 * PX + 1}px`; el.style.height = `${Math.max(20, (e - s) / 60 * PX - 2)}px`; };
  const full = (x) => x.allDay || (x.s === 0 && x.e === 1440);
  const page = (k) => {
    const d = C.addDays(base, k);
    const box = h('div', { class: 'evs' });
    C.columns(C.onDay(items(d, d), d).filter((x) => !full(x))).forEach(({ x, col, cols }) => {
      const el = block(x);
      place(el, x.s, x.e);
      el.style.left = `${col / cols * 100}%`;
      el.style.width = `calc(${100 / cols}% - 2px)`;
      box.append(el);
    });
    return h('div', { class: 'page', 'data-d': d }, box, d === today() && h('div', { class: 'nowline', style: { top: `${nowMin() / 60 * PX}px` } }));
  };
  const weekRow = (k) => h('div', {}, Array.from({ length: 7 }, (_, i) => {
    const d = C.addDays(week0, k * 7 + i);
    const on = shown().includes(d);
    return h('button', { type: 'button', class: (on ? 'sel' : '') + (d === today() ? ' now' : '') + (i % 6 ? '' : ' we'), 'aria-label': md(d), 'aria-pressed': String(on), onclick: () => jump(d) }, h('b', {}, String(+d.slice(8))));
  }));
  const head = () => { // 日付の列、日付、終日の予定
    const t = today();
    const list = shown();
    const w = weekOf(sel);
    if (w !== weeks.goal()) weeks.to(w, Math.abs(w - weeks.goal()) === 1);
    weeks.redo();
    label.replaceChildren(...(n === 1 ? [h('h2', {}, `${sel.slice(0, 4)}年${+sel.slice(5, 7)}月${+sel.slice(8)}日 ${WD[C.dow(sel)]}曜日`)] : list.map((d) => h('h2', { class: d === t ? 'now' : '' }, `${+d.slice(8)}日(${WD[C.dow(d)]})`))));
    label.className = 'dlabel' + (n > 1 ? ' two' : '');
    const all = items(list[0], list[n - 1]);
    const tops = list.map((d) => C.onDay(all, d).filter(full));
    alls.hidden = !tops.some((l) => l.length);
    alls.replaceChildren(h('small', {}, '終日'), ...tops.map((l) => h('div', {}, l.map((x) => h('button', { type: 'button', class: `all c-${x.cal}`, onclick: () => eventSheet(x) }, x.title)))));
    tickHours(list.includes(t));
    renderBar();
  };
  const tickHours = (now) => {
    const m = nowMin();
    hourCol.replaceChildren(...Array.from({ length: 23 }, (_, i) => h('span', { style: { top: `${(i + 1) * PX}px` } }, now && Math.abs(m - (i + 1) * 60) < 13 ? '' : `${i + 1}:00`)), ...(now ? [h('b', { style: { top: `${m / 60 * PX}px` } }, tm(m))] : []));
    pager.querySelectorAll('.nowline').forEach((l) => { l.style.top = `${m / 60 * PX}px`; });
  };
  const jump = (d) => {
    const dir = Math.sign(C.diff(sel, d));
    if (!dir) return;
    sel = d;
    days.to(C.diff(base, d));
    head();
    if (!calm()) pager.animate([{ transform: `translateX(${dir * 36}px)`, opacity: 0.2 }, { transform: 'none', opacity: 1 }], { duration: 200, easing: 'ease-out' });
  };
  const weeks = slider(strip, 1, weekRow, { aim: (k, was) => jump(C.addDays(sel, (k - was) * 7)) });
  const daybox = h('div', { class: 'daybox' }, hourCol, pager);
  const days = slider(pager, n, page, { zone: daybox, held: () => !!drag, turn: (k) => { const d = C.addDays(base, k); if (d !== sel) { sel = d; head(); } } });

  // 長押し
  let skipClick = false;
  pager.addEventListener('touchmove', (e) => { if (drag) e.preventDefault(); }, { passive: false });
  pager.addEventListener('contextmenu', (e) => e.preventDefault());
  pager.addEventListener('click', (e) => { if (skipClick) { e.stopPropagation(); e.preventDefault(); skipClick = false; } }, true);
  pager.addEventListener('pointerdown', (e) => {
    const page = e.target.closest('.page');
    if (e.button || drag || !page) return;
    skipClick = false;
    const d = page.dataset.d;
    const hit = e.target.closest('.ev');
    const x = hit && who.get(hit);
    if (hit && !(x.kind === 'event' && !x.ev.holiday && x.date === d && x.last === d)) return; // 勉強の時間は Claude が決める
    const y0 = e.clientY;
    const at = (y0 - page.getBoundingClientRect().top) / PX * 60;
    const snap = (m, len) => Math.max(0, Math.min(1440 - len, Math.round(m / 15) * 15));
    const len = hit ? x.e - x.s : 60;
    const from = hit ? x.s : snap(at - 30, 60);
    const start = () => {
      const el = hit || h('div', { class: 'ev c-my' }, h('b', {}, '新規の予定'), h('small'));
      if (!hit) { el.style.width = '100%'; place(el, from, from + len); page.querySelector('.evs').append(el); }
      el.classList.add('lift');
      drag = { el, s: from };
      show();
    };
    const show = () => { place(drag.el, drag.s, drag.s + len); drag.el.querySelector('small').textContent = `${tm(drag.s)}〜${drag.s + len === 1440 ? '24:00' : tm(drag.s + len)}`; };
    const timer = setTimeout(start, 450);
    const off = () => { clearTimeout(timer); removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', stop); };
    const move = (m) => {
      if (!drag) { if (Math.hypot(m.clientX - e.clientX, m.clientY - y0) > 8) off(); return; }
      drag.s = snap(from + (m.clientY - y0) / PX * 60, len);
      show();
    };
    const stop = () => { off(); if (drag) { drag = null; days.redo(); } };
    const up = async () => {
      const got = drag;
      if (!got) return off();
      skipClick = true;
      setTimeout(() => { skipClick = false; }, 300);
      const to = { start: C.hhmm(got.s), end: got.s + len === 1440 ? '23:59' : C.hhmm(got.s + len) };
      stop();
      if (!hit) return editor({ date: d, ...to });
      if (got.s === x.s) return undefined;
      if (await commit(x.ev, d, { ...x.ev, date: d, ...to })) toast('時刻を変えました');
      return undefined;
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', stop);
  });

  return { head: [weekHead(), strip, label, alls], body: [daybox], refresh: () => { if (!drag) { days.redo(); head(); } }, tick: () => tickHours(shown().includes(today())), leave: () => { days.stop(); weeks.stop(); }, enter: (smooth) => {
    days.to(C.diff(base, sel));
    weeks.to(weekOf(sel));
    head();
    const list = C.onDay(items(sel, sel), sel).filter((x) => !full(x));
    const m = sel === today() ? nowMin() - 90 : Math.min(...list.map((x) => x.s), 540) - 30;
    scrollTo({ top: Math.max(0, m) / 60 * PX, behavior: smooth && !calm() ? 'smooth' : 'auto' });
  } };
}

/** 日付の見出しを付けて並べる */
function listRows(all, from) {
  let last = '';
  return all.flatMap((x) => {
    const d = x.date < from ? from : x.date;
    const head = d === last ? [] : [h('h2', { class: d === today() ? 'now' : '' }, (d === today() ? '今日　' : '') + ymd(d))];
    last = d;
    return [...head, row(x)];
  });
}
/** 日（リスト）：選んだ日から先を、下へ続けて出す */
function dayList() {
  const STEP = 45;
  const out = h('div', { class: 'agenda' });
  const end = h('p', { class: 'none' });
  let from = sel;
  let n = 0;
  const chunk = (k) => {
    const a = C.addDays(from, k * STEP);
    return listRows(items(a, C.addDays(a, STEP - 1)).filter((x) => !k || x.date >= a), a);
  };
  const grow = () => {
    if (n * STEP > 2200) { end.textContent = 'この先の予定はありません'; return; }
    out.append(...chunk(n++));
    if (end.isConnected && end.getBoundingClientRect().top < innerHeight + 600) requestAnimationFrame(grow);
  };
  const io = new IntersectionObserver((es) => { if (es[0].isIntersecting) grow(); }, { rootMargin: '600px 0px' });
  const refresh = () => out.replaceChildren(...Array.from({ length: n }, (_, k) => chunk(k)).flat());
  const before = h('button', { type: 'button', class: 'txt wide', onclick: () => { const y = document.documentElement.scrollHeight - scrollY; from = C.addDays(from, -STEP); n++; refresh(); scrollTo(0, document.documentElement.scrollHeight - y); } }, 'これより前を見る');
  io.observe(end);
  return { head: [h('h1', {}, 'リスト')], body: [before, out, end], refresh, leave: () => io.disconnect(), enter: () => { from = sel; n = 0; end.textContent = ''; out.replaceChildren(); grow(); scrollTo(0, before.offsetHeight); } };
}
function findView() {
  const out = h('div', { class: 'agenda' });
  const refresh = () => {
    const q = query.trim().toLowerCase();
    const from = C.addDays(today(), -365);
    const seen = new Set();
    const all = !q ? [] : items(from, C.addDays(today(), 1300)).filter((x) => {
      const key = `${x.id} ${x.date}`;
      if (seen.has(key) || !`${x.title} ${x.ev ? `${x.ev.loc || ''} ${x.ev.memo || ''}` : ''}`.toLowerCase().includes(q)) return false;
      seen.add(key);
      return true;
    });
    const near = all.filter((x) => x.last >= today()).concat(all.filter((x) => x.last < today()).reverse()).slice(0, 200); // 近い予定から
    out.replaceChildren(...(near.length ? listRows(near, from) : [h('p', { class: 'none' }, q ? '見つかりませんでした' : 'タイトル、場所、メモから探します')]));
  };
  const s = h('input', { type: 'search', placeholder: '検索', 'aria-label': '予定を検索', value: query, oninput: (e) => { query = e.target.value; refresh(); } });
  return { head: [h('div', { class: 'search' }, s)], body: [out], refresh, enter: () => { refresh(); scrollTo(0, 0); s.focus(); } };
}

// ---------------------------------------------------------------- 下から出る紙
const sheet = $('sheet');
function open(title, left, right, ...body) {
  sheet.replaceChildren(h('div', { class: 'top' }, left || circle('x', '閉じる', close), h('h2', { id: 'sheetTitle' }, title), right || h('span')), h('div', { class: 'body' }, body));
  if (!sheet.open) sheet.showModal();
  sheet.querySelector('.body').scrollTop = 0;
}
function close() { sheet.close(); }
const circle = (name, label, fn, cls) => h('button', { type: 'button', class: `round ${cls || ''}`, 'aria-label': label, onclick: fn }, svg(name));
/** 入力の途中なら、確かめてから閉じる */
async function leave() {
  const form = sheet.querySelector('form');
  if (form && form.dataset.dirty && !(await choose('入力した内容を破棄しますか？', [['yes', '破棄する', true]]))) return;
  close();
}
sheet.addEventListener('input', (e) => { if (e.target.form) e.target.form.dataset.dirty = '1'; });
sheet.addEventListener('cancel', (e) => { if (e.target === sheet) { e.preventDefault(); leave(); } });
sheet.addEventListener('click', (e) => { if (e.target === sheet) leave(); });
sheet.addEventListener('pointerdown', (e) => { // 上の帯を下へ引くと閉じる
  if (!e.target.closest('.top') || e.target.closest('button')) return;
  let dy = 0;
  const move = (m) => { dy = Math.max(0, m.clientY - e.clientY); sheet.style.transform = `translateY(${dy}px)`; };
  const end = (m) => {
    removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end);
    sheet.style.transform = '';
    if (m.type === 'pointerup' && dy > 110) leave();
    else if (dy && !calm()) sheet.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 180, easing: 'ease-out' });
  };
  addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end);
});
/** 選択肢を出して、選んだものを返す（やめたら null） */
function choose(title, choices) {
  const d = $('ask');
  return new Promise((done) => {
    const end = (v) => { d.close(); done(v); };
    d.replaceChildren(h('p', {}, title), ...choices.map(([v, t, red]) => h('button', { type: 'button', class: red ? 'red' : '', onclick: () => end(v) }, t)), h('button', { type: 'button', class: 'cancel', onclick: () => end(null) }, 'キャンセル'));
    d.oncancel = () => done(null);
    d.showModal();
  });
}
const btn = (t, fn, cls) => h('button', { type: 'button', class: cls || 'cellbtn', onclick: fn }, t);

function repText(ev) {
  const r = ev.rep;
  if (!r) return '';
  const n = r.interval || 1;
  const t = { daily: n > 1 ? `${n}日ごと` : '毎日', weekly: n > 1 ? `${n}週間ごと` : '毎週', monthly: n > 1 ? `${n}か月ごと` : '毎月', yearly: n > 1 ? `${n}年ごと` : '毎年' }[r.freq];
  const days = r.freq === 'weekly' && r.days && r.days.length ? `（${r.days.map((d) => WD[d]).join('・')}）` : '';
  return `${t}${days}${r.until ? `、${ymd(r.until)}まで` : ''}`;
}
const when = (x) => (x.allDay ? ymd(x.date) + (x.last > x.date ? ` 〜 ${ymd(x.last)}` : '') : `${ymd(x.date)} ${x.ev.start}〜${x.last > x.date ? ymd(x.last) + ' ' : ''}${x.ev.end}`);

function eventSheet(y) {
  const ev = y.ev;
  const x = C.expand({ events: [ev] }, y.date, y.date, null).find((q) => q.date === y.date) || y;
  const lock = ev.holiday;
  open('予定の詳細', null, lock ? null : btn('編集', () => editor(ev, x.date), 'txt strong'),
    h('div', { class: 'group' }, h('div', { class: `big c-${ev.cal}` }, h('h3', {}, ev.title), h('p', {}, when(x)), ev.rep && h('p', { class: 'sub' }, repText(ev)), ev.loc && h('p', {}, ev.loc),
      h('p', { class: 'tags' }, ev.prov && h('span', {}, '仮の予定'), ev.noStudy && h('span', {}, '勉強しない日'), ev.paths && h('span', {}, ev.paths.map((k) => paths()[k] || k).join('・'))))),
    ev.memo && h('div', { class: 'group memo' }, ev.memo),
    !lock && h('div', { class: 'group' }, btn('Claudeに相談する', () => noteSheet(x.date, `「${ev.title}」（${md(x.date)}）について：`))),
    !lock && h('div', { class: 'group' }, btn('予定を削除', () => remove(ev, x.date), 'cellbtn red')));
}
async function scope(ev, d, verb) {
  if (!ev.rep) return 'all';
  return choose(`繰り返しの予定を${verb}ます。`, [['one', 'この予定だけ'], ['next', 'これ以降すべて'], ['all', 'すべての回']]);
}
const isFirst = (ev, d) => !C.expand({ events: [ev] }, ev.date, C.addDays(d, -1), null).some((x) => x.date < d);
function cut(ev, d) { return { ...ev, rep: { ...ev.rep, until: C.addDays(d, -1) }, ex: (ev.ex || []).filter((q) => q < d), add: (ev.add || []).filter((q) => q < d) }; }
async function remove(ev, d) {
  const s = ev.rep ? await scope(ev, d, '削除し') : await choose(`「${ev.title}」を削除しますか？`, [['all', '削除', true]]);
  if (!s) return;
  if (s === 'one') add({ type: 'edit', put: [{ ...ev, ex: [...(ev.ex || []), d], add: (ev.add || []).filter((q) => q !== d) }] });
  else if (s === 'next' && !isFirst(ev, d)) add({ type: 'edit', put: [cut(ev, d)] });
  else add({ type: 'edit', del: [ev.id] });
  close();
  toast('削除しました');
}

/** 直した予定 v を保存する。繰り返しなら、どの回を直すかを聞く。やめたら false */
async function commit(ev, date, v) {
  const id = `e${stamp()}${rand(4)}`;
  const s = ev.rep ? await scope(ev, date, '変更し') : 'all';
  if (!s) return false;
  if (s === 'one') {
    const one = { ...v, id };
    delete one.rep; delete one.ex; delete one.add;
    add({ type: 'edit', put: [{ ...ev, ex: [...(ev.ex || []), date], add: (ev.add || []).filter((q) => q !== date) }, one] });
  } else if (s === 'next' && !isFirst(ev, date)) {
    add({ type: 'edit', put: [cut(ev, date), { ...v, id, ex: (ev.ex || []).filter((q) => q >= date), add: (ev.add || []).filter((q) => q >= date) }] });
  } else {
    const first = C.addDays(ev.date, C.diff(date, v.date));
    add({ type: 'edit', put: [{ ...v, date: first, ...(v.endDate ? { endDate: C.addDays(first, C.diff(v.date, v.endDate)) } : {}) }] });
  }
  return true;
}

// ---------------------------------------------------------------- 予定の追加と編集
function editor(ev, d) {
  const isNew = !ev || !ev.id;
  const base0 = { title: '', cal: 'my', allDay: false, date: sel, start: '', end: '', loc: '', memo: '', ...ev };
  if (!base0.start) {
    const hh = sel === today() ? Math.min(22, new Date().getHours() + 1) : 9;
    Object.assign(base0, { start: `${pad(hh)}:00`, end: `${pad(hh + 1)}:00` });
  }
  const date = d || base0.date;
  const n = C.span(base0);
  const f = {};
  const inp = (k, type, value, more) => (f[k] = h('input', { type, id: `f-${k}`, value: value || '', autocomplete: 'off', ...more }));
  const cell = (label, el, id) => h('label', { class: 'cell2', for: id || el.id }, h('span', {}, label), el);
  const sw = (k, label, on) => { f[k] = h('input', { type: 'checkbox', role: 'switch', id: `f-${k}`, checked: !!on }); return cell(label, f[k]); };
  const pick = (k, list, v) => (f[k] = h('select', { id: `f-${k}` }, list.map(([a, t]) => h('option', { value: a, selected: a === v }, t))));
  const r = base0.rep;
  const plain = r && (r.interval || 1) === 1 && (r.freq !== 'weekly' || !r.days || (r.days.length === 1 && r.days[0] === C.dow(base0.date)));
  const kind = !r ? 'none' : plain ? r.freq : r.freq === 'weekly' && r.interval === 2 && (!r.days || r.days.length === 1) ? 'biweekly' : 'custom';
  const days = new Set(r && r.days && r.days.length ? r.days : [C.dow(date)]);
  const dayBox = h('div', { class: 'days', role: 'group', 'aria-label': '曜日' }, WD.map((w, i) => h('button', { type: 'button', 'aria-pressed': String(days.has(i)), onclick: (e) => {
    if (days.has(i)) days.delete(i); else days.add(i);
    e.target.setAttribute('aria-pressed', String(days.has(i)));
    update();
  } }, w)));
  const custom = h('div', { class: 'custom' }, cell('頻度', pick('freq', [['daily', '日'], ['weekly', '週'], ['monthly', '月'], ['yearly', '年']], r ? r.freq : 'weekly')),
    cell('間隔', inp('interval', 'number', String((r && r.interval) || 1), { min: '1', max: '99', inputmode: 'numeric' })), dayBox);
  const untilRow = h('div', {}, cell('繰り返しの終了', pick('ends', [['no', 'なし'], ['on', '日付']], r && r.until ? 'on' : 'no')), h('div', { id: 'untilBox' }, cell('終了日', inp('until', 'date', r && r.until ? r.until : C.addDays(date, 90)))));
  const note = h('div', { class: 'notice', role: 'status' });
  const offRow = sw('noStudy', 'この日は勉強しない', base0.noStudy);
  const form = h('form', { novalidate: true, onsubmit: (e) => { e.preventDefault(); save(); } },
    h('div', { class: 'group' }, inp('title', 'text', base0.title, { placeholder: 'タイトル', 'aria-label': 'タイトル', class: 'full' }), inp('loc', 'text', base0.loc, { placeholder: '場所', 'aria-label': '場所', class: 'full' })),
    h('div', { class: 'group' }, sw('allDay', '終日', base0.allDay),
      h('div', { class: 'cell2' }, h('span', {}, '開始'), h('span', { class: 'dt' }, inp('date', 'date', date, { 'aria-label': '開始日' }), inp('start', 'time', base0.start, { 'aria-label': '開始時刻' }))),
      h('div', { class: 'cell2' }, h('span', {}, '終了'), h('span', { class: 'dt' }, inp('endDate', 'date', C.addDays(date, n), { 'aria-label': '終了日' }), inp('end', 'time', base0.end, { 'aria-label': '終了時刻' }))), offRow), note,
    h('div', { class: 'group' }, cell('繰り返し', pick('rep', [['none', 'しない'], ['daily', '毎日'], ['weekly', '毎週'], ['biweekly', '隔週'], ['monthly', '毎月'], ['yearly', '毎年'], ['custom', '曜日や間隔を選ぶ']], kind)), custom, untilRow),
    h('div', { class: 'group' }, cell('カレンダー', pick('cal', CALS.filter(([k]) => k !== 'study'), base0.cal))),
    h('div', { class: 'group' }, (f.memo = h('textarea', { id: 'f-memo', placeholder: 'メモ', 'aria-label': 'メモ', rows: 4 }, base0.memo || ''))), h('button', { type: 'submit', class: 'hiddenbtn', tabindex: '-1', 'aria-hidden': 'true' }));

  function read() {
    const out = { ...base0, title: f.title.value.trim(), loc: f.loc.value.trim(), memo: f.memo.value.trim(), cal: f.cal.value, allDay: f.allDay.checked, date: f.date.value, start: f.start.value, end: f.end.value };
    delete out.endDate; delete out.rep; delete out.noStudy;
    if (f.endDate.value > f.date.value) out.endDate = f.endDate.value;
    if (f.allDay.checked && f.noStudy.checked) out.noStudy = true;
    const k = f.rep.value;
    if (k !== 'none') {
      const freq = k === 'custom' ? f.freq.value : k === 'biweekly' ? 'weekly' : k;
      out.rep = { freq, interval: k === 'custom' ? Math.max(1, Math.min(99, Math.floor(+f.interval.value) || 1)) : k === 'biweekly' ? 2 : 1 };
      if (freq === 'weekly') out.rep.days = k === 'custom' ? [...days].sort() : [C.dow(out.date || date)];
      if (f.ends.value === 'on' && f.until.value) out.rep.until = f.until.value;
      if (freq === 'weekly' && out.date && out.rep.days.length) { // 選んだ曜日の最初の日から始める
        const gap = Array.from({ length: 7 }, (_, i) => i).find((i) => out.rep.days.includes(C.dow(C.addDays(out.date, i))));
        out.date = C.addDays(out.date, gap);
        if (out.endDate) out.endDate = C.addDays(out.endDate, gap);
      }
    }
    if (isNew) { out.id = 'new'; delete out.ex; delete out.add; }
    return out;
  }
  function problem(v) {
    if (!v.title) return 'タイトルを入れてください';
    if (!v.date || !f.endDate.value) return '日付を入れてください';
    if (f.endDate.value < f.date.value) return '終了日が開始日より前です';
    if (!v.allDay && (!v.start || !v.end)) return '時刻を入れてください';
    if (!v.allDay && !v.endDate && v.end <= v.start) return '終了時刻が開始時刻より前です';
    if (v.rep && v.rep.freq === 'weekly' && !v.rep.days.length) return '曜日を選んでください';
    if (v.rep && v.rep.until && v.rep.until < v.date) return '繰り返しの終了日が開始日より前です';
    return '';
  }
  function update() {
    const k = f.rep.value;
    custom.hidden = k !== 'custom';
    dayBox.hidden = f.freq.value !== 'weekly';
    untilRow.hidden = k === 'none';
    untilRow.querySelector('#untilBox').hidden = f.ends.value !== 'on';
    f.start.hidden = f.end.hidden = f.allDay.checked;
    offRow.hidden = !f.allDay.checked;
    const v = read();
    note.replaceChildren();
    if (problem({ ...v, title: 'x' })) return;
    const c = C.conflicts(data, v, data.view, today(), 120);
    if (v.cal === 'my' && c.hard.length) {
      const by = new Map();
      c.hard.forEach((x) => by.set(x.id, [...(by.get(x.id) || []), x]));
      note.append(h('p', { class: 'hard' }, h('b', {}, '重なっている予定'), [...by.values()].slice(0, 4).map((l) => h('span', {}, `${l[0].title}　${md(l[0].on)} ${time(l[0])}${l.length > 1 ? ` ほか${l.length - 1}回` : ''}`)), by.size > 4 && h('span', {}, `ほか${by.size - 4}件`), '保存できます。次の更新で、Claudeが代案を出します。'));
    }
    if (c.study.length) note.append(h('p', {}, `勉強${c.study.length}回分（${hours(c.study.reduce((s, x) => s + x.e - x.s, 0))}）と重なります。次の更新で組み直します。`));
  }
  let len = C.diff(f.date.value, f.endDate.value) * 1440 + C.mins(f.end.value) - C.mins(f.start.value);
  const follow = () => { // 開始を動かしたら、長さを保って終了も動かす
    if (!f.date.value || !f.start.value) return;
    const m = C.mins(f.start.value) + len;
    f.endDate.value = C.addDays(f.date.value, Math.floor(m / 1440));
    f.end.value = C.hhmm(((m % 1440) + 1440) % 1440);
  };
  const measure = () => { if (f.endDate.value && f.end.value && f.date.value && f.start.value) { const m = C.diff(f.date.value, f.endDate.value) * 1440 + C.mins(f.end.value) - C.mins(f.start.value); if (m > 0) len = m; } };
  form.addEventListener('change', (e) => {
    if (e.target === f.date || e.target === f.start) follow();
    if (e.target === f.date && kind !== 'custom' && days.size === 1) { days.clear(); days.add(C.dow(f.date.value || date)); [...dayBox.children].forEach((b, i) => b.setAttribute('aria-pressed', String(days.has(i)))); }
    if (e.target === f.end || e.target === f.endDate) measure();
    update();
  });

  async function save() {
    const v = read();
    const p = problem(v);
    if (p) return toast(p, true);
    if (isNew) add({ type: 'edit', put: [{ ...v, id: `e${stamp()}${rand(4)}` }] });
    else if (!(await commit(ev, date, v))) return;
    close();
    reveal(v.date);
    toast('保存しました');
  }
  open(isNew ? '新規の予定' : '予定を編集', circle('x', 'キャンセル', leave), circle('check', isNew ? '追加' : '完了', save, 'go'), form);
  update();
  if (isNew && !base0.title) f.title.focus();
}

// ---------------------------------------------------------------- 勉強の報告
function studySheet(s0) {
  const s = data.sessions.find((x) => x.id === s0.id) || s0;
  const len = C.mins(s.end) - C.mins(s.start);
  const report = (state, did) => {
    const ses = {};
    ['id', 'date', 'start', 'end', 'phase', 'item', 'title', 'paths'].forEach((k) => { if (s[k]) ses[k] = s[k]; });
    add({ type: 'progress', session: s.id, state, did, ses });
    close();
    toast(state ? '記録しました' : '記録を消しました');
  };
  const part = async () => {
    const v = await choose('どのくらいできましたか？', Array.from({ length: len / 30 - 1 }, (_, i) => [(i + 1) * 30, hours((i + 1) * 30)]));
    if (v) report('part', v);
  };
  const p = data.phases.find((x) => x.id === s.phase);
  const g = (data.health || []).find((x) => x.phase === s.phase);
  open('勉強', null, null, h('div', { class: 'group' }, h('div', { class: 'big c-study' }, h('h3', {}, s.title), h('p', {}, `${ymd(s.date)} ${s.start}〜${s.end}（${hours(len)}）`), s.state && h('p', { class: 'tags' }, h('span', {}, STATE[s.state] + (s.did ? ` ${hours(s.did)}` : ''))))),
    s.date <= today() ? [h('div', { class: 'group three' }, btn('できた', () => report('done'), 'cellbtn'), len > 30 && btn('一部だけ', part), btn('できなかった', () => report('miss'), 'cellbtn red')),
      s.state && h('div', { class: 'group' }, btn('記録を消す', () => report(null))), h('p', { class: 'foot' }, '記録しなければ、予定どおり進んだものとして数えます。できなかった分は、次の更新で後ろに回します。')] : null,
    p && h('div', { class: 'group' }, h('div', { class: 'pad' }, phaseBar(p, g))),
    h('div', { class: 'group' }, btn('Claudeに伝える', () => noteSheet(s.date, `「${s.title}」（${md(s.date)}）：`))));
}
function phaseBar(p, g) {
  const own = new Set(p.items.filter((i) => i.kind !== 'doc').map((i) => i.id));
  const t = today();
  const past = data.sessions.filter((s) => (s.date < t || s.state) && (!s.paths || s.paths.includes(data.view)));
  const did = p.items.filter((i) => own.has(i.id)).reduce((sum, i) => {
    const m = past.filter((s) => s.item === i.id).reduce((a, s) => a + (s.state === 'miss' ? 0 : s.state === 'part' ? s.did || 0 : C.mins(s.end) - C.mins(s.start)), 0) / 60 + (i.ahead || 0);
    return sum + (i.done ? Math.max(m, i.hours) : m);
  }, 0);
  const all = Math.max(g ? g['見込み'] : 0, p.floor || 0, 1);
  const docs = !own.size;
  return h('div', { class: 'phase' }, h('p', {}, h('b', {}, p.name), h('span', { class: 'sub' }, `${md(p.from)}〜${md(p.to)}`)),
    docs ? null : [h('div', { class: 'meter' }, h('i', { style: { width: `${Math.min(100, did / all * 100)}%` } }), p.floor ? h('u', { style: { left: `${p.floor / all * 100}%` } }) : null),
      h('p', { class: 'sub' }, `済み ${Math.round(did * 10) / 10}時間　試験までの見込み ${g ? g['見込み'] : '?'}時間${p.floor ? `　最低 ${p.floor}時間` : ''}`)],
    g && g['問題'].length ? h('p', { class: 'warn' }, g['問題'].join('、')) : null);
}

// ---------------------------------------------------------------- メモ、提案、表示
let draft = load('keikaku.draft.v1', '');
function noteSheet(date, head) {
  const day = h('input', { type: 'date', id: 'n-date', value: date || today() });
  const text = h('textarea', { id: 'n-text', rows: 6, 'aria-label': 'メモ', placeholder: '例：今日は急にバイトが入って、午後は勉強できなかった。明日の夜に少しやる。', oninput: (e) => { draft = e.target.value; store('keikaku.draft.v1', draft); } }, head || draft);
  const quick = ['勉強できなかった', '予定より早く終わった', '体調が悪い', '急な用事が入った'];
  const send = () => {
    if (!text.value.trim()) return toast('文章を入れてください', true);
    draft = '';
    store('keikaku.draft.v1', '');
    add({ type: 'note', date: day.value || today(), text: text.value.trim() });
    noteSheet();
    toast('預かりました。次の更新で計画に反映します');
  };
  open('Claudeに伝える', null, btn('送る', send, 'txt strong'),
    h('div', { class: 'group' }, h('label', { class: 'cell2', for: 'n-date' }, h('span', {}, '日付'), day), text),
    h('div', { class: 'quick' }, quick.map((q) => btn(q, () => { text.value += (text.value && !/[。：\n]$/.test(text.value) ? '。' : '') + q; draft = text.value; text.focus(); }, 'chip'))),
    data.notes.length ? h('h3', { class: 'sec' }, 'これまでのメモ') : null,
    data.notes.slice(0, 40).map((n) => h('div', { class: 'group pad note' }, h('p', { class: 'sub' }, n.date ? ymd(n.date) : ''), h('p', {}, n.text), n.reply ? h('p', { class: 'reply' }, n.reply) : h('p', { class: 'sub' }, '更新待ち'))));
}
function inboxSheet() {
  const openOnes = data.proposals.filter((p) => p.status === 'open');
  const rest = data.proposals.filter((p) => ['chosen', 'asked'].includes(p.status)).slice(0, 5);
  const take = async (p, o) => {
    if (!(await choose(`「${o.label}」にしますか？`, [['yes', 'これにする']]))) return;
    add({ type: 'choose', proposal: p.id, option: o.id });
    inboxSheet();
    toast('決めました。勉強の時間は次の更新で組み直します');
  };
  const other = (p, el) => { if (!el.value.trim()) return toast('希望を書いてください', true); add({ type: 'choose', proposal: p.id, option: null, text: el.value.trim() }); inboxSheet(); toast('預かりました。次の更新で別の案を出します'); };
  open('提案と変更', null, null,
    openOnes.length ? openOnes.map((p) => {
      const t = h('textarea', { rows: 2, 'aria-label': 'ほかの希望', placeholder: 'ほかの希望があれば書いてください' });
      return h('div', { class: 'group pad prop' }, h('h3', {}, p.title), h('p', {}, p.why),
        p.options.map((o) => h('button', { type: 'button', class: 'opt', onclick: () => take(p, o) }, h('b', {}, o.label), o.detail && h('span', {}, o.detail))),
        t, btn('別の案を頼む', () => other(p, t), 'txt'));
    }) : h('p', { class: 'none' }, '決めてほしい提案はありません'),
    rest.length ? [h('h3', { class: 'sec' }, '返事をした提案'), rest.map((p) => { const o = (p.options || []).find((q) => q.id === p.chosen); return h('div', { class: 'group pad' }, h('p', {}, h('b', {}, p.title)), h('p', { class: 'sub' }, o ? `→ ${o.label}` : `別の案を依頼中：${p.text || ''}`)); })] : null,
    (data.log || []).length ? [h('h3', { class: 'sec' }, 'Claudeが変えたこと'), h('div', { class: 'group' }, data.log.slice(0, 30).map((l) => h('div', { class: 'pad log' }, h('p', { class: 'sub' }, ymd(l.at.slice(0, 10))), h('p', {}, l.text))))] : null);
}
function setSheet() {
  const t = today();
  const seg = h('div', { class: 'seg wideseg', role: 'group', 'aria-label': '表示する計画' }, Object.entries(paths()).map(([k, n]) => h('button', { type: 'button', 'aria-pressed': String(data.view === k), onclick: () => { add({ type: 'path', path: k }); setSheet(); } }, n)));
  const phases = data.phases.filter((p) => (!p.paths || p.paths.includes(data.view)) && p.to >= t && !p.reserve);
  open('表示', null, null, Object.keys(paths()).length > 1 && [h('h3', { class: 'sec' }, '計画'), h('div', { class: 'group pad' }, seg, data.settings.pathNote && h('p', { class: 'sub' }, data.settings.pathNote))],
    h('h3', { class: 'sec' }, 'カレンダー'), h('div', { class: 'group' }, CALS.map(([k, n]) => h('label', { class: `cell2 c-${k}` }, h('span', {}, h('i', { class: 'dot' }), n), h('input', { type: 'checkbox', role: 'switch', checked: !hidden.has(k), onchange: (e) => { if (e.target.checked) hidden.delete(k); else hidden.add(k); store('keikaku.hidden.v1', [...hidden]); render(); } })))),
    h('h3', { class: 'sec' }, '勉強の見通し'), h('div', { class: 'group' }, phases.length ? phases.map((p) => h('div', { class: 'pad' }, phaseBar(p, (data.health || []).find((g) => g.phase === p.id)))) : h('p', { class: 'pad' }, 'まだありません')),
    h('p', { class: 'foot' }, base.version ? `Claudeの最後の更新：${ymd(base.version.slice(0, 10))} ${base.version.slice(11, 16)}` : ''), h('div', { class: 'group' }, btn('最新の状態にする', () => { sync(); close(); })));
}

// ---------------------------------------------------------------- 始まり
let before = 'month'; // 検索を閉じたときに戻る画面
$('back').addEventListener('click', () => go(view === 'find' ? before : view === 'day' ? 'month' : 'year'));
$('mode').addEventListener('click', openMenu);
$('find').addEventListener('click', () => { before = view; go('find'); });
$('add').addEventListener('click', () => editor({ date: view === 'year' ? today() : sel }));
$('today').addEventListener('click', () => go(view === 'find' ? before : view, today()));
$('openNote').addEventListener('click', () => noteSheet(view === 'day' && sel <= today() ? sel : today()));
$('openInbox').addEventListener('click', inboxSheet);
$('openSet').addEventListener('click', setSheet);
let shown = today();
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  if (shown !== today()) { const move = sel === shown; if (move) sel = today(); shown = today(); render(move); }
  sync();
});
addEventListener('online', sync);
setInterval(() => { if (cur.tick) cur.tick(); }, 30000);
if ('serviceWorker' in navigator && !LOCAL) navigator.serviceWorker.register('sw.js').catch(() => { /* 無くても使える */ });

history.scrollRestoration = 'manual'; // 開いたときの位置は、こちらで決める
conn = initConn();
remake();
if (!conn) showSetup('');
else { $('app').hidden = false; render(); sync(); }
