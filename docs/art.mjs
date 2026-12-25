// The art page of a project: a card for every concept (its words first, then its pictures), what waits for a yes, and what happened.
// Pictures are asked for one at a time, by numbers only. Every value that comes from a snapshot goes through esc().
import { esc, icon, mins } from './draw.mjs?v=sm-19';
import { plural } from './model.mjs?v=sm-19';
import { pieceRow, dayName, clock } from './project.mjs?v=sm-19';
import { moveList, standing, movesInShort } from './moves.mjs?v=sm-19';

const list = (x) => (Array.isArray(x) ? x : []), num = (x) => (Number.isFinite(x) ? x : 0), last = (l) => l[l.length - 1];
export const askedRound = (a) => last(list(a.rounds).filter((r) => r.ask)) || null;

/** Every entry, with its pieces and what he has just answered or changed here (the laptop needs a moment to say it back). */
export function items(s, answered = new Map(), changed = new Map()) {
  return list(s?.art).map((a) => {
    const q = askedRound(a), mine = q && answered.get(`${a.id}:${q.n}`), at = (ids) => list(ids).map((id) => s.tasks.find((t) => t.id === id)).filter(Boolean);
    const c = a.card && { ...a.card, details: list(a.card.details) }, own = c && changed.get(a.id), card = own?.n === c?.n ? c && { ...c, ...own, sent: true } : c;
    return { ...a, rounds: list(a.rounds), card: card || null, q, state: mine || a.state, holds: at(a.holds), from: at(a.from) };
  });
}
/** read: he can change the words and let the pictures be made, go: he has, choose and chosen: he says what happens with it, '': the card doesn't need him now */
export function wordsState(a) {
  if (list(a.card?.choices).length && a.state === 'made') return a.card.choices[a.card.choice] ? 'chosen' : 'choose';
  if (!a.card?.looks || a.state === 'asks' || a.state === 'yes' || (a.state === 'no' && !(num(a.q?.answer?.at) && a.card.at > a.q.answer.at))) return '';
  return a.card.go ? 'go' : 'read';
}
export const toRead = (l) => l.filter((a) => ['read', 'choose'].includes(wordsState(a)));
export const waiting = (l) => l.filter((a) => a.state === 'asks' && a.q).sort((a, b) => b.holds.length - a.holds.length || a.q.at - b.q.at);

/** The way to the turntable, for an entry that has a 3D model. */
export const hasModel = (a) => typeof a.model?.v === 'string';
const turn = (a) => (hasModel(a) ? `<button type="button" class="b turn" data-model="${a.id}">${icon('cube')}Turn it in 3D</button>` : '');
/** Which of the movements is the plain walk: 'Walk Loop' rather than 'Walk Turn Left'. */
export const walkOf = (moves) => { const l = list(moves).filter((x) => /walk/i.test(x)); return l.find((x) => !/turn|left|right|back|start|stop|lean/i.test(x)) || l[0] || ''; };
const MOST = 8; // more movements than this: the most useful ones, and a button for the rest
/** One button for every movement; the one that plays is marked. */
function movesHtml(moves, on) {
  const l = moveList(moves);
  if (!l.length) return '';
  const now = on.move || standing(moves), show = l.length <= MOST || on.all ? l : l.filter((m, i) => i < MOST - 1 || m.name === now);
  return `<div class="t-moves" role="group" aria-label="Movements">${show.map((m) => `<button type="button" data-move="${esc(m.name)}" aria-pressed="${m.name === now}">${esc(m.label)}</button>`).join('')}${l.length > MOST ? `<button type="button" class="t-all" data-all aria-expanded="${!!on.all}">${on.all ? 'Show fewer' : `All ${l.length} movements`}</button>` : ''}</div>`;
}
/** What the turntable says about a model, and what he can change there. facts: null while it is on its way. on: { light, look, turning, person, bones, move, all, paused, slow } */
export function tableHtml(facts, on) {
  if (!facts) return '';
  const m = (x) => `${(x < .1 ? x.toFixed(2) : x.toFixed(1)).replace(/\.0$/, '')} m`, [x, y, z] = facts.size || [], pick = (key, name, l) => `<div class="seg" role="group" aria-label="${name}">${Object.entries(l).map(([v, t]) => `<button type="button" data-${key}="${v}" aria-pressed="${on[key] === v}">${t}</button>`).join('')}</div>`;
  const flip = (key, t) => `<button type="button" class="flip" data-flip="${key}" aria-pressed="${!!on[key]}">${t}</button>`;
  return `${movesHtml(facts.moves, on)}<p class="t-facts">${facts.size ? `${m(Math.max(x, z))} long, ${m(Math.min(x, z))} wide, ${m(y)} high. ` : ''}${num(facts.tris).toLocaleString('en-IN')} triangles${facts.light ? ', fewer in this preview' : ''}.${facts.bones ? ` ${facts.bones} bones.` : ''}</p><div class="t-tools">${pick('light', 'Light', { day: 'Day', evening: 'Evening', night: 'Night' })}${pick('look', 'What it shows', { colour: 'Colours', clay: 'Only the shape', mesh: 'Mesh' })}${facts.bones || facts.moves.length ? `<div class="seg">${facts.moves.length ? flip('paused', 'Pause') + flip('slow', 'Slow motion') : ''}${facts.bones ? flip('bones', 'Skeleton') : ''}</div>` : ''}<div class="seg">${flip('turning', 'Turns by itself')}${facts.size ? flip('person', 'Person next to it') : ''}<button type="button" class="flip" data-home>Start view</button></div></div>`;
}

/** Which picture stands for an entry: the newest one, his own choice, or what a worker has just made. */
export function face(a) {
  const r = a.state === 'asks' ? a.q : last(a.rounds), all = r ? [{ art: a.id, round: r.n, pic: (r === a.q && r.answer?.pick) || 1, at: r.at }] : [];
  if (a.state !== 'asks') for (const t of [...a.from, ...a.holds]) if (t.picture) all.push({ task: t.id, at: t.picture });
  return all.sort((x, y) => num(y.at) - num(x.at))[0] || null;
}
export function stateOf(a) {
  if (a.state === 'asks') return ['eye', 'Waits for your yes', 'you'];
  const w = wordsState(a);
  if (w === 'choose') return ['choice', 'You choose what happens', 'you'];
  if (w === 'chosen') return ['check', `You chose: ${a.card.choices[a.card.choice]}`, ''];
  if (w) return w === 'read' ? ['edit', 'Read it, change what you like', 'you'] : ['check', 'You approved it, the pictures come next', ''];
  if (a.state === 'no') return ['edit', 'You asked for a change', ''];
  const all = [...a.from, ...a.holds], on = (l) => l.some((t) => ['working', 'queued', 'merging', 'owner'].includes(t.status));
  if (a.state === 'yes') return a.holds.length && a.holds.every((t) => t.status === 'done') ? ['check', 'In the game', 'in'] : on(a.holds) ? ['build', 'You said yes, being built', ''] : ['check', a.holds.length ? 'You said yes, waits its turn' : 'You said yes', ''];
  return on(all) ? ['build', 'Being made', ''] : ['dots', a.rounds.length ? 'More to come' : 'Not started yet', ''];
}
export const groups = (l) => [...new Set(l.map((a) => a.group).filter(Boolean))].sort((a, b) => a.localeCompare(b));
const rank = (a) => (a.state === 'asks' ? 0 : ['read', 'choose'].includes(wordsState(a)) ? 1 : { no: 2, made: 3, yes: 4 }[a.state]);
// what came within the same quarter of an hour stays in the order it was made in
const quarter = (a) => Math.floor(num(face(a)?.at) / 9e5);
export const wall = (l, group = '') => l.filter((a) => !group || a.group === group).sort((a, b) => rank(a) - rank(b) || quarter(b) - quarter(a) || a.id - b.id);

export const shape = (l, group, on) => ['art', waiting(l).length > 0, on?.id, on?.q.n, on?.q.pics.length, wall(l, group).map((a) => [a.id, !!face(a), !!a.card?.looks]), groups(l), l.filter(hasModel).map((a) => [a.id, !!a.model.game])];
export function pageHtml(s, l, group, on) {
  const n = waiting(l).length, r = toRead(l).length;
  return `<header class="s-head"><h1>Art</h1><p>${n ? `<b>${plural(n, 'picture')} ${n === 1 ? 'waits' : 'wait'} for your yes.</b> ` : ''}${r ? `<b>${plural(r, 'card')} ${r === 1 ? 'waits' : 'wait'} for you.</b> ` : ''}Nothing goes into the game before you say yes.</p></header>`
    + (on ? `<section class="screen" aria-label="Waiting for your yes"><div class="s-film"><button type="button" class="s-big" data-art="${on.id}" data-part="big" aria-label="Open ${esc(on.title)}"></button>${on.q.pics.length > 1 ? `<div class="s-pick${on.card?.looks ? ' tall' : ''}" role="group" aria-label="Choose one" data-part="pick"></div>` : ''}</div><div class="s-say"><h2>${esc(on.title)}</h2><p class="s-words">${esc(on.q.says)}</p>${turn(on)}<div data-part="facts"></div><div data-part="answer"></div></div></section>` : '')
    + (n > 1 ? '<div class="s-more" data-part="more"></div>' : '')
    + (l.some(hasModel) ? `<section class="stitch"><h2>In 3D</h2><p class="lede">Finished models. Open one, turn it, come close, and put a person next to it.</p><ul class="shelf">${l.filter(hasModel).sort((a, b) => a.id - b.id).map((a) => `<li><button type="button" data-model="${a.id}"><span class="shot" data-shelf="${a.id}">${icon('cube')}</span><b>${esc(a.title)}</b><span>${a.model.game ? 'In the game' : 'Not in the game yet'}</span>${movesInShort(a.model.moves) ? `<span>Moves: ${esc(movesInShort(a.model.moves))}</span>` : ''}</button></li>`).join('')}</ul></section>` : '')
    + `<section class="stitch"><h2>The cards</h2><p class="lede">Read the words and change what you like. Pictures that cost credits are only made when you press the yellow button.</p><div class="chips" role="group" aria-label="Show one kind" data-part="kinds"></div>${l.length ? `<ul class="cards">${wall(l, group).map((a) => `<li class="card${a.card?.looks ? ' tall' : ''}"><div class="c-in">${face(a) ? `<button type="button" class="c-pic" data-art="${a.id}" data-see="${a.id}" aria-label="Every picture of ${esc(a.title)}"></button>` : '<p class="c-pic none"><span>No picture yet</span></p>'}<div class="c-say" data-tile="${a.id}"></div></div></li>`).join('')}</ul>` : '<p class="muted">No cards yet.</p>'}</section>`
    + '<section class="stitch"><h2>What happened</h2><div data-part="happened"></div></section>';
}
export const kindsHtml = (l, group) => { const g = groups(l); return g.length < 2 ? '' : [['', 'Everything', l.length], ...g.map((x) => [x, x, l.filter((a) => a.group === x).length])].map(([id, name, n]) => `<button type="button" data-kind="${esc(id)}" aria-pressed="${id === group}">${esc(name)}<span>${n}</span></button>`).join(''); };
/** From the card up to where he can say yes, or choose one of several. */
const toScreen = (a) => `<div class="acts"><button type="button" class="b yes" data-screen="${a.id}" data-up>${a.q.pics.length > 1 ? `See all ${a.q.pics.length} and choose` : 'Look and say yes'}</button></div>`;
/** The words of one card. editing: its details are open, line: what became of the last try. Boxes are named c<entry>:<detail>. */
export function cardHtml(a, editing = false, line = '', live = true) {
  const c = a.card, [i, words, cls] = stateOf(a), w = wordsState(a), key = `c${a.id}`, box = (n, name, text) => `<label><span>${esc(name)}</span><textarea data-draft="${key}:${n}" rows="1" maxlength="600">${esc(text)}</textarea></label>`;
  const make = c?.looks ? `the ${c.looks === 1 ? 'picture' : `${c.looks} pictures`}${c.credits ? `, ${plural(c.credits, 'credit')}` : ''}` : '', said = line || (c?.sent ? 'Saved.' : live ? '' : 'The laptop isn’t connected right now, so nothing can be sent.');
  const head = `<h3>${esc(a.title)}</h3>${c?.role ? `<p class="c-role">${esc(c.role)}</p>` : ''}<p class="a-state ${cls}">${icon(i)}${esc(words)}</p>${turn(a)}`, foot = said ? `<p class="ans" role="status">${esc(said)}</p>` : '';
  if (!c) return head + foot;
  if (editing) return `${head}<div class="c-edit">${c.details.map((d, n) => box(n, d.name, d.text)).join('')}${c.details.some((d) => d.name === 'Anything else') ? '' : box(c.details.length, 'Anything else', '')}</div><div class="acts"><button type="button" class="b go" data-card-save="${a.id}">Save</button>${w === 'read' || w === 'go' ? `<button type="button" class="b yes" data-card-make="${a.id}">Save and make ${esc(make)}</button>` : ''}<button type="button" class="b quiet" data-card-cancel="${a.id}">Cancel</button></div>${foot}`;
  return `${head}<dl>${c.details.map((d) => `<div><dt>${esc(d.name)}</dt><dd>${esc(d.text)}</dd></div>`).join('')}</dl>${a.state === 'asks' && a.q ? toScreen(a) : c.sent ? '' : `${w === 'choose' ? `<div class="c-ways">${c.choices.map((x, n) => `<button type="button" class="b" data-card-way="${a.id}" data-way="${n}">${esc(x)}</button>`).join('')}</div>` : ''}<div class="acts">${w === 'read' ? `<button type="button" class="b yes" data-card-go="${a.id}">${icon('check')}Make ${esc(make)}</button>` : ''}<button type="button" class="b" data-card-edit="${a.id}">${icon('edit')}Change the details</button></div>`}${foot}`;
}
/** What he wrote into the boxes of a card, one text per detail and one for anything else. null: he changed nothing. */
export function cardTexts(a, drafts) {
  const d = a.card.details, at = (n) => drafts.get(`c${a.id}:${n}`), texts = d.map((x, n) => at(n) ?? x.text), more = (at(d.length) || '').trim();
  return more || d.some((x, n) => texts[n].trim() !== x.text) ? (more ? [...texts, more] : texts) : null;
}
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
    if (a.card?.choices?.[a.card.choice]) out.push({ at: a.card.at, icon: 'check', art: a.id, text: `You chose for ${a.title}: ${a.card.choices[a.card.choice]}.` });
    if (a.card?.go) out.push({ at: a.card.at, icon: 'check', art: a.id, text: `You approved the words for ${a.title}.` });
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
  return `<h2 id="piece-title">${esc(a.title)}</h2><p class="a-state ${cls}">${icon(i)}${esc(words)}</p>${turn(a)}${on ? `<span class="shot large">${big ? `<img src="${esc(big)}" alt="${esc(on.t ? on.t.title : on.r.says)}">` : 'The picture is on its way.'}</span><p>${esc(on.t ? on.t.title : [on.r.says, on.p.says].filter(Boolean).join(' '))}</p>${on.r?.answer ? `<p class="said">${on.r.answer.yes ? 'You said yes' : `You: “${esc(on.r.answer.text)}”`}, ${esc(mins(now - on.r.answer.at) === 'now' ? 'just now' : `${mins(now - on.r.answer.at)} ago`)}</p>` : ''}` : '<p>No picture yet.</p>'}`
    + (all.length > 1 ? `<div class="s-pick${a.card?.looks ? ' tall' : ''}" role="group" aria-label="Every picture of it">${all.map((x) => `<button type="button" data-look="${esc(x.key)}" aria-pressed="${x === on}"><span class="shot">${src(x) ? `<img src="${esc(src(x))}" alt="">` : ''}</span><span>${esc(label(x))}</span></button>`).join('')}</div>` : '')
    + (tasks.length ? `<h3>Its pieces</h3><ul class="in-room">${tasks.map((t) => pieceRow(t, s)).join('')}</ul>` : '');
}
/** The picture the window opens with. */
export const firstLook = (a) => { const f = face(a); return !f ? '' : f.task ? `t${f.task}` : `${f.round}.${f.pic}`; };
