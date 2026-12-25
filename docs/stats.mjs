// The stats page of one project, drawn as the pages of an account book. All numbers come from the swarm's own records:
// the tasks with their times, and `stats` with the counts. Colours were checked on the paper colour for colour-blind eyes.
import { esc, mins } from './draw.mjs?v=sm-12';
import { plural, loginWord, modelWord } from './model.mjs?v=sm-12';
import { areas, clock } from './project.mjs?v=sm-12';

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
function columns(rows, cls = 'c1') {
  const max = Math.max(1, ...rows.map((r) => r.n)), top = rows.findIndex((r) => r.n === max), step = Math.ceil(rows.length / 8);
  return `<div class="cols">${rows.map((r, i) => `<div data-tip="${esc(r.tip || `${r.name}: ${r.n}`)}"><b>${i === top || i === rows.length - 1 ? esc(r.say ?? r.n) : ''}</b><i class="${cls}" style="height:${((r.n / max) * 100).toFixed(1)}%"></i><span>${i % step === 0 ? esc(r.name) : ''}</span></div>`).join('')}</div>`;
}

export function tiles(s, now) {
  const done = s.finishedTasks, first = done.filter((t) => !t.sent).length, sent = s.tasks.reduce((n, t) => n + num(t.sent), 0), fresh = done.filter((t) => now - t.finished < 3 * HOUR).length;
  const typical = median(done.map((t) => (t.started && t.finished ? (t.finished - t.started) / 6e4 : NaN))), seats = Object.values(s.crew?.seats || {}).reduce((n, x) => n + num(x.opus) + num(x.sonnet), 0) || s.workers || 0;
  const ready = s.tasks.filter((t) => t.status === 'ready' && !list(t.waits).length && !list(t.needs).length && !t.held).length, tr = list(s.stats?.trains);
  return [
    ['In the game', s.counts.done, `of ${s.counts.total} pieces`], ['In the last 3 hours', fresh, 'pieces went in'], ['A typical piece', dur(typical), 'from the start until it is in'], ['Right the first time', `${pct(first, done.length)}%`, `${first} of ${done.length} pieces`],
    ['Came back', sent, 'times, and then got fixed'], ['Working now', `${s.workersNow.length} of ${seats}`, 'places are taken'], ['Ready to start', ready, ready ? 'waiting for a free place' : 'the rest waits for other pieces'], ['Trains that arrived', tr.length ? `${pct(tr.filter((t) => t.ok).length, tr.length)}%` : 'none yet', tr.length ? `${tr.filter((t) => t.ok).length} of ${tr.length < 60 ? tr.length : 'the last 60'}` : ''],
  ];
}
/** The hours (or days, when it runs for longer) from the first work until now. */
export function periods(s, now) {
  const from = Math.min(now, ...s.tasks.map((t) => t.started || t.finished || now)), long = now - from > 36 * HOUR, start = new Date(from), out = [];
  long ? start.setHours(0, 0, 0, 0) : start.setMinutes(0, 0, 0);
  for (let t = +start; t <= now && out.length < 60; t += long ? 24 * HOUR : HOUR) out.push({ from: t, to: t + (long ? 24 * HOUR : HOUR), name: long ? new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : clock(t).replace(':00', '') });
  return { long, list: out };
}
function pace(s, now) {
  const p = periods(s, now), rows = p.list.map((x) => { const n = s.finishedTasks.filter((t) => t.finished >= x.from && t.finished < x.to).length; return { name: x.name, n, tip: `${x.name}: ${plural(n, 'piece')}` }; });
  return sheet(`Pieces per ${p.long ? 'day' : 'hour'}`, 'How many went into the game.', columns(rows) + table([p.long ? 'Day' : 'Hour', 'Pieces'], rows.map((r) => [r.name, r.n])));
}
/** Finished pieces against all planned ones. W is how wide the drawing may be. */
export function burnUp(s, now, W) {
  const H = 210, L = 34, R = 74, T = 14, B = 24, from = Math.min(now - HOUR, ...s.tasks.map((t) => t.created || now)), all = s.tasks.map((t) => t.created || from).sort((a, b) => a - b), done = s.finishedTasks.map((t) => t.finished).filter(Boolean).sort((a, b) => a - b), max = Math.max(1, all.length);
  const x = (t) => L + ((t - from) / (now - from)) * (W - L - R), y = (n) => T + (1 - n / max) * (H - T - B), line = (ts) => `M${x(from).toFixed(1)} ${y(ts.filter((t) => t <= from).length).toFixed(1)}${ts.map((t, i) => (t > from ? `H${x(t).toFixed(1)}V${y(i + 1).toFixed(1)}` : '')).join('')}H${x(now).toFixed(1)}`;
  const marks = [0, Math.round(max / 2), max], hours = [from, from + (now - from) / 2];
  const near = y(all.length) + 16 > y(done.length) ? 16 : 0;
  return `<svg class="line" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${done.length} of ${all.length} pieces are finished">${marks.map((n) => `<path class="grid" d="M${L} ${y(n).toFixed(1)}H${W - R}"/><text x="${L - 6}" y="${(y(n) + 4).toFixed(1)}" text-anchor="end">${n}</text>`).join('')}<path class="planned" d="${line(all)}"/><path class="done" d="${line(done)}"/><circle class="dot" cx="${x(now).toFixed(1)}" cy="${y(done.length).toFixed(1)}" r="4.5"/><text class="big" x="${(x(now) + 9).toFixed(1)}" y="${(y(all.length) + 4).toFixed(1)}">${all.length} planned</text><text class="big" x="${(x(now) + 9).toFixed(1)}" y="${(y(done.length) + 4 + near).toFixed(1)}">${done.length} in</text>${hours.map((t, i) => `<text x="${x(t).toFixed(1)}" y="${H - 5}" text-anchor="${i ? 'middle' : 'start'}">${esc(clock(t))}</text>`).join('')}<text x="${x(now).toFixed(1)}" y="${H - 5}" text-anchor="end">now</text></svg>`;
}
export function stages(s) {
  const g = s.stats?.stages;
  if (!g?.of) return sheet('Where the time goes', 'Shown after the first finished piece.', '');
  const parts = [['Waiting to be started', g.wait, 'c0'], ['Being built', g.build, 'c1'], ['Being checked', g.check, 'c2'], ['Tests, fixes and waiting for a turn', g.between, 'c0'], ['Going into the game', g.going, 'c3']].map(([name, n, cls]) => ({ name, n: num(n), cls }));
  const most = [...parts].sort((a, b) => b.n - a.n)[0];
  return sheet('Where the time goes', `The typical minutes of a piece at each step, over the last ${plural(g.of, 'finished piece')}. The longest is “${esc(most.name.toLowerCase())}”.`, rowsOf(parts.map((p) => ({ ...p, say: `${p.n} min` }))));
}
/** Every session of the last hours, packed into as few lines per account as needed. */
export function lanes(sessions, from) {
  const by = {};
  for (const x of [...sessions].sort((a, b) => a[4] - b[4])) { const e = x[5] * 1e3; if (e < from) continue; const ls = (by[x[0]] ||= []), free = ls.find((l) => l.at(-1)[5] <= x[4]); free ? free.push(x) : ls.push([x]); }
  return by;
}
const MODEL = { o: ['c1', 'Opus'], s: ['c2', 'Sonnet'] };
function who(s, now) {
  const other = list(s.crew?.logins).find((l) => l.label)?.label || 'Another model';
  const all = list(s.stats?.sessions).filter((x) => Array.isArray(x) && x.length === 6 && x.slice(3).every(Number.isFinite)), live = s.workersNow.filter((w) => w.since && w.login).map((w) => [w.login, { Opus: 'o', Sonnet: 's' }[modelWord(w.model)] || 'n', w.phase === 'reviewing' ? 'r' : 'b', w.id, Math.round(w.since / 1e3), Math.round(now / 1e3)]);
  const every = [...all, ...live];
  if (!every.length) return sheet('Who worked on what, and when', 'Shown after the first session.', '', 'wide');
  const from = Math.max(now - 9 * HOUR, Math.min(...every.map((x) => x[4] * 1e3))), at = (t) => Math.max(0, Math.min(100, ((t - from) / (now - from)) * 100)), title = (id) => s.tasks.find((t) => t.id === id)?.title || 'A piece', by = lanes(every, from);
  const row = (name) => `<div class="who"><h3>${esc(loginWord(name))}</h3><div>${by[name].map((l) => `<div class="lane">${l.map((x) => { const a = at(x[4] * 1e3), b = at(x[5] * 1e3); return `<i class="${MODEL[x[1]]?.[0] || 'c3'}${x[2] === 'b' ? '' : ' thin'}" style="left:${a.toFixed(2)}%;width:${Math.max(0.25, b - a).toFixed(2)}%" data-tip="${esc(`${title(x[3])}: ${x[2] === 'b' ? 'built' : 'checked'} by ${MODEL[x[1]]?.[1] || other}, ${clock(x[4] * 1e3)}, ${mins((x[5] - x[4]) * 1e3) === 'now' ? 'under a minute' : mins((x[5] - x[4]) * 1e3)}`)}"></i>`; }).join('')}</div>`).join('')}</div></div>`;
  const names = Object.keys(by).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return sheet('Who worked on what, and when', 'Each bar is one session. Thick bars build, thin ones check. Point at a bar, or tap it, to see the piece.', `<ul class="key"><li><i class="c1"></i>Opus</li><li><i class="c2"></i>Sonnet</li>${every.some((x) => x[1] === 'n') ? `<li><i class="c3"></i>${esc(other)}</li>` : ''}</ul>${names.map(row).join('')}<div class="hours"><span>${esc(clock(from))}</span><span>${esc(clock(from + (now - from) / 2))}</span><span>now</span></div>`, 'wide');
}
const REASON = { tests: 'A test failed', together: 'Didn’t fit with newer pieces', files: 'Touched another worker’s files', review: 'The check found mistakes', owner: 'Changes were asked for', other: 'Something else' };
function reasons(s) {
  const rows = Object.entries(s.stats?.sent || {}).map(([k, n]) => ({ name: REASON[k] || REASON.other, n: num(n) })).sort((a, b) => b.n - a.n);
  return sheet('Why work comes back', rows.length ? 'Nothing goes in before it is right. The longest bar is the first thing to improve.' : 'Nothing came back so far.', rows.length ? rowsOf(rows) : '');
}
/** Pieces in the order they were finished, ten at a time: does the team get better? */
export function growth(s) {
  const l = [...s.finishedTasks].reverse(), g = [];
  for (let i = 0; i < l.length; i += 10) { const x = l.slice(i, i + 10); if (x.length >= 5) g.push({ name: `${i + x.length}`, all: `${i + 1} to ${i + x.length}`, first: pct(x.filter((t) => !t.sent).length, x.length), time: median(x.map((t) => (t.started ? (t.finished - t.started) / 6e4 : NaN))) }); }
  return g;
}
function better(s) {
  const g = growth(s);
  if (g.length < 2) return sheet('Is the team getting better?', 'Shown after 15 finished pieces.', '');
  return sheet('Is the team getting better?', 'Ten pieces per bar, in the order they were finished. The number under a bar is the last piece in it. Later pieces build on more, so they are often harder.', `<h3>Right the first time</h3>${columns(g.map((x) => ({ name: x.name, n: x.first, say: `${x.first}%`, tip: `Pieces ${x.all}: ${x.first}% right the first time` })), 'c3')}<h3>Minutes per piece</h3>${columns(g.map((x) => ({ name: x.name, n: Math.round(num(x.time)), tip: `Pieces ${x.all}: typically ${dur(x.time)}` })), 'c1')}`);
}
const AGENT = { builder: 'Builders', designer: 'Designers', 'game-feel': 'Game feel', detective: 'Detectives', researcher: 'Researchers' };
function best(s) {
  const part = (title, o, name) => { const rows = Object.entries(o || {}).sort((a, b) => b[1].done - a[1].done); return rows.length ? `<table class="ledger"><thead><tr><th>${title}</th><th>Pieces</th><th>First time</th><th>Building</th></tr></thead><tbody>${rows.map(([k, x]) => `<tr><td>${esc(name(k))}</td><td>${num(x.done)}</td><td>${pct(num(x.first), num(x.done))}%</td><td>${x.minutes == null ? '' : `${num(x.minutes)} min`}</td></tr>`).join('')}</tbody></table>` : ''; };
  const st = s.stats || {}, body = part('Model', st.models, (k) => k[0].toUpperCase() + k.slice(1)) + part('Kind of worker', st.agents, (k) => AGENT[k] || k[0].toUpperCase() + k.slice(1)) + part('Account', st.accounts, loginWord);
  return sheet('Who is good at what', 'How many pieces they finished, how many were right the first time, and the typical minutes of building. Opus gets the hard ones, so compare with care.', body || none('Shown after the first finished piece.'));
}
const byArea = (s) => sheet('Every part of it', 'Finished pieces out of all planned ones.', rowsOf(areas(s).filter((a) => a.tasks.length).map((a) => ({ name: a.name, n: pct(a.done, a.tasks.length), say: `${a.done} of ${a.tasks.length}`, cls: a.share === 1 ? 'c3' : 'c1', tip: `${a.name}: ${a.done} of ${a.tasks.length} pieces` })), 100));
function long(s) {
  const t = s.finishedTasks.filter((x) => x.started && x.finished).map((x) => (x.finished - x.started) / 6e4), steps = [15, 30, 60, 120, 240, Infinity], name = ['under 15 min', '15 to 30', '30 to 60', '1 to 2 hours', '2 to 4 hours', 'longer'];
  const rows = steps.map((to, i) => ({ name: name[i], n: t.filter((m) => m < to && m >= (steps[i - 1] || 0)).length }));
  return sheet('How long pieces take', 'From the first work until it is in the game, with every fix in between.', t.length ? rowsOf(rows) : none('Shown after the first finished piece.'));
}
function trainRuns(s) {
  const l = list(s.stats?.trains).slice(-24);
  if (!l.length) return sheet('The merge train', 'Shown after the first train.', '');
  const max = Math.max(1, ...l.map((t) => list(t.ids).length));
  return sheet('The merge train', 'Each bar is one train, and its height is how many pieces rode on it. Trains that turned back were split and tried again.', `<ul class="key"><li><i class="c3"></i>Arrived</li><li><i class="back"></i>Turned back</li></ul><div class="cols short">${l.map((t, i) => `<div data-tip="${esc(`${clock(t.end)}: ${plural(list(t.ids).length, 'piece')}, ${t.ok ? 'arrived' : 'turned back'}${t.start ? `, tested in ${Math.max(1, Math.round((t.end - t.start) / 6e4))} min` : ''}`)}"><i class="${t.ok ? 'c3' : 'back'}" style="height:${((list(t.ids).length / max) * 100).toFixed(1)}%"></i><span>${i === 0 || i === l.length - 1 ? esc(clock(t.end)) : ''}</span></div>`).join('')}</div>`);
}
function limits(s, now) {
  const l = list(s.crew?.logins).filter((x) => Number.isFinite(x.session) || Number.isFinite(x.week)), seats = s.crew?.seats || {}, mine = l.filter((x) => !Object.keys(seats).length || seats[x.name]);
  return sheet('What the accounts have left', 'How much of each limit is used up.', mine.length ? mine.map((x) => `<h3>${esc(loginWord(x.name))}${x.full > now ? `<small>full again at ${esc(clock(x.full))}</small>` : ''}</h3>${rowsOf([['5 hours', x.session], ['The week', x.week]].filter(([, n]) => Number.isFinite(n)).map(([name, n]) => ({ name, n, say: `${n}%`, cls: n >= 85 ? 'back' : 'c2' })), 100)}`).join('') : none('The laptop has not sent the limits yet.'));
}
/** The whole page. `width` is the room inside one sheet. */
export function statsHtml(s, now, width) {
  const spread = (a, b) => `<div class="spread">${a}${b}</div>`;
  return `<dl class="counts">${tiles(s, now).map(([n, v, t]) => `<div><dt>${esc(n)}</dt><dd>${esc(v)}</dd><p>${esc(t)}</p></div>`).join('')}</dl>`
    + spread(sheet('Is it getting done?', 'Pieces in the game against everything planned. When the lines meet, the plan is finished.', burnUp(s, now, width) ), pace(s, now))
    + who(s, now) + spread(stages(s), reasons(s)) + spread(best(s), better(s)) + spread(byArea(s), long(s)) + spread(trainRuns(s), limits(s, now));
}
