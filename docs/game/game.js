// One project's own page. It opens the same sealed feed as the main dashboard and shows the project that has a page.
import * as M from '../model.mjs?v=sm-7';
import * as D from '../draw.mjs?v=sm-7';
import * as P from '../project.mjs?v=sm-7';
import { openFeed } from './feed.mjs?v=sm-7';

const { esc, icon, mins } = D, $ = (s) => document.querySelector(s);
let feed = null, data = null, now = 0, newsShown = 6, peek = null, replying = '', busy = '', picBusy = false, dressed = '';
const gone = new Map(), drafts = new Map(), said = new Map(), pics = new Map(); // pics: task -> { at, src, asked }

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

/** The project this page is about: the one named after # in the address, or else the one that is running. */
export function project() {
  const all = M.swarms(data).filter((s) => s.page), name = decodeURIComponent((location.hash || '').slice(1));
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
function picture(s, t) {
  if (!t?.picture) return '';
  const k = `${s.id}:${t.id}`, had = pics.get(k) || { at: 0, src: '', asked: 0 };
  if (had.at !== t.picture && !picBusy && feed.isLive() && Date.now() - had.asked > 12e3) {
    picBusy = true; had.asked = Date.now(); pics.set(k, had);
    feed.ask({ type: 'swarm-picture', swarm: s.id, task: t.id }).then((r) => { if (r.ok && /^[A-Za-z0-9+/=]+$/.test(r.jpg || '')) Object.assign(had, { at: r.at, src: `data:image/jpeg;base64,${r.jpg}` }); }).catch(() => {}).finally(() => { picBusy = false; render(); });
  }
  return had.src;
}

const EVENT_ICON = { merged: 'merge', finished: 'check', approved: 'eye', work: 'build', plan: 'choice', planner: 'choice', split: 'choice', pause: 'pause', start: 'play', resume: 'play', stop: 'pause', problem: 'flag', failed: 'flag', stuck: 'flag', 'sent back': 'edit' };
const feedHtml = (s) => (s.events.length ? `<ol class="feed">${[...s.events].sort((a, b) => b.at - a.at).slice(0, 10).map((e) => `<li>${icon(EVENT_ICON[e.kind] || 'dots')}<span>${esc(M.eventText(s, e))}</span><time>${esc(mins(now - e.at))}</time></li>`).join('')}</ol>` : '<p class="muted">Nothing yet.</p>');
const web = (u) => (/^https:\/\/[^\s"'<>]+$/i.test(u || '') ? u : '');
function blockHtml(b, i) {
  const pct = Number.isFinite(b.progress) ? Math.max(0, Math.min(100, b.progress)) : null, link = web(b.link), list = Array.isArray(b.list) ? b.list : [];
  return `<div class="blk"><h3>${esc(b.name)}</h3>${b.value ? `<div class="big">${esc(b.value)}</div>` : ''}${pct === null ? '' : `<div class="meter" role="img" aria-label="${pct}%"><i style="width:${pct}%"></i></div>`}${Array.isArray(b.bars) && b.bars.length ? `<div class="chart" data-bars="${i}"></div>` : ''}${list.length ? `<ul>${list.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}${b.note ? `<p>${esc(b.note)}</p>` : ''}${link ? `<p><a href="${esc(link)}" target="_blank" rel="noopener noreferrer">Open</a></p>` : ''}</div>`;
}
function noteHtml(x) {
  const line = said.get(x.key), guard = x.type === 'guard';
  const acts = guard ? '' : replying === x.key ? `<div class="reply"><textarea data-draft="${esc(x.key)}" aria-label="What should change?" placeholder="What should change?" maxlength="4000"></textarea><div class="acts"><button type="button" class="b go" data-send="${esc(x.key)}">Send</button><button type="button" class="b quiet" data-cancel="${esc(x.key)}">Cancel</button></div></div>`
    : `<div class="acts"><button type="button" class="b" data-ok="${esc(x.key)}">${icon('check')}Got it</button><button type="button" class="b quiet" data-change="${esc(x.key)}">${icon('edit')}Change this</button></div>`;
  return `<article class="note"><div class="kind${x.amber ? ' look' : ''}">${icon(x.amber ? 'eye' : 'choice')}${esc(guard ? 'The team is on hold' : M.noteLabel(x.kind))}</div><p>${esc(x.text)}</p>${acts}${line ? `<p class="ans" role="status">${esc(line)}</p>` : ''}</article>`;
}
const forYou = (s) => M.forYou([s], [], now).filter((x) => !gone.has(x.key));

function render() {
  if (!data || !feed?.isOpen()) return;
  now = Date.now();
  for (const [k, t] of gone) if (now - t > 60e3) gone.delete(k);
  const s = project(), root = $('#own'), age = now - (data.generatedAt || 0), old = age > 150e3;
  put($('#live'), `<i class="lamp"></i>${esc(old ? `The laptop last answered ${ago(data.generatedAt)}. This is how things were then.` : feed.isLive() ? 'Live' : 'Updates every minute')}`);
  $('.line')?.classList.toggle('off', old);
  if (!s) { dress(null); text($('title'), 'Project'); put(root, '<p class="muted">No project with its own page is running on the laptop.</p>'); return; }
  dress(s); text($('title'), `${s.name}: ${s.counts.done} of ${s.counts.total}`);
  const rooms = P.areas(s), wide = P.rows(s.page.map?.wide), tall = P.rows(s.page.map?.tall), crew = P.team(s), mine = forYou(s);
  const news = [...s.merging, ...s.finishedTasks].slice(0, 30), shape = [s.id, rooms.map((a) => a.id), wide, tall, crew.map((c) => [c.name, c.places.length]), Math.min(news.length, newsShown), !!s.blocks.length];
  put(root, `<!--${esc(JSON.stringify(shape))}--><div class="hero"><div class="h-text"><h1>${esc(s.name)}</h1><p class="h-line">${esc(s.page.line || '')}</p><p class="h-n" data-part="count"></p><p class="h-now" data-part="now"></p><dl class="tally" data-part="tally"></dl><div data-part="acts"></div></div>`
    + `<figure class="yard"><div class="plan${wide && tall ? '' : ' loose'}">${rooms.map((a) => `<button type="button" class="room" data-area="${a.id}"></button>`).join('')}</div><figcaption>${icon('spark')}A room gets brighter as its pieces go in. Each dot is a worker: the big orange ones are Opus, the small white ones Sonnet. Press a room to look inside.</figcaption></figure></div>`
    + `<section class="stitch"><h2>The team, live</h2>${crew.map((c) => `<div class="acc"><div class="acc-h"><h3>${esc(c.title)}</h3><p data-note="${esc(c.name)}"></p></div><div class="seats">${c.places.map((_, i) => `<div data-seat="${esc(c.name)}|${i}"></div>`).join('')}</div></div>`).join('')}<p class="coach" data-part="coach"></p></section>`
    + `<div class="stitch halves"><section class="book"><h2>New in the game</h2>${news.length ? news.slice(0, newsShown).map((_, i) => `<div data-news="${i}"></div>`).join('') : '<p class="none">Nothing is in yet. The first pieces show up here with a picture.</p>'}${news.length > newsShown ? '<button type="button" class="b" data-more="1">Show more</button>' : ''}</section>`
    + `<div class="h-side"><section><h2>For you</h2><div data-part="notes"></div></section><section><h2>Just happened</h2><div data-part="feed"></div></section></div></div>`
    + `<section class="stitch"><h2>Every piece</h2><div class="pieces">${rooms.map((a) => `<div data-list="${a.id}"></div>`).join('')}</div></section>${s.blocks.length ? '<section class="stitch"><h2>Good to know</h2><div class="blocks" data-part="blocks"></div></section>' : ''}`);
  const part = (n) => root.querySelector(`[data-part="${n}"]`), plan = root.querySelector('.plan');
  plan.style.setProperty('--wide', wide || 'none'); plan.style.setProperty('--tall', tall || 'none');
  put(part('count'), `<b>${s.counts.done}</b><span>of ${s.counts.total} pieces are in the game</span>`);
  text(part('now'), P.sentence(s)); put(part('tally'), P.tally(s, mine.filter((x) => x.amber).length));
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
    text(root.querySelector(`[data-note="${CSS.escape(c.name)}"]`), c.note);
    c.places.forEach((p, i) => put(root.querySelector(`[data-seat="${CSS.escape(`${c.name}|${i}`)}"]`), P.placeHtml(p, now, p.w ? picture(s, p.w) : '')));
  }
  news.slice(0, newsShown).forEach((t, i) => put(root.querySelector(`[data-news="${i}"]`), P.newsHtml(t, now, picture(s, t))));
  put(part('coach'), P.coachHtml(s, now)); put(part('feed'), feedHtml(s));
  if (put(part('notes'), mine.length ? mine.map(noteHtml).join('') : '<p class="muted">Nothing right now.</p>')) for (const t of part('notes').querySelectorAll('textarea')) t.value = drafts.get(t.dataset.draft) || '';
  if (part('blocks')) { put(part('blocks'), s.blocks.map(blockHtml).join('')); for (const el of part('blocks').querySelectorAll('[data-bars]')) put(el, D.bars(s.blocks[el.dataset.bars].bars, el.clientWidth || 220, '', 90, false)); }
  if ($('#piece').open) drawPiece(s);
}

/* the window with one room, or one piece of the game */
function drawPiece(s) {
  if (!s || !peek) return;
  if (peek.area) { const a = P.areas(s).find((x) => x.id === peek.area); if (a) put($('#piece-body'), `<h2 id="piece-title">${esc(a.name)}</h2><p>${esc(a.about || '')}</p><ul class="in-room">${a.tasks.map((t) => P.pieceRow(t, s)).join('') || '<li>Nothing planned here yet.</li>'}</ul>`); return; }
  const t = s.tasks.find((x) => x.id === peek.task), w = s.workersNow.find((x) => x.id === peek.task), src = picture(s, t);
  if (t) put($('#piece-body'), `<h2 id="piece-title">${esc(t.title)}</h2><p>${esc([P.stateWord(t, s), w ? P.saying(w) : '', t.finished ? ago(t.finished) : '', t.sent ? `sent back ${t.sent === 1 ? 'once' : `${t.sent} times`}` : ''].filter(Boolean).join(', '))}</p>${src ? `<img src="${src}" alt="The newest picture of it">` : ''}${t.said ? `<p>${esc(t.said)}</p>` : ''}${t.why ? `<p>${esc(t.why)}</p>` : ''}`);
}
function show(what) { peek = what; $('#piece-body').drawn = null; drawPiece(project()); if (!$('#piece').open) $('#piece').showModal(); }

async function act(key, cmd, done) {
  if (busy) return;
  busy = key; said.set(key, 'Sending…'); render();
  try { const r = await feed.ask({ type: 'swarm', ...cmd }); if (!r?.ok) throw new Error(r?.err ? `Not sent: ${r.err}` : 'Not sent.'); said.delete(key); done?.(); } catch (e) { said.set(key, e.message); }
  busy = ''; render();
}
function tap(e) {
  const hit = (n) => e.target.closest(`[data-${n}]`), s = project();
  let b;
  if ((b = hit('piece'))) show({ task: Number(b.dataset.piece) });
  else if ((b = hit('area'))) show({ area: b.dataset.area });
  else if (hit('more')) { newsShown += 12; render(); }
  else if ((b = hit('pause'))) act(`p${b.dataset.pause}`, { swarm: b.dataset.pause, action: b.dataset.to });
  else if ((b = hit('change'))) { replying = b.dataset.change; said.delete(replying); render(); $('#own').querySelector('textarea')?.focus(); }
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
  data = null; peek = null; replying = ''; newsShown = 6;
  for (const m of [gone, drafts, said, pics]) m.clear();
  if ($('#piece').open) $('#piece').close();
  for (const id of ['#own', '#piece-body', '#live']) { const el = $(id); el.drawn = null; el.innerHTML = ''; }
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
  $('#piece').addEventListener('click', (e) => { if (e.target === $('#piece') || e.target.closest('[data-close]')) $('#piece').close(); else if (e.target.closest('[data-piece]')) tap(e); });
  let hide = null;
  // A hidden page lets go of the laptop after a minute, so that it stops sending.
  document.addEventListener('visibilitychange', () => { clearTimeout(hide); if (document.hidden) hide = setTimeout(() => feed?.sleep(true), 60e3); else if (feed?.isOpen()) feed.sleep(false); });
  window.addEventListener('hashchange', render); window.addEventListener('resize', render); setInterval(render, 5000);
  ready = (async () => {
    let config = { source: 'local', path: '../data/live.enc.json', pollSec: 10 };
    if (!['localhost', '127.0.0.1'].includes(location.hostname)) try { config = await (await fetch('../config.json', { cache: 'no-store' })).json(); } catch {}
    feed = openFeed({ config, onLocked: lock, onState: render, onData: (d) => { data = d; $('#login').hidden = true; $('#app').hidden = false; render(); } });
  })();
  await ready;
  if (!globalThis.crypto?.subtle) { $('#login-error').textContent = 'This page needs a secure address (https) to open the feed.'; return; }
  try { await feed.restore(); } catch { $('#login-error').textContent = 'No connection. Reload to try again.'; }
}
if (typeof document !== 'undefined') boot();
