// One project's own page: a map of its areas with the workers in them, the team by account, and what is new.
// The swarm sends the areas, the map and the colours (`page` in the project's ada-swarm.json); nothing about a project is written here.
// Every value that comes from a snapshot goes through esc(), and names used in styles are checked.
import { esc, icon, mins } from './draw.mjs?v=sm-66';
import { plural, loginWord, modelWord } from './model.mjs?v=sm-66';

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

/** What a worker does at this moment, in words. Never the command itself: `page.words` says what a project's own commands mean. */
const SAY = [
  [/run_all|\b(npm|pnpm|yarn) (run )?test|pytest|node --test/, 'Running the tests'], [/^running (sleep|until|while|timeout|wait)\b/, 'Waiting for a test to finish'],
  [/^running .*\bgit\b/, 'Going over its changes'], [/^running .*blender/i, 'Making a picture of it'], [/^running .*\b(ffmpeg|magick)\b/, 'Putting pictures together'], [/^running .*godot/, 'Trying it in Godot'],
  [/^using (grep|glob)|^running (cat|ls|grep|rg|sed|awk|find|head|tail|wc|diff|cd|echo)\b/i, 'Looking through the project'], [/^running /, 'Using its own tools'],
  [/^reading .*\.(png|jpe?g|webp)\b/i, 'Looking at a picture of it'], [/^reading .*\.(md|txt)\b/i, 'Reading the notes'], [/^reading /, 'Reading the code'],
  [/^(writing|editing) .*\.(md|txt)\b/i, 'Writing the notes'], [/^(writing|editing) /, 'Writing the code'], [/^reporting/, 'Handing it in'],
];
export function saying(w) {
  const d = String(w.doing || '').replace(/\s+/g, ' ').trim();
  const own = list(w.words).find((x) => Array.isArray(x) && typeof x[0] === 'string' && x[0] && d.includes(x[0]));
  if (own) return String(own[1]);
  if (/ada-swarm (play|look)\b/.test(d)) { const scene = (/ada-swarm (?:play|look) (\S+\.t?scn)/.exec(d)?.[1] || '').split(/[\\/]/).pop().replace(/\.t?scn$/, '').replace(/^trial_/, '').replaceAll('_', ' '); return scene ? `Playing it: ${scene}` : 'Playing it'; }
  if (!d) return { testing: 'Running the tests', reviewing: 'Checking the work' }[w.phase] || 'Thinking';
  return SAY.find(([re]) => re.test(d))?.[1] || (/[\\/{}$=]/.test(d) || d.length > 70 ? 'Working on it' : d[0].toUpperCase() + d.slice(1));
}
export const PHASE = { building: 'Building', testing: 'Testing', reviewing: 'Being checked', fixing: 'Fixing' };
const dot = (w) => { if (w.inLine) return '<i class="lamp test" title="Handed in"></i>'; const m = modelWord(w.model); return `<i class="lamp ${m === 'Opus' ? 'big' : m === 'Sonnet' ? '' : 'other'}" title="${esc(m)}"></i>`; };
/** What the dots on the plan mean, for the models that sit there. */
export function dotWords(s) { const typing = s.workersNow.filter((w) => !w.inLine), other = [...new Set(typing.map((w) => modelWord(w.model)))].filter((m) => !['Opus', 'Sonnet'].includes(m)); return `Each dot is a worker: the big orange ones are Opus, the small white ones Sonnet${other.length ? `, the green ones ${other.join(' and ')}` : ''}.${typing.length < s.workersNow.length ? ' A ring is a piece that is handed in and waits for its test or its check.' : ''}`; }

/** The parts of what is looked at for now, in the same shape as the areas. Empty without a focus. */
export const parts = (s) => areas({ ...s, page: { ...s.page, areas: list(s.focus?.parts) }, tasks: s.tasks.map((t) => ({ ...t, area: t.part })), workersNow: s.workersNow.map((w) => ({ ...w, area: w.part })) });
/** The areas with their tasks and workers. A task without an area is left to the list at the end. */
export function areas(s) {
  return list(s.page?.areas).filter((a) => WORD.test(a?.id || '')).map((a) => {
    const tasks = s.tasks.filter((t) => t.area === a.id), done = tasks.filter((t) => t.status === 'done').length;
    return { ...a, tasks, done, workers: s.workersNow.filter((w) => w.area === a.id).map((w) => ({ ...w, words: s.page?.words })), share: tasks.length ? done / tasks.length : 0 };
  });
}
export function roomHtml(a) {
  const n = a.tasks.length;
  return `<span class="r-top"><b>${esc(a.name)}</b><i class="bulb"></i></span><span class="r-about">${esc(a.about || '')}</span>`
    + `<span class="r-who">${a.workers.map((w) => `<span class="r-w">${dot(w)}<span>${esc(saying(w))}</span></span>`).join('')}</span>`
    + `<span class="r-n">${!n ? 'Nothing planned' : a.done === n ? `All ${n} in` : `${a.done} of ${n} in`}</span>`;
}

export function sentence(s) {
  const tested = s.workersNow.filter((w) => w.inLine).length, n = s.workersNow.length - tested, first = { finished: 'Everything is in.', stopped: 'The team is not running. Its progress is saved.', paused: 'The team is paused. Its work is saved.', held: 'The team is on hold. Nothing new starts until this is solved.' }[s.state];
  return first || (n ? `${plural(n, 'worker is', 'workers are')} on it right now${tested ? `, and ${plural(tested, 'more piece is', 'more pieces are')} waiting` : ''}.` : tested ? `${plural(tested, 'piece is', 'pieces are')} being tested or waiting for a worker.` : s.merging.length ? 'Finished work is going in.' : 'The next pieces are being handed out.');
}
export function tally(s) {
  const checked = s.workersNow.filter((w) => ['reviewing', 'testing'].includes(w.phase)).length + s.merging.length;
  const cell = (name, n) => `<div><dt>${name}</dt><dd>${n}</dd></div>`;
  return cell('Being built', s.workersNow.length - s.workersNow.filter((w) => ['reviewing', 'testing'].includes(w.phase)).length) + cell('Being checked', checked) + cell('Waiting their turn', s.rest.length);
}

export const clock = (t) => new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
/** When an account is full again: the time, and the day when that isn't today. */
const back = (t, now) => (t - now < 864e5 ? clock(t) : `${new Date(t).toLocaleDateString('en-IN', { weekday: 'short' })} ${clock(t)}`);
/** Every account with its places: who sits there, how much of its limits is used, and in two or three words how it stands. */
export function team(s, now = Date.now()) {
  const seats = s.crew?.seats || {}, info = new Map(list(s.crew?.logins).map((l) => [l.name, l])), names = [...new Set([...Object.keys(seats), ...s.workersNow.map((w) => w.login).filter(Boolean)])];
  const line = s.workersNow.filter((w) => w.inLine).map((w) => ({ ...w, words: s.page?.words }));
  return names.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((name) => {
    const workers = s.workersNow.filter((w) => w.login === name).map((w) => ({ ...w, words: s.page?.words })), want = seats[name] || { opus: 0, sonnet: 0 }, l = info.get(name);
    const free = ['opus', 'sonnet'].reduce((n, k) => n + Math.max(0, (Number(want[k]) || 0) - workers.filter((w) => (w.model === 'opus') === (k === 'opus')).length), 0);
    const rests = !!l && !l.free && !workers.length, state = !s.running ? '' : rests ? (l.full > now ? `Back ${back(l.full, now)}` : 'Limit reached') : [workers.length && `${workers.length} working`, free && `${free} free`].filter(Boolean).join(', ');
    return { name, title: loginWord(name), workers, rests, off: !workers.length, state, use: [['5 hours', l?.session], ['Week', l?.week]].filter(([, n]) => Number.isFinite(n)) };
  }).concat(line.length ? [{ name: 'handed in', title: 'Waiting', workers: line, rests: false, off: false, state: 'Use no account', use: [] }] : []);
}
/** One line per account: its name, a bar for each limit, and how it stands. */
export const accountHtml = (c) => `<h3>${accountTag(c.title)}</h3><div class="use">${c.use.map(([name, n]) => `<div class="bar${n >= 90 ? ' high' : ''}" role="img" aria-label="${name}: ${n}% used"><span>${name}</span><i><b style="width:${Math.max(0, Math.min(100, n))}%"></b></i><span>${n}%</span></div>`).join('')}</div><p class="state">${esc(c.state)}</p>`;
/** An account nobody works on: its name, when it is back and what is left of its week, on one short line. */
export const offHtml = (c) => { const week = c.use.find(([name]) => name === 'Week')?.[1]; return `<h3>${accountTag(c.title)}</h3><b>${esc(c.state || 'Resting')}</b>${Number.isFinite(week) ? `<span>${week}% of its week used</span>` : ''}`; };
/** Each maker's models from the smallest to the largest. The bars on a tag are the place in this list, so they compare within one family only. The owner's own order, 3 January: Opus is the highest Claude, and GPT goes Astra, Sol, Terra. */
export const RANKS = { claude: ['Haiku', 'Sonnet', 'Opus'], gpt: ['Terra', 'Sol', 'Astra'], gemini: ['Helium', 'Carbon', 'Neon'] };
const FAMILY = { claude: 'Claude', gpt: 'GPT', gemini: 'Gemini' };
export function modelTag(model) {
  const word = model === 'haiku' ? 'Haiku' : modelWord(model), [family, l] = Object.entries(RANKS).find(([, names]) => names.some((n) => word.includes(n))) || ['', []], rank = l.findIndex((n) => word.includes(n)) + 1, name = word.replace(/^GPT /, '');
  return `<span class="tag ${family || 'plain'} r${rank}" title="${esc(family ? `${FAMILY[family]}, size ${rank} of ${l.length}` : word)}">${rank ? `<i class="rank-b" aria-hidden="true">${l.map((_, i) => `<b${i < rank ? ' class="on"' : ''}></b>`).join('')}</i>` : ''}${esc(name)}</span>`;
}
/** Claude 3 as a tag for the family and the number of the account. */
export function accountTag(title) {
  const [, name, n] = /^(Claude|ChatGPT|Gemini)(?: (\d+))?$/.exec(title) || [], family = name === 'ChatGPT' ? 'gpt' : String(name || '').toLowerCase();
  return name ? `<span class="tag fam ${family}">${FAMILY[family]}</span><span class="num">${n || 1}</span>` : esc(title);
}
/** A running clock: 0:07, 12:40, 1:05:09. The page moves it every second, so the markup itself stays the same. */
export const running = (ms) => { const s = Math.max(0, Math.floor(ms / 1e3)), two = (n) => String(n).padStart(2, '0'), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return `${h ? `${h}:${two(m)}` : m}:${two(s % 60)}`; };
/** pic: the picture's address, or '' while there is none. */
export function placeHtml(w, now, pic = '') {
  const step = w.inLine && w.phase !== 'testing' ? (w.phase === 'reviewing' ? 'Needs a check' : 'Needs a builder') : PHASE[w.phase] || 'Building';
  return `<button type="button" class="seat" data-piece="${Number(w.id)}"><span class="shot">${pic ? `<img src="${esc(pic)}" alt="">` : icon('build')}${w.since ? `<time class="run" data-since="${Number(w.since)}"></time>` : ''}</span><span class="s-t">${esc(w.title)}</span><span class="s-m">${w.inLine ? '' : modelTag(w.model)}<span class="tag step">${esc(step)}</span>${w.sent ? `<span class="tag back${w.sent > 2 ? ' much' : ''}" title="Sent back ${w.sent === 1 ? 'once' : `${Number(w.sent)} times`}">↩ ${Number(w.sent)}</span>` : ''}</span><span class="s-d">${dot(w)}${esc(saying(w))}</span></button>`;
}
export function coachHtml(s, now) {
  const c = s.crew ? s.coach : null;
  if (!c) return '';
  return `<b>The Coach</b><span>${esc(c.plain || (c.looked ? 'It looked and left everything as it is.' : 'Asleep. It wakes up after 10 finished pieces, or when work is sent back or workers sit idle.'))}</span>${c.looked ? `<small>Last look ${mins(now - c.looked) === 'now' ? 'just now' : `${mins(now - c.looked)} ago`}</small>` : ''}`;
}

/** What a piece added, for somebody who plays. A worker's own report counts only when it reads like a sentence and not like code. */
export const newsText = (t) => t.news || (/[`_{}]|\w\/\w|\.\w{2,5}\b|#\d/.test(t.said || '') ? '' : t.said || '');
export const dayName = (t, now) => { const d = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 864e5); return now - t < 36e5 ? 'In the last hour' : !d ? 'Earlier today' : d === 1 ? 'Yesterday' : new Date(t).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' }); };
/** Finished pieces under the day they went in. */
export function newsGroups(tasks, now) { const g = []; for (const t of tasks) { const name = t.finished ? dayName(t.finished, now) : 'Going in now'; if (g.at(-1)?.name === name) g.at(-1).tasks.push(t); else g.push({ name, tasks: [t] }); } return g; }
export function newsHtml(t, now, pic = '') {
  const when = t.finished ? mins(now - t.finished) : '', words = newsText(t);
  return `<button type="button" class="entry${t.picture ? '' : ' plainly'}" data-piece="${Number(t.id)}">${t.picture ? `<span class="shot${t.video ? ' moves' : ''}">${pic ? `<img src="${esc(pic)}" alt="">` : ''}</span>` : ''}<span><b>${esc(t.title)}</b>${words ? `<span>${esc(words)}</span>` : ''}</span><time>${esc(when === 'now' ? 'just now' : when ? `${when} ago` : '')}</time></button>`;
}

/** The first sentence of a long note, for notes that came without a short one. */
export function short(text) { const t = String(text || '').replace(/\*\*|`/g, '').replace(/^(Coach|This task kept failing\. New approach|Decision): */i, '').replace(/\s+/g, ' ').trim(), one = /^.{12,}?[.!?](?=\s|$)/.exec(t)?.[0] || t; return one.length > 170 ? `${one.slice(0, 168).trimEnd()}…` : one; }

/** One line of news, in words for somebody who doesn't read code. '' when it isn't worth a line. */
export function happened(s, e) {
  const name = (id) => { const t = s.tasks.find((x) => x.id === id)?.title; return t ? `“${t}”` : ''; }, q = name(e.task), text = String(e.text || '');
  const many = [...text.split(' failed')[0].matchAll(/#(\d+)/g)].map((m) => name(Number(m[1]))).filter(Boolean);
  if (e.kind === 'split') return 'Some finished pieces don’t work together yet. They are tested in smaller groups now.';
  if (e.kind === 'merged' && !q) return many.length ? `In the game now: ${many.join(', ')}.` : 'Finished pieces went in.';
  if (e.kind === 'coach') return q ? `The Coach: ${/front/.test(text) ? `${q} goes first.` : /split/i.test(text) ? `${q} may be split.` : `a change for ${q}.`}` : /changed nothing/.test(text) ? '' : 'The Coach changed something about the team.';
  if (['model', 'first', 'accepted', 'main changed', 'told'].includes(e.kind)) return '';
  if (e.kind === 'login') { const w = /^(claude\d*): limit/.exec(text)?.[1]; return w ? `${loginWord(w)} has reached its limit. Its work moves to another account.` : short(text); }
  if (!q) return short(text);
  if (e.kind === 'sent back') return /^A reviewer/.test(text) ? `The check found mistakes in ${q}. They are being fixed.` : /^You asked/.test(text) ? `Changes were asked for in ${q}.` : /^(Passed alone|Conflicts)/.test(text) ? `${q} doesn’t fit with newer pieces yet and goes back.` : /^You changed files/.test(text) ? `${q} touched another worker’s files and goes back.` : `A test failed on ${q}. It is being fixed.`;
  return { merged: `${q} is in the game.`, work: `Work started on ${q}.`, approved: `${q} passed its check.`, owner: `${q} is ready to be looked at.`, failed: `${q} didn’t work out. Somebody tries again.`, planner: `The planner settled something about ${q}.`, question: `A worker has a question about ${q}.`, 'main broken': 'The game itself has a failing test. It gets repaired first.', cancelled: `${q} was cancelled.` }[e.kind] || short(text);
}

// ---------- the board, the train and the row of pictures ----------
const BUILD = ['starting', 'building', 'fixing', null, undefined];
const inPart = (area) => (t) => !area || t.area === area || t.part === area;
export function board(s, area = '') {
  const mine = (l) => l.filter(inPart(area)).filter((t) => !s.focus || t.part || area), open = mine(s.tasks.filter((t) => ['ready', 'proposed', 'asking', 'replan', 'stuck'].includes(t.status)));
  const stop = (t) => list(t.waits).length || list(t.needs).length || t.status !== 'ready', go = open.filter((t) => !t.held), rank = (t) => (BUILD.includes(t.phase) ? 1 : 0);
  return [
    { id: 'build', name: 'Working on', none: 'Nobody is on a piece here right now.', tasks: [...mine(s.tasks.filter((t) => ['owner', 'queued', 'merging'].includes(t.status))), ...mine(s.tasks.filter((t) => t.status === 'working')).sort((a, b) => rank(a) - rank(b))] },
    { id: 'next', name: 'Up next', none: 'Nothing is left to start.', tasks: [...go.filter((t) => !stop(t)), ...go.filter(stop).sort((a, b) => list(a.waits).length - list(b.waits).length)], held: open.length - go.length },
    { id: 'done', name: 'In the game', none: 'Nothing is in yet.', tasks: mine(s.finishedTasks) },
  ];
}
/** One tag says how a piece stands, and a few words say the rest. */
function cardState(t, s, now) {
  if (t.status === 'done') return ['in', '', t.finished ? (mins(now - t.finished) === 'now' ? 'just now' : `${mins(now - t.finished)} ago`) : ''];
  if (list(t.needs).length) return ['wait', 'Needs your yes', 'on its picture'];
  if (list(t.waits).length) { const first = t.waits.map((id) => s.tasks.find((x) => x.id === id)?.title).find(Boolean); return ['wait', 'Waits', t.waits.length > 1 ? `for ${t.waits.length} pieces` : first ? `for “${first}”` : 'for another piece']; }
  if (t.status === 'working') return [BUILD.includes(t.phase) ? 'on' : 'check', stateWord(t, s), t.since ? mins(now - t.since) : ''];
  return t.status === 'ready' ? ['go', 'Ready', ''] : ['wait', stateWord(t, s), ''];
}
const cardHtml = (t, s, now) => { const [kind, word, more] = cardState(t, s, now); return `<li><button type="button" data-piece="${Number(t.id)}"><b>${esc(t.title)}</b><span>${word ? `<i class="st ${kind}">${esc(word)}</i>` : ''}${more ? `<em>${esc(more)}</em>` : ''}</span></button></li>`; };
export function boardHtml(s, area, now, max = 8) {
  return board(s, area).map((c) => `<section class="col ${c.id}"><h3>${c.name}<span>${c.tasks.length}</span></h3>${c.tasks.length ? `<ul>${c.tasks.slice(0, max).map((t) => cardHtml(t, s, now)).join('')}</ul>` : `<p>${c.none}</p>`}${c.tasks.length > max || c.held ? `<p>${[c.tasks.length > max && `${c.tasks.length - max} more`, c.held && `${c.held} on hold`].filter(Boolean).join(', ')}</p>` : ''}</section>`).join('');
}
export function filterHtml(s, area) {
  const chip = (id, name) => `<button type="button" data-filter="${esc(id)}" aria-pressed="${id === area}">${esc(name)}</button>`, l = s.focus ? parts(s) : areas(s);
  return chip('', s.focus ? `All of ${s.focus.name}` : 'Everything') + l.filter((a) => a.tasks.length).map((a) => chip(a.id, a.name)).join('');
}
/** One line for a part of the game: how far it is. What is in it unfolds. */
export const foldHtml = (a) => `<b>${esc(a.name)}</b><i class="far" aria-hidden="true"><i style="width:${Math.round(a.share * 100)}%"></i></i><span>${a.tasks.length ? `${a.done} of ${a.tasks.length}` : 'Nothing yet'}</span>`;
/** The pieces of one part: what is being worked on, what comes, and last what is in. */
const PLACE = (t) => (t.status === 'working' ? 0 : t.status === 'done' ? 3 : t.held ? 2 : 1);
export const foldList = (a, s) => a.tasks.length ? `<ul>${[...a.tasks].sort((x, y) => PLACE(x) - PLACE(y)).map((t) => pieceRow(t, s)).join('')}</ul>` : '<p>Nothing is planned here.</p>';
export function trainHtml(s) {
  const title = (id) => s.tasks.find((t) => t.id === id)?.title || 'A repair', on = s.tasks.filter((t) => t.status === 'merging'), next = s.tasks.filter((t) => t.status === 'queued').sort((a, b) => (a.queued || 0) - (b.queued || 0));
  const wagon = (t) => `<li><button type="button" data-piece="${Number(t.id)}">${esc(t.title)}</button></li>`;
  const row = (cls, name, l, none) => `<div class="rail ${cls}${l.length ? '' : ' empty'}"><h3>${name}</h3>${l.length ? `<ol>${l.map(wagon).join('')}</ol>` : `<p>${none}</p>`}</div>`;
  const last = list(s.stats?.trains).slice(-6).reverse().map((t) => { const ids = list(t.ids), took = t.start ? Math.max(1, Math.round((t.end - t.start) / 6e4)) : 0;
    return `<li class="${t.ok ? 'in' : 'back'}"><time>${esc(clock(t.end))}</time><span><b>${t.ok ? 'Arrived' : 'Turned back'}</b> with ${esc(ids.length === 1 ? title(ids[0]) : `${ids.length} pieces: ${ids.map(title).join(', ')}`)}${took ? `, tested in ${took} min` : ''}</span></li>`; }).join('');
  const rails = on.length || next.length ? row('now', 'Being tested', on, 'No train is on its way.') + (next.length ? row('soon', 'On the next train', next, '') : '') : '<p>No train right now. The next one leaves as soon as a piece passes its check.</p>';
  return rails + (last ? `<div class="runs"><h3>The last trains</h3><ol>${last}</ol></div>` : '');
}
/** Finished pieces with a picture, newest first. The page loads each picture when it comes into view. */
export const pictured = (s, max = 60) => s.finishedTasks.filter((t) => t.picture).slice(0, max);
export const stripHtml = (l, now) => l.map((t) => `<li><button type="button" data-piece="${Number(t.id)}"><span class="shot" data-pic="${Number(t.id)}"></span><time>${esc(t.finished ? `${dayName(t.finished, now) === 'Yesterday' ? 'yesterday ' : ''}${clock(t.finished)}` : '')}</time><b>${esc(t.title)}</b></button></li>`).join('');
const STATE = { done: 'In', working: 'Being built', queued: 'Going in', merging: 'Going in', ready: 'Waiting', proposed: 'Waiting for the plan', asking: 'Has a question', replan: 'Being planned again', owner: 'Needs a look', stuck: 'Stuck' };
export const stateWord = (t, s) => (t.status === 'working' && !s.running ? 'Saved' : t.status === 'working' ? PHASE[t.phase] || 'Being built' : STATE[t.status] || 'Waiting');
export const pieceRow = (t, s) => `<li class="${t.status === 'done' ? 'in' : t.status === 'working' ? 'on' : ['owner', 'stuck'].includes(t.status) ? 'you' : ''}"><button type="button" data-piece="${Number(t.id)}">${esc(t.title)}</button><span>${esc(stateWord(t, s))}</span></li>`;
