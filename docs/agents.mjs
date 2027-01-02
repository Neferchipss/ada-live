// The agents of a team on the stats page: who they are, what each one is on now, and what came out of its work so far.
// Pieces and their results come from the tasks; sessions, hours, checks and advice from `s.agents` (see collector/lib/agents.mjs).
import { esc, mins } from './draw.mjs?v=sm-44';
import { modelWord, loginWord } from './model.mjs?v=sm-44';

const list = (x) => (Array.isArray(x) ? x : []), num = (x) => (Number.isFinite(x) ? x : 0);
const ABOUT = {
  planner: ['Planner', 'Splits an idea into pieces, and finds a new way when a piece gets stuck.'],
  builder: ['Builders', 'Build the ordinary pieces: rules, tools and everything in between.'],
  designer: ['Designers', 'Make it look right: shapes, colours, wear and movement.'],
  'game-feel': ['Game feel', 'Makes it feel right in the hands: controls, timing, impact and sound.'],
  detective: ['Detective', 'Finds the real cause of a bug and fixes that.'],
  researcher: ['Researcher', 'Looks things up before others build on them.'],
  reviewer: ['Reviewer', 'Checks every piece before it goes in, and sends mistakes back.'],
  coach: ['Coach', 'Watches how the team works, and says what would make it faster.'],
  player: ['Player', 'Uses the finished product like a real person and reports what is wrong.'],
};
const TEAM = ['planner', 'builder', 'designer', 'game-feel', 'detective', 'reviewer', 'coach', 'player'];
const hours = (m) => (m < 1 ? 'under 1 min' : m < 90 ? `${Math.round(m)} min` : `${m < 600 ? (m / 60).toFixed(1).replace('.0', '') : Math.round(m / 60)} hours`);
const when = (t, now) => { const m = mins(now - t); return m === 'now' ? 'just now' : `${m} ago`; };
const times = (n) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
/** A check is the reviewer's work; everything else on a piece belongs to the agent that builds it. */
export const agentOf = (w) => (w.phase === 'reviewing' ? 'reviewer' : w.agent || 'builder');

/** One entry per agent, in the order a piece meets them. */
export function agents(s) {
  const work = s.agents && typeof s.agents === 'object' ? s.agents : {}, names = [...new Set([...TEAM, ...Object.keys(work), ...s.finishedTasks.map((t) => t.agent || 'builder')])];
  return names.map((id) => {
    const w = work[id] || {}, done = ['planner', 'reviewer', 'coach', 'player'].includes(id) ? [] : (s.every || s.finishedTasks).filter((t) => (t.agent || 'builder') === id), first = done.filter((t) => !t.sent).length;
    const onIt = s.workersNow.filter((x) => !x.inLine && agentOf(x) === id), [name, job] = ABOUT[id] || [id.charAt(0).toUpperCase() + id.slice(1), ''], sessions = num(w.sessions), time = [hours(num(w.minutes)), 'of work, added up'];
    const facts = id === 'reviewer' ? [[sessions, 'checks'], [num(w.found), 'times it found a mistake'], time]
      : id === 'planner' ? [[sessions, 'times it was asked'], [num(w.helped), 'stuck pieces got a new plan'], time]
      : id === 'coach' ? [[sessions, 'times it looked'], [num(w.advice), 'times it gave advice'], [num(w.changed), 'changes it made itself']]
      : [[done.length, 'finished pieces'], [done.length ? `${Math.round((first / done.length) * 100)}%` : 'none yet', 'right the first time'], time];
    return { id, name, job, onIt, done, sessions, last: num(w.last), models: Object.entries(w.models || {}).filter(([, n]) => num(n)).sort((a, b) => b[1] - a[1]), lately: list(w.lately), facts, started: sessions > 0 || done.length > 0 || onIt.length > 0 };
  });
}

const title = (s, id) => (s.live || s).tasks.find((t) => t.id === id)?.title || '';
const piece = (s, id) => { const t = title(s, id); return t ? `<button type="button" data-piece="${Number(id)}">${esc(t)}</button>` : 'A piece'; };
/** The Coach writes for the orchestrator. Here: the first two sentences without file names, code or long lists, and "#12" becomes the name of that piece. */
export function advice(text, s) {
  const plain = String(text || '').split(/(?<=[.!?])\s+/).filter((x) => /[.!?]$/.test(x) && !/[`_{}]|\w\/\w|\w\.[a-z]{2,5}\b/.test(x) && (x.match(/#\d/g) || []).length < 4).slice(0, 2).join(' ');
  return plain.replace(/#(\d{1,6})\b/g, (all, n) => { const t = title(s, Number(n)); return t ? `“${t.split(/[:,]/)[0]}”` : 'a piece'; });
}
function lately(a, s, now) {
  const row = (at, what, how = '') => `<li><time>${esc(when(at, now))}</time><div>${what}${how ? `<p>${how}</p>` : ''}</div></li>`;
  const rows = a.id === 'reviewer' ? a.lately.map((x) => row(x.at, piece(s, x.task), x.found ? 'Found a mistake and sent it back.' : 'Found nothing that has to change.'))
    : a.id === 'planner' ? a.lately.map((x) => row(x.at, piece(s, x.task), 'Was stuck, and got a new plan.'))
    : a.id === 'coach' ? a.lately.map((x) => (x.did ? row(x.at, list(x.tasks).map((t) => piece(s, t)).join('') || 'The team', x.did === 'first' ? 'Moved to the front.' : 'The Coach changed how this is built.') : row(x.at, list(x.tasks).length ? piece(s, x.tasks[0]) : 'The whole team', esc(advice(x.text, s)) || 'Gave advice about it.')))
    : a.done.slice(0, 6).map((t) => row(t.finished, piece(s, t.id), t.sent ? `Came back ${times(t.sent)}, and then got fixed.` : 'Right the first time.'));
  return rows.length ? `<details><summary>What ${a.name.endsWith('ers') ? 'they' : 'it'} did lately</summary><ul class="did">${rows.join('')}</ul></details>` : '';
}
const models = (a) => { const all = a.models.reduce((n, [, x]) => n + x, 0), names = a.models.map(([m]) => esc(modelWord(m))); return !all ? '' : names.length === 1 ? `Always ${names[0]}` : `Mostly ${names[0]}, also ${names.slice(1).join(' and ')}`; };
function nowOn(a, s, now) {
  if (!a.started) return `<p>${a.id === 'player' ? 'Has not started. It plays when all pieces are in.' : 'Was not needed so far.'}</p>`;
  if (a.onIt.length) return `<ul>${a.onIt.map((w) => `<li>${piece(s, w.id)}<p>${esc([w.login ? `${modelWord(w.model)} on ${loginWord(w.login)}` : '', w.since ? `for ${mins(now - w.since) === 'now' ? 'under a minute' : mins(now - w.since)}` : ''].filter(Boolean).join(', '))}</p></li>`).join('')}</ul>`;
  return `<p>${a.last ? `Last at work ${esc(when(a.last, now))}.` : 'Nothing right now.'}</p>`;
}
export function agentsHtml(s, now) {
  const all = agents(s), busy = all.filter((a) => a.onIt.length).length;
  return `<section class="sheet wide" id="agents"><h2>The agents</h2><p class="says">Every agent has one job. ${busy ? `${busy} of the ${all.length} ${busy === 1 ? 'is' : 'are'} at work right now.` : 'Nobody is at work right now.'}</p>${all.map((a) => `<article class="agent${a.started ? '' : ' idle'}"><div class="a-who"><h3>${esc(a.name)}</h3><p>${esc(a.job)}</p>${models(a) ? `<p class="a-m">${models(a)}</p>` : ''}</div>${a.started ? `<dl>${a.facts.map(([n, t]) => `<div><dt>${esc(t)}</dt><dd>${esc(n)}</dd></div>`).join('')}</dl>` : ''}<div class="a-now">${a.onIt.length ? `<h4>On it now</h4>` : ''}${nowOn(a, s, now)}</div>${lately(a, s, now)}</article>`).join('')}</section>`;
}
