// Any span of days on the stats page. The swarm sends every piece and session since it began in a small packed form (`stats.history`,
// written by ada-swarm's src/history.mjs); here it becomes a project that looks like the usual one, but only holds what happened in that span.
const DAY = 864e5, list = (x) => (Array.isArray(x) ? x : []), num = (x) => (Number.isFinite(x) ? x : 0), n36 = (x) => (x === '' || x == null ? null : parseInt(x, 36));
const median = (a) => { const s = a.filter(Number.isFinite).sort((x, y) => x - y), m = s.length >> 1; return !s.length ? null : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const known = new WeakMap();

/** The packed history as lists, or null when this swarm doesn't send one. */
export function unpack(h) {
  if (!h || !Number.isFinite(h.from) || typeof h.pieces !== 'string') return null;
  if (known.has(h)) return known.get(h);
  const at = (x) => { const n = n36(x); return n == null || Number.isNaN(n) ? null : h.from + n * 1e4; }, rows = (s) => (typeof s === 'string' && s ? s.split(';').map((r) => r.split(',')) : []), of = (l, x) => list(l)[n36(x)] ?? null;
  const o = {
    from: h.from,
    pieces: rows(h.pieces).map(([id, created, started, queued, finished, sent, model, login, agent, area, small]) => ({ id: n36(id), created: at(created), started: at(started), queued: at(queued), finished: at(finished), sent: num(n36(sent)), model: of(h.models, model), login: of(h.logins, login), agent: of(h.agents, agent) || 'builder', area: of(h.areas, area), small: !!small })),
    runs: rows(h.runs).map(([start, len, login, model, agent, task, build, cents]) => ({ start: at(start), end: at(start) + num(n36(len)) * 1e4, login: of(h.logins, login), model: of(h.models, model), agent: of(h.agents, agent), task: n36(task), build: !!build, usd: num(n36(cents)) / 100 })),
    back: rows(h.back).map(([t, r]) => ({ at: at(t), why: list(h.reasons)[Number(r)] || 'other' })), faults: rows(h.faults).map(([t, x]) => ({ at: at(t), type: of(h.types, x) || 'other' })),
    trains: rows(h.trains).map(([end, len, n, ok]) => ({ start: len ? at(end) - n36(len) * 1e4 : null, end: at(end), n: num(n36(n)), ok: !!ok })),
    ...Object.fromEntries(['stops', 'more', 'helped', 'advice', 'did'].map((k) => [k, rows(h[k]).map(([t]) => at(t))])),
    trials: list(h.trials), small: h.small || null,
  };
  known.set(h, o); return o;
}

const midnight = (t) => new Date(t).setHours(0, 0, 0, 0), next = (t) => { const d = new Date(midnight(t)); d.setDate(d.getDate() + 1); return +d; };
/** "2026-12-31", in this place's own time. */
export const dayOf = (t) => { const d = new Date(t), two = (x) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
const startOf = (s) => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s || ''); return m ? +new Date(+m[1], m[2] - 1, +m[3]) : null; };
export const SPANS = [['all', 'All'], ['today', 'Today'], ['yesterday', 'Yesterday'], ['three', 'Last 3 days'], ['week', 'Last 7 days']];
/** What he chose as { from, to, first, last, whole }. `pick`: one of SPANS, or two days like "2026-12-28..2026-12-30". The wrong way round is turned round. */
export function spanOf(pick, began, now) {
  const today = midnight(now), back = (n) => { const d = new Date(today); d.setDate(d.getDate() - n); return +d; };
  let from = began, to = now;
  if (pick === 'today') from = today; else if (pick === 'yesterday') { from = back(1); to = today; } else if (pick === 'three') from = back(2); else if (pick === 'week') from = back(6);
  else if (String(pick).includes('..')) { const [a, b] = pick.split('..').map(startOf); if (a != null && b != null) { from = Math.min(a, b); to = Math.min(now, next(Math.max(a, b))); } }
  from = Math.min(Math.max(from, began), now); to = Math.max(Math.min(to, now), from);
  return { from, to, first: dayOf(from), last: dayOf(Math.max(from, to - 1)), now: to >= now, whole: from <= began && to >= now };
}

/** The project as it was in this span: what was finished in it, who worked, and why work came back. */
export function inSpan(s, h, span) {
  const { from, to } = span, here = (t) => t != null && t >= from && (t < to || (span.now && t <= to + 6e4)), titles = new Map(s.tasks.map((t) => [t.id, t]));
  const tasks = h.pieces.filter((p) => p.created < to || span.now).map((p) => { const t = titles.get(p.id), done = p.finished != null && (p.finished < to || span.now); return { ...p, title: t?.title || `Piece ${p.id}`, status: done ? 'done' : t?.status || 'ready', finished: done ? p.finished : null, was: done && !here(p.finished) }; });
  const finished = tasks.filter((t) => t.finished != null && !t.was).sort((a, b) => b.finished - a.finished), pieces = finished.filter((t) => !t.small), runs = h.runs.filter((r) => r.end > from && r.start < to);
  const spent = new Map(); for (const r of h.runs) if (r.task != null) { const x = spent.get(r.task) || { build: 0, check: 0 }; r.build ? (x.build += r.end - r.start) : r.agent === 'reviewer' && (x.check += r.end - r.start); spent.set(r.task, x); }
  const mins = (l) => { const m = median(l); return m == null ? null : Math.round(m / 6e4); }, use = (t) => spent.get(t.id) || { build: 0, check: 0 };
  const group = (key) => { const g = {}; for (const t of finished) { const k = t[key]; if (!k) continue; const x = (g[k] ||= { done: 0, first: 0, l: [] }); x.done++; if (!t.sent) x.first++; x.l.push(use(t).build); } return Object.fromEntries(Object.entries(g).map(([k, { l, ...x }]) => [k, { ...x, minutes: mins(l) }])); };
  const many = (l) => { const o = {}; for (const k of l) o[k] = (o[k] || 0) + 1; return o; }, full = finished.filter((t) => t.started);
  const agents = {}; for (const r of runs) { const a = (agents[r.agent] ||= { sessions: 0, minutes: 0, last: 0, models: {} }); a.sessions++; a.minutes += (Math.min(r.end, to) - Math.max(r.start, from)) / 6e4; a.last = Math.max(a.last, r.end); if (r.model) a.models[r.model] = (a.models[r.model] || 0) + 1; }
  const count = (l) => l.filter(here).length, back = h.back.filter((b) => here(b.at)), lately = (id) => list(s.agents?.[id]?.lately).filter((x) => here(x.at));
  for (const [id, a] of Object.entries(agents)) Object.assign(a, { minutes: Math.round(a.minutes), lately: lately(id) }, id === 'reviewer' ? { found: back.filter((b) => b.why === 'review').length } : id === 'planner' ? { helped: count(h.helped) } : id === 'coach' ? { advice: count(h.advice), changed: count(h.did) } : {});
  return {
    ...s, tasks: tasks.filter((t) => !t.small), finishedTasks: pieces, small: finished.length - pieces.length, every: finished, agents, span, hist: h, live: s,
    workersNow: span.now ? s.workersNow : [],
    stats: {
      ...s.stats, sent: many(back.map((b) => b.why)), faults: many(h.faults.filter((f) => here(f.at)).map((f) => f.type)), faultsFrom: h.faults[0]?.at ?? null, models: group('model'), accounts: group('login'),
      stages: { of: full.length, wait: mins(full.map((t) => t.started - t.created)), build: mins(full.map((t) => use(t).build)), check: mins(full.map((t) => use(t).check)), going: mins(full.filter((t) => t.queued).map((t) => t.finished - t.queued)), between: mins(full.map((t) => Math.max(0, (t.queued || t.finished) - t.started - use(t).build - use(t).check))) },
      sessions: runs.filter((r) => r.task != null && r.login).map((r) => [r.login, r.model === 'opus' ? 'o' : r.model === 'sonnet' ? 's' : r.model || 'n', r.build ? 'b' : 'r', r.task, Math.round(r.start / 1e3), Math.round(r.end / 1e3)]),
      trains: h.trains.filter((t) => here(t.end)).map((t) => ({ start: t.start, end: t.end, ids: Array(t.n).fill(0), ok: t.ok })),
    },
  };
}

/** Did a change to the way of working help? Only pieces that were started after it, against those finished in the days before it. Null when nothing is being measured. */
export function measured(h, m, now) {
  const at = Date.parse(m?.from), before = Date.parse(m?.before);
  if (!h || !Number.isFinite(at) || !Number.isFinite(before) || !(m.pieces > 0)) return null;
  const share = (l) => ({ n: l.length, first: l.filter((t) => !t.sent).length, pct: l.length ? Math.round((l.filter((t) => !t.sent).length / l.length) * 100) : null }), done = h.pieces.filter((t) => t.finished != null).sort((a, b) => a.finished - b.finished);
  const fresh = done.filter((t) => t.started >= at), old = done.filter((t) => t.finished >= before && t.finished < at), now20 = share(fresh.filter((t) => !t.small).slice(0, m.pieces)), full = now20.n >= m.pieces;
  const times = (l) => ({ since: l.filter((t) => t >= at).length, perDay: Math.round(l.filter((t) => t >= before && t < at).length / Math.max(1, (at - before) / DAY)) });
  return { name: String(m.name || ''), at, before, goal: num(m.goal), least: num(m.least), of: m.pieces, now: now20, small: share(fresh.filter((t) => t.small)), was: share(old.filter((t) => !t.small)), full, verdict: !full ? null : now20.pct >= num(m.goal) ? 'good' : now20.pct >= num(m.least) ? 'some' : 'bad', stops: times(h.stops), more: h.more.filter((t) => t >= at).length, trials: h.trials };
}
