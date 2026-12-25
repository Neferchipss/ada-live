// One project's own page. It opens the same sealed feed as the main dashboard and shows the project that has a page.
import * as M from '../model.mjs?v=sm-22';
import * as D from '../draw.mjs?v=sm-22';
import * as P from '../project.mjs?v=sm-22';
import * as S from '../stats.mjs?v=sm-22';
import * as A from '../art.mjs?v=sm-22';
import { openFeed } from './feed.mjs?v=sm-22';
import { modelStore } from './models.mjs?v=sm-22';
import { thumbStore } from './thumbs.mjs?v=sm-22';
import { standing, travels } from '../moves.mjs?v=sm-22';

const { esc, icon, mins } = D, $ = (s) => document.querySelector(s);
let feed = null, models = null, thumbs = null, data = null, now = 0, newsShown = 8, peek = null, replying = '', busy = '', picBusy = false, dressed = '', area = '', allNotes = false, drawnAt = 0, kind = '', phase = '', screen = 0, editing = 0;
const gone = new Map(), drafts = new Map(), said = new Map(), pics = new Map(), picks = new Map(), answered = new Map(), changed = new Map(); // pics: picture -> { at, src, asked }, answered: art and version -> yes or no, changed: art -> its card as he sent it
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

/** #art, #stats, #name and #name/stats: which project, and which of its pages. */
export function where(hash = location.hash) {
  const [a, b] = decodeURIComponent((hash || '').slice(1)).split('/');
  const own = ['stats', 'art'].includes(a), view = own ? a : b;
  return { name: own ? '' : a, stats: view === 'stats', art: view === 'art' };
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
  return x ? { key: `${s.id}:a${x.art}.${x.round}.${x.pic}`, v: 1, swarm: s.id, cmd: [x.art, x.round, x.pic] } : null;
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
  if (!where().art) stopAlive();
  for (const [k, t] of gone) if (now - t > 60e3) gone.delete(k);
  const s = project(), root = $('#own'), { stats, art } = where(), age = now - (data.generatedAt || 0), old = age > 150e3;
  put($('#live'), `<i class="lamp"></i>${esc(old ? `The laptop last answered ${ago(data.generatedAt)}. This is how things were then.` : feed.isLive() ? 'Live' : 'Updates every minute')}`);
  $('.line')?.classList.toggle('off', old);
  if (!s) { dress(null); text($('title'), 'Project'); put(root, '<p class="muted">No project with its own page is running on the laptop.</p>'); return; }
  dress(s); text($('title'), `${s.name}: ${s.counts.done} of ${s.counts.total}`);
  const arts = A.items(s, answered, changed), asks = A.waiting(arts).length, reads = A.toRead(arts).length, todo = asks + reads, on = art ? 'art' : stats ? 'stats' : '';
  put($('#pages'), [['', 'Overview'], ...(Array.isArray(s.art) ? [['art', 'Art']] : []), ['stats', 'Stats']].map(([v, name]) => `<a href="#${esc(v ? (where().name ? `${where().name}/${v}` : v) : where().name)}"${on === v ? ' aria-current="page"' : ''}>${name}${v === 'art' && todo ? `<b class="n" aria-label="${todo} waiting for you">${todo}</b>` : ''}</a>`).join(''));
  if (art) { if ($('#piece').open) drawPiece(s); renderArt(s, root, arts); flushWants(); return; }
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
  const look = todo ? `<article class="note"><div class="kind look">${icon('eye')}Art</div><p>${[asks ? `${asks === 1 ? 'One picture waits' : `${asks} pictures wait`} for your yes.` : '', reads ? `${reads === 1 ? 'One card waits' : `${reads} cards wait`} for you.` : ''].filter(Boolean).join(' ')}</p><div class="acts"><a class="b" href="#${esc(where().name ? `${where().name}/art` : 'art')}">Look at ${todo === 1 ? 'it' : 'them'}</a></div></article>` : '';
  if (put(part('notes'), look + (look && !mine.length ? '' : notesHtml(mine)))) { for (const t of part('notes').querySelectorAll('textarea')) t.value = drafts.get(t.dataset.draft) || ''; for (const d of part('notes').querySelectorAll('details')) d.open = open.includes(d.dataset.why); }
  if (part('blocks')) { put(part('blocks'), s.blocks.map(blockHtml).join('')); for (const el of part('blocks').querySelectorAll('[data-bars]')) put(el, D.bars(s.blocks[el.dataset.bars].bars, el.clientWidth || 220, '', 90, false)); }
  if ($('#piece').open) drawPiece(s);
}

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
function renderArt(s, root, l) {
  if (kind && !A.groups(l).includes(kind)) kind = '';
  const w = A.waiting(l), on = w.find((a) => a.id === screen) || w[0] || null, live = feed.isLive(), key = on && `a${on.id}`;
  put(root, `<!--${esc(JSON.stringify([s.id, A.shape(l, on)]))}-->${A.pageHtml(s, l, kind, on)}`);
  const part = (n) => root.querySelector(`[data-part="${n}"]`);
  text(part('sum'), A.sumLine(l));
  put(part('kinds'), A.kindsHtml(l, kind)); put(part('phases'), A.phasesHtml(phase));
  if (put(part('gallery'), A.galleryHtml(l, kind, phase, on?.id))) {
    wallWatch?.disconnect(); onWall.clear();
    wallWatch = new IntersectionObserver((es) => { for (const x of es) onWall[x.isIntersecting ? 'add' : 'delete'](x.target); }, { rootMargin: '200px 0px' });
    for (const x of root.querySelectorAll('[data-see]')) wallWatch.observe(x);
    lookForMiddle();
  }
  if (on) {
    const pick = Math.min(picks.get(`${on.id}:${on.q.n}`) || 1, on.q.pics.length), src = artPicture(s, { art: on.id, round: on.q.n, pic: pick }, true);
    put(part('big'), src ? `<img src="${src}" alt="${esc(on.q.pics[pick - 1]?.says || on.q.says)}">` : `<span>${live ? 'The picture is on its way.' : 'The picture comes when the laptop is connected.'}</span>`);
    if (part('pick')) put(part('pick'), A.pickHtml(on, pick, (k) => artPicture(s, { art: on.id, round: on.q.n, pic: k })));
    put(part('facts'), A.factsHtml(on)); if (part('more')) put(part('more'), A.moreHtml(l, on));
    answerBox(part('answer'), A.answerHtml(on, pick, replying === key, said.get(key), live));
  }
  put(part('happened'), A.storyHtml(l, now));
  for (const a of l) { const el = root.querySelector(`[data-tile="${a.id}"]`); if (el) put(el, A.underHtml(a)); }
  // every entry's picture is asked for, those on the screen first
  const places = [...root.querySelectorAll('[data-see]')].sort((x, y) => onWall.has(y) - onWall.has(x)), models3d = [];
  for (const el of places) {
    const a = l.find((x) => x.id === Number(el.dataset.see));
    if (!a) continue;
    const f = A.face(a);
    let src = f ? artPicture(s, f) : '';
    // where the thing is built and only drawings of it exist, the model itself is the picture
    if (A.hasModel(a) && A.fromModel(a)) { models3d.push(a); src = thumbs.src(`${s.id}:m${a.id}`) || src; }
    setPicture(el, src);
  }
  if (alive && !alive.canvas.isConnected) stopAlive();
  if (l.some(A.hasModel)) {
    models?.fill(s, l.filter(A.hasModel)); // the missing models come in quietly, so that they open at once
    if (!warm) { warm = true; setTimeout(() => import('./turntable.mjs?v=sm-22').catch(() => { warm = false; }), 1500); }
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
let warm = false, table = null, turned = null; // table: what turntable.mjs gives back, turned: { id, on, facts }
/* a picture taken from a model, once for each version of it */
let snapping = false, noThreeD = false;
const taken = new Set();
async function takePictures(s, list) {
  if (snapping || noThreeD || alive || $('#table').open) return;
  snapping = true;
  try {
    for (const a of list) {
      const key = `${s.id}:m${a.id}`;
      if (taken.has(`${key}:${a.model.v}`) || thumbs.has(key, a.model.v) || await thumbs.recall(key, a.model.v)) { if (!taken.has(`${key}:${a.model.v}`)) { taken.add(`${key}:${a.model.v}`); redraw(); } continue; }
      const bytes = await models.peek(s, a);
      if (!bytes || alive || $('#table').open) continue; // it is taken once the model is here
      const room = document.createElement('div'), c = document.createElement('canvas');
      room.className = 'g-studio'; room.append(c); document.body.append(room);
      try {
        const { putOnTable } = await import('./turntable.mjs?v=sm-22'), t = await putOnTable(c, bytes, { real: a.model.game, still: true, card: true });
        const blob = await t.still(); t.close();
        if (blob && data) { taken.add(`${key}:${a.model.v}`); await thumbs.keep(key, a.model.v, blob); }
      } catch (e) { if (/webgl/i.test(e.message)) noThreeD = true; taken.add(`${key}:${a.model.v}`); } finally { room.remove(); }
    }
  } finally { snapping = false; }
}
/* the card that is alive: its model, turning or walking. Only one at a time. */
let alive = null, soon = 0, middle = 0;
const mouse = () => matchMedia('(hover:hover) and (pointer:fine)').matches, calm = () => matchMedia('(prefers-reduced-motion:reduce)').matches;
function stopAlive() {
  clearTimeout(soon);
  if (!alive) return;
  alive.table?.close(); alive.canvas.remove(); alive.place.classList.remove('alive'); alive = null;
}
function aliveSoon(id, wait) {
  if (alive?.id === id) return;
  stopAlive();
  if (calm() || noThreeD) return;
  soon = setTimeout(() => startAlive(id), wait);
}
async function startAlive(id) {
  const s = project(), a = s && A.items(s, answered, changed).find((x) => x.id === id), place = $('#own').querySelector(`[data-see="${id}"]`);
  if (!a || !A.hasModel(a) || !place || $('#piece').open || $('#table').open || document.hidden) return;
  const c = document.createElement('canvas'), me = alive = { id, canvas: c, place, table: null };
  c.setAttribute('aria-hidden', 'true'); place.append(c);
  try {
    const code = import('./turntable.mjs?v=sm-22'); code.catch(() => {});
    const bytes = await models.get(s, a), { putOnTable } = await code;
    if (alive !== me) return;
    const walk = A.walkOf(a.model.moves), t = await putOnTable(c, bytes, { real: a.model.game, card: true, still: !!walk && travels(walk) });
    if (alive !== me) { t.close(); return; }
    me.table = t;
    const own = A.walkOf(t.facts.moves);
    t.move(own && travels(own) ? own : standing(t.facts.moves), 0);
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
/** The picture of an entry, if the page already has it. Nothing is asked for here. */
const hadPicture = (s, a) => { const f = A.face(a), k = f && (f.task ? `${s.id}:${f.task}` : `${s.id}:a${f.art}.${f.round}.${f.pic}`); return (k && (pics.get(`${k}:big`)?.src || pics.get(k)?.src)) || (f && thumbs.src(itemOf(s, f)?.key)) || ''; };
/** How far the model is: 0 to 1. */
function progress(x) { const bar = $('#t-bar'); bar.hidden = false; bar.style.setProperty('--done', x.toFixed(3)); bar.setAttribute('aria-valuenow', String(Math.round(x * 100))); }
async function openModel(id) {
  stopAlive();
  const s = project(), a = A.items(s, answered, changed).find((x) => x.id === id), box = $('#table');
  if (!a || !A.hasModel(a)) return;
  closeModel();
  const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
  const me = turned = { id, facts: null, on: { light: 'day', look: 'colour', turning: !calm, person: false, bones: false, move: '', all: false, paused: false, slow: false } }, say = (t) => text($('#t-say'), t), src = hadPicture(s, a);
  text($('#table-title'), a.title); put($('#t-tools'), ''); say('Getting the model.');
  put($('#t-shot'), src ? `<img src="${src}" alt="">` : ''); $('#t-wait').hidden = false; $('#t-again').hidden = true; progress(0);
  if ($('#piece').open) $('#piece').close();
  if (!box.open) box.showModal();
  try {
    const code = import('./turntable.mjs?v=sm-22'); code.catch(() => {});
    const bytes = await models.get(s, a, (x) => { if (turned === me) progress(x); }), { putOnTable } = await code;
    if (turned !== me) return;
    const c = document.createElement('canvas'); c.setAttribute('aria-label', `${a.title}, a 3D model to turn`); c.tabIndex = 0; $('#t-room').prepend(c);
    const t = await putOnTable(c, bytes, { real: a.model.game, still: !me.on.turning, onMove: (name) => { if (turned === me) { me.on.move = name; drawTools(); } } });
    if (turned !== me) { t.close(); c.remove(); return; }
    table = t; me.facts = t.facts;
    // it opens walking when it can, otherwise standing
    const walk = !calm && A.walkOf(t.facts.moves);
    me.on.move = t.move(walk && travels(walk) ? walk : standing(t.facts.moves), 0);
    $('#t-wait').hidden = true; say(''); drawTools();
  } catch (e) {
    if (turned !== me) return;
    $('#t-room canvas')?.remove(); $('#t-bar').hidden = true;
    const none = /webgl/i.test(e.message);
    say(none ? 'This device can’t show 3D.' : /^(The|This|A|Locked)\b.*\.$/.test(e.message) ? e.message : 'The model could not be opened.'); $('#t-again').hidden = none;
  }
}
const drawTools = () => put($('#t-tools'), A.tableHtml(turned?.facts, turned?.on));
function closeModel() { turned = null; table?.close(); table = null; $('#t-room canvas')?.remove(); put($('#t-tools'), ''); $('#t-wait').hidden = true; }
function tapTable(e) {
  if (e.target.closest('[data-shut]')) { $('#table').close(); return; }
  if (e.target.closest('[data-again]')) { if (turned) openModel(turned.id); return; }
  const b = e.target.closest('button'), on = turned?.on;
  if (!b || !table) return;
  if (b.dataset.light) table.light(on.light = b.dataset.light);
  else if (b.dataset.look) table.look(on.look = b.dataset.look);
  else if (b.dataset.flip) { const k = b.dataset.flip; on[k] = !on[k]; table[k](on[k]); }
  else if ('move' in b.dataset) { on.move = table.move(b.dataset.move); if (on.paused) table.paused(on.paused = false); }
  else if ('all' in b.dataset) on.all = !on.all;
  else if ('home' in b.dataset) table.home();
  drawTools();
}
/** Draws yes and no, and keeps what he has typed. */
function answerBox(el, html) { if (put(el, html)) for (const t of el.querySelectorAll('textarea')) t.value = drafts.get(t.dataset.draft) || ''; }
/** Sends his changes to a card, and whether its pictures may be made. */
function sendCard(s, id, go, choice = null) {
  const a = A.items(s, answered, changed).find((x) => x.id === id), key = `c${id}`;
  if (!a?.card || a.card.sent || busy) return;
  const texts = editing === id ? A.cardTexts(a, drafts) : null;
  if (!texts && !go && choice === null) { closeCard(id); return; }
  const d = a.card.details, names = [...d.map((x) => x.name), 'Anything else'], details = texts ? texts.map((t, i) => ({ name: names[i], text: t.trim() })).filter((x) => x.text) : d;
  if (!details.length) { said.set(key, 'Leave at least one detail.'); render(); return; }
  act(key, { swarm: s.id, action: 'art-card', art: id, round: a.card.n, go, ...(texts ? { texts } : {}), ...(choice === null ? {} : { choice }) }, () => { changed.set(id, { n: a.card.n, details, go, at: Date.now(), ...(choice === null ? {} : { choice }) }); if (editing === id) closeCard(id); });
}
function closeCard(id) { for (const k of [...drafts.keys()]) if (k.startsWith(`c${id}:`)) drafts.delete(k); said.delete(`c${id}`); if (editing === id) editing = 0; render(); }
function answerArt(s, id, yes) {
  const a = A.items(s, answered, changed).find((x) => x.id === id), key = `a${id}`, words = (drafts.get(key) || '').trim();
  if (!a?.q || busy) return;
  if (!yes && !words) { document.querySelector(`textarea[data-draft="${key}"]`)?.focus(); return; }
  const pick = Math.min(picks.get(`${id}:${a.q.n}`) || 1, a.q.pics.length);
  act(key, { swarm: s.id, action: yes ? 'art-yes' : 'art-no', art: id, round: a.q.n, ...(yes ? { pick } : { text: words }) }, () => { answered.set(`${id}:${a.q.n}`, yes ? 'yes' : 'no'); if (!yes) drafts.delete(key); if (replying === key) replying = ''; });
}
/* the stats page: drawn again every half minute, or when something new came in */
function renderStats(s, root) {
  const pad = window.innerWidth < 700 ? 82 : 116, app = Math.min(1440, window.innerWidth) - 36, width = Math.max(240, Math.round((window.innerWidth >= 1000 ? app / 2 : app) - pad)), key = `stats ${s.id} ${width} ${s.counts.done} ${s.workersNow.length} ${s.stats?.sessions?.length}`;
  if (root.key === key && Date.now() - drawnAt < 30e3 && root.querySelector('.counts')) return;
  const open = [...root.querySelectorAll('details')].map((d) => d.open);
  root.key = key; drawnAt = Date.now();
  if (put(root, `<header class="s-head"><h1>${esc(s.name)}</h1><p>How fast it is being built, and where the time goes.</p></header>${S.statsHtml(s, now, width)}`)) root.querySelectorAll('details').forEach((d, i) => { d.open = !!open[i]; });
}
/* a small label at the mark under the mouse, the finger or the keyboard */
function tip(e) {
  const el = e.target.closest?.('[data-tip]'), t = $('#tip');
  if (!el) { t.hidden = true; return; }
  text(t, el.dataset.tip); t.hidden = false;
  const b = el.getBoundingClientRect(), w = t.offsetWidth, x = Math.max(8, Math.min(window.innerWidth - w - 8, (e.clientX || b.left + b.width / 2) - w / 2));
  t.style.left = `${x}px`; t.style.top = `${Math.max(8, b.top - t.offsetHeight - 8)}px`;
}

/* the window with one room, or one piece of the game */
function drawPiece(s) {
  if (!s || !peek) return;
  if (peek.art) { const a = A.items(s, answered, changed).find((x) => x.id === peek.art), key = `a${peek.art}`; if (!a) return; const body = $('#piece-body'), top = body.scrollTop; put(body, `${A.entryHtml(s, a, peek.look ??= A.firstLook(a), (x, big) => artPicture(s, x.t ? { task: x.t.id } : { art: a.id, round: x.r.n, pic: x.k }, big), now)}<div data-part="entry"></div>`); answerBox($('#piece-body').querySelector('[data-part="entry"]'), a.state === 'yes' ? A.answerHtml(a, 1, replying === key, said.get(key), feed.isLive()) : ''); const words = body.querySelector('[data-part="words"]'); if (put(words, A.cardHtml(a, editing === a.id, said.get(`c${a.id}`), feed.isLive()))) for (const t of words.querySelectorAll('textarea')) if (drafts.has(t.dataset.draft)) t.value = drafts.get(t.dataset.draft); body.scrollTop = top; return; }
  if (peek.area) { const a = P.areas(s).find((x) => x.id === peek.area); if (a) put($('#piece-body'), `<h2 id="piece-title">${esc(a.name)}</h2><p>${esc(a.about || '')}</p><ul class="in-room">${a.tasks.map((t) => P.pieceRow(t, s)).join('') || '<li>Nothing planned here yet.</li>'}</ul>`); return; }
  const t = s.tasks.find((x) => x.id === peek.task), w = s.workersNow.find((x) => x.id === peek.task), src = picture(s, t);
  if (t) put($('#piece-body'), `<h2 id="piece-title">${esc(t.title)}</h2><p>${esc([P.stateWord(t, s), w ? P.saying({ ...w, words: s.page?.words }) : '', t.finished ? ago(t.finished) : '', t.sent ? `sent back ${t.sent === 1 ? 'once' : `${t.sent} times`}` : ''].filter(Boolean).join(', '))}</p>${src ? `<img src="${src}" alt="The newest picture of it">` : ''}${P.newsText(t) ? `<p>${esc(P.newsText(t))}</p>` : ''}${t.waits?.length ? `<p>Waits for:</p><ul class="in-room">${t.waits.map((id) => s.tasks.find((x) => x.id === id)).filter(Boolean).map((x) => P.pieceRow(x, s)).join('')}</ul>` : ''}${t.why ? `<p>${esc(t.why)}</p>` : ''}`);
}
function show(what) { stopAlive(); peek = what; $('#piece').classList.toggle('art', !!what.art); $('#piece-body').drawn = null; drawPiece(project()); if (!$('#piece').open) $('#piece').showModal(); flushWants(); }

async function act(key, cmd, done) {
  if (busy) return;
  busy = key; said.set(key, 'Sending…'); render();
  try { const r = await feed.ask({ type: 'swarm', ...cmd }); if (!r?.ok) throw new Error(r?.err ? `Not sent: ${r.err}` : 'Not sent.'); said.delete(key); done?.(); } catch (e) { said.set(key, e.message); }
  busy = ''; render();
}
function tap(e) {
  const hit = (n) => e.target.closest(`[data-${n}]`), s = project();
  let b;
  if ((b = hit('art-yes'))) answerArt(s, Number(b.dataset.artYes), true);
  else if ((b = hit('art-no'))) answerArt(s, Number(b.dataset.artNo), false);
  else if ((b = hit('card-go') || hit('card-make'))) sendCard(s, Number(b.dataset.cardGo || b.dataset.cardMake), true);
  else if ((b = hit('card-way'))) sendCard(s, Number(b.dataset.cardWay), false, Number(b.dataset.way));
  else if ((b = hit('card-save'))) sendCard(s, Number(b.dataset.cardSave), false);
  else if ((b = hit('card-cancel'))) closeCard(Number(b.dataset.cardCancel));
  else if ((b = hit('card-edit'))) { editing = Number(b.dataset.cardEdit); said.delete(`c${editing}`); render(); document.querySelector(`textarea[data-draft="c${editing}:0"]`)?.focus(); }
  else if ((b = hit('model'))) openModel(Number(b.dataset.model));
  else if ((b = hit('look'))) { peek.look = b.dataset.look; render(); }
  else if ((b = hit('pick'))) { const on = A.items(s, answered, changed).find((x) => x.id === Number($('#own [data-part="big"]').dataset.art)); if (on) picks.set(`${on.id}:${on.q.n}`, Number(b.dataset.pick)); render(); }
  else if ((b = hit('screen'))) { const up = 'up' in b.dataset; screen = Number(b.dataset.screen); if ($('#piece').open) $('#piece').close(); render(); if (up) document.querySelector('.screen')?.scrollIntoView({ block: 'start' }); }
  else if ((b = hit('kind'))) { kind = b.dataset.kind; render(); }
  else if ((b = hit('phase'))) { phase = b.dataset.phase; render(); }
  else if ((b = hit('art'))) show({ art: Number(b.dataset.art) });
  else if ((b = hit('piece'))) show({ task: Number(b.dataset.piece) });
  else if ((b = hit('area'))) show({ area: b.dataset.area });
  else if (hit('more')) { newsShown += 12; render(); }
  else if ((b = hit('filter'))) { area = b.dataset.filter; render(); }
  else if (hit('notes')) { allNotes = !allNotes; render(); }
  else if ((b = hit('pause'))) act(`p${b.dataset.pause}`, { swarm: b.dataset.pause, action: b.dataset.to });
  else if ((b = hit('change'))) { replying = b.dataset.change; said.delete(replying); render(); document.querySelector(`textarea[data-draft="${CSS.escape(replying)}"]`)?.focus(); }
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
  thumbs?.clear();
  for (const m of [gone, drafts, said, pics, picks, answered, changed]) m.clear();
  models?.clear(); // also what is kept on the device
  if ($('#piece').open) $('#piece').close();
  if ($('#table').open) $('#table').close();
  closeModel(); text($('#table-title'), ''); text($('#t-say'), '');
  $('#own').key = ''; text($('#tip'), '');
  for (const id of ['#own', '#piece-body', '#live', '#pages']) { const el = $(id); el.drawn = null; el.innerHTML = ''; }
  dress(null); text($('title'), 'Project');
  $('#app').hidden = true; $('#login').hidden = false; $('#login-error').textContent = msg; $('#password').value = '';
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
  $('#own').addEventListener('click', tap); $('#own').addEventListener('input', (e) => { if (e.target.dataset?.draft) drafts.set(e.target.dataset.draft, e.target.value); });
  $('#piece').addEventListener('click', (e) => { if (e.target === $('#piece') || e.target.closest('[data-close]')) $('#piece').close(); else if (e.target.closest('[data-piece],[data-model],[data-look],[data-change],[data-cancel],[data-art-no],[data-card-go],[data-card-make],[data-card-way],[data-card-save],[data-card-cancel],[data-card-edit],[data-screen]')) tap(e); }); $('#piece').addEventListener('input', (e) => { if (e.target.dataset?.draft) drafts.set(e.target.dataset.draft, e.target.value); });
  // a card with a model comes alive under the mouse, or in the middle of the screen
  $('#own').addEventListener('pointerover', (e) => { const card = e.pointerType === 'mouse' && e.target.closest?.('[data-alive]'); if (card) aliveSoon(Number(card.dataset.art), 150); });
  $('#own').addEventListener('pointerout', (e) => { const card = e.pointerType === 'mouse' && e.target.closest?.('[data-alive]'); if (card && !card.contains(e.relatedTarget)) stopAlive(); });
  window.addEventListener('scroll', lookForMiddle, { passive: true }); $('#piece').addEventListener('close', lookForMiddle);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopAlive(); else lookForMiddle(); });
  $('#table').addEventListener('click', tapTable); $('#table').addEventListener('close', closeModel);
  let hide = null;
  // A hidden page lets go of the laptop after a minute, so that it stops sending.
  document.addEventListener('visibilitychange', () => { clearTimeout(hide); if (document.hidden) hide = setTimeout(() => feed?.sleep(true), 60e3); else if (feed?.isOpen()) feed.sleep(false); });
  window.addEventListener('hashchange', () => { $('#tip').hidden = true; render(); window.scrollTo(0, 0); });
  for (const ev of ['pointerover', 'pointerdown', 'pointermove']) $('#own').addEventListener(ev, tip); $('#own').addEventListener('pointerleave', () => { $('#tip').hidden = true; }); window.addEventListener('resize', render); setInterval(render, 5000);
  ready = (async () => {
    let config = { source: 'local', path: '../data/live.enc.json', pollSec: 10 };
    if (!['localhost', '127.0.0.1'].includes(location.hostname)) try { config = await (await fetch('../config.json', { cache: 'no-store' })).json(); } catch {}
    feed = openFeed({ config, onLocked: lock, onState: render, onData: (d) => { data = d; $('#login').hidden = true; $('#app').hidden = false; render(); } });
    thumbs = thumbStore({ feed, onChange: redraw });
    models = modelStore({ feed, busy: () => thumbs.busy() });
  })();
  await ready;
  if (!globalThis.crypto?.subtle) { $('#login-error').textContent = 'This page needs a secure address (https) to open the feed.'; return; }
  try { await feed.restore(); } catch { $('#login-error').textContent = 'No connection. Reload to try again.'; }
}
if (typeof document !== 'undefined') boot();
