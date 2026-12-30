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

// ---------------------------------------------------------------- 画面
let view = 'month';
let sel = today();
let listDays = 60;
let query = '';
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

function render() {
  if (!conn) return;
  document.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === view)));
  const back = $('back');
  back.hidden = view === 'year' || view === 'list';
  back.textContent = view === 'day' ? `‹ ${+sel.slice(5, 7)}月` : `‹ ${sel.slice(0, 4)}年`;
  const main = $('main');
  main.className = view;
  main.replaceChildren(...{ year: yearView, month: monthView, day: dayView, list: listView }[view]());
  renderSync();
}
function go(v, d) { view = v; if (d) sel = d; render(); if (v !== 'day') scrollTo(0, 0); else toNow(); }

function monthStart(d) { return d.slice(0, 8) + '01'; }
function shiftMonth(d, n) {
  const m = +d.slice(0, 4) * 12 + +d.slice(5, 7) - 1 + n;
  const first = `${Math.floor(m / 12)}-${pad((m % 12) + 1)}-01`;
  const last = C.addDays(first, 31).slice(0, 8) + '01';
  const day = Math.min(+d.slice(8), C.diff(first, last));
  return first.slice(0, 8) + pad(day);
}

function yearView() {
  const y = +sel.slice(0, 4);
  const t = today();
  const arrow = (n, s) => h('button', { type: 'button', class: 'icon', 'aria-label': `${y + n}年へ`, onclick: () => go('year', `${y + n}${sel.slice(4)}`) }, s);
  return [h('div', { class: 'title' }, h('h1', {}, `${y}年`), h('span', {}, arrow(-1, '‹'), arrow(1, '›'))),
    h('div', { class: 'minis' }, Array.from({ length: 12 }, (_, i) => {
      const first = `${y}-${pad(i + 1)}-01`;
      const n = C.diff(first, shiftMonth(first, 1));
      return h('button', { type: 'button', class: 'mini', onclick: () => go('month', t.startsWith(first.slice(0, 7)) ? t : first) },
        h('b', { class: t.startsWith(first.slice(0, 7)) ? 'now' : '' }, `${i + 1}月`),
        h('span', { class: 'mg', 'aria-hidden': 'true' }, Array.from({ length: C.dow(first) }, () => h('i')),
          Array.from({ length: n }, (_, k) => h('i', { class: C.addDays(first, k) === t ? 'now' : '' }, String(k + 1)))));
    }))];
}

/** 月の表の1日分：授業と勉強はまとめて、ほかは1件ずつ */
function summary(list, d) {
  const cls = list.filter((x) => x.cal === 'class');
  const st = list.filter((x) => x.kind === 'study');
  const out = [];
  if (cls.length) out.push({ cal: 'class', title: `授業 ${cls.length}`, date: d, last: d });
  if (st.length) out.push({ cal: 'study', title: `勉強 ${Math.round(st.reduce((a, x) => a + x.e - x.s, 0) / 6) / 10}h`, date: d, last: d, wait: st.some((x) => x.wait), done: st.every((x) => x.ses.state === 'done') });
  return out;
}
function monthView() {
  const first = monthStart(sel);
  const next = shiftMonth(first, 1);
  const a = C.addDays(first, -C.dow(first));
  const weeks = Math.ceil(C.diff(a, next) / 7);
  const all = items(a, C.addDays(a, weeks * 7 - 1));
  const rank = { my: 0, deadline: 1, univ: 2 };
  const grid = h('div', { class: 'grid', role: 'grid' }, WD.map((w) => h('span', { class: 'wd', role: 'columnheader' }, w)));
  for (let w = 0; w < weeks; w++) {
    const ws = C.addDays(a, w * 7);
    const we = C.addDays(ws, 6);
    const lanes = Array.from({ length: 7 }, () => []);
    const put = (x) => {
      const s = Math.max(0, C.diff(ws, x.date));
      const e = Math.min(6, C.diff(ws, x.last));
      let l = 0;
      while (lanes.slice(s, e + 1).some((c) => c[l])) l++;
      for (let i = s; i <= e; i++) lanes[i][l] = { x, head: i === s, len: e - s + 1 };
    };
    all.filter((x) => x.kind === 'event' && x.cal !== 'class' && x.date <= we && x.last >= ws)
      .sort((p, q) => (q.last > q.date) - (p.last > p.date) || rank[p.cal] - rank[q.cal] || p.s - q.s).forEach(put);
    for (let i = 0; i < 7; i++) summary(all.filter((x) => x.date === C.addDays(ws, i)), C.addDays(ws, i)).forEach(put);
    for (let i = 0; i < 7; i++) {
      const d = C.addDays(ws, i);
      const list = C.onDay(all, d);
      const off = i === 0 || list.some((x) => x.ev && x.ev.holiday);
      const col = lanes[i];
      const max = 4;
      const more = col.length > max ? col.slice(max - 1).filter(Boolean).length : 0;
      grid.append(h('button', { type: 'button', role: 'gridcell', class: 'cell' + (d.slice(0, 7) !== sel.slice(0, 7) ? ' out' : '') + (d === sel ? ' sel' : '') + (d === today() ? ' now' : '') + (off ? ' off' : i === 6 ? ' sat' : ''),
        'aria-label': `${md(d)} ${list.length}件`, 'aria-pressed': String(d === sel), onclick: () => (d === sel ? go('day', d) : go('month', d)) },
        h('b', {}, String(+d.slice(8))),
        Array.from({ length: Math.min(max, col.length) }, (_, l) => {
          if (more && l === max - 1) return h('span', { class: 'more' }, `ほか${more}`);
          const c = col[l];
          if (!c) return h('span', { class: 'pill gap' });
          if (!c.head) return h('span', { class: 'pill gap' });
          return h('span', { class: `pill c-${c.x.cal}` + (c.x.wait ? ' wait' : '') + (c.x.done ? ' done' : ''), style: c.len > 1 ? { width: `calc(${c.len * 100}% + ${(c.len - 1)}px)` } : null }, c.x.title);
        })));
    }
  }
  swipe(grid, (n) => go('month', shiftMonth(sel, n)));
  const list = C.onDay(all, sel);
  const title = h('div', { class: 'title' }, h('h1', {}, `${+sel.slice(5, 7)}月`),
    h('span', {}, h('button', { type: 'button', class: 'icon', 'aria-label': '前の月', onclick: () => go('month', shiftMonth(sel, -1)) }, '‹'),
      h('button', { type: 'button', class: 'icon', 'aria-label': '次の月', onclick: () => go('month', shiftMonth(sel, 1)) }, '›')));
  return [h('div', { class: 'left' }, title, grid), h('div', { class: 'agenda' }, h('h2', {}, md(sel)), list.length ? list.map((x) => row(x)) : h('p', { class: 'none' }, '予定はありません'))];
}
function row(x) {
  const st = x.kind === 'study';
  const sub = [x.ev && x.ev.loc, x.wait ? '組み直し待ち' : '', st && x.ses.state ? STATE[x.ses.state] : '', x.prov ? '仮' : ''].filter(Boolean).join('・');
  return h('button', { type: 'button', class: `row c-${x.cal}` + (x.wait ? ' wait' : ''), onclick: () => (st ? studySheet(x.ses) : eventSheet(x)) },
    h('span', { class: 't' }, x.allDay ? '終日' : [h('b', {}, tm(x.s)), h('br'), tm(x.e)]), h('i'), h('span', { class: 'n' }, x.title, sub && h('small', {}, sub)),
    st && x.ses.state === 'done' ? h('span', { class: 'ok', 'aria-hidden': 'true' }, '✓') : null);
}

const PX = 52; // 1時間の高さ
function dayView() {
  const ws = C.addDays(sel, -C.dow(sel));
  const strip = h('div', { class: 'strip' }, Array.from({ length: 7 }, (_, i) => {
    const d = C.addDays(ws, i);
    return h('button', { type: 'button', class: (d === sel ? 'sel' : '') + (d === today() ? ' now' : '') + (i === 0 ? ' off' : ''), 'aria-label': md(d), 'aria-pressed': String(d === sel), onclick: () => go('day', d) },
      h('small', {}, WD[i]), h('b', {}, String(+d.slice(8))));
  }));
  swipe(strip, (n) => go('day', C.addDays(sel, n * 7)));
  const list = C.onDay(items(sel, sel), sel);
  const line = h('div', { class: 'line', style: { height: `${24 * PX}px` } },
    Array.from({ length: 24 }, (_, i) => h('div', { class: 'hr', style: { top: `${i * PX}px` } }, h('span', {}, i ? `${i}:00` : ''))));
  line.addEventListener('click', (e) => {
    if (e.target.closest('.ev')) return;
    const hour = Math.max(0, Math.min(23, Math.floor((e.clientY - line.getBoundingClientRect().top) / PX)));
    editor({ date: sel, start: `${pad(hour)}:00`, end: hour === 23 ? '23:59' : `${pad(hour + 1)}:00` });
  });
  const box = h('div', { class: 'evs' });
  C.columns(list.filter((x) => !x.allDay && !(x.s === 0 && x.e === 1440))).forEach(({ x, col, cols }) => {
    const st = x.kind === 'study';
    box.append(h('button', { type: 'button', class: `ev c-${x.cal}` + (x.wait ? ' wait' : '') + (x.prov ? ' prov' : ''), onclick: () => (st ? studySheet(x.ses) : eventSheet(x)),
      style: { top: `${x.s / 60 * PX + 1}px`, height: `${Math.max(20, (x.e - x.s) / 60 * PX - 2)}px`, left: `${col / cols * 100}%`, width: `calc(${100 / cols}% - 2px)` } },
    h('b', {}, (st && x.ses.state === 'done' ? '✓ ' : '') + x.title), h('small', {}, [time(x), x.ev && x.ev.loc, x.wait && '組み直し待ち'].filter(Boolean).join('　'))));
  });
  line.append(box);
  if (sel === today()) line.append(h('div', { class: 'nowline', id: 'nowline', style: { top: `${nowMin() / 60 * PX}px` } }, h('span', {}, tm(nowMin()))));
  swipe(line, (n) => go('day', C.addDays(sel, n)));
  const allDay = list.filter((x) => x.allDay || (x.s === 0 && x.e === 1440));
  return [h('div', { class: 'stick' }, strip, h('h2', {}, ymd(sel)), allDay.length ? h('div', { class: 'alls' }, allDay.map((x) => h('button', { type: 'button', class: `all c-${x.cal}`, onclick: () => eventSheet(x) }, x.title))) : null), line];
}
function toNow() {
  const line = document.querySelector('.line');
  if (!line) return;
  const list = C.onDay(items(sel, sel), sel).filter((x) => !x.allDay);
  const m = sel === today() ? nowMin() - 60 : Math.min(...list.map((x) => x.s), 540) - 30;
  const head = document.querySelector('.stick').getBoundingClientRect().height + document.querySelector('.bar').offsetHeight;
  scrollTo(0, line.getBoundingClientRect().top + scrollY + Math.max(0, m) / 60 * PX - head);
}

function listView() {
  const out = h('div', { class: 'agenda' });
  const fillList = () => {
    out.replaceChildren();
    const q = query.trim().toLowerCase();
    const from = q ? C.addDays(today(), -365) : today();
    const to = C.addDays(today(), q ? 1300 : listDays);
    let all = items(from, to);
    if (q) all = all.filter((x) => `${x.title} ${x.ev ? `${x.ev.loc || ''} ${x.ev.memo || ''}` : ''}`.toLowerCase().includes(q)).slice(0, 200);
    let last = '';
    const seen = new Set();
    for (const x of all) {
      const d = x.date < from ? from : x.date;
      if (seen.has(x.id + x.date)) continue;
      seen.add(x.id + x.date);
      if (d !== last) out.append(h('h2', { class: d === today() ? 'now' : '' }, (d === today() ? '今日　' : '') + ymd(d)));
      last = d;
      out.append(row(x));
    }
    if (!all.length) out.append(h('p', { class: 'none' }, q ? '見つかりませんでした' : '予定はありません'));
    if (!q) out.append(h('button', { type: 'button', class: 'txt wide', onclick: () => { listDays += 60; fillList(); } }, 'もっと先を見る'));
  };
  const s = h('input', { type: 'search', placeholder: '検索', 'aria-label': '予定を検索', value: query, oninput: (e) => { query = e.target.value; fillList(); } });
  fillList();
  return [h('div', { class: 'search' }, s), out];
}

function swipe(el, fn) {
  let x0 = null;
  let y0;
  el.addEventListener('touchstart', (e) => { x0 = e.touches.length === 1 ? e.touches[0].clientX : null; y0 = e.touches[0].clientY; }, { passive: true });
  el.addEventListener('touchend', (e) => {
    if (x0 == null) return;
    const dx = e.changedTouches[0].clientX - x0;
    const dy = e.changedTouches[0].clientY - y0;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.8) fn(dx < 0 ? 1 : -1);
  }, { passive: true });
}

// ---------------------------------------------------------------- 下から出る紙
const sheet = $('sheet');
function open(title, left, right, ...body) {
  sheet.replaceChildren(h('div', { class: 'top' }, left || h('button', { type: 'button', class: 'txt', onclick: close }, '閉じる'), h('h2', { id: 'sheetTitle' }, title), right || h('span')), h('div', { class: 'body' }, body));
  if (!sheet.open) sheet.showModal();
  sheet.querySelector('.body').scrollTop = 0;
}
function close() { sheet.close(); }
sheet.addEventListener('click', (e) => { if (e.target === sheet && !sheet.querySelector('form')) close(); });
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
    const id = `e${stamp()}${rand(4)}`;
    if (isNew) add({ type: 'edit', put: [{ ...v, id }] });
    else {
      const s = ev.rep ? await scope(ev, date, '変更し') : 'all';
      if (!s) return;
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
    }
    if (v.date) sel = v.date;
    close();
    render();
    toast('保存しました');
  }
  open(isNew ? '新規の予定' : '予定を編集', btn('キャンセル', close, 'txt'), btn(isNew ? '追加' : '完了', save, 'txt strong'), form);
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
document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => go(b.dataset.view)));
$('back').addEventListener('click', () => go(view === 'day' ? 'month' : 'year'));
$('add').addEventListener('click', () => editor({ date: sel }));
$('today').addEventListener('click', () => go(view === 'year' ? 'month' : view, today()));
$('openNote').addEventListener('click', () => noteSheet(sel <= today() ? sel : today()));
$('openInbox').addEventListener('click', inboxSheet);
$('openSet').addEventListener('click', setSheet);
let shown = today();
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  if (shown !== today()) { if (sel === shown) sel = today(); shown = today(); render(); }
  sync();
});
addEventListener('online', sync);
setInterval(() => { const n = $('nowline'); if (n) { n.style.top = `${nowMin() / 60 * PX}px`; n.firstChild.textContent = tm(nowMin()); } }, 30000);
if ('serviceWorker' in navigator && !LOCAL) navigator.serviceWorker.register('sw.js').catch(() => { /* 無くても使える */ });

conn = initConn();
remake();
if (!conn) showSetup('');
else { $('app').hidden = false; render(); sync(); }
