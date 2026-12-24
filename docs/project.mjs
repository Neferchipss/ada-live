// One project's own page: a map of its areas with the workers in them, the team by account, and what is new.
// The swarm sends the areas, the map and the colours (`page` in the project's ada-swarm.json); nothing about a project is written here.
// Every value that comes from a snapshot goes through esc(), and names used in styles are checked.
import { esc, icon, mins } from './draw.mjs?v=sm-6';
import { plural, loginWord } from './model.mjs?v=sm-6';

const list = (x) => (Array.isArray(x) ? x : []);
const WORD = /^[a-z][a-z0-9-]{0,30}$/, COLOUR = /^#[0-9a-f]{6}$/i, FONT = /^[A-Za-z][A-Za-z0-9 ]{0,40}$/;

/** The project's colours and fonts, only the ones that are safe to put in a style. */
export function lookOf(page) {
  const look = page?.look || {}, vars = {}, fonts = [];
  for (const k of ['ground', 'ink', 'dim', 'night', 'lamp', 'paper']) if (COLOUR.test(look[k] || '')) vars[`--${k}`] = look[k];
  for (const k of ['display', 'text']) if (FONT.test(look[k] || '')) { vars[`--${k}-font`] = `'${look[k]}'`; fonts.push(look[k]); }
  return { vars, fonts };
}
export const fontAddress = (fonts) => `https://fonts.googleapis.com/css2?${fonts.map((f) => `family=${f.replaceAll(' ', '+')}:wght@400;500;600;700`).join('&')}&display=swap`;

/** Rows of area names -> what grid-template-areas wants. '' when a name isn't one. */
export function rows(map) {
  const r = list(map).map((x) => String(x).trim().split(/\s+/));
  return r.length && r.every((x) => x.length === r[0].length && x.every((w) => w === '.' || WORD.test(w))) ? r.map((x) => `"${x.join(' ')}"`).join(' ') : '';
}

/** What a worker does at this moment, in words. */
export function saying(w) {
  const d = String(w.doing || '').replace(/\s+/g, ' ').trim(), file = (s) => s.split(/[\\/]/).pop().split(' ')[0].replace(/["',]/g, '');
  const m = (re) => re.exec(d)?.[1] || '';
  if (/^running ada-swarm (play|look)/.test(d)) { const scene = file(m(/^running ada-swarm (?:play|look) (\S+\.t?scn)/)).replace(/\.t?scn$/, '').replace(/^trial_/, '').replaceAll('_', ' '); return scene ? `Playing it: ${scene}` : 'Playing it'; }
  if (/^running .*run_all|^running (npm|pnpm|yarn) (run )?test|pytest|node --test/.test(d)) return 'Running the tests';
  if (/^running godot/.test(d)) return 'Running it in Godot';
  if (/^running git/.test(d)) return 'Going over its changes';
  if (/^reading .*\.(png|jpe?g|webp)\b/i.test(d)) return 'Looking at a picture of it';
  if (/^(reading|writing) /.test(d)) return `${d.startsWith('r') ? 'Reading' : 'Writing'} ${file(d.slice(8))}`;
  if (/^using (grep|glob)/i.test(d) || /^running (cat|ls|grep|sed|find|head|tail)\b/.test(d)) return 'Searching the files';
  if (!d) return { testing: 'Running the tests', reviewing: 'Checking the work' }[w.phase] || 'Thinking';
  return d[0].toUpperCase() + (d.length > 70 ? `${d.slice(1, 69).trimEnd()}…` : d.slice(1));
}
export const PHASE = { building: 'Building', testing: 'Testing', reviewing: 'Being checked', fixing: 'Fixing' };
const dot = (w) => `<i class="lamp ${w.model === 'opus' ? 'big' : ''}" title="${w.model === 'opus' ? 'Opus' : 'Sonnet'}"></i>`;

/** The areas with their tasks and workers. A task without an area is left to the list at the end. */
export function areas(s) {
  return list(s.page?.areas).filter((a) => WORD.test(a?.id || '')).map((a) => {
    const tasks = s.tasks.filter((t) => t.area === a.id), done = tasks.filter((t) => t.status === 'done').length;
    return { ...a, tasks, done, workers: s.workersNow.filter((w) => w.area === a.id), share: tasks.length ? done / tasks.length : 0 };
  });
}
export function roomHtml(a) {
  const n = a.tasks.length;
  return `<span class="r-top"><b>${esc(a.name)}</b><i class="bulb"></i></span><span class="r-about">${esc(a.about || '')}</span>`
    + `<span class="r-who">${a.workers.map((w) => `<span class="r-w">${dot(w)}<span>${esc(saying(w))}</span></span>`).join('')}</span>`
    + `<span class="r-n">${!n ? 'Nothing planned' : a.done === n ? `All ${n} in` : `${a.done} of ${n} in`}</span>`;
}

export function sentence(s) {
  const n = s.workersNow.length, first = { finished: 'Everything is in.', stopped: 'The team is not running. Its progress is saved.', paused: 'The team is paused. Its work is saved.', held: 'The team is on hold. Nothing new starts until this is solved.' }[s.state];
  return first || (n ? `${plural(n, 'worker is', 'workers are')} on it right now.` : s.merging.length ? 'Finished work is going in.' : 'The next pieces are being handed out.');
}
export function tally(s, forYou) {
  const checked = s.workersNow.filter((w) => ['reviewing', 'testing'].includes(w.phase)).length + s.merging.length;
  const cell = (name, n, cls = '') => `<div class="${cls}"><dt>${name}</dt><dd>${n}</dd></div>`;
  return cell('Being built', s.workersNow.length - s.workersNow.filter((w) => ['reviewing', 'testing'].includes(w.phase)).length) + cell('Being checked', checked) + cell('Waiting their turn', s.rest.length) + cell('Need you', forYou, forYou ? 'you' : '');
}

/** Every account with its places: who sits there, or free. */
export function team(s) {
  const seats = s.crew?.seats || {}, info = new Map(list(s.crew?.logins).map((l) => [l.name, l])), names = [...new Set([...Object.keys(seats), ...s.workersNow.map((w) => w.login).filter(Boolean)])];
  return names.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((name) => {
    const mine = s.workersNow.filter((w) => w.login === name), want = seats[name] || { opus: 0, sonnet: 0 }, l = info.get(name);
    const row = (kind, n) => { const on = mine.filter((w) => (w.model === 'opus') === (kind === 'opus')); return [...on.map((w) => ({ kind, w })), ...Array(Math.max(0, n - on.length)).fill(0).map(() => ({ kind, w: null }))]; };
    return { name, title: loginWord(name), places: [...row('opus', want.opus), ...row('sonnet', want.sonnet)], note: [Number.isFinite(l?.week) ? `${l.week}% of its week used` : '', l?.note ? String(l.note) : ''].filter(Boolean).join(', ') };
  });
}
/** pic: the picture's address, or '' while there is none. */
export function placeHtml(p, now, pic = '') {
  const kind = p.kind === 'opus' ? 'Opus' : 'Sonnet';
  if (!p.w) return `<div class="seat free"><span class="shot"></span><span class="s-t">Free place</span><span class="s-m">${kind}</span></div>`;
  const w = p.w;
  return `<button type="button" class="seat" data-piece="${Number(w.id)}"><span class="shot">${pic ? `<img src="${esc(pic)}" alt="">` : icon('build')}</span><span class="s-t">${esc(w.title)}</span><span class="s-d">${dot(w)}${esc(saying(w))}</span><span class="s-m">${esc([kind, PHASE[w.phase] || 'Building', w.since ? mins(now - w.since) : ''].filter(Boolean).join(', '))}</span></button>`;
}
export function coachHtml(s, now) {
  const c = s.crew ? s.coach : null;
  if (!c) return '';
  return `<b>The Coach</b><span>${esc(c.said ? c.said : c.looked ? 'It looked and is thinking.' : 'Asleep. It wakes up after 10 finished pieces, or when work is sent back or workers sit idle.')}</span>${c.looked ? `<small>Last look ${mins(now - c.looked) === 'now' ? 'just now' : `${mins(now - c.looked)} ago`}</small>` : ''}`;
}

export function newsHtml(t, now, pic = '') {
  const when = t.finished ? mins(now - t.finished) : '';
  return `<button type="button" class="entry" data-piece="${Number(t.id)}"><span class="shot">${pic ? `<img src="${esc(pic)}" alt="">` : ''}</span><span><b>${esc(t.title)}</b>${t.said ? `<span>${esc(t.said)}</span>` : ''}</span><time>${esc(when === 'now' ? 'just now' : when ? `${when} ago` : '')}</time></button>`;
}
const STATE = { done: 'In', working: 'Being built', queued: 'Going in', merging: 'Going in', ready: 'Waiting', proposed: 'Waiting for the plan', asking: 'Has a question', replan: 'Being planned again', owner: 'Needs a look', stuck: 'Stuck' };
export const stateWord = (t, s) => (t.status === 'working' && !s.running ? 'Saved' : t.status === 'working' ? PHASE[t.phase] || 'Being built' : STATE[t.status] || 'Waiting');
export const pieceRow = (t, s) => `<li class="${t.status === 'done' ? 'in' : t.status === 'working' ? 'on' : ['owner', 'stuck'].includes(t.status) ? 'you' : ''}"><button type="button" data-piece="${Number(t.id)}">${esc(t.title)}</button><span>${esc(stateWord(t, s))}</span></li>`;
export const areaList = (a, s) => `<h3>${esc(a.name)}</h3><p>${a.tasks.length ? `${a.done} of ${a.tasks.length} in` : 'Nothing planned'}</p><ul>${a.tasks.map((t) => pieceRow(t, s)).join('')}</ul>`;
