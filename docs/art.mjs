// The art page of a project: what waits for a yes, a gallery with one large picture for every entry (concepts and assets apart), and what happened.
// An entry is a concept until its concept steps are done, then an asset.
// Pictures are asked for one at a time, by numbers only. Every value that comes from a snapshot goes through esc().
import { esc, icon, mins } from './draw.mjs?v=sm-62';
import { plural } from './model.mjs?v=sm-62';
import { pieceRow, dayName, clock } from './project.mjs?v=sm-62';
import { asksHere, isBuilt, isLevel, slug } from './design.mjs?v=sm-62';
import { moveList, standing, movesInShort } from './moves.mjs?v=sm-62';

const list = (x) => (Array.isArray(x) ? x : []), num = (x) => (Number.isFinite(x) ? x : 0), last = (l) => l[l.length - 1];
export const askedRound = (a) => last(list(a.rounds).filter((r) => r.ask)) || null;

/** Every entry, with its pieces and what he has just answered or changed here (the laptop needs a moment to say it back). */
export function items(s, answered = new Map(), changed = new Map(), voiced = new Map()) {
  return list(s?.art).map((a) => {
    const q = askedRound(a), mine = q && answered.get(`${a.id}:${q.n}`), at = (ids) => list(ids).map((id) => s.tasks.find((t) => t.id === id)).filter(Boolean);
    const c = a.card && { ...a.card, details: list(a.card.details) }, own = c && changed.get(a.id), card = own?.n === c?.n ? c && { ...c, ...own, sent: true } : c;
    const x = { ...a, rounds: list(a.rounds), card: card || null, q, state: mine || a.state, holds: at(a.holds), from: at(a.from) };
    const v = voicesOf(a), fits = (y) => (y && (!y.pick || v.some((z) => z.id === y.pick)) ? y : null);
    x.voices = v.length ? { ...a.voices, list: v, answer: fits(voiced.get(`${s.id}:${a.id}`)) || fits(a.voices.answer) } : null;
    x.track = track(x, s);
    x.phase = x.track.some((k) => k.side === 'concept' && k.st !== 'done') ? 'concept' : 'asset';
    return x;
  });
}
const BUSY = ['working', 'queued', 'merging', 'owner'];
const busy = (l) => l.some((t) => BUSY.includes(t.status));
/** The steps of an entry, each done, now (worked on), you (it waits for him) or next. An entry without steps gets them from what is known. */
function track(a, s) {
  const asking = a.state === 'asks', unread = ['read', 'choose'].includes(wordsState(a)), linked = [...new Set([...a.from, ...a.holds])];
  const built = linked.length > 0 && linked.every((t) => t.status === 'done');
  // a picture of the real thing that asks doesn't take back the yes to the concept
  const yes = a.state === 'yes' || (asking && a.q?.kind === 'asset' && a.rounds.some((r) => r.answer?.yes));
  let steps = list(a.steps).map((x) => {
    const ids = list(x.tasks), ts = ids.map((id) => s.tasks.find((t) => t.id === id)).filter(Boolean);
    // a task that is no longer in the list was finished long ago, except those the laptop counts as open: they are on hold
    const over = ids.length - ts.length - num(x.open) + ts.filter((t) => t.status === 'done').length;
    const st = x.yes ? (yes ? 'done' : asking && a.q?.kind !== 'asset' ? 'you' : 'next') : x.words ? (a.card?.go ? 'done' : unread ? 'you' : 'next')
      : x.tasks ? (ids.length && over === ids.length ? 'done' : busy(ts) || over ? 'now' : 'next') : x.done === true ? 'done' : 'next';
    const wait = st !== 'done' && x.wait ? String(x.wait) : '';
    return { name: String(x.name), side: x.side === 'concept' ? 'concept' : 'asset', yes: !!x.yes, ts, of: ids.length, over, wait, st: wait ? 'you' : st };
  });
  if (!steps.length) {
    // no pictures were ever asked for: the workers made it straight away
    const straight = built && !a.card?.looks && a.state === 'made' && !a.rounds.some((r) => r.ask), drawn = a.rounds.length > 0 || a.state === 'yes' || straight;
    const step = (name, side, ts, st, x = {}) => ({ name, side, ts, of: ts.length, over: ts.filter((t) => t.status === 'done').length, wait: '', st, ...x });
    const real = drawn ? linked : a.holds, done = real.length > 0 && real.every((t) => t.status === 'done');
    steps = [step('Pictures', 'concept', drawn ? [] : a.from, drawn ? 'done' : busy(a.from) ? 'now' : 'next'), step('Your yes', 'concept', [], yes || straight ? 'done' : 'next', { yes: true }),
      step('Build', 'asset', real, done ? 'done' : busy(real) || real.some((t) => t.status === 'done') ? 'now' : 'next')];
  }
  if ((asking || unread) && !steps.some((k) => k.st === 'you')) {
    const real = asking && a.q?.kind === 'asset', k = steps.find((x) => x.st !== 'done' && (!real || x.side === 'asset')) || steps.find((x) => x.yes) || steps.at(-1);
    k.st = 'you';
  }
  return [...steps, { name: 'In the game', side: 'asset', ts: [], of: 0, over: 0, wait: '', st: steps.every((k) => k.st === 'done') ? 'done' : 'next' }];
}
/** read: he can change the words and let the pictures be made, go: he has, choose and chosen: he says what happens with it, '': the card doesn't need him now */
export function wordsState(a) {
  if (list(a.card?.choices).length && a.state === 'made') return a.card.choices[a.card.choice] ? 'chosen' : 'choose';
  if (!a.card?.looks || a.state === 'asks' || a.state === 'yes' || (a.state === 'no' && !(num(a.q?.answer?.at) && a.card.at > a.q.answer.at))) return '';
  return a.card.go ? 'go' : 'read';
}
export const toRead = (l) => l.filter((a) => ['read', 'choose'].includes(wordsState(a)));
export const waiting = (l) => l.filter((a) => a.state === 'asks' && a.q).sort((a, b) => b.holds.length - a.holds.length || a.q.at - b.q.at);

/* the voices of a character: a question of its own, beside the one about the pictures */
export const voicesOf = (a) => list(a.voices?.list).filter((x) => /^[A-Z]$/.test(x?.id));
/** '': it has none, asks: he hasn't chosen yet, chosen, other: he wants other ones */
export const voiceState = (a) => (!voicesOf(a).length ? '' : !a.voices.answer ? 'asks' : a.voices.answer.pick ? 'chosen' : 'other');
export const toHear = (l) => l.filter((a) => voiceState(a) === 'asks');
const chosenVoice = (a) => voicesOf(a).find((x) => x.id === a.voices.answer?.pick);
const PLAYS = { coming: ['dots', 'Getting'], playing: ['pause', 'Pause'], paused: ['play', 'Play'] };
const voiceBar = (a, x) => `<span class="vo-bar" data-voice-at="${a.id}:${x.id}" aria-hidden="true"><i></i></span>`;
/** st: what this voice is doing now: '', coming, playing or paused */
const playHtml = (a, x, st, small) => { const [i, word] = PLAYS[st] || PLAYS.paused; return `<button type="button" class="vo-play${st ? ` is-${st}` : ''}" data-voice="${a.id}:${x.id}" aria-label="${word} voice ${x.id}, ${esc(x.name)}">${icon(i)}${small ? `<b>${x.id}</b>${voiceBar(a, x)}` : ''}</button>`; };
/** In an entry's window: the line, and a row for every voice. st(x): what a voice is doing. few: after his choice only the chosen one, with a way to the others. */
export function voicesHtml(a, st = () => '', few = false) {
  const l = voicesOf(a), now = voiceState(a), v = a.voices;
  if (!l.length) return '';
  const one = few && chosenVoice(a);
  if (one) return `<div class="vo only${st(one) ? ` is-${st(one)}` : ''}">${playHtml(a, one, st(one))}<p><b>${esc(one.name)}</b><span>${v.line ? `“${esc(v.line)}”` : esc(one.about)}</span></p>${l.length > 1 ? `<button type="button" class="b quiet" data-voices-all="${a.id}">Other voices</button>` : ''}${voiceBar(a, one)}</div>`;
  const row = (x) => {
    const mine = v.answer?.pick === x.id, does = st(x), what = `voice ${x.id}, ${esc(x.name)}`;
    return `<li class="vo${mine ? ' mine' : now === 'asks' ? '' : ' quiet'}${does ? ` is-${does}` : ''}">${playHtml(a, x, does)}<p><b><i>${x.id}</i>${esc(x.name)}</b><span>${esc(x.about)}</span></p><button type="button" class="b" data-voice-pick="${a.id}:${x.id}" aria-pressed="${mine}" aria-label="${mine ? 'You chose' : 'Choose'} ${what}">${mine ? `${icon('check')}Chosen` : 'Choose'}</button>${voiceBar(a, x)}</li>`;
  };
  return `<h3>${now === 'asks' ? 'Choose a voice' : 'Voice'}</h3>${v.line ? `<p class="vo-line" dir="auto">“${esc(v.line)}”</p>` : ''}${v.means ? `<p class="vo-means">${esc(v.means)}</p>` : ''}<ol>${l.map(row).join('')}</ol>`;
}
/** Under the rows: none of these, with a note, and what he has said. writing: the note is open, line: what became of the last try. */
export function voiceNoteHtml(a, writing = false, line = '') {
  const now = voiceState(a), an = a.voices?.answer, key = `v${a.id}`;
  if (!now) return '';
  const said = now === 'chosen' ? `You chose voice ${an.pick}. You can still change it.` : now === 'other' ? `You want other voices${an.text ? `: “${an.text}”` : '.'}` : '';
  return (writing ? `<div class="reply"><textarea data-draft="${key}" rows="2" aria-label="What should be different?" placeholder="What should be different?" maxlength="600"></textarea><div class="acts"><button type="button" class="b go" data-voice-none="${a.id}">Send</button><button type="button" class="b quiet" data-cancel="${key}">Cancel</button></div></div>` : `<button type="button" class="b quiet" data-change="${key}">${now === 'other' ? 'Change the note' : 'None of these'}</button>`)
    + (line || said ? `<p class="ans" role="status">${esc(line || said)}</p>` : '');
}
/** On a card of the gallery: whether it still needs a voice, and a small button for each; after his choice only the chosen one. */
export function voiceRowHtml(a, st = () => '', line = '') {
  const now = voiceState(a), one = chosenVoice(a), plays = voicesOf(a).find((x) => st(x));
  if (!now) return '';
  if (isPerson(a)) return `${line ? `<p role="status">${esc(line)}</p>` : ''}<div role="group" aria-label="${esc(a.title)}, ${one ? 'the voice you chose' : 'voices'}">${(one ? [one] : voicesOf(a)).map((x) => playHtml(a, x, st(x), !one)).join('')}</div>`;
  const words = line || (plays ? `${plays.id}, ${plays.name}` : one ? `Voice ${one.id}, ${one.name}` : now === 'asks' ? 'Needs a voice' : 'You want other voices');
  return `<p class="g-now${now === 'asks' ? ' you' : ''}">${icon('voice')}<span>${esc(words)}</span></p><div role="group" aria-label="${esc(a.title)}, ${one ? 'the voice you chose' : 'voices'}">${(one ? [one] : voicesOf(a)).map((x) => playHtml(a, x, st(x), true)).join('')}</div>`;
}
/** The way to the turntable, for an entry that has a 3D model. */
export const hasModel = (a) => typeof a.model?.v === 'string';
/** The colours an entry comes in, the first as its file is. Fewer than two: none to choose from. */
export function looksOf(a) {
  const l = hasModel(a) ? list(a.model.looks).filter((x) => typeof x?.name === 'string' && /^#[0-9a-f]{6}$/.test(x.paint)) : [];
  return l.length > 1 ? l : [];
}
/** What the studio has to know about an entry's model besides its bytes. */
export const studioOf = (a) => ({ real: a.model.game, front: a.model.front, looks: looksOf(a), paint: a.model.paint });
/** Under the model: a round button per colour, the name of the chosen one, and all of them side by side. */
export const paintRowHtml = (looks, chosen, side) => (looks.length ? `<span class="v-dots">${looks.map((x, i) => `<button type="button" class="v-dot" data-paint="${i}" aria-pressed="${!side && i === chosen}" aria-label="${esc(x.name)}" title="${esc(x.name)}" style="--c:${x.paint}"></button>`).join('')}</span><span class="v-cname">${side ? 'All colours' : esc(looks[chosen]?.name || '')}</span><button type="button" class="v-side" data-lineup aria-pressed="${side}">Side by side</button>` : '');
const turn = (a) => (hasModel(a) ? `<button type="button" class="b turn" data-model="${a.id}">${icon('cube')}Turn it in 3D</button>` : '');
/** Which of the movements is the plain walk: 'Walk Loop' rather than 'Walk Turn Left'. */
export const walkOf = (moves) => { const l = list(moves).filter((x) => /walk/i.test(x)); return l.find((x) => !/turn|left|right|back|start|stop|lean/i.test(x)) || l[0] || ''; };
/** The entries with a model, in the order next and previous go through them: the chosen kind, or all when this one is not of it. */
export function modelOrder(l, group, id) {
  const all = l.filter(hasModel).sort((a, b) => a.id - b.id), mine = all.filter((a) => !group || a.group === group);
  return (mine.some((a) => a.id === id) ? mine : all).map((a) => a.id);
}
/** One button for every movement, in one row; the one that plays is marked. ready: the model is here, so they can be pressed. */
export function movesRowHtml(moves, playing, ready = true) {
  const l = moveList(moves);
  if (!l.length) return '<p class="muted">It has no movements.</p>';
  const now = playing || standing(moves);
  return l.map((m) => `<button type="button" data-move="${esc(m.name)}" aria-pressed="${m.name === now}"${ready ? '' : ' disabled'}>${esc(m.label)}</button>`).join('');
}
/** The sheet behind "Look": light, what is shown, and two things to add. facts: what is known about the model. on: { light, look, bones, person } */
export function lookHtml(facts, on) {
  const m = (x) => `${(x < .1 ? x.toFixed(2) : x.toFixed(1)).replace(/\.0$/, '')} m`, [x, y, z] = facts?.size || [];
  // a little sample before each word
  const one = (key, value, name, pressed) => `<button type="button" data-${key}="${value}" aria-pressed="${pressed}">${key === 'flip' ? icon(value) : `<i class="sample s-${value}" aria-hidden="true"></i>`}${name}</button>`;
  const row = (title, key, now, l) => `<div role="group" aria-label="${title}"><h3>${title}</h3><div>${Object.entries(l).map(([v, t]) => one(key, v, t, now === v)).join('')}</div></div>`;
  const flips = [facts?.bones ? one('flip', 'bones', 'Skeleton', !!on.bones) : '', facts?.size ? one('flip', 'person', 'A person beside it', !!on.person) : ''].join('');
  return row('Light', 'light', on.light, { day: 'Day', evening: 'Evening', night: 'Night' }) + row('Shown as', 'shown', on.look, { colour: 'Colours', clay: 'Only the shape', mesh: 'Mesh' })
    + (flips ? `<div role="group" aria-label="With"><h3>With</h3><div>${flips}</div></div>` : '')
    + (facts ? `<p class="v-facts">${facts.size ? `${m(Math.max(x, z))} long, ${m(Math.min(x, z))} wide, ${m(y)} high. ` : ''}${num(facts.tris).toLocaleString('en-IN')} triangles${facts.light ? ', fewer in this preview' : ''}.${facts.bones ? ` ${facts.bones} bones.` : ''}</p>` : '');
}
/** Every picture of an entry, concepts and assets: the rounds of pictures and what its pieces have made. */
export function picturesOf(a) {
  const asked = a.track.some((k) => k.side === 'concept' && k.yes);
  const shown = a.rounds.flatMap((r) => r.pics.map((p, k) => ({ key: `${r.n}.${k + 1}`, side: r.kind || (asked ? 'concept' : 'asset'), r, k: k + 1, p })));
  const tasks = [...new Set([...a.from, ...a.holds, ...a.track.flatMap((k) => k.ts)])], made = tasks.filter((t) => t.picture).map((t) => ({ key: `t${t.id}`, side: a.track.find((k) => k.ts.includes(t))?.side || 'asset', t }));
  return [...shown, ...made];
}
/** A picture with a short name of its own ("Moodboard", "Hair, front") is called that, else it is a version. */
const named = (x) => (x.p?.says && x.p.says.length <= (x.r?.pics.length === 1 ? 20 : 28) ? x.p.says : '');
const label = (x) => (x.t ? x.t.title : named(x) || `Version ${x.r.n}${x.r.pics.length > 1 ? `, picture ${x.k}` : ''}`);
/** Beside the model: the way back to 3D first, then the pictures, small. look: the picture that is shown, '' for the model. */
export function thumbsHtml(a, look, src) {
  const all = picturesOf(a).filter((x) => !x.t && !isModelShot(x));
  const one = (x) => `<button type="button" class="${x.side}" data-look="${esc(x.key)}" aria-pressed="${x.key === look}" aria-label="${x.side === 'concept' ? 'Concept' : 'Asset'} picture, ${label(x)}">${src(x) ? `<img src="${esc(src(x))}" alt="">` : '<span></span>'}</button>`;
  return all.length ? `<button type="button" class="v-3d" data-look="" aria-pressed="${!look}" aria-label="The model in 3D">${icon('cube')}<span>3D</span></button>${all.map(one).join('')}` : '';
}
/** A picture taken of the 3D model: it only stands in until the model itself is there. */
const isModelShot = (x) => /^Model,/.test(x.p?.says || '');
/** A picture in the place of the model, with what was said about it. */
export function shownHtml(a, look, src, now) {
  const x = picturesOf(a).find((p) => p.key === look);
  if (!x) return '';
  const big = src(x, true), words = x.t ? x.t.title : [x.r.says, x.p.says].filter(Boolean).join(' '), an = x.r?.answer;
  return `${big ? `<img src="${esc(big)}" alt="${esc(words)}">` : '<span class="muted">The picture is on its way.</span>'}<p>${x.side === 'concept' ? 'Concept' : 'Asset'}. ${esc(words)}${an ? ` <span class="said">${an.yes ? 'You said yes' : `You: “${esc(an.text)}”`}, ${esc(mins(now - an.at) === 'now' ? 'just now' : `${mins(now - an.at)} ago`)}</span>` : ''}</p>`;
}

/**
 * The round picture that stands for an entry: the one that waits for his yes, else the one he picked in the newest round he
 * said yes to, else the newest. What testers and workers make along the way never stands for it.
 */
export function face(a) {
  const newest = (l) => [...l].sort((x, y) => num(x.n) - num(y.n)).at(-1), rounds = list(a.rounds).filter((r) => list(r.pics).length);
  const r = (a.state === 'asks' && a.q) || newest(rounds.filter((x) => x.answer?.yes)) || newest(rounds.filter((x) => !/^(Model|Head|Hair|Body|Clothes),/.test(x.pics[0].says || ''))) || newest(rounds); // a set of a person never stands in for the face
  return r ? { art: a.id, round: r.n, pic: r.answer?.yes ? r.answer.pick || 1 : 1, at: r.at } : null;
}
const lower = (s) => (/^.[A-Z]/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));
const DOING = { testing: 'being tested', reviewing: 'being checked', fixing: 'being fixed' };
/** What is happening with it now, in one short sentence: [icon, words, class]. */
export function stateOf(a) {
  if (a.state === 'asks') return ['eye', 'Waits for your yes', 'you'];
  const w = wordsState(a), k = a.track, tasks = k.flatMap((x) => x.ts);
  if (w === 'choose') return ['choice', 'You choose what happens', 'you'];
  if (w === 'read') return ['edit', 'Read it, change what you like', 'you'];
  if (k.every((x) => x.st === 'done')) return ['check', 'In the game', 'in'];
  const asks = k.find((x) => x.wait);
  if (asks) return ['eye', asks.wait, 'you'];
  if (tasks.some((t) => t.status === 'owner')) return ['eye', 'Waits for you to check it', 'you'];
  const now = k.find((x) => x.st === 'now' && busy(x.ts));
  if (now) { const t = now.ts.find((x) => x.status === 'working'); return ['build', `${now.name}: ${t ? DOING[t.phase] || 'being worked on' : 'going into the game'}`, '']; }
  const stuck = k.find((x) => x.st !== 'done' && x.ts.some((t) => t.status === 'stuck'));
  if (stuck) return ['flag', `${stuck.name}: stuck for now`, ''];
  if (a.state === 'no') return ['edit', 'You asked for a change', ''];
  if (w === 'chosen') return ['check', `You chose: ${a.card.choices[a.card.choice]}`, ''];
  if (w === 'go' && !a.rounds.length) return ['check', 'You approved it, the pictures come next', ''];
  const part = k.find((x) => x.st === 'now');
  if (part) return ['dots', part.of > 1 ? `${part.name}: ${part.over} of ${part.of} done` : `${part.name}: under way`, ''];
  const next = k.find((x) => x.st !== 'done');
  return ['dots', k.some((x) => x.st === 'done') ? `Next: ${lower(next.name)}` : 'Not started yet', ''];
}
/** Rows that need him first, then what is worked on, then the rest, finished ones last. */
export const urgency = (a) => (stateOf(a)[2] === 'you' || a.track.some((k) => k.st === 'you') ? 0 : a.track.every((k) => k.st === 'done') ? 3 : a.track.some((k) => k.st === 'now') ? 1 : 2);
const SAID = { done: 'done', now: 'being worked on', you: 'waits for you', next: 'still to come' };
const PHASES = { concept: ['edit', 'Concept'], asset: ['cube', 'Asset'] };
const isA = (a) => `<span class="c-is">${icon(PHASES[a.phase][0])}${PHASES[a.phase][1]}</span>`;
/** The thread of steps, sewn as far as it is done. small: only the marks, the names are for a screen reader. */
export const trackHtml = (a, small = false) => `<span class="track${small ? ' small' : ''}" role="list">${a.track.map((k, i) => `<span role="listitem" class="k is-${k.st}${i && k.side === 'asset' && a.track[i - 1].side === 'concept' ? ' fold' : ''}"><i aria-hidden="true"></i><span class="${small ? 'sr' : 'k-n'}">${esc(k.name)}</span><span class="sr">, ${SAID[k.st]}</span></span>`).join('')}</span>`;
const count = (n, word) => (n ? plural(n, word) : `no ${word}s`);
export function sumLine(l, page = null) {
  const built = l.filter(isBuilt).length;
  if (page?.design) return `Everything planned and built: ${plural(l.length, 'design')}, ${built || 'none'} of them built.`;
  if (page) return `Only what is really built: ${plural(l.length, 'piece')}, ${l.filter((a) => a.track.every((k) => k.st === 'done')).length || 'none'} of them finished and in the game.`;
  const assets = l.filter((a) => a.phase === 'asset'), inGame = assets.filter((a) => a.track.every((k) => k.st === 'done')).length;
  const s = `${count(l.length - assets.length, 'concept')}, ${count(assets.length, 'asset')}${assets.length ? `, ${inGame || 'none'} of them in the game` : ''}`;
  return s[0].toUpperCase() + s.slice(1);
}
/** What is happening with it, in four words at most. */
export function shortState(a) {
  const [, , cls] = stateOf(a), w = wordsState(a), k = a.track;
  if (a.state === 'asks') return ['Waits for your yes', 'you'];
  if (w === 'choose') return ['You choose', 'you'];
  if (w === 'read') return ['Waits for you', 'you'];
  if (k.every((x) => x.st === 'done')) return ['In the game', 'in'];
  if (cls === 'you') return ['Waits for you', 'you'];
  const now = k.find((x) => x.st === 'now' && busy(x.ts));
  if (now) {
    const phase = now.ts.find((x) => x.status === 'working')?.phase, doing = DOING[phase];
    const by = [[/paint/i, 'painted'], [/shape|model|build/i, 'shaped'], [/mov|anim|rig/i, 'animated'], [/picture|photo|concept|sketch/i, 'drawn']].find(([r]) => r.test(now.name));
    return [doing ? `B${doing.slice(1)}` : `Being ${by ? by[1] : 'worked on'}`, ''];
  }
  if (k.some((x) => x.st !== 'done' && x.ts.some((t) => t.status === 'stuck'))) return ['Stuck for now', ''];
  if (a.state === 'no') return ['Change under way', ''];
  if (w === 'go' && !a.rounds.length) return ['Pictures come next', ''];
  return [k.some((x) => x.st === 'now') ? 'Under way' : k.some((x) => x.st === 'done') ? 'Waiting its turn' : 'Not started yet', ''];
}
export const PHASE_FILTERS = { '': 'Everything', concept: 'Concepts', asset: 'Assets', in: 'In the game' };
const inGame = (a) => a.track.every((k) => k.st === 'done');
const KINDS = ['level design', 'people', 'environment', 'vehicles', 'animals', 'weapons', 'props'];
const place = (g) => { const i = KINDS.indexOf(g.toLowerCase()); return g ? (i < 0 ? KINDS.length : i) : KINDS.length + 1; };
/** Should the card show the model itself? It does, unless a picture that is newer than the model waits for his yes. */
export function fromModel(a) {
  if (!hasModel(a) || isPerson(a)) return false; // a person is known by the face
  // a copy's version is the time it was made; a model of the game says nothing about when
  return !(a.state === 'asks' && a.q && !(num(a.q.at) < Number(a.model.v)));
}
/** What a picture taken from the model is filed under. The last number goes up when the pictures are taken differently. */
export const snapOf = (a) => `${a.model.v}.${a.model.front ?? ''}.${looksOf(a)[0]?.paint.slice(1) ?? ''}.2`;
/** Is there anything to look at? Else it only gets its name at the end of its group. */
export const seen = (a) => !!face(a) || hasModel(a) || voicesOf(a).length > 0;
/** The entries the gallery shows, by group, what needs him first. without: the one that is large at the top already. */
export function gallery(l, group = '', phase = '', without = 0, plain = false) {
  const all = l.filter((a) => a.id !== without && (!group || a.group === group) && (!phase || (phase === 'in' ? inGame(a) : phase === 'voice' ? voiceState(a) === 'asks' : phase === 'built' ? isBuilt(a) : phase === 'asks' ? a.state === 'asks' || ['read', 'choose'].includes(wordsState(a)) : phase === 'planned' ? !isBuilt(a) : a.phase === phase))).sort((a, b) => (plain ? 0 : urgency(a) - urgency(b)) || a.id - b.id);
  return [...new Set(all.map((a) => a.group))].sort((a, b) => place(a) - place(b) || a.localeCompare(b)).map((name) => { const mine = all.filter((a) => a.group === name); return { name, cards: mine.filter(seen), bare: mine.filter((a) => !seen(a)) }; });
}
/** The frames only: the pictures and the words under them are put in one by one, so that nothing flickers. */
/** page: { design } when Design and Art are two pages. In Design what is built leads to Art. */
const builtLink = (a) => `<a class="g-built" href="#art" data-built="${a.id}">${icon('cube')}See it built</a>`;
export function galleryHtml(l, group = '', phase = '', without = 0, page = null) {
  const all = gallery(l, group, phase, without, !!page);
  if (!all.length) return `<p class="muted">${phase === 'voice' ? 'No voice waits for you.' : l.length ? 'Nothing of this kind yet.' : 'No art yet.'}</p>`;
  return all.map((g) => `<section class="g-group">${g.name || all.length > 1 ? `<h2>${esc(g.name || 'Other')}</h2>` : ''}`
    + (g.cards.length ? `<ul class="g-grid${g.cards.every(isPerson) ? ' faces' : ''}">${g.cards.map((a) => `<li class="g-card ${isPerson(a) ? `person${page && !page.design ? ' real' : ''}` : page?.design ? 'person thing' : page ? (isBuilt(a) ? 'asset' : 'concept') : a.phase}" data-card="${a.id}"><button type="button" data-art="${a.id}"${hasModel(a) && !isPerson(a) && !page?.design ? ' data-alive' : ''}><span class="g-pic" data-see="${a.id}"><span class="g-wait">${esc(a.title)}</span></span><span class="g-under" data-tile="${a.id}"></span></button>${page?.design && isBuilt(a) ? builtLink(a) : ''}${looksOf(a).length && !page?.design ? `<div class="g-dots" role="group" aria-label="${esc(a.title)}, colours">${looksOf(a).map((x, i) => `<button type="button" data-art="${a.id}" data-dot="${i}" aria-label="${esc(a.title)} in ${esc(x.name)}" title="${esc(x.name)}" style="--c:${x.paint}"></button>`).join('')}</div>` : ''}${voicesOf(a).length ? `<div class="g-voice" data-voices="${a.id}"></div>` : ''}</li>`).join('')}</ul>` : '')
    + (g.bare.length ? `<div class="g-bare"><h3>Still without a picture</h3><ul>${g.bare.map((a) => `<li><button type="button" class="${a.phase}${!page && stateOf(a)[2] === 'you' ? ' you' : ''}" data-art="${a.id}">${!page && stateOf(a)[2] === 'you' ? icon('eye') : ''}${esc(a.title)}<span class="sr">, ${PHASES[a.phase][1]}, ${shortState(a)[0]}</span></button>${page?.design && isBuilt(a) ? builtLink(a) : ''}</li>`).join('')}</ul></div>` : '')
    + '</section>').join('');
}
/** Under the picture: the name, the thread of steps, and a few words about now. */
/** page: with Design and Art apart, nothing under a picture asks him for something, except among the questions. */
export function underHtml(a, page = null) {
  const quiet = page && !page.asks;
  if (isPerson(a)) { const v = voiceState(a), [w, c] = shortState(a), needs = a.state === 'no' ? 'New face coming' : v === 'asks' ? 'Needs a voice' : v === 'other' ? 'Waits for other voices' : c === 'you' ? w : ''; const rough = page && !page.design && !list(a.track).every((k) => k.st === 'done'); return `<b>${esc(a.title)}</b>${rough ? '<span>Not finished yet</span>' : needs && !quiet ? `<span>${esc(needs)}</span>` : ''}`; }
  if (page?.design) { const [w, c] = shortState(a); return `<b>${esc(a.title)}</b>${page.asks && c === 'you' ? `<span>${esc(w)}</span>` : ''}`; }
  const [words, cls] = shortState(a), n = picturesOf(a).filter((x) => !x.t).length;
  return `<span class="g-top"><b>${esc(a.title)}</b>${page ? '' : isA(a)}</span>${trackHtml(a, true)}<span class="g-now${cls ? ` ${cls}` : ''}">${quiet && cls === 'you' ? '' : words}${n > 1 ? `<span class="g-many">${n} pictures</span>` : ''}</span>`;
}

export const groups = (l) => [...new Set(l.map((a) => a.group).filter(Boolean))].sort((a, b) => a.localeCompare(b));
const rank = (a) => (a.state === 'asks' ? 0 : ['read', 'choose'].includes(wordsState(a)) ? 1 : { no: 2, made: 3, yes: 4 }[a.state]);
// what came within the same quarter of an hour stays in the order it was made in
const quarter = (a) => Math.floor(num(face(a)?.at) / 9e5);
export const wall = (l, group = '') => l.filter((a) => !group || a.group === group).sort((a, b) => rank(a) - rank(b) || quarter(b) - quarter(a) || a.id - b.id);

export const shape = (l, on, page = null) => [page?.design ? 'design' : 'art', on ? true : waiting(l).length > 0, on?.id, on?.q.n, on?.q.pics.length, l.length > 0];
/** The questions of a page. With Design and Art apart, they are only shown when he asks for them (page.asks). */
export const askedOn = (l, page) => waiting(l).filter((a) => asksHere(a, page.design));
export const waitingOn = (l, page = null) => (!page ? waiting(l) : page.asks ? askedOn(l, page) : []);
export function pageHtml(s, l, group, on, page = null) {
  const n = waitingOn(l, page).length, r = page ? 0 : toRead(l).length;
  return `<header class="s-head g-head"><h1>${page?.design ? 'Design' : 'Art'}</h1><p>${n ? `<b>${plural(n, 'picture')} ${n === 1 ? 'waits' : 'wait'} for your yes.</b> ` : ''}${r ? `<b>${plural(r, 'card')} ${r === 1 ? 'waits' : 'wait'} for you.</b> ` : ''}<span data-part="hear"></span><span data-part="sum"></span></p></header>`
    + (on ? `<section class="screen" aria-label="Waiting for your yes"><div class="s-film"><button type="button" class="s-big" data-art="${on.id}" data-part="big" aria-label="Open ${esc(on.title)}"></button>${on.q.pics.length > 1 ? `<div class="s-pick${on.card?.looks ? ' tall' : ''}" role="group" aria-label="Choose one" data-part="pick"></div>` : ''}</div><div class="s-say"><h2>${esc(on.title)}</h2><p class="s-words">${esc(on.q.says)}</p>${turn(on)}<div data-part="facts"></div><div data-part="answer"></div><div class="g-voice" data-part="voices"></div></div></section>` : '')
    + (n > 1 ? '<div class="s-more" data-part="more"></div>' : '')
    + (l.length ? '<div class="g-filters"><div class="g-filter" role="group" aria-label="Which kind" data-part="kinds"></div><div class="g-filter" role="group" aria-label="How far" data-part="phases"></div></div>' : '')
    + '<div class="gallery" data-part="gallery"></div>'
    + '<details class="stitch happened"><summary>What happened</summary><div data-part="happened"></div></details>';
}
export const kindsHtml = (l, group) => { const g = groups(l); return g.length < 2 ? '' : [['', 'All kinds', l.length], ...[...g].sort((a, b) => place(a) - place(b) || a.localeCompare(b)).map((x) => [x, x, l.filter((a) => a.group === x).length])].map(([id, name, n]) => `<button type="button" data-kind="${esc(id)}" aria-pressed="${id === group}">${esc(name)} <span>${n}</span></button>`).join(''); };
/** voices: is there anything to listen to? Then he can also see only who still needs a voice. */
export const phasesHtml = (phase, voices = false, page = null, asks = 0) => Object.entries({ ...(page ? { ...(page.design ? { '': 'Everything', planned: 'Not built yet', built: 'Built' } : { '': 'Everything', in: 'In the game' }), ...(asks ? { asks: `Waits for you ${Number(asks)}` } : {}) } : PHASE_FILTERS), ...(voices ? { voice: 'Needs a voice' } : {}) }).map(([id, name]) => `<button type="button" data-phase="${id}" aria-pressed="${id === phase}">${name}</button>`).join('');
/** From the card up to where he can say yes, or choose one of several. */
const toScreen = (a) => `<div class="acts"><button type="button" class="b yes" data-screen="${a.id}" data-up>${a.q.pics.length > 1 ? `See all ${a.q.pics.length} and choose` : 'Look and say yes'}</button></div>`;
/** The words of one card, in the entry's window. editing: its details are open, line: what became of the last try. Boxes are named c<entry>:<detail>. */
/** A person's window: face, head and hair, and on the right the body, or the 3D model as soon as there is one. */
export const bodyOf = (a) => setsOf(a).find((g) => g.name === 'Body')?.l[0].x || null;
/** Somebody with a face and a card that is done: on the wall by the face, also once there is a 3D model. */
export const isPerson = (a) => a.state !== 'asks' && list(a.rounds).some((r) => r.pics.length) && list(a.card?.details).some((d) => d.name === 'Face') && !['read', 'choose', 'go'].includes(wordsState(a));
const SEEN = new Set('Age Height Build Face Hair'.split(' ')); // what a picture shows, or what stands at the top. The words stay in the swarm for whoever builds the model.
/** open: the notes of a person are unfolded. */
export function cardHtml(a, editing = false, line = '', live = true, open = false, design = false) {
  if (design && !isPerson(a) && !editing && a.card && a.state !== 'asks' && !['read', 'choose', 'go'].includes(wordsState(a))) {
    const fold = `<button type="button" class="p-notes" data-notes="${a.id}" aria-expanded="${open}"><span>Notes</span>${icon('right')}</button>`;
    return fold + (open || line ? cardHtml({ ...a, card: { ...a.card, role: '' } }, false, line, live) : '');
  }
  if (isPerson(a) && !editing) {
    const l = a.card.details.filter((d) => !SEEN.has(d.name)), say = line || (a.card.sent ? 'Saved.' : ''), foot = say ? `<p class="ans" role="status">${esc(say)}</p>` : '';
    if (!l.length) return foot;
    return `<button type="button" class="p-notes" data-notes="${a.id}" aria-expanded="${open}"><span>Clothes and movement</span>${icon('right')}</button>${open ? `<dl>${l.map((d) => `<div><dt>${esc(d.name)}</dt><dd>${esc(d.text)}</dd></div>`).join('')}</dl>${a.card.sent ? '' : `<div class="acts"><button type="button" class="b" data-card-edit="${a.id}">${icon('edit')}Change the notes</button></div>`}` : ''}${foot}`;
  }
  const only = isPerson(a) ? (d) => !SEEN.has(d.name) : () => true;
  const c = a.card, w = wordsState(a), key = `c${a.id}`, box = (n, name, text) => `<label><span>${esc(name)}</span><textarea data-draft="${key}:${n}" rows="1" maxlength="600">${esc(text)}</textarea></label>`;
  const make = c?.looks ? `the ${c.looks === 1 ? 'picture' : `${c.looks} pictures`}${c.credits ? `, ${plural(c.credits, 'credit')}` : ''}` : '', said = line || (c?.sent ? 'Saved.' : live ? '' : 'The laptop isn’t connected right now, so nothing can be sent.');
  const foot = said ? `<p class="ans" role="status">${esc(said)}</p>` : '';
  if (!c) return foot;
  const role = c.role ? `<p class="c-role">${esc(c.role)}</p>` : '';
  if (editing) return `${isPerson(a) ? '' : role}<div class="c-edit">${c.details.map((d, n) => (only(d) ? box(n, d.name, d.text) : '')).join('')}${c.details.some((d) => d.name === 'Anything else') ? '' : box(c.details.length, 'Anything else', '')}</div><div class="acts"><button type="button" class="b go" data-card-save="${a.id}">Save</button>${w === 'read' || w === 'go' ? `<button type="button" class="b yes" data-card-make="${a.id}">Save and make ${esc(make)}</button>` : ''}<button type="button" class="b quiet" data-card-cancel="${a.id}">Cancel</button></div>${foot}`;
  const dl = c.details.length ? `<dl>${c.details.map((d) => `<div><dt>${esc(d.name)}</dt><dd>${esc(d.text)}</dd></div>`).join('')}</dl>` : '';
  return `${role}${dl}${a.state === 'asks' && a.q ? toScreen(a) : c.sent ? '' : `${w === 'choose' ? `<div class="c-ways">${c.choices.map((x, n) => `<button type="button" class="b" data-card-way="${a.id}" data-way="${n}">${esc(x)}</button>`).join('')}</div>` : ''}<div class="acts">${w === 'read' ? `<button type="button" class="b yes" data-card-go="${a.id}">${icon('check')}Make ${esc(make)}</button>` : ''}<button type="button" class="b" data-card-edit="${a.id}">${icon('edit')}Change the details</button></div>`}${foot}`;
}
/** What he wrote into the boxes of a card, one text per detail and one for anything else. null: he changed nothing. */
export function cardTexts(a, drafts) {
  const d = a.card.details, at = (n) => drafts.get(`c${a.id}:${n}`), texts = d.map((x, n) => at(n) ?? x.text), more = (at(d.length) || '').trim();
  return more || d.some((x, n) => texts[n].trim() !== x.text) ? (more ? [...texts, more] : texts) : null;
}
export const moreHtml = (l, on, page = null) => waitingOn(l, page).map((a) => `<button type="button" data-screen="${a.id}" aria-pressed="${a.id === on.id}">${esc(a.title)}</button>`).join('');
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
    const v = a.voices?.answer;
    if (v?.at) out.push({ at: v.at, icon: v.pick ? 'check' : 'edit', art: a.id, text: v.pick ? `You chose a voice for ${a.title}: ${chosenVoice(a)?.name}.` : `You want other voices for ${a.title}${v.text ? `: “${v.text}”` : '.'}` });
    if (a.card?.go) out.push({ at: a.card.at, icon: 'check', art: a.id, text: `You approved the words for ${a.title}.` });
    for (const t of [...a.from, ...a.holds]) if (t.status === 'done' && t.finished) out.push({ at: t.finished, icon: 'merge', art: a.id, text: `“${t.title}” went into the game.` });
  }
  return out.sort((a, b) => b.at - a.at).filter((x, i, all) => all.findIndex((y) => y.text === x.text && y.at === x.at) === i).slice(0, most);
}
export function storyHtml(l, now) {
  const all = story(l);
  return all.length ? `<ol class="feed">${all.map((x) => `<li>${icon(x.icon)}<button type="button" data-art="${x.art}">${esc(x.text)}</button><time>${esc(new Date(x.at).toDateString() === new Date(now).toDateString() ? clock(x.at) : dayName(x.at, now))}</time></li>`).join('')}</ol>` : '<p class="muted">Nothing yet.</p>';
}
/** The pictures of a person in sets: "Head, front" and "Head, sides and back" belong together, the front first. */
export function setsOf(a) {
  const sets = new Map();
  for (const x of picturesOf(a).filter((x) => !x.t)) {
    const [set, ...rest] = (x.p.says || '').split(', '), short = set && set.length <= 20, name = short ? set : 'Face';
    if (!sets.has(name)) sets.set(name, []);
    sets.get(name).push({ x, name: short ? rest.join(', ') : '' });
  }
  const order = 'Face Model Head Hair Body Clothes'.split(' '), at = (name) => (order.indexOf(name) + 1 || 9);
  return [...sets].map(([name, l]) => ({ name, l: l.sort((p, q) => /^front/i.test(q.name) - /^front/i.test(p.name)) })).sort((p, q) => at(p.name) - at(q.name));
}
/** How wide a strip is for its height, from the number of heads on it, so that the strips fill their column exactly. */
const wideOf = (g) => { if (g.name === 'Body') return 1.5; if (g.name === 'Model') return 2.369; const says = g.l[0].name, n = (/front/.test(says) ? 1 : 0) + (/sides/.test(says) ? 2 : 0) + (/back/.test(says) ? 1 : 0) + (/top/.test(says) ? 1 : 0); return Math.max(.75, n * (g.name === 'Head' ? .779 : .584)); };
/** A person: one large picture, the sets of pictures beside it, and the voice. */
function portraitHtml(s, a, look, src) {
  const all = picturesOf(a), on = all.find((x) => x.key === look) || all.find((x) => !x.t), big = on && src(on, true), age = a.card.details.find((d) => d.name === 'Age')?.text, up = (x) => x[0].toUpperCase() + x.slice(1);
  const where = setsOf(a).flatMap((g) => g.l.map((p) => ({ ...p, set: g.name }))).find((p) => p.x.key === on.key), title = where ? `${where.set}${where.name ? `, ${where.name}` : ''}` : on.t?.title || '';
  const face = !where || where.set === 'Face', model = hasModel(a), sets = setsOf(a).filter((g) => !(model && g.name === 'Model')).map((g) => ({ ...g, l: g.l.filter((p) => !(face && p.x.key === on.key)) })).filter((g) => g.l.length); // the face is the large one until he taps another
  const tall = face ? sets.filter((g) => g.name === 'Body') : [], strips = sets.filter((g) => !tall.includes(g)); // the body stands beside the strips; a tap shows all its sides
  const shot = model && all.find(isModelShot), lacks = /Still missing: [^.]*/.exec(shot ? shot.r.says : '')?.[0], sheet = bodyOf(a), turns = model && face; // the model stands where the body stood; the body's sheet is one tap away
  const row = (l) => l.map((g) => `<section style="--w:${wideOf(g).toFixed(3)}"><h3${g.name === 'Model' ? ' class="low"' : ''}>${esc(g.name)}${g.name === 'Model' && g.l[0].name ? `, ${esc(g.l[0].name)}` : ''}</h3><ul>${g.l.map((p) => tile(p, g.name, g.l.length === 1)).join('')}</ul></section>`).join('');
  const tile = ({ x, name }, set, alone) => `<li><button type="button" data-look="${esc(x.key)}" aria-pressed="${x.key === on.key}" aria-label="${esc(set)}${name ? `, ${esc(name)}` : ''}">${src(x) ? `<img src="${esc(src(x))}" alt="">` : '<span class="p-wait"></span>'}${name && !alone ? `<span>${esc(up(name))}</span>` : ''}</button></li>`;
  const work = [...new Set([...a.from, ...a.holds, ...a.track.flatMap((k) => k.ts)])], [i, words, cls] = stateOf(a);
  return `<header class="p-top"><h2 id="piece-title">${esc(a.title)}</h2>${age ? `<span>${/^\d+$/.test(age) ? `${age} years old` : esc(age)}</span>` : ''}${a.card.role ? `<p class="p-role">${esc(a.card.role)}</p>` : ''}<button type="button" class="p-x" data-close aria-label="Close">${icon('close')}</button></header>`
    + `<div class="p-cols${!sets.length && !turns ? ' single' : face ? '' : ' whole'}${tall.length || turns ? ' tall' : ''}${tall.length && !turns ? ' sides' : ''}" style="${face ? '' : `--big:${wideOf(sets.find((g) => g.name === where.set)).toFixed(3)};`}--sum:${strips.reduce((n, g) => n + 1 / wideOf(g), 0).toFixed(3)}"><figure class="p-big">${big ? `<img src="${esc(big)}" alt="${esc(`${a.title}: ${title}`)}">` : '<span class="muted">The picture is on its way.</span>'}</figure>`
    + `<div class="p-sets">${row(strips)}</div>${turns ? `<div class="p-sets p-body p-3d" data-3d><h3>3D</h3><div class="p-about">${lacks ? `<p>${esc(lacks)}</p>` : ''}${sheet ? `<button type="button" data-look="${esc(sheet.key)}">Picture</button>` : ''}</div></div>` : tall.length ? `<div class="p-sets p-body">${row(tall)}</div>` : ''}</div>`
    + `<div class="p-bar"><div class="voices" data-part="voices"></div><div class="e-words" data-part="words"></div><div class="p-way">${trackHtml(a, true)}<p class="a-state ${cls}">${icon(i)}${esc(words)}</p></div></div>${work.length ? `<ul class="in-room">${work.map((t) => pieceRow(t, s)).join('')}</ul>` : ''}`;
}
/** A design that is no person: every picture of it at once, as large as fits, and nothing else until he unfolds the notes. A tap shows one picture large, another tap all of them. */
function allHtml(s, a, look, src) {
  const all = picturesOf(a).filter((x) => !x.t), first = face(a), front = (x) => first && x.r.n === first.round && x.k === first.pic, l = [...all.filter(front), ...all.filter((x) => !front(x))], on = l.find((x) => x.key === look), shown = on ? [on] : l;
  const big = (x) => (on || l.length < 7 ? src(x, true) : src(x)), work = [...new Set([...a.from, ...a.holds, ...a.track.flatMap((k) => k.ts)])], [i, words, cls] = stateOf(a);
  return `<header class="p-top"><h2 id="piece-title">${esc(a.title)}</h2>${a.card?.role ? `<p class="p-role">${esc(a.card.role)}</p>` : ''}<button type="button" class="p-x" data-close aria-label="Close">${icon('close')}</button></header>`
    + (shown.length ? `<div class="p-all">${shown.map((x) => `<button type="button" data-look="${on ? '' : esc(x.key)}" aria-label="${on ? 'All pictures' : `${esc(named(x) || a.title)}, larger`}"${l.length < 2 ? ' disabled' : ''}>${big(x) ? `<img src="${esc(big(x))}" alt="">` : '<span class="p-wait"></span>'}${named(x) ? `<span>${esc(named(x))}</span>` : ''}</button>`).join('')}</div>` : '<p class="muted">No concept picture yet.</p>')
    + `<div class="p-bar"><div class="voices" data-part="voices"></div><div class="e-words" data-part="words"></div><div class="p-way">${trackHtml(a, true)}<p class="a-state ${cls}">${icon(i)}${esc(words)}</p></div></div>${work.length ? `<ul class="in-room">${work.map((t) => pieceRow(t, s)).join('')}</ul>` : ''}`;
}
/** How high the pictures can be so that all of them fit into a space. ratios: width by height of each. They stand in rows, in their order. */
export function fitRows(ratios, width, height, gap = 10, least = 96) {
  const used = (h) => { let rows = 1, x = 0, most = 0; for (const r of ratios) { const w = Math.min(width, r * h); if (x && x + gap + w > width + .5) { rows += 1; x = 0; } x += (x ? gap : 0) + w; most = Math.max(most, x); } return { high: rows * h + (rows - 1) * gap, most }; };
  let h = Math.floor(height);
  while (h > least && (used(h).high > height || ratios.some((r) => r * h > width))) h -= 2;
  return { h: Math.max(h, least), width: Math.ceil(used(Math.max(h, least)).most) + 1 };
}
/** One entry in the window: its newest picture large, the concept and asset pictures apart, and every step with its pieces. */
/** A level in Design: the one design that was chosen, large, and beside it what he does there. A tap on the drawing makes it bigger than the window. url: the page with its older versions. */
/** A level's text. Lines are parted by ' ¶ ': '# ' a heading, '1. ' a step, '+ Name: what' a choice, anything else plain. Steps and choices that follow each other make one list. */
export const tellHtml = (says) => { let out = '', open = ''; const to = (k) => { if (open !== k) { out += (open ? `</${open}>` : '') + (k ? `<${k}>` : ''); open = k; } };
  for (const l of (says || '').split(' ¶ ').filter(Boolean)) { const c = /^\+ ([^:]+): (.+)$/.exec(l);
    if (c) { to('dl'); out += `<div><dt>${esc(c[1])}</dt><dd>${esc(c[2])}</dd></div>`; } else if (l.startsWith('1. ')) { to('ol'); out += `<li>${esc(l.slice(3))}</li>`; }
    else { to(''); out += l.startsWith('# ') ? `<h3>${esc(l.slice(2))}</h3>` : `<p>${esc(l)}</p>`; } }
  to(''); return out; };
function levelHtml(a, look, src, url) {
  const f = face(a), x = f && picturesOf(a).find((p) => !p.t && p.r.n === f.round && p.k === f.pic), big = x && src(x, true), zoom = !!x && look === x.key;
  return `<header class="p-top"><h2 id="piece-title">${esc(a.title)}</h2><button type="button" class="p-x" data-close aria-label="Close">${icon('close')}</button></header>`
    + `<div class="p-level${zoom ? ' zoom' : ''}">${x ? `<button type="button" class="p-plan" data-look="${zoom ? '' : esc(x.key)}" aria-label="${zoom ? 'Show the whole drawing' : 'Make the drawing larger'}">${big ? `<img src="${esc(big)}" alt="The level from above">` : '<span class="p-wait"></span>'}</button>` : '<p class="muted">No drawing yet.</p>'}`
    + `<div class="p-tell">${tellHtml(x?.r.says)}${url ? `<a href="${esc(url)}#level-${slug(a.title)}" target="_blank" rel="noopener noreferrer">Older versions</a>` : ''}</div></div>`;
}
export function entryHtml(s, a, look, src, now, design = false, url = '') {
  if (design && isLevel(a)) return levelHtml(a, look, src, url);
  if (isPerson(a)) return portraitHtml(s, a, look, src);
  if (design) return allHtml(s, a, look, src);
  const [i, words, cls] = stateOf(a), model = hasModel(a);
  const tasks = [...new Set([...a.from, ...a.holds, ...a.track.flatMap((k) => k.ts)])];
  const all = picturesOf(a), on = all.find((x) => x.key === look) || null, big = on && !model && src(on, true);
  const strip = (side, title, none) => { const l = all.filter((x) => !x.t && x.side === side); return `<div class="strip-of ${side}"><h3>${title}</h3>${l.length ? `<div class="s-pick${a.card?.looks && side === 'concept' ? ' tall' : ''}" role="group" aria-label="${title} pictures">${l.map((x) => `<button type="button" data-look="${esc(x.key)}" aria-pressed="${x === on}"><span class="shot">${src(x) ? `<img src="${esc(src(x))}" alt="">` : ''}</span><span>${esc(label(x))}</span></button>`).join('')}</div>` : `<p class="muted">${none}</p>`}</div>`; };
  const pieces = (l) => (l.length ? `<ul class="in-room">${l.map((t) => pieceRow(t, s)).join('')}</ul>` : ''), rest = tasks.filter((t) => !a.track.some((k) => k.ts.includes(t)));
  const cap = (x) => x[0].toUpperCase() + x.slice(1);
  const steps = `<div class="e-steps">${model ? '' : '<div class="voices" data-part="voices"></div>'}<div class="e-words" data-part="words"></div><h3>Steps</h3><ol class="steps">${a.track.map((k) => `<li class="is-${k.st}"><i aria-hidden="true"></i><p><b>${esc(k.name)}</b><span>${cap(SAID[k.st])}</span></p>${k.wait ? `<p class="wait">${esc(k.wait)}</p>` : ''}${pieces(k.ts)}</li>`).join('')}</ol>${rest.length ? `<h3>Other pieces</h3>${pieces(rest)}` : ''}</div>`;
  const state = `${isA(a)}<p class="a-state ${cls}">${icon(i)}${esc(words)}</p>`;
  const made = all.filter((x) => x.t), coming = made.length ? `<div class="strip-of coming"><h3>How it is coming along</h3><div class="s-pick" role="group" aria-label="How it is coming along">${made.map((x) => `<button type="button" data-look="${esc(x.key)}" aria-pressed="${x.key === look}"><span class="shot">${src(x) ? `<img src="${esc(src(x))}" alt="">` : ''}</span><span>${esc(label(x))}</span></button>`).join('')}</div></div>` : '';
  if (model) return `${state}${steps}${coming}`;
  return `<h2 id="piece-title">${esc(a.title)}</h2>${state}<div class="e-cols"><div class="e-pics">${on ? `<span class="shot large ${on.side}">${big ? `<img src="${esc(big)}" alt="${esc(on.t ? on.t.title : on.r.says)}">` : 'The picture is on its way.'}</span><p>${esc(on.t ? on.t.title : [on.r.says, named(on) ? '' : on.p.says].filter(Boolean).join(' '))}</p>${on.r?.answer ? `<p class="said">${on.r.answer.yes ? 'You said yes' : `You: “${esc(on.r.answer.text)}”`}, ${esc(mins(now - on.r.answer.at) === 'now' ? 'just now' : `${mins(now - on.r.answer.at)} ago`)}</p>` : ''}` : ''}${strip('concept', 'Concept', 'No concept picture yet.')}</div>`
    + `${steps}<div class="e-all">${strip('asset', 'Asset', 'Nothing built to show yet.')}${coming}</div></div>`;
}
/** The picture the window opens with. */
export const firstLook = (a) => { const f = face(a); return !f ? '' : f.task ? `t${f.task}` : `${f.round}.${f.pic}`; };
