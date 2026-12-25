// The art page of a project: concepts that wait for a yes, how the others are coming along, and what happened.
// Pictures are asked for one at a time, by numbers only. Every value that comes from a snapshot goes through esc().
import { esc, icon, mins } from './draw.mjs?v=sm-11';
import { plural } from './model.mjs?v=sm-11';
import { pieceRow, dayName, clock } from './project.mjs?v=sm-11';

const list = (x) => (Array.isArray(x) ? x : []), num = (x) => (Number.isFinite(x) ? x : 0), last = (l) => l[l.length - 1];
export const askedRound = (a) => last(list(a.rounds).filter((r) => r.ask)) || null;

/** Every entry, with its pieces and what he has just answered here (the laptop needs a moment to say it back). */
export function items(s, answered = new Map()) {
  return list(s?.art).map((a) => {
    const q = askedRound(a), mine = q && answered.get(`${a.id}:${q.n}`), at = (ids) => list(ids).map((id) => s.tasks.find((t) => t.id === id)).filter(Boolean);
    return { ...a, rounds: list(a.rounds), q, state: mine || a.state, holds: at(a.holds), from: at(a.from) };
  });
}
export const waiting = (l) => l.filter((a) => a.state === 'asks' && a.q).sort((a, b) => b.holds.length - a.holds.length || a.q.at - b.q.at);

/** Which picture stands for an entry: the newest one, his own choice, or what a worker has just made. */
export function face(a) {
  const r = a.state === 'asks' ? a.q : last(a.rounds), all = r ? [{ art: a.id, round: r.n, pic: (r === a.q && r.answer?.pick) || 1, at: r.at }] : [];
  if (a.state !== 'asks') for (const t of [...a.from, ...a.holds]) if (t.picture) all.push({ task: t.id, at: t.picture });
  return all.sort((x, y) => num(y.at) - num(x.at))[0] || null;
}
export function stateOf(a) {
  if (a.state === 'asks') return ['eye', 'Waits for your yes', 'you'];
  if (a.state === 'no') return ['edit', 'You asked for a change', ''];
  const all = [...a.from, ...a.holds], on = (l) => l.some((t) => ['working', 'queued', 'merging', 'owner'].includes(t.status));
  if (a.state === 'yes') return a.holds.length && a.holds.every((t) => t.status === 'done') ? ['check', 'In the game', 'in'] : on(a.holds) ? ['build', 'You said yes, being built', ''] : ['check', a.holds.length ? 'You said yes, waits its turn' : 'You said yes', ''];
  return on(all) ? ['build', 'Being made', ''] : ['dots', a.rounds.length ? 'More to come' : 'Not started yet', ''];
}
export const groups = (l) => [...new Set(l.map((a) => a.group).filter(Boolean))].sort((a, b) => a.localeCompare(b));
const RANK = { asks: 0, no: 1, made: 2, yes: 3 };
export const wall = (l, group = '') => l.filter((a) => !group || a.group === group).sort((a, b) => RANK[a.state] - RANK[b.state] || num(face(b)?.at) - num(face(a)?.at) || a.id - b.id);

export const shape = (l, group, on) => ['art', waiting(l).length > 0, on?.id, on?.q.n, on?.q.pics.length, wall(l, group).map((a) => a.id), groups(l)];
export function pageHtml(s, l, group, on) {
  const n = waiting(l).length;
  return `<header class="s-head"><h1>Art</h1><p>${n ? `<b>${plural(n, 'picture')} ${n === 1 ? 'waits' : 'wait'} for your yes.</b> ` : ''}Nothing is built from a picture before you say yes.</p></header>`
    + `<section class="screen${on ? '' : ' dark'}" aria-label="Waiting for your yes">${on ? `<div class="s-film"><button type="button" class="s-big" data-art="${on.id}" data-part="big" aria-label="Open ${esc(on.title)}"></button>${on.q.pics.length > 1 ? '<div class="s-pick" role="group" aria-label="Choose one" data-part="pick"></div>' : ''}</div><div class="s-say"><h2>${esc(on.title)}</h2><p class="s-words">${esc(on.q.says)}</p><div data-part="facts"></div><div data-part="answer"></div></div>` : '<p>Nothing waits for you. New concepts show up here first.</p>'}</section>`
    + (n > 1 ? '<div class="s-more" data-part="more"></div>' : '')
    + `<section class="stitch"><h2>The wall</h2><p class="lede">Every concept, and how it is turning into the real thing. The picture is always the newest one.</p><div class="chips" role="group" aria-label="Show one kind" data-part="kinds"></div>${l.length ? `<ul class="wall">${wall(l, group).map((a) => `<li><button type="button" data-art="${a.id}"><span class="shot" data-see="${a.id}"></span><span data-tile="${a.id}"></span></button></li>`).join('')}</ul>` : '<p class="muted">Nothing hangs here yet.</p>'}</section>`
    + '<section class="stitch"><h2>What happened</h2><div data-part="happened"></div></section>';
}
export const kindsHtml = (l, group) => { const g = groups(l); return g.length < 2 ? '' : [['', 'Everything', l.length], ...g.map((x) => [x, x, l.filter((a) => a.group === x).length])].map(([id, name, n]) => `<button type="button" data-kind="${esc(id)}" aria-pressed="${id === group}">${esc(name)}<span>${n}</span></button>`).join(''); };
export const tileHtml = (a) => { const [i, words, cls] = stateOf(a); return `<b>${esc(a.title)}</b><span class="a-state ${cls}">${icon(i)}${esc(words)}</span>`; };
export const moreHtml = (l, on) => waiting(l).map((a) => `<button type="button" data-screen="${a.id}" aria-pressed="${a.id === on.id}">${esc(a.title)}</button>`).join('');
export function factsHtml(a) {
  const before = a.rounds.filter((r) => r.ask && r.n < a.q.n && r.answer && !r.answer.yes).at(-1), n = a.holds.length;
  return `${before ? `<p>You asked for: “${esc(before.answer.text)}”</p>` : ''}<p>${n ? `${n === 1 ? 'One piece waits' : `${n} pieces wait`} for your yes: ${esc(a.holds.map((t) => t.title).join(', '))}.` : 'No piece waits for it yet.'}</p>`;
}
export const pickHtml = (a, pick, src) => a.q.pics.map((p, i) => `<button type="button" data-pick="${i + 1}" aria-pressed="${pick === i + 1}"><span class="shot">${src(i + 1) ? `<img src="${esc(src(i + 1))}" alt="">` : ''}</span><span>${i + 1}. ${esc(p.says || `Picture ${i + 1}`)}</span></button>`).join('');
/** Yes, or what should change. key: where the answer belongs, writing: the box is open, line: what became of the last try. */
export function answerHtml(a, pick, writing, line, live) {
  const key = `a${a.id}`, said = line ? `<p class="ans" role="status">${esc(line)}</p>` : live ? '' : '<p class="ans">The laptop isn’t connected right now, so an answer can’t be sent.</p>';
  if (writing) return `<div class="reply"><textarea data-draft="${key}" aria-label="What should change?" placeholder="What should change?" maxlength="4000"></textarea><div class="acts"><button type="button" class="b go" data-art-no="${a.id}">Send</button><button type="button" class="b quiet" data-cancel="${key}">Cancel</button></div></div>${said}`;
  return `<div class="acts">${a.state === 'asks' ? `<button type="button" class="b yes" data-art-yes="${a.id}">${icon('check')}${a.q.pics.length > 1 ? `Yes, build number ${pick}` : 'Yes, build it'}</button>` : ''}<button type="button" class="b" data-change="${key}">${icon('edit')}Change something</button></div>${said}`;
}
/** What happened with the art, newest first: new pictures, his answers, and pieces that went in. */
export function story(l, most = 14) {
  const out = [];
  for (const a of l) {
    for (const r of a.rounds) {
      out.push({ at: r.at, icon: r.ask ? 'eye' : 'spark', art: a.id, text: r.ask ? `${a.title}: ${r === a.rounds.find((x) => x.ask) ? 'a first concept' : 'a new version'} for your yes.` : `${a.title}: ${r.says}` });
      if (r.answer) out.push({ at: r.answer.at, icon: r.answer.yes ? 'check' : 'edit', art: a.id, text: r.answer.yes ? `You said yes to ${a.title}.` : `You asked for a change in ${a.title}: “${r.answer.text}”` });
    }
    for (const t of [...a.from, ...a.holds]) if (t.status === 'done' && t.finished) out.push({ at: t.finished, icon: 'merge', art: a.id, text: `“${t.title}” went into the game.` });
  }
  return out.sort((a, b) => b.at - a.at).filter((x, i, all) => all.findIndex((y) => y.text === x.text && y.at === x.at) === i).slice(0, most);
}
export function storyHtml(l, now) {
  const all = story(l);
  return all.length ? `<ol class="feed">${all.map((x) => `<li>${icon(x.icon)}<button type="button" data-art="${x.art}">${esc(x.text)}</button><time>${esc(new Date(x.at).toDateString() === new Date(now).toDateString() ? clock(x.at) : dayName(x.at, now))}</time></li>`).join('')}</ol>` : '<p class="muted">Nothing yet.</p>';
}
/** One entry in the window: its newest picture large, every earlier version, and the pieces it belongs to. */
export function entryHtml(s, a, look, src, now) {
  const [i, words, cls] = stateOf(a), shown = a.rounds.flatMap((r) => r.pics.map((p, k) => ({ key: `${r.n}.${k + 1}`, r, k: k + 1, p }))), tasks = [...new Set([...a.from, ...a.holds])], made = tasks.filter((t) => t.picture).map((t) => ({ key: `t${t.id}`, t }));
  const all = [...shown, ...made], on = all.find((x) => x.key === look) || null;
  const label = (x) => (x.t ? 'In the making' : `Version ${x.r.n}${x.r.pics.length > 1 ? `, picture ${x.k}` : ''}`), big = on && src(on, true);
  return `<h2 id="piece-title">${esc(a.title)}</h2><p class="a-state ${cls}">${icon(i)}${esc(words)}</p>${on ? `<span class="shot large">${big ? `<img src="${esc(big)}" alt="${esc(on.t ? on.t.title : on.r.says)}">` : 'The picture is on its way.'}</span><p>${esc(on.t ? on.t.title : [on.r.says, on.p.says].filter(Boolean).join(' '))}</p>${on.r?.answer ? `<p class="said">${on.r.answer.yes ? 'You said yes' : `You: “${esc(on.r.answer.text)}”`}, ${esc(mins(now - on.r.answer.at) === 'now' ? 'just now' : `${mins(now - on.r.answer.at)} ago`)}</p>` : ''}` : '<p>No picture yet.</p>'}`
    + (all.length > 1 ? `<div class="s-pick" role="group" aria-label="Every picture of it">${all.map((x) => `<button type="button" data-look="${esc(x.key)}" aria-pressed="${x === on}"><span class="shot">${src(x) ? `<img src="${esc(src(x))}" alt="">` : ''}</span><span>${esc(label(x))}</span></button>`).join('')}</div>` : '')
    + (tasks.length ? `<h3>Its pieces</h3><ul class="in-room">${tasks.map((t) => pieceRow(t, s)).join('')}</ul>` : '');
}
/** The picture the window opens with. */
export const firstLook = (a) => { const f = face(a); return !f ? '' : f.task ? `t${f.task}` : `${f.round}.${f.pic}`; };
