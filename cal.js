// 計画カレンダーの計算部分（画面に触らない）。tests から node でも読み込む。
// 日付は 'YYYY-MM-DD'、時刻は 'HH:MM'。PC 側の tools/keikaku.py にも同じ繰り返しの計算がある（直すときは両方）。
(function (root) {
  'use strict';
  const DAY = 86400000;
  const pad = (n) => String(n).padStart(2, '0');
  const ms = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  const iso = (t) => { const d = new Date(t); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
  const addDays = (s, n) => iso(ms(s) + n * DAY);
  const diff = (a, b) => Math.round((ms(b) - ms(a)) / DAY);
  const dow = (s) => new Date(ms(s)).getUTCDay();
  const mins = (t) => +t.slice(0, 2) * 60 + +t.slice(3, 5);
  const hhmm = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
  const span = (ev) => (ev.endDate && ev.endDate > ev.date ? diff(ev.date, ev.endDate) : 0);

  /** その日に始まる回があるか */
  function startsOn(ev, d) {
    if (ev.ex && ev.ex.includes(d)) return false;
    if (ev.add && ev.add.includes(d)) return true;
    if (d < ev.date) return false;
    const r = ev.rep;
    if (!r) return d === ev.date;
    if (r.until && d > r.until) return false;
    const n = Math.max(1, r.interval || 1);
    if (r.freq === 'daily') return diff(ev.date, d) % n === 0;
    if (r.freq === 'weekly') {
      const days = r.days && r.days.length ? r.days : [dow(ev.date)];
      if (!days.includes(dow(d))) return false;
      const a = addDays(ev.date, -dow(ev.date)); // 週の始まりは日曜
      return Math.floor(diff(a, d) / 7) % n === 0;
    }
    const months = (+d.slice(0, 4) - +ev.date.slice(0, 4)) * 12 + (+d.slice(5, 7) - +ev.date.slice(5, 7));
    if (d.slice(8) !== ev.date.slice(8)) return false; // 31日など、無い月は飛ばす
    if (r.freq === 'monthly') return months % n === 0;
    if (r.freq === 'yearly') return months % (12 * n) === 0;
    return false;
  }

  const onPath = (x, path) => !x.paths || !path || x.paths.includes(path);

  /** from〜to に見える予定と勉強を、1回ずつに広げる */
  function expand(data, from, to, path) {
    const out = [];
    for (const ev of data.events || []) {
      if (!onPath(ev, path)) continue;
      const n = span(ev);
      for (let d = addDays(from, -n); d <= to; d = addDays(d, 1)) {
        if (startsOn(ev, d)) out.push({ kind: 'event', id: ev.id, ev, title: ev.title, cal: ev.cal, date: d, last: addDays(d, n),
          allDay: !!ev.allDay, s: ev.allDay ? 0 : mins(ev.start), e: ev.allDay ? 1440 : mins(ev.end), prov: !!ev.prov });
      }
    }
    for (const x of data.sessions || []) {
      if (x.date < from || x.date > to || !onPath(x, path)) continue;
      out.push({ kind: 'study', id: x.id, ses: x, title: x.title, cal: 'study', date: x.date, last: x.date,
        allDay: false, s: mins(x.start), e: mins(x.end), prov: false });
    }
    return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (b.allDay - a.allDay) || a.s - b.s || a.e - b.e));
  }

  /** ある日に見えるもの。日をまたぐ予定は、その日の分の時刻に直す */
  function onDay(items, d) {
    return items.filter((x) => x.date <= d && x.last >= d).map((x) => (x.allDay || x.date === x.last ? x
      : { ...x, s: x.date === d ? x.s : 0, e: x.last === d ? x.e : 1440 }));
  }

  /** 端末にある変更と、まだ Claude が取り込んでいない変更を、カレンダーに重ねる */
  function overlay(base, ops) {
    const d = { ...base, events: [...(base.events || [])], sessions: [...(base.sessions || [])],
      proposals: [...(base.proposals || [])], notes: [...(base.notes || [])], path: base.path || null };
    const applied = new Set(base.applied || []);
    for (const op of [...ops].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1))) {
      if (applied.has(op.id)) continue;
      if (op.type === 'edit') edit(d, op);
      else if (op.type === 'note') d.notes.unshift({ id: op.id, date: op.date, text: op.text, at: op.at, pending: true });
      else if (op.type === 'progress') {
        d.sessions = d.sessions.map((s) => (s.id === op.session ? { ...s, state: op.state, did: op.did } : s));
      } else if (op.type === 'choose') {
        d.proposals = d.proposals.map((p) => {
          if (p.id !== op.proposal) return p;
          const o = (p.options || []).find((q) => q.id === op.option);
          if (o && o.edit) edit(d, o.edit);
          return { ...p, status: 'chosen', chosen: op.option || null, text: op.text || '' };
        });
      } else if (op.type === 'path') d.path = op.path;
    }
    return d;
  }
  function edit(d, op) {
    const gone = new Set([...(op.del || []), ...(op.put || []).map((e) => e.id)]);
    d.events = d.events.filter((e) => !gone.has(e.id)).concat(op.put || []);
  }

  /** 新しい予定と重なるもの。勉強は Claude が動かせるので分けて返す */
  function conflicts(data, ev, path, from, days) {
    const lo = ev.date > from ? ev.date : from;
    const hi = addDays(lo, days || 120);
    const mine = expand({ events: [ev] }, lo, hi, null);
    if (!mine.length) return { hard: [], study: [] };
    const rest = expand({ events: data.events.filter((e) => e.id !== ev.id), sessions: data.sessions }, lo, hi, path);
    const hard = [];
    const study = [];
    for (const m of mine) {
      for (let d = m.date; d <= m.last; d = addDays(d, 1)) {
        const [a] = onDay([m], d);
        for (const b of onDay(rest, d)) {
          if (b.kind === 'study') {
            if (ev.allDay ? ev.noStudy : a.s < b.e && b.s < a.e) study.push({ ...b, on: d });
          } else if (!ev.allDay && !b.allDay ? a.s < b.e && b.s < a.e
            : (ev.noStudy && b.cal === 'class') || (b.ev.fixed && (ev.noStudy || !ev.allDay))) hard.push({ ...b, on: d });
        }
      }
    }
    return { hard, study };
  }

  /** 重なる予定を横に並べるための列 */
  function columns(items) {
    const list = [...items].sort((a, b) => a.s - b.s || b.e - a.e);
    let group = [];
    let end = -1;
    const flush = () => { const n = Math.max(0, ...group.map((g) => g.col + 1)); group.forEach((g) => { g.cols = n; }); group = []; };
    return list.map((x) => {
      if (x.s >= end) { flush(); end = -1; }
      const used = new Set(group.filter((g) => g.x.e > x.s).map((g) => g.col));
      let col = 0;
      while (used.has(col)) col++;
      const g = { x, col, cols: 1 };
      group.push(g);
      end = Math.max(end, x.e);
      return g;
    }).map((g, i, all) => { if (i === all.length - 1) flush(); return g; });
  }

  root.Cal = { pad, addDays, diff, dow, mins, hhmm, span, startsOn, expand, onDay, overlay, conflicts, columns, iso };
  if (typeof module !== 'undefined') module.exports = root.Cal;
})(typeof window !== 'undefined' ? window : globalThis);
