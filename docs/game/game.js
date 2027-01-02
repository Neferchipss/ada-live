// One project's own page. It opens the same sealed feed as the main dashboard and shows the project that has a page.
import * as M from '../model.mjs?v=sm-52';
import * as D from '../draw.mjs?v=sm-52';
import * as P from '../project.mjs?v=sm-52';
import * as S from '../stats.mjs?v=sm-52';
import * as A from '../art.mjs?v=sm-52';
import * as L from '../devlog.mjs?v=sm-52';
import { asArt, asDesign, isBuilt, isShown, levelPage } from '../design.mjs?v=sm-52';
import { researchHtml } from '../research.mjs?v=sm-52';
import { filmStore } from './films.mjs?v=sm-52';
import { openFeed } from './feed.mjs?v=sm-52';
import { modelStore } from './models.mjs?v=sm-52';
import { thumbStore } from './thumbs.mjs?v=sm-52';
import { viewer } from './viewer.mjs?v=sm-52';
import { voicePlayer } from './voices.mjs?v=sm-52';
import { standing, travels } from '../moves.mjs?v=sm-52';

const { esc, icon, mins } = D, $ = (s) => document.querySelector(s);
let feed = null, models = null, thumbs = null, view3d = null, voices = null, films = null, data = null, now = 0, newsShown = 8, peek = null, replying = '', busy = '', picBusy = false, dressed = '', area = '', allNotes = false, drawnAt = 0, kind = '', phase = '', screen = 0, editing = 0, goBuilt = 0;
const gone = new Map(), drafts = new Map(), said = new Map(), pics = new Map(), picks = new Map(), answered = new Map(), changed = new Map(), voiced = new Map(), shown = new Map(); // shown: day -> what is large there, pics: picture -> { at, src, asked }, answered: art and version -> yes or no, changed: art -> its card as he sent it, voiced: art -> the voice he chose here
const inView = new Set(); // tasks whose picture in the long row can be seen right now

function put(el, html) {
  if (!el || el.drawn === html) return false;
  let back = null;
  const a = document.activeElement;
  if (a && a !== el && el.contains?.(a)) for (const at of a.attributes || []) if (at.name.startsWith('data-')) { back = `[${at.name}="${CSS.escape(at.value)}"]`; break; }
  el.drawn = html; el.innerHTML = html;
  if (back) el.querySelector(back)?.focus({ preventScroll: true });
  return true;
}
const text = (el, s) => { if (el && el.textContent !== s) el.textContent = s; };
const ago = (t) => { const m = mins(Date.now() - t); return m === 'now' ? 'just now' : `${m} ago`; };

/** The entries as the open page shows them: concepts in Design, the real thing in Art. With what he has just answered here. A chosen voice is taken from the laptop again a little after it was saved. */
function itemsOf(s) {
  for (const [k, x] of voiced) if (x.sure && Date.now() - x.sure > 20e3) voiced.delete(k);
  const l = A.items(s, answered, changed, voiced).filter(isShown), { design, art } = where();
  return design ? l.map(asDesign) : art ? l.map(asArt) : l;
}
/** #art, #design, #devlog, #research, #stats, #name and #name/stats: which project, and which of its pages. */
export function where(hash = location.hash) {
  const [a, b] = decodeURIComponent((hash || '').slice(1)).split('/');
  const own = ['stats', 'art', 'design', 'devlog', 'research'].includes(a), view = own ? a : b;
  return { name: own ? '' : a, stats: view === 'stats', art: view === 'art', design: view === 'design', devlog: view === 'devlog', research: view === 'research' };
}
/** The project this page is about: the one named after # in the address, or else the one that is running. */
export function project() {
  const all = M.swarms(data).filter((s) => s.page), { name } = where();
  return all.find((s) => s.id === name) || all.find((s) => s.running) || all[0] || null;
}
function dress(s) {
  const key = JSON.stringify(s?.page.look || {});
  if (key === dressed) return;
  dressed = key;
  const root = document.documentElement, { vars, fonts } = P.lookOf(s?.page);
  for (const k of ['ground', 'ink', 'dim', 'night', 'lamp', 'paper', 'display-font', 'text-font']) vars[`--${k}`] ? root.style.setProperty(`--${k}`, vars[`--${k}`]) : root.style.removeProperty(`--${k}`);
  $('meta[name="theme-color"]')?.setAttribute('content', vars['--ground'] || '#15141a');
  if (fonts.length && !$('#own-fonts')) { const l = document.createElement('link'); l.id = 'own-fonts'; l.rel = 'stylesheet'; l.href = P.fontAddress(fonts); document.head.appendChild(l); }
}
/** The newest picture of a task, asked from the laptop one at a time. '' until it is here. */
const picture = (s, t) => (t?.picture ? fetched(`${s.id}:${t.id}`, t.picture, { swarm: s.id, task: t.id }) : '');
/** One small picture as the store knows it. x: { art, round, pic } or { task }. null: there is none to ask for. */
function itemOf(s, x) {
  if (x?.task) { const t = s.tasks.find((y) => y.id === x.task); return t?.picture ? { key: `${s.id}:t${t.id}`, v: t.picture, swarm: s.id, cmd: [0, t.id] } : null; }
  // the pictures of a person come in their own shape since version 2
  const own = x && s.art?.find((a) => a.id === x.art)?.card?.details?.some((d) => d.name === 'Face');
  return x ? { key: `${s.id}:a${x.art}.${x.round}.${x.pic}`, v: own ? 2 : s.art?.find((a) => a.id === x.art)?.rounds?.find((r) => r.n === x.round && r.at > 1798890000000)?.at || 1, swarm: s.id, cmd: [x.art, x.round, x.pic] } : null;
}
const wants = new Map(); // the pictures this drawing of the page would like, the most wanted first
const flushWants = () => { if (wants.size) thumbs.want([...wants.values()]); };
/** One picture of the art page. big: the large one, the small one stands in until it is here. */
function artPicture(s, x, big = false) {
  const item = itemOf(s, x);
  if (!item) return '';
  wants.set(item.key, item);
  const small = thumbs.src(item.key);
  if (!big) return small;
  const t = x.task && s.tasks.find((y) => y.id === x.task);
  return (t ? fetched(`${s.id}:${t.id}:big`, t.picture, { swarm: s.id, task: t.id, big }) : fetched(`${item.key}:big`, 1, { swarm: s.id, art: x.art, round: x.round, pic: x.pic, big })) || small;
}
function fetched(k, at, cmd) {
  const had = pics.get(k) || { at: 0, src: '', asked: 0 };
  if (had.at !== at && !picBusy && feed.isLive() && Date.now() - had.asked > 12e3) {
    picBusy = true; had.asked = Date.now(); pics.set(k, had);
    feed.ask({ type: 'swarm-picture', ...cmd }).then((r) => { if (r.ok && /^[A-Za-z0-9+/=]+$/.test(r.jpg || '')) Object.assign(had, { at: cmd.art ? at : r.at, src: `data:image/jpeg;base64,${r.jpg}` }); }).catch(() => {}).finally(() => { picBusy = false; render(); });
  }
  return had.src;
}

const EVENT_ICON = { merged: 'merge', finished: 'check', approved: 'eye', work: 'build', plan: 'choice', planner: 'choice', split: 'choice', pause: 'pause', start: 'play', resume: 'play', stop: 'pause', problem: 'flag', failed: 'flag', stuck: 'flag', 'sent back': 'edit' };
const feedHtml = (s) => {
  const l = [...s.events].sort((a, b) => b.at - a.at).map((e) => [e, P.happened(s, e)]).filter(([, t], i, l) => t && t !== l[i - 1]?.[1]).slice(0, 10);
  return l.length ? `<ol class="feed">${l.map(([e, t]) => `<li>${icon(EVENT_ICON[e.kind] || 'dots')}<span>${esc(t)}</span><time>${esc(mins(now - e.at))}</time></li>`).join('')}</ol>` : '<p class="muted">Nothing yet.</p>';
};
const web = (u) => (/^https:\/\/[^\s"'<>]+$/i.test(u || '') ? u : '');
function blockHtml(b, i) {
  const pct = Number.isFinite(b.progress) ? Math.max(0, Math.min(100, b.progress)) : null, link = web(b.link), list = Array.isArray(b.list) ? b.list : [];
  return `<div class="blk"><h3>${esc(b.name)}</h3>${b.value ? `<div class="big">${esc(b.value)}</div>` : ''}${pct === null ? '' : `<div class="meter" role="img" aria-label="${pct}%"><i style="width:${pct}%"></i></div>`}${Array.isArray(b.bars) && b.bars.length ? `<div class="chart" data-bars="${i}"></div>` : ''}${list.length ? `<ul>${list.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}${b.note ? `<p>${esc(b.note)}</p>` : ''}${link ? `<p><a href="${esc(link)}" target="_blank" rel="noopener noreferrer">Open</a></p>` : ''}</div>`;
}
function noteHtml(x) {
  const line = said.get(x.key), guard = x.type === 'guard';
  const acts = guard ? '' : replying === x.key ? `<div class="reply"><textarea data-draft="${esc(x.key)}" aria-label="What should change?" placeholder="What should change?" maxlength="4000"></textarea><div class="acts"><button type="button" class="b go" data-send="${esc(x.key)}">Send</button><button type="button" class="b quiet" data-cancel="${esc(x.key)}">Cancel</button></div></div>`
    : `<div class="acts"><button type="button" class="b" data-ok="${esc(x.key)}">${icon('check')}Got it</button><button type="button" class="b quiet" data-change="${esc(x.key)}">${icon('edit')}Change this</button></div>`;
  return `<article class="note"><div class="kind${x.amber ? ' look' : ''}">${icon(x.amber ? 'eye' : 'choice')}${esc(guard ? 'The team is on hold' : M.noteLabel(x.kind))}</div><p>${esc(x.words)}</p>${x.words === x.text.trim() ? '' : `<details data-why="${esc(x.key)}"><summary>Why</summary><p>${esc(x.text)}</p></details>`}${acts}${line ? `<p class="ans" role="status">${esc(line)}</p>` : ''}</article>`;
}
/** What he may want to know or change. A decision about a piece that is finished is settled, so it leaves by itself. */
const forYou = (s) => M.forYou([s], [], now).filter((x) => !gone.has(x.key)).map((x) => ({ ...x, post: s.posts.find((p) => p.id === x.note) })).filter((x) => !x.post?.late).map((x) => ({ ...x, words: x.post?.plain || (x.type === 'guard' ? x.text : P.short(x.text)) }));
function notesHtml(l) {
  const most = 3, show = allNotes || l.length <= most + 1 ? l : l.slice(0, most);
  return l.length ? show.map(noteHtml).join('') + (l.length > most + 1 ? `<button type="button" class="b" data-notes>${allNotes ? 'Show fewer' : `Show ${l.length - most} more`}</button>` : '') : '<p class="muted">Nothing right now.</p>';
}

function render() {
  if (!data || !feed?.isOpen()) return;
  now = Date.now(); wants.clear();
  if (!where().art && !where().design) stopAlive();
  for (const [k, t] of gone) if (now - t > 60e3) gone.delete(k);
  const s = project(), root = $('#own'), { stats, art, design, devlog, research } = where(), papers = (data.research || []).filter((x) => x.group === s?.name), age = now - (data.generatedAt || 0), old = age > 150e3;
  put($('#live'), `<i class="lamp"></i>${esc(old ? `The laptop last answered ${ago(data.generatedAt)}. This is how things were then.` : feed.isLive() ? 'Live' : 'Updates every minute')}`);
  $('.line')?.classList.toggle('off', old);
  if (!s) { dress(null); text($('title'), 'Project'); put(root, '<p class="muted">No project with its own page is running on the laptop.</p>'); return; }
  dress(s); text($('title'), `${s.name}: ${s.counts.done} of ${s.counts.total}`);
  const every = itemsOf(s), arts = every.filter(isBuilt), askArt = A.askedOn(every, { design: false }).length, asks = A.waiting(every).length, reads = A.toRead(every).length, hear = A.toHear(every).length, todo = asks + reads + hear, on = art ? 'art' : design ? 'design' : stats ? 'stats' : devlog ? 'devlog' : research ? 'research' : '';
  put($('#pages'), [['', 'Overview'], ...(Array.isArray(s.devlog) ? [['devlog', 'Devlog']] : []), ...(Array.isArray(s.art) ? [['design', 'Design'], ['art', 'Art']] : []),  ...(papers.length ? [['research', 'Research']] : []), ['stats', 'Stats']].map(([v, name]) => `<a href="#${esc(v ? (where().name ? `${where().name}/${v}` : v) : where().name)}"${on === v ? ' aria-current="page"' : ''}>${name}</a>`).join(''));
  if (art) { if ($('#piece').open) drawPiece(s); renderArt(s, root, arts, { design: false, asks: phase === 'asks' }); flushWants(); return; }
  if (design) { if ($('#piece').open) drawPiece(s); renderArt(s, root, every, { design: true, asks: phase === 'asks' }); flushWants(); return; }
  if (devlog) { if ($('#piece').open) drawPiece(s); renderDevlog(s, root); flushWants(); return; }
  if (research) { if ($('#piece').open) drawPiece(s); put(root, `<header class="s-head"><h1>Research</h1><p>Everything looked up for ${esc(s.name)}, the newest first. Each one opens as its own page.</p></header>${researchHtml(papers, '', { heads: false, arrow: 'right' })}`); return; }
  if (stats) { renderStats(s, root); if ($('#piece').open) drawPiece(s); return; }
  const rooms = P.areas(s), wide = P.rows(s.page.map?.wide), tall = P.rows(s.page.map?.tall), crew = P.team(s, now), mine = forYou(s);
  const all = [...s.merging, ...s.finishedTasks], news = all.slice(0, newsShown), groups = P.newsGroups(news, now), strip = P.pictured(s);
  const shape = ['overview', P.dotWords(s), s.id, rooms.map((a) => a.id), wide, tall, crew.map((c) => [c.name, c.workers.map((w) => w.id)]), groups.map((g) => [g.name, g.tasks.map((t) => t.id)]), !!s.blocks.length, strip.length > 0];
  put(root, `<!--${esc(JSON.stringify(shape))}--><div class="hero"><div class="h-text"><h1>${esc(s.name)}</h1><p class="h-line">${esc(s.page.line || '')}</p><p class="h-n" data-part="count"></p><p class="h-now" data-part="now"></p><dl class="tally" data-part="tally"></dl><div class="acts" data-part="acts"></div></div>`
    + `<figure class="yard"><div class="plan${wide && tall ? '' : ' loose'}">${rooms.map((a) => `<button type="button" class="room" data-area="${a.id}"></button>`).join('')}</div><figcaption>${icon('spark')}A room gets brighter as its pieces go in. ${esc(P.dotWords(s))} Press a room to look inside.</figcaption></figure></div>`
    + `<div class="stitch halves"><section class="book"><h2>New in the game</h2>${groups.length ? groups.map((g) => `<h3>${esc(g.name)}</h3>${g.tasks.map((t) => `<div data-news="${t.id}"></div>`).join('')}`).join('') : '<p class="none">Nothing is in yet. The first pieces show up here with a picture.</p>'}${all.length > newsShown ? '<button type="button" class="b" data-more>Show more</button>' : ''}</section>`
    + `<div class="h-side"><section><h2>For you</h2><div data-part="notes"></div></section><section><h2>Just happened</h2><div data-part="feed"></div></section></div></div>`
    + `<section class="stitch"><h2>The team, live</h2>${crew.map((c) => `<div class="acc"><div class="acc-h"><h3>${esc(c.title)}</h3><p data-note="${esc(c.name)}"></p></div>${c.workers.length ? `<div class="seats">${c.workers.map((w) => `<div data-seat="${Number(w.id)}"></div>`).join('')}</div>` : ''}<p class="free" data-free="${esc(c.name)}"></p></div>`).join('')}<div class="coach" data-part="coach"></div></section>`
    + `<section class="stitch"><h2>The merge train</h2><p class="lede">Finished pieces go into the game together. Every test runs on the whole train. If one fails, the train turns back and is split, until the piece that doesn’t fit is found.</p><div class="train" data-part="train"></div></section>`
    + `<section class="stitch"><h2>The task board</h2><div class="chips" role="group" aria-label="Show one part of the game" data-part="filter"></div><div class="board" data-part="board"></div></section>`
    + (strip.length ? '<section class="stitch"><h2>How it came together</h2><p class="lede">One picture of every finished piece, the newest first. Swipe or scroll sideways.</p><ol class="strip" data-part="strip" tabindex="0" aria-label="Pictures of finished pieces"></ol></section>' : '')
    + `<section class="stitch"><h2>Every piece</h2><div class="pieces">${rooms.map((a) => `<div data-list="${a.id}"></div>`).join('')}</div></section>${s.blocks.length ? '<section class="stitch"><h2>Good to know</h2><div class="blocks" data-part="blocks"></div></section>' : ''}`);
  const part = (n) => root.querySelector(`[data-part="${n}"]`), plan = root.querySelector('.plan');
  plan.style.setProperty('--wide', wide || 'none'); plan.style.setProperty('--tall', tall || 'none');
  put(part('count'), `<b>${s.counts.done}</b><span>of ${s.counts.total} pieces are in the game</span>`);
  text(part('now'), P.sentence(s)); put(part('tally'), P.tally(s, mine.filter((x) => x.amber).length + todo));
  const line = said.get(`p${s.id}`);
  put(part('acts'), `${s.running ? `<button type="button" class="b" data-pause="${esc(s.id)}" data-to="${s.paused ? 'resume' : 'pause'}">${icon(s.paused ? 'play' : 'pause')}${s.paused ? 'Resume the team' : 'Pause the team'}</button>` : ''}${line ? `<p class="fine" role="status">${esc(line)}</p>` : ''}`);
  for (const a of rooms) {
    const el = root.querySelector(`.room[data-area="${a.id}"]`);
    if (!el) continue;
    if (wide && tall) el.style.gridArea = a.id;
    el.style.setProperty('--lit', a.share.toFixed(2)); el.classList.toggle('full', a.share === 1);
    put(el, P.roomHtml(a)); put(root.querySelector(`[data-list="${a.id}"]`), P.areaList(a, s));
  }
  for (const c of crew) {
    text(root.querySelector(`[data-note="${CSS.escape(c.name)}"]`), c.note); text(root.querySelector(`[data-free="${CSS.escape(c.name)}"]`), c.free);
    for (const w of c.workers) put(root.querySelector(`[data-seat="${Number(w.id)}"]`), P.placeHtml(w, now, picture(s, w)));
  }
  for (const t of news) put(root.querySelector(`[data-news="${Number(t.id)}"]`), P.newsHtml(t, now, picture(s, t)));
  put(part('train'), P.trainHtml(s)); put(part('filter'), P.filterHtml(s, area)); put(part('board'), P.boardHtml(s, area, now));
  if (part('strip')) { if (put(part('strip'), P.stripHtml(strip, now))) watchStrip(part('strip')); drawStrip(s); }
  put(part('coach'), P.coachHtml(s, now)); put(part('feed'), feedHtml(s));
  const open = [...part('notes').querySelectorAll('details[open]')].map((d) => d.dataset.why);
  const look = todo ? `<article class="note"><div class="kind look">${icon('eye')}${todo > askArt ? 'Design' : 'Art'}</div><p>${[asks ? `${asks === 1 ? 'One picture waits' : `${asks} pictures wait`} for your yes.` : '', reads ? `${reads === 1 ? 'One card waits' : `${reads} cards wait`} for you.` : '', needVoice(hear)].filter(Boolean).join(' ')}</p><div class="acts"><a class="b" data-asks href="#${esc(`${where().name ? `${where().name}/` : ''}${todo > askArt ? 'design' : 'art'}`)}">Look at ${todo === 1 ? 'it' : 'them'}</a></div></article>` : '';
  if (put(part('notes'), look + (look && !mine.length ? '' : notesHtml(mine)))) { for (const t of part('notes').querySelectorAll('textarea')) t.value = drafts.get(t.dataset.draft) || ''; for (const d of part('notes').querySelectorAll('details')) d.open = open.includes(d.dataset.why); }
  if (part('blocks')) { put(part('blocks'), s.blocks.map(blockHtml).join('')); for (const el of part('blocks').querySelectorAll('[data-bars]')) put(el, D.bars(s.blocks[el.dataset.bars].bars, el.clientWidth || 220, '', 90, false)); }
  if ($('#piece').open) drawPiece(s);
}

const needVoice = (n) => (n ? `${n === 1 ? 'One character needs' : `${n} characters need`} a voice.` : '');
/* the long row of pictures: each one is asked for when it comes into view */
let watcher = null;
function watchStrip(el) {
  watcher?.disconnect(); inView.clear();
  watcher = new IntersectionObserver((l) => { for (const x of l) inView[x.isIntersecting ? 'add' : 'delete'](Number(x.target.dataset.pic)); const s = project(); if (s) drawStrip(s); }, { rootMargin: '0px 300px' });
  for (const x of el.querySelectorAll('[data-pic]')) watcher.observe(x);
}
function drawStrip(s) {
  for (const id of inView) { const el = $('#own').querySelector(`.strip [data-pic="${id}"]`), src = el && picture(s, s.tasks.find((t) => t.id === id)); if (src) put(el, `<img src="${src}" alt="">`); }
}
/* the art page: what waits for him on the screen, the rest on the wall */
let wallWatch = null;
const onWall = new Set(); // the picture places of the art page that can be seen right now
function renderArt(s, root, l, page) {
  if (kind && !A.groups(l).includes(kind)) kind = '';
  const heard = l.some((a) => A.voiceState(a)), hear = needVoice(A.toHear(l).length);
  if ((phase === 'voice' && !(heard && page.design)) || (page.design ? phase === 'in' : ['planned', 'built'].includes(phase))) phase = '';
  const w = A.waitingOn(l, page), on = w.find((a) => a.id === screen) || w[0] || null, live = feed.isLive(), key = on && `a${on.id}`;
  put(root, `<!--${esc(JSON.stringify([s.id, A.shape(l, on, page)]))}-->${A.pageHtml(s, l, kind, on, page)}`);
  const part = (n) => root.querySelector(`[data-part="${n}"]`);
  text(part('sum'), A.sumLine(l, page)); put(part('hear'), page.asks && hear && page.design ? `<b>${hear}</b> ` : '');
  put(part('kinds'), A.kindsHtml(l, kind)); put(part('phases'), A.phasesHtml(phase, heard && page.design, page, A.askedOn(l, page).length + (page.design ? A.toRead(l).length : 0)));
  if (put(part('gallery'), A.galleryHtml(l, kind, phase, on?.id, page))) {
    wallWatch?.disconnect(); onWall.clear();
    wallWatch = new IntersectionObserver((es) => { for (const x of es) onWall[x.isIntersecting ? 'add' : 'delete'](x.target); }, { rootMargin: '200px 0px' });
    for (const x of root.querySelectorAll('[data-see]')) wallWatch.observe(x);
    lookForMiddle();
  }
  if (on) {
    const pick = Math.min(picks.get(`${on.id}:${on.q.n}`) || 1, on.q.pics.length), src = artPicture(s, { art: on.id, round: on.q.n, pic: pick }, true);
    put(part('big'), src ? `<img src="${src}" alt="${esc(on.q.pics[pick - 1]?.says || on.q.says)}">` : `<span>${live ? 'The picture is on its way.' : 'The picture comes when the laptop is connected.'}</span>`);
    if (part('pick')) put(part('pick'), A.pickHtml(on, pick, (k) => artPicture(s, { art: on.id, round: on.q.n, pic: k })));
    put(part('facts'), A.factsHtml(on)); if (part('more')) put(part('more'), A.moreHtml(l, on, page));
    answerBox(part('answer'), A.answerHtml(on, pick, replying === key, said.get(key), live));
    put(part('voices'), voiceRow(s, on));
  }
  put(part('happened'), A.storyHtml(l, now));
  for (const a of l) { const el = root.querySelector(`[data-tile="${a.id}"]`); if (el) put(el, A.underHtml(a, page)); const v = root.querySelector(`[data-voices="${a.id}"]`); if (v) put(v, voiceRow(s, a)); }
  paintVoices();
  // every entry's picture is asked for, those on the screen first
  const places = [...root.querySelectorAll('[data-see]')].sort((x, y) => onWall.has(y) - onWall.has(x)), models3d = [];
  for (const el of places) {
    const a = l.find((x) => x.id === Number(el.dataset.see));
    if (!a) continue;
    const f = A.face(a);
    let src = f ? artPicture(s, f) : '';
    // where there is a model, the model itself is the picture
    if (A.fromModel(a)) { models3d.push(a); src = thumbs.src(`${s.id}:m${a.id}`) || src; }
    setPicture(el, src);
  }
  if (alive && !alive.place.isConnected) stopAlive();
  if (l.some(A.hasModel)) {
    models?.fill(s, l.filter(A.hasModel)); // the missing models come in quietly, so that they open at once
    if (!warm) { warm = true; setTimeout(() => import('./turntable.mjs?v=sm-52').catch(() => { warm = false; }), 1500); }
  }
  takePictures(s, models3d);
}
function setPicture(el, src) {
  if (!src || el.dataset.src === src) return;
  el.dataset.src = src;
  let img = el.querySelector('img');
  if (!img) { img = document.createElement('img'); img.alt = ''; img.decoding = 'async'; el.prepend(img); }
  img.src = src;
}
let warm = false;
/* a picture taken from a model, once for each version of it */
let snapping = false, noThreeD = false, snapSoon = 0;
const taken = new Set();
async function takePictures(s, list) {
  clearTimeout(snapSoon);
  // a model may still be on its way, or something else is on the screen: it is looked at again in a moment
  const later = () => { clearTimeout(snapSoon); if (!noThreeD && list.some((a) => !taken.has(`${s.id}:m${a.id}:${A.snapOf(a)}`))) snapSoon = setTimeout(() => { if (data && !document.hidden) takePictures(s, list); else later(); }, 2500); };
  if (snapping || noThreeD || alive || $('#piece').open) return later();
  snapping = true;
  try {
    for (const a of list) {
      const key = `${s.id}:m${a.id}`;
      const v = A.snapOf(a), mark = `${key}:${v}`;
      if (taken.has(mark) || thumbs.has(key, v) || await thumbs.recall(key, v)) { if (!taken.has(mark)) { taken.add(mark); redraw(); } continue; }
      const bytes = await models.peek(s, a);
      if (!bytes || alive || $('#piece').open) continue; // it is taken once the model is here
      const room = document.createElement('div');
      room.className = 'g-studio'; document.body.append(room);
      try {
        const t = await cardStudio(room), key3 = `${s.id}:${a.id}:${a.model.v}`;
        await t.studio.prepare(key3, bytes, A.studioOf(a));
        if (alive || $('#piece').open) continue;
        room.append(t.canvas); t.studio.keep([key3]); t.studio.show(key3);
        const blob = await t.studio.still();
        if (blob && data) { taken.add(mark); await thumbs.keep(key, v, blob); }
      } catch (e) { if (/webgl/i.test(e.message)) noThreeD = true; taken.add(mark); } finally { if (!alive) card3d?.canvas.remove(); room.remove(); }
    }
  } finally { snapping = false; }
  later();
}
/* the card that is alive: its model, turning or walking. Only one at a time, all on one canvas. */
let alive = null, soon = 0, middle = 0, card3d = null;
const mouse = () => matchMedia('(hover:hover) and (pointer:fine)').matches, calm = () => matchMedia('(prefers-reduced-motion:reduce)').matches;
async function cardStudio(room) {
  if (card3d) return card3d;
  const { makeStudio } = await import('./turntable.mjs?v=sm-52');
  if (card3d) return card3d;
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true'); room.append(canvas);
  const studio = makeStudio(canvas, { card: true, calm, onLost: () => { stopAlive(); dropCards(); } });
  canvas.studio = studio;
  return (card3d = { canvas, studio });
}
function dropCards() { try { card3d?.studio.dispose(); } catch { /* gone already */ } card3d?.canvas.remove(); card3d = null; }
function stopAlive() {
  clearTimeout(soon);
  if (!alive) return;
  alive.place.classList.remove('alive'); card3d?.canvas.remove(); card3d?.studio.keep([]); alive = null;
}
function aliveSoon(id, wait) {
  if (alive?.id === id) return;
  stopAlive();
  if (calm() || noThreeD) return;
  soon = setTimeout(() => startAlive(id), wait);
}
async function startAlive(id) {
  const s = project(), a = s && itemsOf(s).find((x) => x.id === id), place = $('#own').querySelector(`[data-see="${id}"]`);
  if (!a || !A.hasModel(a) || !place || $('#piece').open || document.hidden) return;
  const me = alive = { id, place };
  try {
    const bytes = await models.get(s, a);
    if (alive !== me) return;
    const t = await cardStudio(place), key = `${s.id}:${a.id}:${a.model.v}`;
    await t.studio.prepare(key, bytes, A.studioOf(a));
    if (alive !== me) return;
    place.append(t.canvas); t.studio.keep([key]);
    const names = a.model.moves || [], walk = A.walkOf(names), walks = !!walk && travels(walk);
    t.studio.show(key, { turn: !walks, move: walks ? walk : standing(names) });
    requestAnimationFrame(() => requestAnimationFrame(() => { if (alive === me) place.classList.add('alive'); }));
  } catch (e) { if (/webgl/i.test(e.message)) noThreeD = true; if (alive === me) stopAlive(); }
}
/** Without a mouse, the card in the middle of the screen comes alive once the page rests. */
function lookForMiddle() {
  clearTimeout(middle);
  if (mouse()) return;
  middle = setTimeout(() => {
    const half = window.innerHeight / 2;
    let best = null, near = window.innerHeight * .3;
    for (const card of $('#own').querySelectorAll('[data-alive] [data-see]')) { const b = card.getBoundingClientRect(), off = Math.abs(b.top + b.height / 2 - half); if (off < near) { near = off; best = card; } }
    if (best) aliveSoon(Number(best.dataset.see), 0); else stopAlive();
  }, 600);
}
let drawing = 0;
const redraw = () => { drawing ||= requestAnimationFrame(() => { drawing = 0; render(); }); };
/** The picture of an entry, if the page already has it: what stands where the model will be. */
const hadPicture = (s, a) => { const b = A.isPerson(a) && A.bodyOf(a); if (b) return artPicture(s, { art: a.id, round: b.r.n, pic: b.k });  const f = A.face(a); return (A.fromModel(a) && thumbs.src(`${s.id}:m${a.id}`)) || (f && thumbs.src(itemOf(s, f)?.key)) || thumbs.src(`${s.id}:m${a.id}`) || ''; };
/** Draws yes and no, and keeps what he has typed. */
function answerBox(el, html) { if (put(el, html)) for (const t of el.querySelectorAll('textarea')) t.value = drafts.get(t.dataset.draft) || ''; }
/** Sends his changes to a card, and whether its pictures may be made. */
function sendCard(s, id, go, choice = null) {
  const a = itemsOf(s).find((x) => x.id === id), key = `c${id}`;
  if (!a?.card || a.card.sent || busy) return;
  const texts = editing === id ? A.cardTexts(a, drafts) : null;
  if (!texts && !go && choice === null) { closeCard(id); return; }
  const d = a.card.details, names = [...d.map((x) => x.name), 'Anything else'], details = texts ? texts.map((t, i) => ({ name: names[i], text: t.trim() })).filter((x) => x.text) : d;
  if (!details.length) { said.set(key, 'Leave at least one detail.'); render(); return; }
  act(key, { swarm: s.id, action: 'art-card', art: id, round: a.card.n, go, ...(texts ? { texts } : {}), ...(choice === null ? {} : { choice }) }, () => { changed.set(id, { n: a.card.n, details, go, at: Date.now(), ...(choice === null ? {} : { choice }) }); if (editing === id) closeCard(id); });
}
function closeCard(id) { for (const k of [...drafts.keys()]) if (k.startsWith(`c${id}:`)) drafts.delete(k); said.delete(`c${id}`); if (editing === id) editing = 0; render(); }
function answerArt(s, id, yes) {
  const a = itemsOf(s).find((x) => x.id === id), key = `a${id}`, words = (drafts.get(key) || '').trim();
  if (!a?.q || busy) return;
  if (!yes && !words) { document.querySelector(`textarea[data-draft="${key}"]`)?.focus(); return; }
  const pick = Math.min(picks.get(`${id}:${a.q.n}`) || 1, a.q.pics.length);
  act(key, { swarm: s.id, action: yes ? 'art-yes' : 'art-no', art: id, round: a.q.n, ...(yes ? { pick } : { text: words }) }, () => { answered.set(`${id}:${a.q.n}`, yes ? 'yes' : 'no'); if (!yes) drafts.delete(key); if (replying === key) replying = ''; });
}
/* the devlog: the words once, the pictures and films of each day by themselves */
function renderDevlog(s, root) {
  const days = L.daysOf(s);
  put(root, L.pageHtml(s, days));
  for (const d of days) {
    const el = root.querySelector(`[data-day="${d.day}"]`), on = d.shows.find((x) => x.id === shown.get(d.day)) || d.shows[0];
    if (!on) continue;
    drawFilm(el.querySelector('[data-part="stage"]'), s, on); text(el.querySelector('[data-part="says"]'), on.says || '');
    put(el.querySelector('[data-part="choices"]'), L.choicesHtml(d, on, (x) => stillSrc(s, x)));
  }
}
function stillSrc(s, x) { const item = L.stillOf(s, x); wants.set(item.key, item); return thumbs.src(item.key); }
function drawFilm(el, s, x) { if (el) { put(el, L.stageHtml(x, stillSrc(s, x), x.video ? films.state(s, x) : null, feed.isLive())); el.style.setProperty('--done', (films.state(s, x)?.share || 0).toFixed(3)); } }
/** How far a film is on its way. Only a line is moved. */
function paintFilms() { const s = project(); if (s) for (const b of document.querySelectorAll('[data-film]')) { const x = showOf(s, b.dataset.film), f = x && films.state(s, x); if (f) b.parentElement.style.setProperty('--done', f.share.toFixed(3)); } }
/** Everything he can press play on: what the diary shows, and pieces with a film of their own. */
const showOf = (s, id) => L.daysOf(s).flatMap((d) => d.shows).find((x) => x.id === id) || pieceFilm(s.tasks.find((t) => `t${t.id}` === id));
const pieceFilm = (t) => (t?.video ? { id: `t${t.id}`, video: t.video, says: t.title } : null);
async function playFilm(s, id, place) {
  const x = showOf(s, id);
  if (!x || !(await films.play(s, x))) return;
  render(); // the player has to be there before it can start
  // a phone may want one more tap before it plays with sound; the film's own button is there for that
  document.querySelector(`${place ? '#piece' : '#own'} video[data-playing="${id}"]`)?.play().catch(() => {});
}
/* which days the stats page counts: one of the ready ones, or his own first and last day */
let days = 'all'; try { days = localStorage.getItem('stats-days') || 'all'; } catch { /* only for this visit */ }
function chooseDays(v) { days = v; try { localStorage.setItem('stats-days', v); } catch { /* only for this visit */ } render(); }
function ownDay(e) { if (!e.target.dataset?.day) return; const v = (k) => document.querySelector(`#own [data-day="${k}"]`)?.value; if (v('from') && v('to')) chooseDays(`${v('from')}..${v('to')}`); }
/* the stats page: drawn again every half minute, or when something new came in */
function renderStats(s, root) {
  const pad = window.innerWidth < 700 ? 82 : 116, app = Math.min(1440, window.innerWidth) - 36, width = Math.max(240, Math.round((window.innerWidth >= 1000 ? app / 2 : app) - pad)), key = `stats ${s.id} ${width} ${s.counts.done} ${s.workersNow.length} ${s.stats?.sessions?.length} ${s.stats?.history?.runs?.length} ${days}`;
  if (root.key === key && root.querySelector('.counts') && (Date.now() - drawnAt < 30e3 || document.activeElement?.dataset?.day)) return; // not while he picks a day
  const open = [...root.querySelectorAll('details')].map((d) => d.open), strip = root.querySelector('[data-slide]'), back = strip ? strip.scrollWidth - strip.clientWidth - strip.scrollLeft : 0; // how far he slid back from now
  root.key = key; drawnAt = Date.now();
  if (put(root, `<header class="s-head"><h1>${esc(s.name)}</h1><p>How fast it is being built, and where the time goes.</p></header>${S.statsHtml(s, now, width, days)}`)) { root.querySelectorAll('details').forEach((d, i) => { d.open = !!open[i]; }); const now2 = root.querySelector('[data-slide]'); if (now2) now2.scrollLeft = now2.scrollWidth - now2.clientWidth - back; }
}
/* a small label at the mark under the mouse, the finger or the keyboard */
function tip(e) {
  const el = e.target.closest?.('[data-tip]'), t = $('#tip');
  if (!el) { t.hidden = true; return; }
  text(t, el.dataset.tip); t.hidden = false;
  const b = el.getBoundingClientRect(), w = t.offsetWidth, x = Math.max(8, Math.min(window.innerWidth - w - 8, (e.clientX || b.left + b.width / 2) - w / 2));
  t.style.left = `${x}px`; t.style.top = `${Math.max(8, b.top - t.offsetHeight - 8)}px`;
}

/* the voices of a character: listening, comparing and choosing */
const voiceRow = (s, a) => A.voiceRowHtml(a, (x) => voices.state(s, a, x), voices.words(s, a));
/** The rows and the note are drawn apart, so that a voice that starts or ends never touches what he is typing. */
function drawVoices(el, s, a) {
  const l = A.voicesOf(a), key = `v${a.id}`;
  const few = A.isPerson(a) && A.voiceState(a) === 'chosen' && unfolded !== `voices ${a.id}`;
  put(el, l.length ? '<div data-part="vo-list"></div><div data-part="vo-note" class="vo-note"></div>' : '');
  if (!l.length) return;
  put(el.querySelector('[data-part="vo-list"]'), A.voicesHtml(a, (x) => voices.state(s, a, x), few));
  answerBox(el.querySelector('[data-part="vo-note"]'), few ? (said.get(key) || voices.words(s, a) ? `<p class="ans" role="status">${esc(said.get(key) || voices.words(s, a))}</p>` : '') : A.voiceNoteHtml(a, replying === key, said.get(key) || voices.words(s, a)));
  voices.ahead(s, a, few ? l.filter((x) => x.id === a.voices.answer.pick) : l); paintVoices();
}
/** How far the voice is. Only a line is moved, nothing is drawn again. */
function paintVoices() { const { key, share } = voices.at(), s = project(); for (const el of document.querySelectorAll('[data-voice-at]')) el.style.setProperty('--at', s && `${s.id}:${el.dataset.voiceAt}` === key ? share.toFixed(3) : '0'); }
/** The entry and the voice a button is for: "12:B". */
function voiceOf(s, at) { const [id, letter] = at.split(':'), a = itemsOf(s).find((x) => x.id === Number(id)); return { a, x: a && A.voicesOf(a).find((y) => y.id === letter) }; }
let saving = Promise.resolve();
/** His choice shows at once and is sent at once. Pressing another one before it is saved is fine: the last one counts. pick: a letter, or null for none of them. */
function chooseVoice(s, id, pick) {
  const a = itemsOf(s).find((x) => x.id === id), key = `v${id}`, mark = `${s.id}:${id}`, x = a && A.voicesOf(a).find((y) => y.id === pick), had = a?.voices?.answer, text = pick ? '' : (drafts.get(key) || '').trim();
  if (!a?.voices || (pick && !x)) return;
  if (replying === key) replying = '';
  if (had && had.pick === pick && had.text === text) { render(); return; }
  const mine = { pick, text, at: Date.now(), sure: 0 }, cmd = { type: 'swarm', swarm: s.id, action: 'art-voice', art: id, round: pick ? x.n : a.voices.n, pick, text };
  voiced.set(mark, mine); said.set(key, 'Saving…'); render();
  saving = saving.then(async () => {
    if (voiced.get(mark) !== mine) return;
    let bad = '';
    try { const r = await feed.ask(cmd); if (!r?.ok) bad = r?.err ? `Not saved: ${r.err}.` : 'Not saved.'; } catch (e) { bad = `Not saved. ${e.message}`; }
    if (voiced.get(mark) !== mine) return;
    if (bad) { voiced.delete(mark); said.set(key, bad); if (!pick) replying = key; } else { mine.sure = Date.now(); said.delete(key); drafts.delete(key); }
    render();
  });
}

/** The model may stand inside what is drawn here: it steps out before that is drawn anew. */
const putBody = (html) => { const body = $('#piece-body'); if (body.drawn !== html) view3d?.into(null); return put(body, html); };
/** All pictures of a design at once: as large as the window has room for. */
function fitAll() {
  const el = $('#piece-body .p-all'); if (!el) return;
  const room = Math.min(1760, innerWidth - 24) - (innerWidth < 800 ? 6 : 38), { h, width } = A.fitRows([...el.children].map((b) => { const i = b.querySelector('img'); return i?.naturalWidth ? i.naturalWidth / i.naturalHeight : 1.4; }), room, innerHeight * .97 - 178);
  el.style.setProperty('--h', `${h}px`); el.style.width = `${Math.min(room, Math.max(width, innerWidth < 800 ? 0 : Math.min(room, 760)))}px`;
}
let unfolded = ''; // what he opened on a person's card: "notes 17" or "voices 17"
/* the window with one room, or one piece of the game */
function drawPiece(s) {
  if (!s || !peek) return;
  if (peek.art) { const a = itemsOf(s).find((x) => x.id === peek.art), key = `a${peek.art}`; if (!a) return; const body = $('#piece-body'), top = body.scrollTop, src = (x, big) => artPicture(s, x.t ? { task: x.t.id } : { art: a.id, round: x.r.n, pic: x.k }, big), model = A.hasModel(a);
    // an entry with a model shows it at once, with its pictures beside it
    const person = A.isPerson(a), look = person ? peek.look ||= A.firstLook(a) : peek.look ??= model || where().design ? '' : A.firstLook(a), flat = where().design && !person;
    $('#piece').setAttribute('aria-labelledby', model && !person ? 'v-title' : 'piece-title');
    if (model && !person) { view3d.into(null); view3d.draw(s, a, look, src, now, peek.dot); } else if (!model) view3d.close();
    const apart = model && !A.isPerson(a); if (apart) drawVoices($('#v-voices'), s, a); else put($('#v-voices'), '');
    putBody(`${A.entryHtml(s, a, look, src, now, flat, levelPage(data.research, s.name))}<div data-part="entry"></div>`);
    if (model && person) { const place = body.querySelector('[data-3d]'); if (place) { view3d.into(place); view3d.draw(s, a, '', src, now, peek.dot); } else view3d.close(); }
    answerBox($('#piece-body').querySelector('[data-part="entry"]'), a.state === 'yes' && (!(A.isPerson(a) || flat) || replying === key || said.get(key) || unfolded === `notes ${a.id}`) ? A.answerHtml(a, 1, replying === key, said.get(key), feed.isLive()) : ''); if (!apart) drawVoices(body.querySelector('[data-part="voices"]'), s, a); const words = body.querySelector('[data-part="words"]'); if (put(words, A.cardHtml(a, editing === a.id, said.get(`c${a.id}`), feed.isLive(), unfolded === `notes ${a.id}`, flat))) for (const t of words.querySelectorAll('textarea')) if (drafts.has(t.dataset.draft)) t.value = drafts.get(t.dataset.draft); body.scrollTop = top; fitAll(); return; }
  view3d.close(); $('#piece').setAttribute('aria-labelledby', 'piece-title');
  if (peek.area) { const a = P.areas(s).find((x) => x.id === peek.area); if (a) putBody(`<h2 id="piece-title">${esc(a.name)}</h2><p>${esc(a.about || '')}</p><ul class="in-room">${a.tasks.map((t) => P.pieceRow(t, s)).join('') || '<li>Nothing planned here yet.</li>'}</ul>`); return; }
  const t = s.tasks.find((x) => x.id === peek.task), w = s.workersNow.find((x) => x.id === peek.task), src = picture(s, t);
  if (t) putBody(`<h2 id="piece-title">${esc(t.title)}</h2><p>${esc([P.stateWord(t, s), w ? P.saying({ ...w, words: s.page?.words }) : '', t.finished ? ago(t.finished) : '', t.sent ? `sent back ${t.sent === 1 ? 'once' : `${t.sent} times`}` : ''].filter(Boolean).join(', '))}</p>${t.video ? '<div data-part="film"></div>' : src ? `<img src="${src}" alt="The newest picture of it">` : ''}${P.newsText(t) ? `<p>${esc(P.newsText(t))}</p>` : ''}${t.waits?.length ? `<p>Waits for:</p><ul class="in-room">${t.waits.map((id) => s.tasks.find((x) => x.id === id)).filter(Boolean).map((x) => P.pieceRow(x, s)).join('')}</ul>` : ''}${t.why ? `<p>${esc(t.why)}</p>` : ''}`);
  if (t?.video) { drawFilm($('#piece-body').querySelector('[data-part="film"]'), s, pieceFilm(t)); flushWants(); }
}
function show(what) { stopAlive(); unfolded = ''; voices.only(`${project()?.id}:${what.art || 0}:`); peek = what; $('#piece').classList.toggle('art', !!what.art); $('#piece-body').drawn = null; $('#piece .p-scroll').scrollTop = 0; if (!$('#piece').open) $('#piece').showModal(); drawPiece(project()); flushWants(); }

async function act(key, cmd, done) {
  if (busy) return;
  busy = key; said.set(key, 'Sending…'); render();
  try { const r = await feed.ask({ type: 'swarm', ...cmd }); if (!r?.ok) throw new Error(r?.err ? `Not sent: ${r.err}` : 'Not sent.'); said.delete(key); done?.(); } catch (e) { said.set(key, e.message); }
  busy = ''; render();
}
function tap(e) {
  const hit = (n) => e.target.closest(`[data-${n}]`), s = project();
  let b;
  if ((b = hit('voice'))) { const { a, x } = voiceOf(s, b.dataset.voice); if (x) { said.delete(`v${a.id}`); voices.press(s, a, x); } }
  else if ((b = hit('notes'))) { const k = `notes ${b.dataset.notes}`; unfolded = unfolded === k ? '' : k; render(); }
  else if ((b = hit('voices-all'))) { unfolded = `voices ${b.dataset.voicesAll}`; render(); }
  else if ((b = hit('span'))) chooseDays(b.dataset.span);
  else if ((b = hit('slide-by'))) { const el = document.querySelector('#own [data-slide]'); el?.scrollBy({ left: b.dataset.slideBy * el.clientWidth * .8, behavior: 'smooth' }); }
  else if ((b = hit('film'))) playFilm(s, b.dataset.film, b.closest('#piece'));
  else if ((b = hit('show'))) { const [day, id] = b.dataset.show.split('|'); shown.set(day, id); render(); }
  else if ((b = hit('voice-pick'))) { const { a, x } = voiceOf(s, b.dataset.voicePick); if (x) chooseVoice(s, a.id, x.id); }
  else if ((b = hit('voice-none'))) chooseVoice(s, Number(b.dataset.voiceNone), null);
  else if ((b = hit('art-yes'))) answerArt(s, Number(b.dataset.artYes), true);
  else if ((b = hit('art-no'))) answerArt(s, Number(b.dataset.artNo), false);
  else if ((b = hit('card-go') || hit('card-make'))) sendCard(s, Number(b.dataset.cardGo || b.dataset.cardMake), true);
  else if ((b = hit('card-way'))) sendCard(s, Number(b.dataset.cardWay), false, Number(b.dataset.way));
  else if ((b = hit('card-save'))) sendCard(s, Number(b.dataset.cardSave), false);
  else if ((b = hit('card-cancel'))) closeCard(Number(b.dataset.cardCancel));
  else if ((b = hit('card-edit'))) { editing = Number(b.dataset.cardEdit); said.delete(`c${editing}`); render(); document.querySelector(`textarea[data-draft="c${editing}:0"]`)?.focus(); }
  else if ((b = hit('model'))) show({ art: Number(b.dataset.model) });
  else if ((b = hit('look'))) { peek.look = b.dataset.look; render(); }
  else if ((b = hit('pick'))) { const on = itemsOf(s).find((x) => x.id === Number($('#own [data-part="big"]').dataset.art)); if (on) picks.set(`${on.id}:${on.q.n}`, Number(b.dataset.pick)); render(); }
  else if ((b = hit('screen'))) { const up = 'up' in b.dataset; screen = Number(b.dataset.screen); phase = 'asks'; kind = ''; if ($('#piece').open) $('#piece').close(); render(); if (up) document.querySelector('.screen')?.scrollIntoView({ block: 'start' }); }
  else if ((b = hit('kind'))) { kind = b.dataset.kind; render(); }
  else if ((b = hit('phase'))) { phase = b.dataset.phase; render(); }
  else if (hit('asks')) { phase = 'asks'; kind = ''; }
  else if ((b = hit('built'))) { e.preventDefault(); goBuilt = Number(b.dataset.built); kind = ''; phase = ''; location.hash = `#${where().name ? `${where().name}/` : ''}art`; }
  else if ((b = hit('art'))) show({ art: Number(b.dataset.art), dot: Number(b.dataset.dot) || 0 });
  else if ((b = hit('piece'))) show({ task: Number(b.dataset.piece) });
  else if ((b = hit('area'))) show({ area: b.dataset.area });
  else if (hit('more')) { newsShown += 12; render(); }
  else if ((b = hit('filter'))) { area = b.dataset.filter; render(); }
  else if (hit('notes')) { allNotes = !allNotes; render(); }
  else if ((b = hit('pause'))) act(`p${b.dataset.pause}`, { swarm: b.dataset.pause, action: b.dataset.to });
  else if ((b = hit('change'))) { replying = b.dataset.change; const v = /^v\d+$/.test(replying) && itemsOf(s).find((x) => x.id === Number(replying.slice(1)))?.voices?.answer; if (v?.text && !drafts.has(replying)) drafts.set(replying, v.text); said.delete(replying); render(); document.querySelector(`textarea[data-draft="${CSS.escape(replying)}"]`)?.focus(); }
  else if ((b = hit('cancel'))) { replying = ''; render(); }
  else if ((b = hit('ok') || hit('send'))) {
    const key = b.dataset.ok || b.dataset.send, x = s && forYou(s).find((n) => n.key === key), words = (drafts.get(key) || '').trim();
    if (!x) return;
    if (b.dataset.ok) act(key, { swarm: x.swarm, action: 'seen', note: x.note }, () => gone.set(key, Date.now()));
    else if (words) act(key, { swarm: x.swarm, action: 'reply', note: x.note, text: words }, () => { drafts.delete(key); replying = ''; gone.set(key, Date.now()); });
    else b.closest('.reply').querySelector('textarea').focus();
  }
}

/** Nothing that was readable stays in the page. */
function lock(msg = '') {
  feed?.lock();
  data = null; peek = null; replying = ''; newsShown = 8; area = ''; allNotes = false; watcher?.disconnect(); inView.clear(); $('#tip').hidden = true;
  kind = ''; phase = ''; screen = 0; editing = 0; wallWatch?.disconnect(); onWall.clear(); stopAlive(); clearTimeout(middle); wants.clear(); taken.clear();
  thumbs?.clear(); voices?.clear();
  for (const m of [gone, drafts, said, pics, picks, answered, changed, voiced, shown]) m.clear();
  films?.clear(); models?.clear(); // also what is kept on the device
  if ($('#piece').open) $('#piece').close();
  view3d?.dispose(); dropCards(); clearTimeout(snapSoon); taken.clear();
  $('#own').key = ''; text($('#tip'), '');
  for (const id of ['#own', '#piece-body', '#v-voices', '#live', '#pages']) { const el = $(id); el.drawn = null; el.innerHTML = ''; }
  dress(null); text($('title'), 'Project');
  $('#app').hidden = true; $('#login').hidden = false; $('#login-error').textContent = msg; $('#password').value = '';
}
/* A page left open loads newer code by itself, but never while he looks at a piece, types or would have to log in again. */
const MY_VERSION = new URL(import.meta.url).searchParams.get('v');
async function newerPage() {
  try {
    const live = /game\.js\?v=([\w-]+)/.exec(await (await fetch('./', { cache: 'no-store' })).text())?.[1];
    if (!live || !MY_VERSION || live === MY_VERSION || sessionStorage.getItem('tried-game') === live) return;
    const busy = $('#piece').open || [...drafts.values()].some(Boolean) || [...document.querySelectorAll('video,audio')].some((m) => !m.paused) || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
    if (busy || !feed?.isOpen() || !feed.remembered()) return;
    sessionStorage.setItem('tried-game', live); // once per version, so a slow server can't make it reload in circles
    location.reload();
  } catch {}
}

async function boot() {
  let ready;
  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault(); await ready;
    const btn = $('#unlock'); btn.disabled = true; btn.textContent = 'Unlocking…'; $('#login-error').textContent = '';
    try { await feed.unlock($('#password').value, $('#remember').checked); $('#password').value = ''; } catch (err) { $('#login-error').textContent = err.name === 'OperationError' ? 'Wrong password.' : `The laptop's feed can't be reached (${err.message}).`; }
    btn.disabled = false; btn.textContent = 'Unlock';
  });
  $('#lock').addEventListener('click', () => lock());
  // one film at a time
  document.addEventListener('play', (e) => { if (e.target.tagName === 'VIDEO') { voices?.leave(); for (const v of document.querySelectorAll('video')) if (v !== e.target) v.pause(); } }, true);
  $('#own').addEventListener('click', tap); $('#own').addEventListener('change', ownDay); $('#own').addEventListener('input', (e) => { if (e.target.dataset?.draft) drafts.set(e.target.dataset.draft, e.target.value); });
  $('#piece').addEventListener('click', (e) => { if (e.target === $('#piece') || e.target.closest('[data-close]')) $('#piece').close(); else if (peek?.art && view3d.tap(e)) return; else if (e.target.closest('[data-film],[data-voice],[data-voice-pick],[data-voice-none],[data-piece],[data-model],[data-look],[data-change],[data-cancel],[data-art-no],[data-card-go],[data-card-make],[data-card-way],[data-card-save],[data-card-cancel],[data-card-edit],[data-screen]')) tap(e); }); $('#piece').addEventListener('keydown', (e) => { if (peek?.art && view3d.key(e)) e.preventDefault(); });
  $('#piece').addEventListener('close', () => { view3d?.close(); voices?.leave(); peek = null; });
  $('#piece').addEventListener('input', (e) => { if (e.target.dataset?.draft) drafts.set(e.target.dataset.draft, e.target.value); });
  // a card with a model comes alive under the mouse, or in the middle of the screen
  $('#own').addEventListener('pointerover', (e) => { const card = e.pointerType === 'mouse' && e.target.closest?.('[data-alive]'); if (card) aliveSoon(Number(card.dataset.art), 150); });
  $('#own').addEventListener('pointerout', (e) => { const card = e.pointerType === 'mouse' && e.target.closest?.('[data-alive]'); if (card && !card.contains(e.relatedTarget)) stopAlive(); });
  window.addEventListener('scroll', lookForMiddle, { passive: true }); $('#piece').addEventListener('close', lookForMiddle);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopAlive(); else lookForMiddle(); });
  let hide = null;
  // A hidden page lets go of the laptop after a minute, so that it stops sending.
  document.addEventListener('visibilitychange', () => { clearTimeout(hide); if (document.hidden) hide = setTimeout(() => feed?.sleep(true), 60e3); else if (feed?.isOpen()) feed.sleep(false); });
  window.addEventListener('hashchange', () => { $('#tip').hidden = true; render(); window.scrollTo(0, 0); if (goBuilt) { const id = goBuilt; goBuilt = 0; document.querySelector(`[data-card="${id}"]`)?.scrollIntoView({ block: 'center' }); show({ art: id }); } });
  $('#piece-body').addEventListener('load', fitAll, true); window.addEventListener('resize', fitAll);
  for (const ev of ['pointerover', 'pointerdown', 'pointermove']) $('#own').addEventListener(ev, tip); $('#own').addEventListener('pointerleave', () => { $('#tip').hidden = true; }); window.addEventListener('resize', render); setInterval(render, 5000);
  setInterval(newerPage, 5 * 60e3); document.addEventListener('visibilitychange', () => { if (!document.hidden) newerPage(); });
  ready = (async () => {
    let config = { source: 'local', path: '../data/live.enc.json', pollSec: 10 };
    if (!['localhost', '127.0.0.1'].includes(location.hostname)) try { config = await (await fetch('../config.json', { cache: 'no-store' })).json(); } catch {}
    feed = openFeed({ config, onLocked: lock, onState: render, onData: (d) => { data = d; $('#login').hidden = true; $('#app').hidden = false; render(); } });
    thumbs = thumbStore({ feed, onChange: redraw });
    models = modelStore({ feed, busy: () => thumbs.busy() });
    films = filmStore({ feed, onChange: redraw, onHeard: paintFilms });
    voices = voicePlayer({ feed, onChange: redraw, onTime: paintVoices });
    view3d = viewer({ dialog: $('#piece'), models, put, data: () => { const s = project(); return { s, l: itemsOf(s), kind }; }, still: hadPicture, go: (id) => show({ art: id }) });
  })();
  await ready;
  if (!globalThis.crypto?.subtle) { $('#login-error').textContent = 'This page needs a secure address (https) to open the feed.'; return; }
  try { await feed.restore(); } catch { $('#login-error').textContent = 'No connection. Reload to try again.'; }
}
if (typeof document !== 'undefined') boot();
