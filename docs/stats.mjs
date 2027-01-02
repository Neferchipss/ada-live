// The stats page of one project, drawn as the pages of an account book. All numbers come from the swarm's own records:
// the tasks with their times, and `stats` with the counts. Colours were checked on the paper colour for colour-blind eyes.
import { esc, mins } from './draw.mjs?v=sm-59';
import { plural, loginWord, modelWord } from './model.mjs?v=sm-59';
import { areas, clock } from './project.mjs?v=sm-59';
import { agentsHtml } from './agents.mjs?v=sm-59';
import { SPANS, dayOf, inSpan, measured, spanOf, unpack } from './span.mjs?v=sm-59';

const HOUR = 36e5, list = (x) => (Array.isArray(x) ? x : []), num = (x) => (Number.isFinite(x) ? x : 0);
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
export const median = (a) => { const s = a.filter(Number.isFinite).sort((x, y) => x - y), m = s.length >> 1; return !s.length ? null : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const dur = (m) => (m == null ? 'none yet' : m < 1 ? 'under a minute' : m < 90 ? `${Math.round(m)} min` : `${(m / 60).toFixed(1).replace('.0', '')} hours`);
const table = (head, rows) => `<details><summary>Show the numbers</summary><table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></details>`;
const sheet = (title, says, body, cls = '') => `<section class="sheet ${cls}"><h2>${title}</h2><p class="says">${says}</p>${body}</section>`;
const none = (t) => `<p class="says">${t}</p>`;
/** Lying bars with the name in front and the number behind. */
const rowsOf = (rows, max = Math.max(1, ...rows.map((r) => r.n))) => `<ul class="bars">${rows.map((r) => `<li data-tip="${esc(r.tip || `${r.name}: ${r.say ?? r.n}`)}"><span>${esc(r.name)}</span><i class="track"><i class="${r.cls || 'c1'}" style="width:${((r.n / max) * 100).toFixed(1)}%"></i></i><b>${esc(r.say ?? r.n)}</b></li>`).join('')}</ul>`;
/** Standing bars. Only the highest and the last one carry their number. */
function columns(rows, cls = 'c1', max = Math.max(1, ...rows.map((r) => r.n))) {
  const most = Math.max(...rows.map((r) => r.n)), top = rows.findIndex((r) => r.n === most && r.n > 0), step = Math.ceil(rows.length / 8);
  return `<div class="cols">${rows.map((r, i) => `<div data-tip="${esc(r.tip || `${r.name}: ${r.n}`)}"><b>${i === top || i === rows.length - 1 ? esc(r.say ?? r.n) : ''}</b><i class="${cls}" style="height:calc((100% - 22px) * ${(r.n / max).toFixed(3)})"></i><span>${i % step === 0 ? esc(r.name) : ''}</span></div>`).join('')}</div>`;
}

const readyNow = (s) => s.tasks.filter((t) => t.status === 'ready' && !list(t.waits).length && !list(t.needs).length && !t.held).length;
export function tiles(s, now) {
  const done = s.finishedTasks, first = done.filter((t) => !t.sent).length, sent = s.tasks.reduce((n, t) => n + num(t.sent), 0), fresh = done.filter((t) => now - t.finished < 3 * HOUR).length;
  const typical = median(done.map((t) => (t.started && t.finished ? (t.finished - t.started) / 6e4 : NaN))), seats = Object.values(s.crew?.seats || {}).reduce((n, x) => n + num(x.opus) + num(x.sonnet), 0) || s.workers || 0;
  const ready = readyNow(s), tr = list(s.stats?.trains);
  if (s.span) {
    const { from, to, now: live } = s.span, days = Math.max(1, (to - from) / (24 * HOUR)), n = done.length, back = Object.values(s.stats.sent).reduce((a, b) => a + num(b), 0), ok = tr.filter((t) => t.ok).length, open = s.hist.small?.open;
    return [
      ['Went into the game', n, `${s.span.whole ? `of ${s.counts.total} pieces, ` : 'pieces, '}about ${Math.round(n / days)} a day`], ['Clean-ups', num(s.small), Number.isFinite(open) ? `small repairs. ${open} small faults are still open` : 'small repairs'], ['A typical piece', dur(typical), 'from the start until it is in'],
      ['Right the first time', n ? `${pct(first, n)}%` : 'none yet', `${first} of ${n} pieces`], ['Came back', back, 'times, and then got fixed'], ['Trains that arrived', tr.length ? `${pct(ok, tr.length)}%` : 'none yet', tr.length ? `${ok} of ${tr.length}` : ''],
      ...(live ? [['Working now', `${s.workersNow.length} of ${seats}`, 'places are taken'], ['Ready to start', readyNow(s.live), readyNow(s.live) ? 'waiting for a free place' : 'the rest waits for other pieces']] : []),
    ];
  }
  return [
    ['In the game', s.counts.done, `of ${s.counts.total} pieces`], ['In the last 3 hours', fresh, 'pieces went in'], ['A typical piece', dur(typical), 'from the start until it is in'], ['Right the first time', `${pct(first, done.length)}%`, `${first} of ${done.length} pieces`],
    ['Came back', sent, 'times, and then got fixed'], ['Working now', `${s.workersNow.length} of ${seats}`, 'places are taken'], ['Ready to start', ready, ready ? 'waiting for a free place' : 'the rest waits for other pieces'], ['Trains that arrived', tr.length ? `${pct(tr.filter((t) => t.ok).length, tr.length)}%` : 'none yet', tr.length ? `${tr.filter((t) => t.ok).length} of ${tr.length < 60 ? tr.length : 'the last 60'}` : ''],
  ];
}
/** The hours (or days, when it runs for longer) from the first work until now. */
export function periods(s, now) {
  if (s.span) now = s.span.now ? now : s.span.to - 1;
  const from = s.span?.from ?? Math.min(now, ...s.tasks.map((t) => t.started || t.finished || now)), long = now - from > 36 * HOUR, start = new Date(from), out = [];
  long ? start.setHours(0, 0, 0, 0) : start.setMinutes(0, 0, 0);
  for (let t = +start; t <= now && out.length < 60; t += long ? 24 * HOUR : HOUR) out.push({ from: t, to: t + (long ? 24 * HOUR : HOUR), name: long ? new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : clock(t).replace(':00', '') });
  return { long, list: out };
}
function pace(s, now) {
  const p = periods(s, now), at = (l, x) => l.filter((t) => t.finished >= x.from && t.finished < x.to).length, rows = p.list.map((x) => { const n = at(s.finishedTasks, x), all = s.every ? at(s.every, x) : n; return { name: x.name, n, tip: `${x.name}: ${plural(n, 'piece')}${all > n ? ` and ${plural(all - n, 'clean-up')}` : ''}` }; });
  return sheet(`Pieces per ${p.long ? 'day' : 'hour'}`, `How many went into the game${s.every ? ', without the clean-ups' : ''}.`, columns(rows) + table([p.long ? 'Day' : 'Hour', 'Pieces'], rows.map((r) => [r.name, r.n])));
}
const day = (t) => new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }), stamp = (t, wide) => (wide > 36 * HOUR ? day(t) : clock(t));
/** Finished pieces against all planned ones. W is how wide the drawing may be. */
export function burnUp(s, now, W) {
  const end = s.span && !s.span.now ? s.span.to : now, live = end === now; now = end;
  const H = 210, L = 34, R = 74, T = 14, B = 24, from = s.span ? Math.min(s.span.from, now - 6e4) : Math.min(now - HOUR, ...s.tasks.map((t) => t.created || now)), all = s.tasks.map((t) => t.created || from).sort((a, b) => a - b), done = (s.span ? s.tasks : s.finishedTasks).map((t) => t.finished).filter(Boolean).sort((a, b) => a - b), max = Math.max(1, all.length);
  const x = (t) => L + ((t - from) / (now - from)) * (W - L - R), y = (n) => T + (1 - n / max) * (H - T - B), line = (ts) => `M${x(from).toFixed(1)} ${y(ts.filter((t) => t <= from).length).toFixed(1)}${ts.map((t, i) => (t > from ? `H${x(t).toFixed(1)}V${y(i + 1).toFixed(1)}` : '')).join('')}H${x(now).toFixed(1)}`;
  const marks = [0, Math.round(max / 2), max], hours = [from, from + (now - from) / 2];
  const near = y(all.length) + 16 > y(done.length) ? 16 : 0;
  return `<svg class="line" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${done.length} of ${all.length} pieces are finished">${marks.map((n) => `<path class="grid" d="M${L} ${y(n).toFixed(1)}H${W - R}"/><text x="${L - 6}" y="${(y(n) + 4).toFixed(1)}" text-anchor="end">${n}</text>`).join('')}<path class="planned" d="${line(all)}"/><path class="done" d="${line(done)}"/><circle class="dot" cx="${x(now).toFixed(1)}" cy="${y(done.length).toFixed(1)}" r="4.5"/><text class="big" x="${(x(now) + 9).toFixed(1)}" y="${(y(all.length) + 4).toFixed(1)}">${all.length} planned</text><text class="big" x="${(x(now) + 9).toFixed(1)}" y="${(y(done.length) + 4 + near).toFixed(1)}">${done.length} in</text>${hours.map((t, i) => `<text x="${x(t).toFixed(1)}" y="${H - 5}" text-anchor="${i ? 'middle' : 'start'}">${esc(stamp(t, now - from))}</text>`).join('')}<text x="${x(now).toFixed(1)}" y="${H - 5}" text-anchor="end">${live ? 'now' : esc(stamp(now - 1, now - from))}</text></svg>`;
}
export function stages(s) {
  const g = s.stats?.stages; if (s.span && !g?.of) return sheet('Where the time goes', 'Nothing was finished in these days.', '');
  if (!g?.of) return sheet('Where the time goes', 'Shown after the first finished piece.', '');
  const parts = [['Waiting to be started', g.wait, 'c0'], ['Being built', g.build, 'c1'], ['Being checked', g.check, 'c2'], ['Tests, fixes and waiting for a turn', g.between, 'c0'], ['Going into the game', g.going, 'c3']].map(([name, n, cls]) => ({ name, n: num(n), cls }));
  const most = [...parts].sort((a, b) => b.n - a.n)[0];
  return sheet('Where the time goes', `The typical minutes of a piece at each step, over ${s.span ? (g.of === 1 ? 'the one that was finished' : `the ${g.of} that were finished`) : `the last ${plural(g.of, 'finished piece')}`}. The longest is “${esc(most.name.toLowerCase())}”.`, rowsOf(parts.map((p) => ({ ...p, say: `${p.n} min` }))));
}
/** Every session of the last hours, packed into as few lines per account as needed. */
export function lanes(sessions, from) {
  const by = {};
  for (const x of [...sessions].sort((a, b) => a[4] - b[4])) { const e = x[5] * 1e3; if (e < from) continue; const ls = (by[x[0]] ||= []), free = ls.find((l) => l.at(-1)[5] <= x[4]); free ? free.push(x) : ls.push([x]); }
  return by;
}
const MODEL = { o: ['c1', 'Opus'], s: ['c2', 'Sonnet'] };
/** Hours of work per day, every account on the same scale. It stands above the sessions when more than a day and a half is shown. */
function whoByDay(s, now, every) {
  const p = periods(s, now), names = [...new Set(every.map((x) => x[0]))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const rows = names.map((name) => ({ name, days: p.list.map((d) => { const n = every.reduce((h, x) => h + (x[0] === name ? Math.max(0, Math.min(x[5] * 1e3, d.to, now) - Math.max(x[4] * 1e3, d.from, s.span.from)) : 0), 0) / HOUR, say = n && n < 10 ? n.toFixed(1).replace('.0', '') : `${Math.round(n)}`; return { name: d.name, n, say, tip: `${d.name}: ${dur(n * 60).replace('none yet', 'nothing')}` }; }) })).filter((x) => x.days.some((d) => d.n));
  if (!rows.length) return '';
  const max = Math.max(...rows.flatMap((x) => x.days.map((d) => d.n)));
  return `<h3>Hours per day<small>added up over all workers of an account</small></h3><div class="by-day">${rows.map((x) => `<div><h3>${esc(loginWord(x.name))}<small>${esc(dur(x.days.reduce((n, d) => n + d.n, 0) * 60))}</small></h3>${columns(x.days, 'c1', max)}</div>`).join('')}</div>`;
}
/** Many days of sessions on one long strip: 40 dots wide for an hour, with a line where each day begins. */
function slide(rows, s, from, now) {
  const days = periods(s, now).list.filter((d) => d.to > from), at = (t) => Math.max(0, ((t - from) / (now - from)) * 100).toFixed(3);
  return `<div class="slide-by"><button type="button" data-slide-by="-1">Earlier</button><button type="button" data-slide-by="1">Later</button></div><div class="slide" data-slide tabindex="0" role="region" aria-label="All sessions, slide sideways"><div style="width:${Math.round(((now - from) / HOUR) * 40)}px"><div class="marks">${days.flatMap((d) => [0, 6, 12, 18].map((h) => d.from + h * HOUR).filter((t) => t < now && (t >= from || t === d.from)).map((t) => `<span style="left:${at(t)}%">${esc(t === d.from ? d.name : clock(t).replace(':00', ''))}</span>`)).join('')}</div>${rows}</div></div>`;
}
function who(s, now) {
  const upTo = s.span && !s.span.now ? s.span.to : now, old = upTo !== now; now = upTo;
  const all = list(s.stats?.sessions).filter((x) => Array.isArray(x) && x.length === 6 && x.slice(3).every(Number.isFinite)), live = s.workersNow.filter((w) => w.since && w.login).map((w) => [w.login, { Opus: 'o', Sonnet: 's' }[modelWord(w.model)] || w.model, w.phase === 'reviewing' ? 'r' : 'b', w.id, Math.round(w.since / 1e3), Math.round(now / 1e3)]);
  const every = [...all, ...live], label = new Map(list(s.crew?.logins).filter((l) => l.label).map((l) => [l.name, l.label]));
  // 'n' comes from a swarm that doesn't say which model it was: then it is the one that account has now
  const word = (x) => MODEL[x[1]]?.[1] || (x[1] === 'n' ? (label.has(x[0]) ? modelWord(label.get(x[0])) : 'Another model') : modelWord(x[1]));
  if (!every.length) return sheet('Who worked on what, and when', 'Shown after the first session.', '', 'wide');
  const from = Math.max(s.span ? s.span.from : now - 9 * HOUR, Math.min(...every.map((x) => x[4] * 1e3))), at = (t) => Math.max(0, Math.min(100, ((t - from) / (now - from)) * 100)), names1 = new Map([...(s.live?.tasks || []), ...s.tasks].map((t) => [t.id, t.title])), title = (id) => names1.get(id) || 'A piece', by = lanes(every, from), others = [...new Set(Object.values(by).flat(2).map(word))].filter((w) => !['Opus', 'Sonnet'].includes(w)).sort((a, b) => a.startsWith('GPT') - b.startsWith('GPT') || a.localeCompare(b)), paint = (x) => MODEL[x[1]]?.[0] || `c${3 + (others.indexOf(word(x)) % 5)}`, long = now - from > 36 * HOUR, least = long ? 0 : 0.25, when = (t) => (long ? `${day(t)}, ${clock(t)}` : clock(t));
  const row = (name) => `<div class="who"><h3>${esc(loginWord(name))}</h3><div>${by[name].map((l) => `<div class="lane">${l.map((x) => { const a = at(x[4] * 1e3), b = at(x[5] * 1e3); return `<i class="${paint(x)}${x[2] === 'b' ? '' : ' thin'}" style="left:${a.toFixed(3)}%;width:${Math.max(least, b - a).toFixed(3)}%" data-tip="${esc(`${title(x[3])}: ${x[2] === 'b' ? 'built' : 'checked'} by ${word(x)}, ${when(x[4] * 1e3)}, ${mins((x[5] - x[4]) * 1e3) === 'now' ? 'under a minute' : mins((x[5] - x[4]) * 1e3)}`)}"></i>`; }).join('')}</div>`).join('')}</div></div>`;
  const names = Object.keys(by).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return sheet('Who worked on what, and when', 'Each bar is one session. Thick bars build, thin ones check. Point at a bar, or tap it, to see the piece.' + (long ? ' Slide sideways, or press Earlier, for the days before.' : ''), `<ul class="key"><li><i class="c1"></i>Opus</li><li><i class="c2"></i>Sonnet</li>${others.map((w, i) => `<li><i class="c${3 + (i % 5)}"></i>${esc(w)}</li>`).join('')}</ul>${long ? slide(names.map(row).join(''), s, from, now) : `${names.map(row).join('')}<div class="hours"><span>${esc(clock(from))}</span><span>${esc(clock(from + (now - from) / 2))}</span><span>${old ? esc(clock(now - 1)) : 'now'}</span></div>`}${long ? whoByDay(s, now, every) : ''}`, 'wide');
}
const REASON = { tests: 'A test failed', together: 'Didn’t fit with newer pieces', files: 'Touched another worker’s files', review: 'The check found mistakes', owner: 'Changes were asked for', other: 'Something else' };
function reasons(s) {
  const rows = Object.entries(s.stats?.sent || {}).map(([k, n]) => ({ name: REASON[k] || REASON.other, n: num(n) })).sort((a, b) => b.n - a.n);
  return sheet('Why work comes back', rows.length ? 'Nothing goes in before it is right. The longest bar is the first thing to improve.' : 'Nothing came back so far.', rows.length ? rowsOf(rows) + found(s) : '');
}
const FAULT = { 'save and load': 'Wrong after saving and loading', 'scene to scene': 'A cut or black picture between scenes', stuck: 'The player gets stuck', solid: 'Something hangs in the air or is not solid', 'on screen': 'A hint, goal or text is wrong', speed: 'The picture stalls or runs slowly', 'left out': 'Something was left out', 'broke others': 'Something else broke', 'looks wrong': 'It looks wrong', story: 'It is against the story', other: 'Something else' };
/** What kind of mistakes the checks found. Written down since the reviewers have to name the kind. */
function found(s) {
  const rows = Object.entries(s.stats?.faults || {}).map(([k, n]) => ({ name: FAULT[k] || FAULT.other, n: num(n) })).sort((a, b) => b.n - a.n);
  return !s.span || !s.stats.faultsFrom ? '' : `<h3>What the checks found</h3><p class="says">${rows.length ? '' : 'Nothing was written down in these days. '}Written down since ${esc(day(s.stats.faultsFrom))}, ${esc(clock(s.stats.faultsFrom))}.</p>${rows.length ? rowsOf(rows.map((r) => ({ ...r, cls: 'c2' }))) : ''}`;
}
/** Pieces in the order they were finished, ten at a time: does the team get better? */
export function growth(s) {
  const l = [...s.finishedTasks].reverse(), g = [];
  for (let i = 0; i < l.length; i += 10) { const x = l.slice(i, i + 10); if (x.length >= 5) g.push({ name: `${i + x.length}`, all: `${i + 1} to ${i + x.length}`, first: pct(x.filter((t) => !t.sent).length, x.length), time: median(x.map((t) => (t.started ? (t.finished - t.started) / 6e4 : NaN))) }); }
  return g;
}
function better(s) {
  const g = growth(s);
  if (g.length < 2) return sheet('Is the team getting better?', s.span && !s.span.whole ? 'It takes 15 finished pieces to show this. Choose more days.' : 'Shown after 15 finished pieces.', '');
  return sheet('Is the team getting better?', 'Ten pieces per bar, in the order they were finished. The number under a bar is the last piece in it. Later pieces build on more, so they are often harder.', `<h3>Right the first time</h3>${columns(g.map((x) => ({ name: x.name, n: x.first, say: `${x.first}%`, tip: `Pieces ${x.all}: ${x.first}% right the first time` })), 'c3')}<h3>Minutes per piece</h3>${columns(g.map((x) => ({ name: x.name, n: Math.round(num(x.time)), tip: `Pieces ${x.all}: typically ${dur(x.time)}` })), 'c1')}`);
}
function best(s) {
  const part = (title, o, name) => { const rows = Object.entries(o || {}).sort((a, b) => b[1].done - a[1].done); return rows.length ? `<table class="ledger"><thead><tr><th>${title}</th><th>Pieces</th><th>First time</th><th>Building</th></tr></thead><tbody>${rows.map(([k, x]) => `<tr><td>${esc(name(k))}</td><td>${num(x.done)}</td><td>${pct(num(x.first), num(x.done))}%</td><td>${x.minutes == null ? '' : `${num(x.minutes)} min`}</td></tr>`).join('')}</tbody></table>` : ''; };
  const st = s.stats || {}, body = part('Model', st.models, (k) => k[0].toUpperCase() + k.slice(1)) + part('Account', st.accounts, loginWord);
  return sheet('Who is good at what', 'How many pieces they finished, how many were right the first time, and the typical minutes of building. Opus gets the hard ones, so compare with care.', body || none(s.span ? 'Nothing was finished in these days.' : 'Shown after the first finished piece.'));
}
/** All days: how far each part is. Only some days: what went into each part in them. */
function byArea(s) {
  const all = areas(s).filter((a) => a.tasks.length);
  if (!s.span || s.span.whole) return sheet('Every part of it', 'Finished pieces out of all planned ones.', rowsOf(all.map((a) => ({ name: a.name, n: pct(a.done, a.tasks.length), say: `${a.done} of ${a.tasks.length}`, cls: a.share === 1 ? 'c3' : 'c1', tip: `${a.name}: ${a.done} of ${a.tasks.length} pieces` })), 100));
  const rows = all.map((a) => ({ name: a.name, n: a.tasks.filter((t) => t.finished != null && !t.was).length, a })).filter((x) => x.n).sort((x, y) => y.n - x.n).map(({ a, ...x }) => ({ ...x, tip: `${x.name}: ${plural(x.n, 'piece')} in these days, ${a.done} of ${a.tasks.length} in all` }));
  return sheet('Every part of it', rows.length ? 'How many pieces went into each part in these days.' : 'Nothing was finished in these days.', rows.length ? rowsOf(rows) : '');
}
function long(s) {
  const t = s.finishedTasks.filter((x) => x.started && x.finished).map((x) => (x.finished - x.started) / 6e4), steps = [15, 30, 60, 120, 240, Infinity], name = ['under 15 min', '15 to 30', '30 to 60', '1 to 2 hours', '2 to 4 hours', 'longer'];
  const rows = steps.map((to, i) => ({ name: name[i], n: t.filter((m) => m < to && m >= (steps[i - 1] || 0)).length }));
  return sheet('How long pieces take', 'From the first work until it is in the game, with every fix in between.', t.length ? rowsOf(rows) : none('Shown after the first finished piece.'));
}
function trainRuns(s) {
  const every = list(s.stats?.trains), l = every.slice(-24), key = '<ul class="key"><li><i class="c3"></i>Arrived</li><li><i class="back"></i>Turned back</li></ul>';
  if (!l.length) return sheet('The merge train', s.span ? 'No train ran in these days.' : 'Shown after the first train.', '');
  if (s.span && every.length > 24) { // too many for one bar each
    const p = periods(s, s.now), rows = p.list.map((d) => { const x = every.filter((t) => t.end >= d.from && t.end < d.to), ok = x.filter((t) => t.ok).length; return { name: d.name, ok, back: x.length - ok }; }), max = Math.max(1, ...rows.map((x) => x.ok + x.back)), step = Math.ceil(rows.length / 8), high = (n) => `height:${((n / max) * 82).toFixed(1)}%`;
    return sheet('The merge train', `${plural(every.length, 'train')} in these days. Each bar is one ${p.long ? 'day' : 'hour'}, and its height is how many trains ran. Trains that turned back were split and tried again.`, `${key}<div class="cols short two">${rows.map((x, i) => `<div data-tip="${esc(`${x.name}: ${x.ok} arrived, ${x.back} turned back`)}"><i class="back" style="${high(x.back)}"></i><i class="c3" style="${high(x.ok)}"></i><span>${i % step === 0 ? esc(x.name) : ''}</span></div>`).join('')}</div>`);
  }
  const max = Math.max(1, ...l.map((t) => list(t.ids).length));
  return sheet('The merge train', 'Each bar is one train, and its height is how many pieces rode on it. Trains that turned back were split and tried again.', `${key}<div class="cols short">${l.map((t, i) => `<div data-tip="${esc(`${clock(t.end)}: ${plural(list(t.ids).length, 'piece')}, ${t.ok ? 'arrived' : 'turned back'}${t.start ? `, tested in ${Math.max(1, Math.round((t.end - t.start) / 6e4))} min` : ''}`)}"><i class="${t.ok ? 'c3' : 'back'}" style="height:calc((100% - 22px) * ${(list(t.ids).length / max).toFixed(3)})"></i><span>${i === 0 || i === l.length - 1 ? esc(clock(t.end)) : ''}</span></div>`).join('')}</div>`);
}
const usd = (n) => `$${n >= 10 || !n ? Math.round(n).toLocaleString('en-US') : n.toFixed(2)}`;
/** The most that was done within any five hours, by sessions sorted by their end. */
export function bestFive(runs) { let sum = 0, from = 0, most = 0; for (let i = 0; i < runs.length; i++) { sum += runs[i].usd; while (runs[i].end - runs[from].end >= 5 * HOUR) sum -= runs[from++].usd; most = Math.max(most, sum); } return most; }
/** What the same work would cost at API prices. He pays plans, so this only says how much came out of them. */
export function worth(s, now) {
  if (!s.hist || !s.hist.runs.some((r) => r.usd)) return '';
  const { from, to, now: live } = s.span, runs = s.hist.runs.filter((r) => r.end >= from && (r.end < to || live)).sort((a, b) => a.end - b.end), sum = (l) => l.reduce((n, r) => n + r.usd, 0), total = sum(runs);
  const title = 'What the work would cost', says = 'An estimate at API prices. You pay for your plans, not this. Only what the swarm did in this project counts, not your chats. Work by Gemini or ChatGPT has no price here.';
  if (!total) return sheet(title, `${says} Nothing was done in these days.`, '');
  const names = [...new Set(runs.map((r) => r.login).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), p = periods(s, now);
  const rows = names.map((name) => { const l = runs.filter((r) => r.login === name), all = sum(l); return [loginWord(name), l.length, all ? usd(all) : '–', all ? usd(bestFive(l)) : '']; });
  const bars = p.list.map((x) => { const n = sum(runs.filter((r) => r.end >= x.from && r.end < x.to)); return { name: x.name, n, say: usd(n), tip: `${x.name}: ${usd(n)}` }; });
  const kinds = [...new Set(runs.map((r) => r.model).filter(Boolean))].map((m) => ({ name: modelWord(m), n: sum(runs.filter((r) => r.model === m)) })).filter((x) => x.n).sort((a, b) => b.n - a.n).map((x) => ({ ...x, say: usd(x.n), cls: 'c2' }));
  return sheet(title, says, `<p class="verdict">${usd(total)} in all${s.finishedTasks.length ? `, about ${usd(total / s.finishedTasks.length)} for each finished piece` : ''}</p><table class="ledger"><thead><tr><th>Account</th><th>Sessions</th><th>Worth</th><th>Most in 5 hours</th></tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table><h3>Per ${p.long ? 'day' : 'hour'}</h3>${columns(bars, 'c2')}${kinds.length > 1 ? `<h3>Per model</h3>${rowsOf(kinds)}` : ''}`);
}
/** Every account of his, always and in the same order, whoever works on it at the moment. */
export function limits(s, now) {
  const seats = s.crew?.seats || {}, l = list(s.crew?.logins).slice().sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true }));
  const places = (x) => (seats[x.name]?.opus || 0) + (seats[x.name]?.sonnet || 0) + (seats[x.name]?.haiku || 0);
  const says = (x) => [x.full > now && `full again ${x.full - now > 864e5 ? `on ${day(x.full)}` : ''} at ${clock(x.full)}`.replace('  ', ' '), Object.keys(seats).length && !places(x) && 'no workers on it now'].filter(Boolean).join(', ');
  const bars = (x) => [['5 hours', x.session], ['The week', x.week]].filter(([, n]) => Number.isFinite(n)).map(([name, n]) => ({ name, n, say: `${n}%`, cls: n >= 85 ? 'back' : 'c2' }));
  return sheet('What the accounts have left', 'How much of each limit is used up right now.', l.length ? l.map((x) => `<h3>${esc(loginWord(x.name))}${says(x) ? `<small>${esc(says(x))}</small>` : ''}</h3>${bars(x).length ? rowsOf(bars(x), 100) : `<p>${esc(x.note === 'not signed in' || /expired|sign in/.test(x.note || '') ? 'Signed out. Sign in again to see its numbers.' : 'No numbers yet.')}</p>`}`).join('') : none('The laptop has not sent the limits yet.'));
}
/** The days he looks at: a few ready ones, or his own first and last day. */
function chooser(pick, span, began, now) {
  const own = String(pick).includes('..'), low = dayOf(began), high = dayOf(now), when = span.first === span.last ? day(span.from) : `${day(span.from)} to ${span.now ? 'now' : day(span.to - 1)}`;
  const one = (k, name, v) => `<label>${name} <input type="date" data-day="${k}" value="${v}" min="${low}" max="${high}"></label>`;
  return `<div class="span"><div class="chips" role="group" aria-label="Which days">${SPANS.map(([k, name]) => `<button type="button" data-span="${k}" aria-pressed="${pick === k}">${name}</button>`).join('')}</div><div class="own-days${own ? ' on' : ''}" role="group" aria-label="Your own days">${one('from', 'From', span.first)}${one('to', 'to', span.last)}</div><p>${pick === 'all' ? `Everything since the swarm started on ${esc(day(began))} at ${esc(clock(began))}.` : `${esc(when)}.`}</p></div>`;
}
const VERDICT = { good: 'The goal is reached. The changes stay.', some: 'Better, but not there yet.', bad: 'Not enough. It gets changed or taken out.' };
/** Whether the newest changes to the way of working help. It always counts from the day of the change, whatever days are chosen. */
function change(m) {
  if (!m) return '';
  const row = (name, x, cls, none) => ({ name, n: num(x.pct), say: x.n ? `${x.pct}% (${x.first} of ${x.n})` : none, cls });
  const trial = m.trials.map((t) => `<li><b>Trial of ${esc(/neon/i.test(t.name) ? 'the Neons' : modelWord(t.name))}</b> ${num(t.started)} of ${num(t.tasks)} small jobs started, ${num(t.right)} right the first time, ${num(t.wrong)} sent back. ${t.verdict === true ? 'It stays.' : t.verdict === false ? 'It gets nothing new.' : `It needs ${num(t.need)} right ones to stay.`}</li>`).join('');
  return sheet(`Since the changes of ${esc(day(m.at))}`, `${esc(m.name)}. Only pieces that were started after ${esc(clock(m.at))} count, whatever days you choose.`,
    `<h3>Right the first time</h3>${rowsOf([row(`Before, from ${day(m.before)}`, m.was, 'c0', 'none'), row('Since the changes', m.now, 'c3', 'none finished yet'), { name: 'The goal', n: m.goal, say: `${m.goal}%`, cls: 'c2' }], 100)}<p class="verdict${m.verdict ? ` ${m.verdict}` : ''}">${m.full ? VERDICT[m.verdict] : `${m.now.n} of ${m.of} pieces so far. Then it is decided, and under ${m.least}% it gets changed or taken out.`}</p>`
    + `<ul class="plain"><li><b>Clean-ups</b> ${m.small.n ? `${m.small.first} of ${m.small.n} right the first time. They are counted apart.` : 'None finished yet. They are counted apart.'}</li><li><b>Stopped at a limit</b> ${m.stops.since === 1 ? 'Once' : `${m.stops.since} times`} since then. Before it was about ${m.stops.perDay} times a day.</li><li><b>The little extra for the last repair</b> ${m.more ? `Used ${m.more === 1 ? 'once' : `${m.more} times`}.` : 'Not needed so far.'}</li>${trial}</ul>`);
}
/** The whole page. `width` is the room inside one sheet, `pick` the days he chose. */
export function statsHtml(all, now, width, pick = 'all') {
  const h = unpack(all.stats?.history), span = h && spanOf(pick, h.from, now), s = h ? { ...inSpan(all, h, span), now } : all;
  const cost = worth(s, now), since = h ? change(measured(h, all.page?.measure, now)) : '', spread = (a, b) => `<div class="spread">${a}${b}</div>`;
  return `${h ? chooser(pick, span, h.from, now) : ''}<dl class="counts">${tiles(s, now).map(([n, v, t]) => `<div><dt>${esc(n)}</dt><dd>${esc(v).replace(/ (hours|min)$/, ' <small>$1</small>')}</dd><p>${esc(t)}</p></div>`).join('')}</dl>`
    + spread(sheet('Is it getting done?', 'Pieces in the game against everything planned. When the lines meet, the plan is finished.', burnUp(s, now, width) ), pace(s, now))
    + agentsHtml(s, now) + who(s, now) + spread(stages(s), reasons(s)) + spread(best(s), better(s)) + spread(byArea(s), long(s)) + (cost ? spread(cost, trainRuns(s)) : trainRuns(s))
    + (h ? '<h2 class="s-always">Always the same, whatever days you choose</h2>' : '') + (since ? spread(limits(s, now), since) : limits(s, now));
}
