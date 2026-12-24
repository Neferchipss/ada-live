// The Ada dashboard. Fetches the sealed feed, opens it in the browser with the password, and draws it.
// It can send five things, each sealed with the same key: read a chat, answer a swarm's note, pause or resume a swarm,
// star a folder,
// and start an orchestrator (which also needs the PIN). The laptop refuses everything else.
import * as M from './model.mjs?v=sm-5';
import * as D from './draw.mjs?v=sm-5';
import { approvalMessage, noteKey } from './approvals.mjs?v=sm-5';
import { launchJobFor, launchRefusal } from './launch.mjs?v=sm-5';
import * as P from './project.mjs?v=sm-5';

const { esc, icon, mins } = D;
const $ = (s) => document.querySelector(s);
const STORE_KEY = 'ada-live-key';
const STALE_MS = 2.5 * 60e3;

let config = { source: 'local', path: 'data/live.enc.json', pollSec: 10 };
let password = null;
let keyCache = { salt: null, key: null };
let data = null;
let lastFetchOk = 0;
let lastEtag = '';
let timer = null;

/* ---------------- crypto ---------------- */
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const toB64 = (buf) => {
  // Chunked: spreading a whole upload chunk into fromCharCode would overflow the call stack.
  const u = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(bin);
};

async function keyFor(env) {
  if (keyCache.key && keyCache.salt === env.salt) return keyCache.key;
  if (!password) throw new Error('locked');
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: b64(env.salt), iterations: env.iter },
    base, { name: 'AES-GCM', length: 256 }, true, ['decrypt', 'encrypt']);
  keyCache = { salt: env.salt, key };
  return key;
}

async function decrypt(env) {
  const key = await keyFor(env);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(env.iv) }, key, b64(env.ct));
  let bytes = plain;
  if (env.gz) {
    const stream = new Blob([plain]).stream().pipeThrough(new DecompressionStream('gzip'));
    bytes = await new Response(stream).arrayBuffer();
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}

// Same envelope the laptop uses, uncompressed. The laptop only acts on what this key opens.
async function seal(obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, keyCache.key, new TextEncoder().encode(JSON.stringify(obj)));
  return { v: 1, kdf: 'pbkdf2-sha256', iter: 600000, salt: keyCache.salt, iv: toB64(iv), gz: false, ct: toB64(ct) };
}

function rememberKey() {
  crypto.subtle.exportKey('raw', keyCache.key).then((raw) => {
    try { localStorage.setItem(STORE_KEY, JSON.stringify({ salt: keyCache.salt, k: toB64(raw) })); } catch {}
  });
}

async function restoreKey() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (!s) return false;
    const key = await crypto.subtle.importKey('raw', b64(s.k), 'AES-GCM', true, ['decrypt', 'encrypt']);
    keyCache = { salt: s.salt, key };
    return true;
  } catch { return false; }
}

/* ---------------- feed ---------------- */
async function fetchEnvelope() {
  if (config.source === 'local') {
    const r = await fetch(`${config.path}?t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) throw new Error(`feed ${r.status}`);
    return r.json();
  }
  if (config.source === 'github') return fetchGithub();
  throw new Error(`unknown source "${config.source}"`);
}

// GitHub: the API is fresh but allows 60 uncached reads/hour per IP; unchanged
// polls come back 304 (served from browser cache) and don't count. If the limit
// is hit, fall back to raw.githubusercontent.com (can lag up to ~5 min) until reset.
let rawUntil = 0;
async function fetchGithub() {
  const { owner, repo, branch, file } = config;
  if (Date.now() > rawUntil) {
    const r = await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/${file}?ref=${branch}`, {
      cache: 'no-cache',
      headers: { Accept: 'application/vnd.github.raw+json' },
    });
    if (r.ok) return r.json();
    if (r.status === 403 || r.status === 429) {
      const reset = Number(r.headers.get('x-ratelimit-reset')) * 1000;
      rawUntil = reset > Date.now() ? reset : Date.now() + 10 * 60e3;
    } else {
      throw new Error(`feed ${r.status}`);
    }
  }
  const r = await fetch(`https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${file}?t=${Math.floor(Date.now() / 60e3)}`);
  if (!r.ok) throw new Error(`feed ${r.status}`);
  return r.json();
}

/* ---------------- live connection ---------------- */
// While the socket is open, snapshots arrive every few seconds and polling pauses.
// If it drops, polling the GitHub feed takes over until it reconnects.
let ws = null;
let wsBackoff = 2000;
let wsLive = false;
let paused = false;

function connectRelay() {
  if (!config.relayUrl || ws || paused) return;
  try { ws = new WebSocket(`${config.relayUrl.replace(/^http/, 'ws').replace(/\/$/, '')}/ws?role=viewer`); }
  catch { ws = null; return; }
  ws.onopen = () => { wsBackoff = 2000; wsLive = true; clearTimeout(timer); render(); };
  ws.onmessage = async (ev) => {
    try {
      const env = JSON.parse(ev.data);
      if (env.m === 1) { onChunk(await decrypt(env)); return; } // part of an answer, not a snapshot
      if (!env.ct || env.iv === lastEtag) return;
      const next = await decrypt(env);
      if (!keyCache.key) return; // locked while it was being opened
      data = next;
      lastEtag = env.iv;
      lastFetchOk = Date.now();
      render();
    } catch (e) { console.warn('[ada] relay message', e); }
  };
  ws.onclose = () => {
    ws = null;
    const was = wsLive;
    wsLive = false;
    if (!keyCache.key) return; // locked
    render();
    if (was) poll();
    setTimeout(connectRelay, wsBackoff);
    wsBackoff = Math.min(wsBackoff * 2, 60000);
  };
}

function disconnectRelay() {
  if (ws) { const w = ws; ws = null; w.onclose = null; w.close(); }
  wsLive = false;
}

async function poll() {
  clearTimeout(timer);
  if (wsLive || paused || !keyCache.key) return;
  try {
    const env = await fetchEnvelope();
    if (env.iv !== lastEtag) {
      const next = await decrypt(env);
      if (!keyCache.key) return;
      data = next;
      lastEtag = env.iv;
    }
    lastFetchOk = Date.now();
    render();
  } catch (e) {
    console.warn('[ada] poll failed', e);
    if (e.name === 'OperationError') { lock('That password no longer opens the feed.'); return; }
    render();
  }
  timer = setTimeout(poll, (config.pollSec || 10) * 1000);
}

/* ---------------- asking the laptop ---------------- */
const rid = () => [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, '0')).join('');
const pending = new Map(); // request id -> { chunks, res, rej, timer }

async function sendCmd(cmd) {
  if (!wsLive || !ws || ws.readyState !== 1) throw new Error('The laptop is not connected right now.');
  if (!keyCache.key) throw new Error('Locked.');
  ws.send(JSON.stringify(await seal({ kind: 'cmd', ts: Date.now(), ...cmd })));
}
/** Sends one request and waits for its answer, which comes back in sealed pieces. */
function ask(cmd) {
  return new Promise((res, rej) => {
    const id = rid();
    const t = setTimeout(() => { pending.delete(id); rej(new Error('The laptop did not answer.')); }, 15000);
    pending.set(id, { chunks: new Map(), res, rej, timer: t });
    sendCmd({ ...cmd, id }).catch((e) => { clearTimeout(t); pending.delete(id); rej(e); });
  });
}
function onChunk(o) {
  const p = pending.get(o?.sv);
  if (!p || !Number.isInteger(o.i) || !Number.isInteger(o.n) || o.i < 0 || o.i >= o.n || o.n > 64) return;
  p.chunks.set(o.i, String(o.d));
  if (p.chunks.size < o.n) return;
  clearTimeout(p.timer);
  pending.delete(o.sv);
  try { p.res(JSON.parse([...Array(o.n).keys()].map((i) => p.chunks.get(i)).join(''))); } catch { p.rej(new Error('The answer could not be read.')); }
}

/* ---------------- text ---------------- */
// Minimal Markdown: fences, headings, lists, paragraphs; inline code/bold/italic/links.
// Everything is escaped first, so model output can't inject markup.
function md(src) {
  const inline = (s) => esc(s)
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?]|$)/g, '$1<i>$2</i>')
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  const out = [];
  const parts = String(src || '').split(/```[^\n]*\n?/);
  parts.forEach((part, i) => {
    if (i % 2) { out.push(`<pre><code>${esc(part.replace(/\n$/, ''))}</code></pre>`); return; }
    let list = null;
    const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
    let para = [];
    const flush = () => { if (para.length) { out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; } };
    for (const line of part.split('\n')) {
      const h = line.match(/^(#{1,4})\s+(.*)/);
      const ul = line.match(/^\s*[-*•]\s+(.*)/);
      const ol = line.match(/^\s*\d+[.)]\s+(.*)/);
      if (h) { flush(); close(); out.push(`<h4>${inline(h[2])}</h4>`); }
      else if (ul || ol) {
        flush();
        const kind = ul ? 'ul' : 'ol';
        if (list !== kind) { close(); out.push(`<${kind}>`); list = kind; }
        out.push(`<li>${inline((ul || ol)[1])}</li>`);
      } else if (!line.trim()) { flush(); close(); }
      else { close(); para.push(line); }
    }
    flush(); close();
  });
  return out.join('');
}

/* ---------------- small helpers ---------------- */
/** Replaces a part of the page only when it changed, and gives the keyboard focus back to the same thing. */
function put(el, html) {
  if (!el || el.drawn === html) return false;
  let back = null;
  const a = document.activeElement;
  if (a && a !== el && el.contains?.(a)) for (const at of a.attributes || []) if (at.name.startsWith('data-')) { back = `[${at.name}="${CSS.escape(at.value)}"]`; break; }
  el.drawn = html;
  el.innerHTML = html;
  if (back) el.querySelector(back)?.focus({ preventScroll: true });
  return true;
}
const text = (el, s) => { if (el && el.textContent !== s) el.textContent = s; };
const ago = (t) => { const m = mins(Date.now() - t); return m === 'now' ? 'just now' : `${m} ago`; };
const until = (t) => { const m = mins(t - Date.now()); return m === 'now' ? 'any moment' : m; };
const clock = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const width = (el) => el?.clientWidth || 0;
const web = (u) => (/^https:\/\/[^\s"'<>]+$/i.test(u || '') ? u : '');

/** One part failing must not stop the rest: it is logged and shown as a line that a tap removes. */
const shownErrors = new Set();
function showError(label, err) {
  const msg = `${label}: ${err?.message || err}`;
  console.error('[ada]', label, err);
  if (shownErrors.has(msg)) return;
  shownErrors.add(msg);
  const bar = $('#err-bar');
  if (!bar) return;
  const line = document.createElement('button');
  line.type = 'button';
  line.className = 'err-line';
  line.textContent = msg;
  line.addEventListener('click', () => { line.remove(); shownErrors.delete(msg); if (!bar.children.length) bar.hidden = true; });
  bar.appendChild(line);
  bar.hidden = false;
}
const guarded = (name, fn) => { try { return fn(); } catch (err) { showError(`Could not show ${name}`, err); } };

/* ---------------- where we are: #/home, #/swarm, #/swarm/<project>, … ---------------- */
const TABS = ['home', 'swarm', 'activity', 'projects', 'laptop'];
let page = 'home', swarmId = '';
function readAddress() {
  const [, tab, id] = /^#\/([a-z]+)(?:\/(.+))?$/.exec(location.hash || '') || [];
  page = TABS.includes(tab) ? tab : 'home';
  try { swarmId = page === 'swarm' && id ? decodeURIComponent(id) : ''; } catch { swarmId = ''; }
}
function go(tab, id = '') {
  const to = `#/${tab}${id ? `/${encodeURIComponent(id)}` : ''}`;
  if (location.hash === to) showPage(); else location.hash = to;
}
function showPage() {
  readAddress();
  for (const t of TABS) { const m = $(`#${t}`); if (m) m.hidden = t !== page; }
  document.querySelectorAll('#tabs button').forEach((b) => { const on = b.dataset.tab === page; b.classList.toggle('on', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  $('#start').hidden = page !== 'home' && page !== 'swarm';
  window.scrollTo(0, 0);
  render();
}

/* ---------------- drawing ---------------- */
let S = { sw: [], ch: [], you: [], now: 0 };
const gone = new Map();    // notes answered here -> when; hidden until the laptop's own status says the same
const drafts = new Map();  // note -> what he is typing
const said = new Map();    // note -> the line under it (sent, or why not)
let replying = '';

function render() {
  if (!data || !keyCache.key) return;
  const now = Date.now(), sw = M.swarms(data), ch = M.chats(data, now);
  for (const [k, t] of gone) if (now - t > 60e3) gone.delete(k);
  S = { now, sw, ch, you: M.forYou(sw, ch, now).filter((x) => !gone.has(x.key)) };
  if (page !== 'swarm') dress(null);
  guarded('the connection', drawConnection);
  guarded(`the ${page} page`, { home: drawHome, swarm: drawSwarm, activity: drawActivity, projects: drawProjects, laptop: drawLaptop }[page]);
  guarded('the start window', syncStart);
}

function drawConnection() {
  const age = S.now - (data.generatedAt || 0), old = age > STALE_MS, dot = $('#conn');
  dot.className = old ? 'off' : wsLive ? 'live' : 'old';
  dot.setAttribute('aria-label', old ? 'Laptop not answering' : wsLive ? 'Laptop connected' : 'Laptop connected, slower updates');
  $('#stale').hidden = !old;
  if (old) text($('#stale'), `The laptop last answered ${ago(data.generatedAt)}. This is how things were then.`);
}

/* ---- home ---- */
function noteHtml(x) {
  const line = said.get(x.key), chat = x.type === 'chat';
  const head = chat ? `${x.title}${x.where ? ` in ${x.where}` : ''}` : x.type === 'guard' ? `Swarm on hold in ${x.where}` : `${M.noteLabel(x.kind)} in ${x.where}`;
  const acts = chat ? `<div class="acts"><button type="button" class="b" data-chat="${esc(x.agent)}|${esc(x.session)}">${icon('chat')}Read chat</button></div>`
    : x.type === 'guard' ? `<div class="acts"><button type="button" class="b" data-swarm="${esc(x.swarm)}">${icon('web')}Open swarm</button></div>`
    : replying === x.key ? `<div class="reply"><textarea data-draft="${esc(x.key)}" aria-label="What should change?" placeholder="What should change?" maxlength="4000"></textarea><div class="acts"><button type="button" class="b go" data-send="${esc(x.key)}">Send</button><button type="button" class="b quiet" data-cancel="${esc(x.key)}">Cancel</button></div></div>`
    : `<div class="acts"><button type="button" class="b" data-ok="${esc(x.key)}">${icon('check')}Got it</button><button type="button" class="b quiet" data-change="${esc(x.key)}">${icon('edit')}Change this</button></div>`;
  return `<article class="note"><div class="kind${x.amber ? ' look' : ''}">${icon(chat ? 'chat' : x.amber ? 'eye' : 'choice')}${esc(head)}</div><p>${esc(x.text)}</p>${acts}${line ? `<p class="ans" role="status">${esc(line)}</p>` : ''}</article>`;
}
function drawNotes(el, list, empty) {
  if (put(el, list.length ? list.map(noteHtml).join('') : `<p class="muted note">${esc(empty)}</p>`)) for (const t of el.querySelectorAll('textarea')) t.value = drafts.get(t.dataset.draft) || '';
}
const chatRow = (c) => `<button type="button" class="sw" data-chat="${esc(c.agent)}|${esc(c.session)}"><span class="dot ${c.state}">${icon(D.chatIcon(c.state))}</span><span><b>${esc(c.title)}</b><span class="${c.state === 'wait' ? 'am' : ''}">${esc([c.project, { work: 'working', wait: 'waiting for you', idle: `quiet ${mins(S.now - c.lastAt)}`, done: 'finished' }[c.state]].filter(Boolean).join(', '))}</span></span>${icon('next')}</button>`;

function limitsHtml() {
  const l = M.logins(data, S.now), left = (w) => (w?.resetsAt ? (w.resetsAt - S.now > 86400e3 ? new Date(w.resetsAt).toLocaleDateString([], { weekday: 'short' }) : `${until(w.resetsAt)} left`) : '');
  if (!l.length) return '<p class="muted note">No Claude logins found on the laptop.</p>';
  return M.limitWarnings(data, S.now).map((w) => `<p class="warnl">${icon('gauge')}<span>${esc(w.text)}${w.resetsAt ? ` It resets in ${esc(until(w.resetsAt).replace(/ h (\d+)$/, ' h $1 min'))}.` : ''}</span></p>`).join('')
    + `<div class="rings">${l.map((x) => `<div class="ring${x.hot ? ' hot' : ''}${x.known ? '' : ' out'}">${D.loginRing(x)}${esc(x.name)}<small>${x.out ? 'signed out' : !x.known ? 'not known' : x.noSession ? 'weekly only' : `week ${x.weekly ? `${x.weekly.pct}%` : '–'}`}</small><small>${esc(left(x.session || x.weekly) || (x.known ? 'just reset' : ''))}</small></div>`).join('')}</div>`
    + '<p class="fine">Outer ring and number: 5-hour. Inner ring: weekly. The last line is when it resets.</p>';
}
function drawHome() {
  text($('#say'), M.headline(S.sw, S.ch, S.you));
  drawNotes($('#notes'), S.you, 'Nothing new. Decisions the orchestrator makes for you show up here.');
  put($('#sw'), S.sw.length ? S.sw.map((s) => `<button type="button" class="sw" data-swarm="${esc(s.id)}">${D.progressRing(s.counts.total ? s.counts.done / s.counts.total : 0, s.name, !s.running)}<span><b>${esc(s.name)}</b><span>${esc(M.swarmLine(s))}</span></span>${icon('next')}</button>`).join('') : '<p class="muted note">No swarms yet. Start orchestrator opens one on your laptop.</p>');
  const open = M.openChats(S.ch);
  put($('#mych'), open.length ? open.slice(0, 8).map(chatRow).join('') : '<p class="muted note">No chats open.</p>');
  put($('#lim'), limitsHtml());
}

/* ---- swarm: all of them, or one project's own page ---- */
let pickedTask = 0;
const EVENT_ICON = { merged: 'merge', finished: 'check', approved: 'eye', work: 'build', plan: 'choice', planner: 'choice', split: 'choice', pause: 'pause', start: 'play', resume: 'play', stop: 'pause', problem: 'flag', failed: 'flag', stuck: 'flag', 'sent back': 'edit' };
const feedHtml = (rows) => (rows.length ? `<ol class="feed">${rows.map((e) => `<li>${icon(e.icon)}<span>${esc(e.text)}${e.where ? `<small>${esc(e.where)}</small>` : ''}</span><time class="t">${esc(e.time)}</time></li>`).join('')}</ol>` : '<p class="muted note">Nothing yet.</p>');
const feedOf = (list, many) => feedHtml(list.flatMap((s) => s.events.map((e) => ({ at: e.at, icon: EVENT_ICON[e.kind] || 'dots', text: M.eventText(s, e), where: many ? s.name : '', time: mins(S.now - e.at) }))).sort((a, b) => b.at - a.at).slice(0, 8));
const DAYS = (n) => [...Array(n)].map((_, i) => (i === n - 1 ? 'Today' : new Date(S.now - (n - 1 - i) * M.DAY).toLocaleDateString([], { weekday: 'short' })));

function blockHtml(b, i) {
  const pct = Number.isFinite(b.progress) ? Math.max(0, Math.min(100, b.progress)) : null, link = web(b.link);
  return `<div class="blk"><h3>${esc(b.name)}</h3>${b.value ? `<div class="big">${esc(b.value)}</div>` : ''}${pct === null ? '' : `<div class="meter" role="img" aria-label="${pct}%"><i style="width:${pct}%"></i></div>`}${Array.isArray(b.bars) && b.bars.length ? `<div class="chart" data-bars="${i}"></div>` : ''}${Array.isArray(b.list) && b.list.length ? `<ul>${b.list.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}${b.note ? `<p>${esc(b.note)}</p>` : ''}${link ? `<p><a href="${esc(link)}" target="_blank" rel="noopener noreferrer">Open</a></p>` : ''}</div>`;
}
const WAIT = { proposed: 'waiting for the plan', asking: 'has a question', replan: 'being planned again', owner: 'needs a look', stuck: 'stuck', working: 'interrupted' };

function drawSwarm() {
  const one = S.sw.find((s) => s.id === swarmId) || (S.sw.length === 1 ? S.sw[0] : null), main = $('#swarm-main'), side = $('#swarm-side');
  put($('#pick'), S.sw.length > 1 ? `<button type="button" class="${one ? '' : 'on'}" data-swarm="" aria-pressed="${!one}">${icon('web')}All swarms</button>${S.sw.map((s) => `<button type="button" class="${one === s ? 'on' : ''}" data-swarm="${esc(s.id)}" aria-pressed="${one === s}">${icon(D.projectIcon(s.name))}${esc(s.name)}</button>`).join('')}` : '');
  if (!S.sw.length) {
    text($('#swarm-say'), 'No swarms yet.');
    put(main, '<p class="muted">Press Start orchestrator, pick a project and tell it what you want built. Its workers will show up here.</p>'); put(side, '');
    return;
  }
  const busy = S.sw.filter((s) => s.workersNow.length), n = busy.reduce((a, s) => a + s.workersNow.length, 0);
  const own = !!one?.page && S.sw.length > 0;
  $('#own').hidden = !own; $('#swarm-stage').hidden = own; $('#swarm-say').hidden = own;
  if (own) { put(main, ''); put(side, ''); return drawOwn(one); }
  dress(null);
  text($('#swarm-say'), one ? one.name : n ? `${M.count(n, 'worker')} on ${busy.length === 1 ? busy[0].name : M.count(busy.length, 'project').toLowerCase()}.` : 'No workers running.');
  if (!one) {
    put(main, `<div class="dia">${D.swarmMap(S.sw, width(main) || 340, S.now)}</div>`);
    put(side, `<h2>Just happened</h2>${feedOf(S.sw, true)}<div class="act"><h2>Tasks finished this week</h2><div class="chart" id="week"></div></div>`);
  } else drawOne(one, main, side);
  const week = $('#week'), days = M.finishedPerDay(one ? [one] : S.sw, S.now), names = DAYS(7);
  if (week) put(week, D.bars(days.map((v, i) => [names[i], v]), width(week) || 300, 'finished'));
}

/* ---- a project with its own page: map, team, what is new ---- */
const pics = new Map(); // "swarm:task" -> { at, src, asked }
let picBusy = false;
/** The newest picture of a task, asked from the laptop one at a time. '' until it is here. */
function picture(s, t) {
  if (!t?.picture) return '';
  const k = `${s.id}:${t.id}`, had = pics.get(k) || { at: 0, src: '', asked: 0 };
  if (had.at !== t.picture && !picBusy && wsLive && Date.now() - had.asked > 12e3) {
    picBusy = true; had.asked = Date.now(); pics.set(k, had);
    ask({ type: 'swarm-picture', swarm: s.id, task: t.id }).then((r) => { if (r.ok && /^[A-Za-z0-9+/=]+$/.test(r.jpg || '')) Object.assign(had, { at: r.at, src: `data:image/jpeg;base64,${r.jpg}` }); }).catch(() => {}).finally(() => { picBusy = false; if (password !== null || keyCache.key) render(); });
  }
  return had.src;
}
/** The project's colours reach the whole page, the bar at the top included. */
let dressed = '';
function dress(s) {
  const key = s ? JSON.stringify(s.page.look || {}) : '';
  if (key === dressed) return;
  dressed = key;
  const b = document.body, { vars, fonts } = P.lookOf(s?.page);
  for (const k of [...(b.style || [])]) if (k.startsWith('--')) b.style.removeProperty(k);
  b.classList.toggle('dressed', !!s);
  if (s) for (const [k, v] of Object.entries(vars)) b.style.setProperty(k, v);
  if (fonts.length && !document.querySelector('#own-fonts')) { const l = document.createElement('link'); l.id = 'own-fonts'; l.rel = 'stylesheet'; l.href = P.fontAddress(fonts); document.head.appendChild(l); }
}
function drawOwn(s) {
  dress(s);
  const root = $('#own'), rooms = P.areas(s), wide = P.rows(s.page.map?.wide), tall = P.rows(s.page.map?.tall), crew = P.team(s), mine = S.you.filter((x) => x.swarm === s.id);
  const news = [...s.merging, ...s.finishedTasks].slice(0, 30), shape = [s.id, rooms.map((a) => a.id), wide, tall, crew.map((c) => [c.name, c.places.length]), Math.min(news.length, newsShown)];
  put(root, `<!--${esc(JSON.stringify(shape))}--><div class="hero"><div class="h-text"><h1>${esc(s.name)}</h1><p class="h-line">${esc(s.page.line || '')}</p><p class="h-n" data-part="count"></p><p class="h-now" data-part="now"></p><dl class="tally" data-part="tally"></dl><div data-part="acts"></div></div>`
    + `<figure class="yard"><div class="plan${wide && tall ? '' : ' loose'}">${rooms.map((a) => `<button type="button" class="room" data-area="${a.id}"></button>`).join('')}</div><figcaption>${icon('spark')}A room gets brighter as its pieces go in. Each dot is a worker: the big orange ones are Opus, the small white ones Sonnet. Press a room to look inside.</figcaption></figure></div>`
    + `<section class="stitch"><h2>The team, live</h2>${crew.map((c) => `<div class="acc"><div class="acc-h"><h3>${esc(c.title)}</h3><p data-note="${esc(c.name)}"></p></div><div class="seats">${c.places.map((_, i) => `<div data-seat="${esc(c.name)}|${i}"></div>`).join('')}</div></div>`).join('')}<p class="coach" data-part="coach"></p></section>`
    + `<div class="stitch halves"><section class="book"><h2>New in the game</h2>${news.length ? news.slice(0, newsShown).map((_, i) => `<div data-news="${i}"></div>`).join('') : '<p class="none">Nothing is in yet. The first pieces show up here with a picture.</p>'}${news.length > newsShown ? '<button type="button" class="b" data-more-news="1">Show more</button>' : ''}</section>`
    + `<div class="h-side"><section><h2>For you</h2><div id="one-notes"></div></section><section><h2>Just happened</h2><div data-part="feed"></div></section></div></div>`
    + `<section class="stitch"><h2>Every piece</h2><div class="pieces">${rooms.map((a) => `<div data-list="${a.id}"></div>`).join('')}</div></section>${s.blocks.length ? '<section class="stitch"><h2>Good to know</h2><div class="blocks" data-part="blocks"></div></section>' : ''}`);
  const part = (n) => root.querySelector(`[data-part="${n}"]`), plan = root.querySelector('.plan');
  if (!part('count') || !plan) return;
  plan.style.setProperty('--wide', wide || 'none'); plan.style.setProperty('--tall', tall || 'none');
  put(part('count'), `<b>${s.counts.done}</b><span>of ${s.counts.total} pieces are in the game</span>`);
  text(part('now'), P.sentence(s)); put(part('tally'), P.tally(s, mine.filter((x) => x.amber).length));
  const line = said.get(`p${s.id}`);
  put(part('acts'), `${s.running ? `<button type="button" class="b" data-pause="${esc(s.id)}" data-to="${s.paused ? 'resume' : 'pause'}">${icon(s.paused ? 'play' : 'pause')}${s.paused ? 'Resume the team' : 'Pause the team'}</button>` : ''}${line ? `<p class="fine" role="status">${esc(line)}</p>` : ''}`);
  for (const a of rooms) {
    const el = root.querySelector(`.room[data-area="${a.id}"]`);
    if (wide && tall) el.style.gridArea = a.id;
    el.style.setProperty('--lit', a.share.toFixed(2)); el.classList.toggle('busy', a.workers.length > 0); el.classList.toggle('full', a.share === 1);
    put(el, P.roomHtml(a)); put(root.querySelector(`[data-list="${a.id}"]`), P.areaList(a, s));
  }
  for (const c of crew) {
    text(root.querySelector(`[data-note="${CSS.escape(c.name)}"]`), c.note);
    c.places.forEach((p, i) => put(root.querySelector(`[data-seat="${CSS.escape(`${c.name}|${i}`)}"]`), P.placeHtml(p, S.now, p.w ? picture(s, p.w) : '')));
  }
  news.slice(0, newsShown).forEach((t, i) => put(root.querySelector(`[data-news="${i}"]`), P.newsHtml(t, S.now, picture(s, t))));
  put(part('coach'), P.coachHtml(s, S.now)); put(part('feed'), feedOf([s], false));
  drawNotes(root.querySelector('#one-notes'), mine, 'Nothing right now.');
  if (part('blocks')) { put(part('blocks'), s.blocks.map(blockHtml).join('')); for (const el of part('blocks').querySelectorAll('[data-bars]')) put(el, D.bars(s.blocks[el.dataset.bars].bars, width(el) || 220, '', 90, false)); }
  if ($('#piece').open) drawPiece();
}
let newsShown = 6, peek = null; // what the window shows: { area } or { task }
function drawPiece() {
  const s = S.sw.find((x) => x.id === swarmId) || (S.sw.length === 1 ? S.sw[0] : null);
  if (!s || !peek) return;
  if (peek.area) { const a = P.areas(s).find((x) => x.id === peek.area); if (a) put($('#piece-body'), `<h2 id="piece-title">${esc(a.name)}</h2><p>${esc(a.about || '')}</p><ul class="in-room">${a.tasks.map((t) => P.pieceRow(t, s)).join('') || '<li>Nothing planned here yet.</li>'}</ul>`); return; }
  const t = s.tasks.find((x) => x.id === peek.task), w = s.workersNow.find((x) => x.id === peek.task), src = picture(s, t);
  if (t) put($('#piece-body'), `<h2 id="piece-title">${esc(t.title)}</h2><p>${esc([P.stateWord(t, s), w ? P.saying(w) : '', t.finished ? ago(t.finished) : '', t.sent ? `sent back ${t.sent === 1 ? 'once' : `${t.sent} times`}` : ''].filter(Boolean).join(', '))}</p>${src ? `<img src="${src}" alt="The newest picture of it">` : ''}${t.said ? `<p>${esc(t.said)}</p>` : ''}${t.why ? `<p>${esc(t.why)}</p>` : ''}`);
}
function openPiece(what) { peek = what; $('#piece-body').drawn = null; drawPiece(); if (!$('#piece').open) $('#piece').showModal(); }

function drawOne(s, main, side) {
  const { done, total } = s.counts, active = s.workersNow.length + s.merging.length, wait = Math.max(0, total - done - active);
  const picked = s.workersNow.find((w) => w.id === pickedTask);
  const work = s.workersNow.length ? `<div class="dia">${D.lanes(s, width(main) || 340, S.now)}</div>` : '';
  const quiet = work ? '' : `<p class="muted note">${esc({ finished: `Everything is done. It finished ${ago(s.last)}.`, stopped: total ? 'The swarm is not running. Its progress is saved.' : 'Nothing planned yet.', paused: 'Paused. Work in progress is saved.', held: 'On hold. Nothing new starts until this is solved.', running: s.merging.length ? 'Merging finished work.' : 'Getting the next tasks ready.' }[s.state])}</p>`;
  const seg = total && total <= 60 ? `<div class="seg11" role="img" aria-label="${done} of ${total} tasks done, ${active} in progress, ${wait} waiting">${'<i class="d"></i>'.repeat(done)}${'<i class="n"></i>'.repeat(active)}${'<i></i>'.repeat(wait)}</div>` : total ? `<div class="meter" role="img" aria-label="${done} of ${total} tasks done"><i style="width:${(done / total) * 100}%"></i></div>` : '';
  const li = (t, right) => `<li><span>${esc(t.title)}${t.why ? `<small>${esc(t.why)}</small>` : ''}</span><span>${esc(right)}</span></li>`;
  const act = s.running && ['running', 'held', 'paused'].includes(s.state) ? `<div class="acts"><button type="button" class="b" data-pause="${esc(s.id)}" data-to="${s.paused ? 'resume' : 'pause'}">${icon(s.paused ? 'play' : 'pause')}${s.paused ? 'Resume' : 'Pause'}</button></div>` : '';
  const line = said.get(`p${s.id}`), mine = S.you.filter((x) => x.swarm === s.id), old = s.posts.filter((p) => p.seen || p.reply);
  put(main, `<div class="swarm"><div class="sh"><span class="muted">${esc(M.swarmLine(s))}</span></div>${seg}${total && s.state !== 'finished' ? '<div class="key"><span style="--c:var(--text)">Done</span><span style="--c:var(--fill)">In progress</span><span style="--c:#4b4451">Waiting</span></div>' : ''}${work}${quiet}`
    + `${picked ? `<p class="fine" role="status">${esc([picked.title, picked.login, picked.doing].filter(Boolean).join('. '))}</p>` : ''}${act}${line ? `<p class="fine" role="status">${esc(line)}</p>` : ''}`
    + `${s.rest.length ? `<details class="rest" data-keep="wait"${open.has('wait') ? ' open' : ''}><summary>${s.rest.length} waiting</summary><ul>${s.rest.map((t) => li(t, WAIT[t.status] || '')).join('')}</ul></details>` : ''}`
    + `${s.finishedTasks.length ? `<details class="rest" data-keep="done"${open.has('done') ? ' open' : ''}><summary>${s.finishedTasks.length} done</summary><ul>${s.finishedTasks.map((t) => li(t, t.finished ? ago(t.finished) : '')).join('')}</ul></details>` : ''}</div>`
    + `${s.blocks.length ? `<div class="act"><h2>This project</h2><div class="blocks">${s.blocks.map(blockHtml).join('')}</div></div>` : ''}`);
  for (const el of main.querySelectorAll('[data-bars]')) put(el, D.bars(s.blocks[el.dataset.bars].bars, width(el) || 220, '', 90, false));
  put(side, `<div class="sec"><h2>From the orchestrator</h2><div id="one-notes"></div>${old.length ? `<details class="rest" data-keep="old"${open.has('old') ? ' open' : ''}><summary>Earlier notes</summary>${old.map((p) => `<article class="note"><div class="kind">${icon('choice')}${esc(M.noteLabel(p.kind))}, ${esc(ago(p.at))}</div><p>${esc(p.text)}</p>${p.reply ? `<p class="ans">You: ${esc(p.reply)}</p><p class="ans">${p.handled ? 'Done by the orchestrator.' : 'The orchestrator will pick it up.'}</p>` : ''}</article>`).join('')}</details>` : ''}</div><div class="sec"><h2>Just happened</h2>${feedOf([s], false)}</div><div class="sec"><h2>Tasks finished this week</h2><div class="chart" id="week"></div></div>`);
  drawNotes($('#one-notes'), mine, 'Nothing new.');
}
const open = new Set(); // which "waiting", "done" and "earlier" lists are unfolded

/* ---- activity ---- */
let timeFilter = '', timeShown = 12;
function drawActivity() {
  const list = M.openChats(S.ch), wait = list.filter((c) => c.state === 'wait').length, map = $('#cmap');
  text($('#act-say'), list.length ? `${M.count(list.length, 'chat')} open. ${wait ? `${M.count(wait, 'chat')} waiting for you.`.replace(/ chats? /, wait === 1 ? ' is ' : ' are ') : 'None waiting for you.'}` : 'No chats open.');
  put(map, list.length ? `${D.chatMap(list, width(map) || 340, S.now)}<div class="key"><span style="--c:var(--fill)">Working</span><span style="--c:var(--amber)">Waiting for you</span><span style="--c:#4b4451">Quiet</span></div>` : '<p class="muted note">Chats you open on the laptop show up here, grouped by project.</p>');
  let day = '', out = '', rows = [];
  const flush = () => { if (rows.length) out += `<h3 class="day">${esc(day)}</h3>${feedHtml(rows)}`; rows = []; };
  const news = M.timeline(data, S.sw, S.ch, { filter: timeFilter }, S.now);
  for (const x of news.slice(0, timeShown)) { const d = M.dayName(x.at, S.now); if (d !== day) { flush(); day = d; } rows.push({ ...x, time: d === 'Today' ? mins(S.now - x.at) : clock(x.at) }); }
  flush();
  if (news.length > timeShown) out += '<div class="acts"><button type="button" class="b" data-later="1">Show more</button></div>';
  put($('#tl'), out || '<p class="muted note">Nothing in the last seven days.</p>');
}

/* ---- projects ---- */
let projFilter = 'all';
const openFolders = new Map(); // folder -> opened or closed by him; a search opens the rest
const openRows = new Set();
function detail(p) {
  const g = p.activity, rows = [], row = (ic, t, time = '') => rows.push(`<div>${icon(ic)}<span>${esc(t)}</span><time>${esc(time)}</time></div>`);
  if (p.swarm) rows.push(`<button type="button" class="b" data-swarm="${esc(p.swarm.id)}">${icon('web')}Open swarm</button>`);
  if (p.ahead) row('flag', `${M.plural(p.ahead, 'saved change')} not uploaded yet`);
  if (p.dirty) row('flag', `${M.plural(p.dirty, 'file')} not saved to GitHub`);
  if (!p.unsaved && g) row('check', 'Everything is uploaded', g.lastPush ? mins(S.now - g.lastPush) : '');
  if (p.local) row('laptop', p.git ? 'Only on this laptop, not on GitHub' : 'A plain folder, not on GitHub');
  for (const c of (g?.commits || []).slice(0, 5)) row('merge', c.s, mins(S.now - c.t));
  if (!g?.commits?.length && p.git?.last) row('merge', p.git.last.subject, mins(S.now - p.git.last.t));
  const links = [[web(p.site), 'Live site'], [web(g?.url) || (/^[\w.-]+\/[\w.-]+$/.test(p.repo || '') ? `https://github.com/${p.repo}` : ''), 'GitHub']].filter(([u]) => u);
  if (links.length) rows.push(`<div>${icon('link')}<span>${links.map(([u, n]) => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${n}</a>`).join(', ')}</span></div>`);
  return rows.join('') || '<p class="muted">Nothing more to show.</p>';
}
const pinTries = new Map(); // path key -> { on, t }: shown at once, until the laptop's own list says the same
let pinSaid = '';
function pinsNow() {
  const has = new Set((data.pins || []).map(M.pathKey));
  for (const [k, v] of pinTries) { if (has.has(k) === v.on || S.now - v.t > 60e3) pinTries.delete(k); else v.on ? has.add(k) : has.delete(k); }
  return has;
}
// `at` tells the pinned copy of a row from the one in its folder, so opening one leaves the other alone.
const star = (path, name, pins, at) => { const on = pins.has(M.pathKey(path)); return `<button type="button" class="star${on ? ' on' : ''}" data-key="${esc(`${at}*${path}`)}" data-star="${esc(path)}" aria-pressed="${on}" aria-label="Pin ${esc(name)} to the top">${icon('star')}</button>`; };
function projectRow(p, pins, at = '', within = '') {
  const k = at + p.path, on = openRows.has(k), line = [within, p.status || (p.at ? ago(p.at) : 'No changes seen')].filter(Boolean).join(', ');
  return `<div class="line"><button type="button" class="row" data-p="${esc(k)}" aria-expanded="${on}"><span class="tile${p.live ? ' r' : ''}">${icon(D.projectIcon(p.name).replace('folder', 'cube'))}</span><b>${esc(p.name)}</b><span class="${p.live ? 'live' : p.unsaved ? 'warn' : 'muted'}">${esc(line)}</span><span class="mini">${p.activity?.days?.some(Boolean) ? D.miniBars(p.activity.days) : ''}</span></button>${p.own ? '' : star(p.path, p.name, pins, at)}</div>${on ? `<div class="det">${detail(p)}</div>` : ''}`;
}
function folderRow(f, unfold, pins, at = '') {
  const k = at + f.key, on = openFolders.get(k) ?? unfold, line = [f.count ? M.plural(f.count, 'project') : 'Loose files', f.live ? 'being worked on' : '', f.unsaved ? `${f.unsaved} not uploaded` : ''].filter(Boolean).join(', ');
  return `<div class="line"><button type="button" class="row folder" data-folder="${esc(k)}" aria-expanded="${on}"><span class="tile${f.live ? ' r' : ''}">${icon('folder')}</span><b>${esc(f.name)}</b><span class="${f.live ? 'live' : f.unsaved ? 'warn' : 'muted'}">${esc(line)}</span><span class="turn">${icon('next')}</span></button>${star(f.path, f.name, pins, at)}</div>${on ? `<div class="inside">${f.items.map((p) => projectRow(p, pins, at)).join('')}</div>` : ''}`;
}
function drawProjects() {
  const q = $('#q').value.trim(), pins = pinsNow(), all = M.projects(data, S.sw, S.now), rows = M.folders(M.filterProjects(all, { filter: projFilter, q }, S.now), all, data.workRoot);
  const top = q || projFilter !== 'all' ? [] : M.pinned(all, data.workRoot, pins);
  const draw = (at) => (f) => (f.items ? folderRow(f, !!q, pins, at) : projectRow(f.project, pins, at, f.within));
  put($('#plist'), (pinSaid ? `<p class="warnl" role="status">${esc(pinSaid)}</p>` : '')
    + (top.length ? `<h2 class="part">Pinned</h2>${top.map(draw('pin:')).join('')}<h2 class="part">All folders</h2>` : '') + rows.map(draw('')).join('')
    + (rows.length ? '<p class="fine">Tap a star to keep a folder or project on top. Bars show saved changes over the last 14 days.</p>' : `<p class="muted note">${q ? 'No project or folder has that in its name.' : projFilter === 'unsaved' ? 'Everything is uploaded.' : 'No projects here.'}</p>`));
}
async function pin(path, on) {
  const k = M.pathKey(path), mine = { on, t: Date.now() };
  pinTries.set(k, mine); pinSaid = ''; render();
  try { const r = await ask({ type: 'pin', path, on }); if (!r?.ok) throw new Error(r?.err || 'the laptop refused it'); }
  catch (e) { if (pinTries.get(k) === mine) pinTries.delete(k); pinSaid = `The star was not saved. ${e.message}`; render(); }
}

/* ---- laptop ---- */
let tempPoints = null, appsBy = 'ram';
const COLS = [['ram', 'Memory'], ['cpu', 'Processor'], ['gpu', 'Graphics'], ['io', 'Disk']];
function drawApps(st) {
  const rows = M.programs(st, appsBy, S.now), on = (k) => (k === appsBy ? ' class="on"' : '');
  put($('#apps'), M.spikes(st, S.now).map((x) => `<p class="warnl">${esc(x.text)}</p>`).join('')
    + (!st?.apps ? '<p class="muted note">No list of programs yet.</p>' : !rows.length ? '<p class="muted note">Nothing is using it right now.</p>'
      : `<table class="tm"><thead><tr><th>Program</th>${COLS.map(([k, n]) => `<th${on(k)}>${n}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr><td><b>${esc(r.name)}</b>${r.count > 1 ? `<small>${r.count} processes</small>` : ''}<div class="meter"><i style="width:${Math.max(0, Math.min(100, r.share))}%"></i></div></td>${COLS.map(([k]) => `<td${on(k)}>${esc(r[k])}${k === 'gpu' && r.vram ? `<small>${esc(r.vram)}</small>` : ''}</td>`).join('')}</tr>`).join('')}</tbody></table>`
        + `<p class="fine">${{ ram: 'The bar is the share of all memory.', cpu: 'The bar is the share of the whole processor.', gpu: 'The small number is graphics memory.', io: 'Everything a program reads and writes, which can include the network.' }[appsBy]}</p>`));
}
function drawLaptop() {
  const st = data.stats, n = st?.now, box = $('#temp');
  text($('#lap-say'), M.laptopLine(st));
  const cell = (ic, big, label, pct, am) => `<div>${icon(ic)}<b>${esc(big)}</b>${esc(label)}${Number.isFinite(pct) ? `<div class="meter${am ? ' am' : ''}"><i style="width:${Math.max(0, Math.min(100, pct))}%"></i></div>` : ''}</div>`;
  put($('#stats'), !n ? '<p class="muted">No measurements yet.</p>' : [
    n.battery ? cell('battery', `${n.battery.pct}%`, n.battery.plugged ? 'Battery, plugged in' : 'Battery, in use', n.battery.pct, !n.battery.plugged && n.battery.pct <= 20) : '',
    Number.isFinite(n.cpu) ? cell('cpu', `${n.cpu}%`, 'Processor load', n.cpu) : '',
    n.gpu ? cell('gpu', `${n.gpu.util}%`, 'Graphics load', n.gpu.util) : '',
    n.ramTotalGB ? cell('bot', `${n.ramUsedGB} GB`, `Memory used of ${n.ramTotalGB} GB`, (n.ramUsedGB / n.ramTotalGB) * 100).replace('#i-bot', '#i-cube') : '',
    n.disk ? cell('disk', `${n.disk.freeGB} GB`, `Free of ${n.disk.totalGB} GB on the disk`, (1 - n.disk.freeGB / n.disk.totalGB) * 100, n.disk.freeGB < 25) : '',
  ].join(''));
  drawApps(st);
  // An hour of minutes once there is enough of it; until then the last ten minutes.
  const hour = st?.hour?.temp || [], short = st?.history?.gpuTemp || st?.history?.temp || [], use = hour.length >= 12 ? hour : short.filter((_, i) => i % 5 === 0), step = hour.length >= 12 ? 60e3 : 15e3;
  const span = (use.length - 1) * step, line = D.tempLine(use, width(box) || 340, span > 55 * 60e3 ? '1 hour ago' : `${Math.max(1, Math.round(span / 60e3))} min ago`);
  tempPoints = line && { p: line.points, step };
  put(box, line ? line.html : '<p class="muted note">Not enough measurements yet.</p>');
  const l = M.logins(data, S.now), out = l.filter((x) => x.out).map((x) => x.name);
  const rows = l.length ? [['spark', `Claude, ${M.plural(l.length, 'login')}`, out.length ? `${out.join(', ')} signed out` : 'All signed in', out.length > 0]] : [];
  for (const a of data.accounts || []) if (!String(a.service).startsWith('claude')) {
    const w = [a.session && `5-hour ${a.session.pct}%`, a.weekly && `weekly ${a.weekly.pct}%`].filter(Boolean).join(', ');
    const credits = a.credits?.left ?? a.credits ?? null;
    rows.push([{ chatgpt: 'chat', higgsfield: 'film' }[a.service] || 'search', a.name, a.error ? (/not signed in/i.test(a.error) ? 'Not signed in' : 'Could not be checked') : Number.isFinite(credits) ? `${credits} credits left` : w || 'Signed in', false]);
  }
  put($('#accts'), rows.map(([ic, name, line2, am]) => `<div class="row flat"><span class="tile">${icon(ic)}</span><b>${esc(name)}</b><span class="${am ? 'warn' : 'muted'}">${esc(line2)}</span></div>`).join(''));
}

/* ---------------- touch a bar or the temperature line to see its number ---------------- */
function tip(box, x, y, s) {
  let e = box.querySelector('.tip');
  if (!s) { e?.remove(); return; }
  if (!e) { e = document.createElement('div'); e.className = 'tip'; box.append(e); }
  e.textContent = s; e.style.left = `${Math.max(46, Math.min(box.clientWidth - 46, x))}px`; e.style.top = `${Math.max(30, y)}px`;
}
function hover(e) {
  const box = e.target.closest?.('.chart');
  document.querySelectorAll('.chart .tip').forEach((t) => { if (t.parentElement !== box) t.remove(); });
  if (!box) return;
  if (box.id === 'temp') {
    if (!tempPoints) return;
    const x = e.clientX - box.getBoundingClientRect().left, i = tempPoints.p.reduce((best, p, k) => (p && (best < 0 || Math.abs(p[0] - x) < Math.abs(tempPoints.p[best][0] - x)) ? k : best), -1), p = tempPoints.p[i], back = (tempPoints.p.length - 1 - i) * tempPoints.step;
    if (p) tip(box, p[0], p[1], `${p[2]}°, ${back < 60e3 ? 'now' : `${mins(back)} ago`}`);
    return;
  }
  const g = e.target.closest('[data-tip]');
  if (g) tip(box, Number(g.dataset.x), Number(g.dataset.y), g.dataset.tip); else tip(box);
}

/* ---------------- answering a note, pausing a swarm ---------------- */
const noteOf = (key) => S.you.find((x) => x.key === key);
let busyKey = '';
async function act(key, cmd, done) {
  if (busyKey) return;
  busyKey = key;
  said.set(key, 'Sending…'); render();
  try {
    const r = await ask({ type: 'swarm', ...cmd });
    if (!r?.ok) throw new Error(r?.err ? `Not sent: ${r.err}` : 'Not sent.');
    said.delete(key); done?.();
  } catch (e) { said.set(key, e.message); }
  busyKey = ''; render();
}

/* ---------------- reading a chat (read-only) ---------------- */
const READ_MS = 3000, READ_SLOW = 10000, READ_KEEP = 400;
let rd = null; // { agent, session, entries, next, state, err, timer, fresh }
function openReader(agent, session) {
  if (!['claude', 'codex', 'task'].includes(agent) || !/^[\w-]{8,64}$/.test(session || '')) return;
  clearTimeout(rd?.timer);
  rd = { agent, session, entries: [], next: -1, state: 'loading', err: '', timer: null, lastNew: Date.now(), meta: S.ch.find((c) => c.agent === agent && c.session === session) || null };
  $('#read-log').drawn = null;
  drawReader();
  if (!$('#read').open) $('#read').showModal();
  document.body.classList.add('locked');
  readMore();
}
function closeReader() { clearTimeout(rd?.timer); rd = null; document.body.classList.remove('locked'); }
async function readMore() {
  const me = rd;
  if (!me) return;
  clearTimeout(me.timer);
  if (me.agent === 'task') {
    const k = (data?.tasks || []).find((x) => `task-${x.id}` === me.session);
    me.entries = [{ i: 1, kind: 'text', role: 'assistant', text: k ? [k.title, k.preview].filter(Boolean).join('\n\n') : 'This task is no longer in the list.' }]; me.state = 'ready'; drawReader(); return;
  }
  try {
    const r = await ask({ type: 'session-view', agent: me.agent, session: me.session, ...(me.next >= 0 ? { after: me.next } : {}) });
    if (me !== rd) return;
    if (r.ok) {
      const have = new Set(me.entries.map((e) => e.i)), more = (r.entries || []).filter((e) => !have.has(e.i));
      if (more.length) { me.entries = [...me.entries, ...more].slice(-READ_KEEP); me.lastNew = Date.now(); }
      me.next = Math.max(me.next, r.next); me.state = 'ready'; me.err = '';
    } else if (r.err !== 'slow down') me.err = r.err;
  } catch (e) { if (me !== rd) return; me.err = e.message; }
  if (me.err && !me.entries.length) me.state = 'error';
  drawReader();
  if (!document.hidden) me.timer = setTimeout(readMore, me.err || Date.now() - me.lastNew > 5 * 60e3 ? READ_SLOW : READ_MS);
}
function drawReader() {
  if (!rd) return;
  const c = S.ch.find((x) => x.agent === rd.agent && x.session === rd.session) || rd.meta, log = $('#read-log'), who = { claude: 'Claude', codex: 'Codex', task: 'Task' }[rd.agent];
  text($('#read-title'), c?.title || 'Chat');
  text($('#read-sub'), [c?.project, c && { work: 'working', wait: 'waiting for you', idle: 'quiet', done: 'finished' }[c.state], Number.isFinite(c?.context?.pct) ? `${c.context.pct}% of its memory used` : '', rd.err && rd.entries.length ? rd.err : ''].filter(Boolean).join(', '));
  const end = log.scrollHeight - log.scrollTop - log.clientHeight < 120, first = !rd.shown && rd.entries.length > 0;
  const rows = rd.entries.map((e) => (e.kind === 'text' ? (e.role === 'user' ? `<div class="ln me"><b>You</b>${esc(e.text)}</div>` : `<div class="ln"><b>${who}</b><div class="md">${md(e.text)}</div></div>`)
    : e.kind === 'tool' ? `<div class="ln tool">${esc(`${e.tool || 'Step'} ${e.text || ''}`)}</div>` : e.error ? '<div class="ln tool bad">That step did not work</div>' : ''));
  const changed = put(log, rd.state === 'loading' ? '<p class="muted note">Loading…</p>' : rd.state === 'error' ? `<p class="note">${esc(rd.err)}</p>` : rows.join('') || '<p class="muted note">Nothing in this chat yet.</p>');
  if (first) rd.shown = true;
  if (changed && (end || first)) log.scrollTop = log.scrollHeight;
}

/* ---------------- starting an orchestrator: a project and the PIN ---------------- */
// Two steps on the wire, one for him: the laptop first prepares the start and names it, then the PIN is sent for exactly that one.
let st = null; // { folder, cid, pin, job, base, phase: 'edit' | 'asked' | 'pin' | 'done', timer }
const startSay = (s, bad = false) => { const m = $('#start-msg'); text(m, s); m.classList.toggle('bad', bad); };
const startJob = () => (st?.cid ? launchJobFor(data?.chat?.jobs, st.cid) : null);

function openStart() {
  const all = M.projects(data, S.sw, S.now).filter((p) => p.path), first = all.filter((p) => p.swarm || S.now - p.at < 14 * M.DAY).sort((a, b) => !!b.swarm - !!a.swarm).slice(0, 20), rest = all.filter((p) => !first.includes(p)).sort((a, b) => a.name.localeCompare(b.name));
  const opt = (p) => `<option value="${esc(p.path)}">${esc(p.name)}</option>`, here = S.sw.find((s) => page === 'swarm' && s.id === swarmId);
  $('#start-project').innerHTML = `<optgroup label="Recent">${first.map(opt).join('')}</optgroup><optgroup label="All others">${rest.map(opt).join('')}</optgroup>`;
  if (here && all.some((p) => p.path === here.dir)) $('#start-project').value = here.dir;
  $('#start-pin').value = '';
  st = { phase: 'edit' };
  startSay(!data?.chat?.fullModePinSet ? 'Set an approval PIN on the laptop first.' : !wsLive ? 'The laptop is not connected right now.' : '', true);
  startButtons();
  $('#start-dlg').showModal();
}
function startButtons() {
  const wait = st?.phase === 'asked' || st?.phase === 'pin', done = st?.phase === 'done', j = startJob();
  $('#start-go').disabled = wait || (!!j && approvalMessage(j, Date.now()).locked);
  text($('#start-go'), done ? 'Close' : wait ? 'Starting…' : 'Start');
  $('#start-project').disabled = wait || done || !!st?.job;
  $('#start-pin').disabled = wait || done;
}
function startFail(s) { clearTimeout(st.timer); st.pin = ''; st.phase = 'edit'; startSay(s, true); startButtons(); }
async function submitStart() {
  if (!st || st.phase === 'asked' || st.phase === 'pin') return;
  if (st.phase === 'done') { $('#start-dlg').close(); return; }
  if (!data?.chat?.fullModePinSet) { startSay('Set an approval PIN on the laptop first.', true); return; }
  const pin = $('#start-pin').value;
  if (!pin) { startSay('Enter your PIN.', true); $('#start-pin').focus(); return; }
  $('#start-pin').value = '';
  st.pin = pin; startSay('');
  const me = st;
  me.timer = setTimeout(() => { if (st === me && (me.phase === 'asked' || me.phase === 'pin')) startFail('The laptop did not answer. Enter the PIN to try again.'); }, 20000);
  if (me.job) { me.phase = 'pin'; startButtons(); sendPin(startJob()); return; }
  me.phase = 'asked'; me.cid = rid(); startButtons();
  try { await sendCmd({ type: 'propose-launch', id: me.cid, folder: $('#start-project').value, remote: true, orchestrator: true }); } catch (e) { if (st === me) { me.cid = null; startFail(e.message); } }
}
async function sendPin(j) {
  const me = st, pin = me.pin;
  me.pin = '';
  if (!j) { me.job = null; me.cid = null; startFail('That start has expired. Try again.'); return; }
  me.job = j.id; me.base = noteKey(j); me.known = j.folderKnown;
  try { await sendCmd({ type: 'approve', id: rid(), job: j.id, approval: j.approvalId, pin }); } catch (e) { if (st === me) startFail(e.message); }
}
function syncStart() {
  if (!st?.cid || st.phase === 'done') return;
  const j = startJob();
  if (!j) { const why = launchRefusal(data?.chat?.thread?.messages, st.cid); if (why && st.phase === 'asked') { st.cid = null; startFail(why); } return; }
  if (st.phase === 'asked') { st.phase = 'pin'; sendPin(j); return; }
  if (j.status === 'awaiting-approval') {
    const m = approvalMessage(j, Date.now());
    if (m.kind === 'expired' || m.kind === 'mismatch') { st.job = null; st.cid = null; startFail('That start has expired. Try again.'); }
    else if (st.phase === 'pin' && m.kind !== 'none' && noteKey(j) !== st.base) startFail(m.text);
    else if (st.phase === 'edit' && m.kind === 'locked') { startSay(m.text, true); startButtons(); }
    return;
  }
  if (j.status === 'done') { clearTimeout(st.timer); st.phase = 'done'; startSay(`Opened on the laptop. Now talk to it in the Claude app.${st.known === false ? ' It is a new folder, so Claude first asks on the laptop if you trust it.' : ''}`); startButtons(); }
  else if (['failed', 'denied', 'expired', 'killed'].includes(j.status)) { st.job = null; st.cid = null; startFail(j.result || 'It could not be started.'); }
}
function closeStart() {
  const j = startJob();
  // Closing before the PIN was right takes the prepared start back, so nothing stays waiting on the laptop.
  if (j?.status === 'awaiting-approval' && st.phase !== 'pin') sendCmd({ type: 'deny', id: rid(), job: j.id, approval: j.approvalId }).catch(() => {});
  clearTimeout(st?.timer); st = null; $('#start-pin').value = '';
}

/* ---------------- taps ---------------- */
function onTap(e) {
  const hit = (n) => e.target.closest(`[data-${n}]`);
  let b;
  if ((b = hit('chat'))) { const [agent, session] = b.dataset.chat.split('|'); openReader(agent, session); }
  else if ((b = hit('piece'))) openPiece({ task: Number(b.dataset.piece) });
  else if ((b = hit('area'))) openPiece({ area: b.dataset.area });
  else if (hit('more-news')) { newsShown += 12; render(); }
  else if ((b = hit('swarm'))) go('swarm', b.dataset.swarm);
  else if ((b = hit('task'))) { const id = Number(b.dataset.task); pickedTask = pickedTask === id ? 0 : id; render(); }
  else if ((b = hit('ok'))) { const x = noteOf(b.dataset.ok); if (x) act(x.key, { swarm: x.swarm, action: 'seen', note: x.note }, () => gone.set(x.key, Date.now())); }
  else if ((b = hit('change'))) { replying = b.dataset.change; said.delete(replying); render(); (page === 'home' ? $('#notes') : $('#one-notes'))?.querySelector('textarea')?.focus(); }
  else if ((b = hit('cancel'))) { replying = ''; render(); }
  else if ((b = hit('send'))) {
    const x = noteOf(b.dataset.send), t = (drafts.get(x?.key) || '').trim();
    if (!x) return;
    if (!t) { b.closest('.reply').querySelector('textarea').focus(); return; }
    act(x.key, { swarm: x.swarm, action: 'reply', note: x.note, text: t }, () => { drafts.delete(x.key); replying = ''; gone.set(x.key, Date.now()); });
  } else if ((b = hit('pause'))) act(`p${b.dataset.pause}`, { swarm: b.dataset.pause, action: b.dataset.to });
  else if ((b = hit('star'))) pin(b.dataset.star, b.getAttribute('aria-pressed') !== 'true');
  else if ((b = hit('p'))) { const k = b.dataset.p; openRows.has(k) ? openRows.delete(k) : openRows.add(k); render(); }
  else if (hit('later')) { timeShown += 24; render(); }
  else if ((b = hit('folder'))) { openFolders.set(b.dataset.folder, b.getAttribute('aria-expanded') !== 'true'); render(); }
}
function chooseIn(group, fn) {
  group.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; group.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); fn(b.dataset.f); render(); });
}

/* ---------------- lock, unlock, start ---------------- */
function lock(msg = '') {
  clearTimeout(timer);
  disconnectRelay();
  dress(null); peek = null;
  for (const d of ['#read', '#start-dlg', '#piece']) if ($(d).open) $(d).close();
  for (const p of pending.values()) { clearTimeout(p.timer); p.rej(new Error('Locked.')); }
  pending.clear();
  password = null;
  keyCache = { salt: null, key: null };
  data = null; S = { sw: [], ch: [], you: [], now: 0 };
  lastEtag = '';
  for (const m of [pics, gone, drafts, said, openRows, openFolders, pinTries, open]) m.clear();
  pinSaid = '';
  // Nothing that was readable stays in the page.
  for (const id of ['#notes', '#sw', '#mych', '#lim', '#pick', '#swarm-main', '#swarm-side', '#own', '#piece-body', '#cmap', '#tl', '#plist', '#stats', '#temp', '#accts', '#read-log', '#start-project', '#err-bar']) { const el = $(id); el.drawn = null; el.innerHTML = ''; }
  for (const id of ['#say', '#swarm-say', '#act-say', '#lap-say', '#read-title', '#read-sub', '#stale']) $(id).textContent = '';
  shownErrors.clear();
  try { localStorage.removeItem(STORE_KEY); } catch {}
  $('#app').hidden = true;
  $('#login').hidden = false;
  $('#login-error').textContent = msg;
  $('#password').value = '';
}

async function unlock() {
  const btn = $('#unlock');
  btn.disabled = true;
  btn.textContent = 'Unlocking…';
  $('#login-error').textContent = '';
  password = $('#password').value;
  try {
    const env = await fetchEnvelope();
    data = await decrypt(env);
    lastEtag = env.iv;
    lastFetchOk = Date.now();
    if ($('#remember').checked) rememberKey();
    $('#password').value = '';
    enterApp();
  } catch (err) {
    keyCache = { salt: null, key: null };
    data = null;
    $('#login-error').textContent = err.name === 'OperationError' ? 'Wrong password.' : `The laptop's feed can't be reached (${err.message}).`;
  }
  password = null; // the derived key is enough from here on
  btn.disabled = false;
  btn.textContent = 'Unlock';
}

function enterApp() {
  $('#login').hidden = true;
  $('#app').hidden = false;
  timer = setTimeout(poll, (config.pollSec || 10) * 1000);
  guarded('the page', showPage);
  guarded('the live connection', connectRelay);
}

let configReady;
async function boot() {
  // Hook the form first so an early submit never falls through to a page reload.
  $('#login-form').addEventListener('submit', async (e) => { e.preventDefault(); await configReady; unlock(); });
  configReady = (async () => { try { config = { ...config, ...(await (await fetch('config.json', { cache: 'no-store' })).json()) }; } catch {} })();
  await configReady;
  // Served from the laptop itself: read the local file the collector writes.
  if (['localhost', '127.0.0.1'].includes(location.hostname)) config = { ...config, source: 'local', path: 'data/live.enc.json', pollSec: 10 };
  $('#lock').addEventListener('click', () => lock());
  $('#tabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) go(b.dataset.tab); });
  $('#start').addEventListener('click', openStart);
  $('#start-form').addEventListener('submit', (e) => { e.preventDefault(); submitStart(); });
  $('#start-dlg').addEventListener('close', closeStart);
  $('#read').addEventListener('close', closeReader);
  for (const d of ['#read', '#start-dlg', '#piece']) $(d).addEventListener('click', (e) => { if (e.target === $(d) || e.target.closest('[data-close]')) $(d).close(); });
  $('#app').addEventListener('click', onTap);
  $('#app').addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('svg')) { e.preventDefault(); onTap(e); } });
  $('#app').addEventListener('input', (e) => { if (e.target.dataset?.draft) drafts.set(e.target.dataset.draft, e.target.value); });
  $('#app').addEventListener('toggle', (e) => { const k = e.target.dataset?.keep; if (k) e.target.open ? open.add(k) : open.delete(k); }, true);
  $('#q').addEventListener('input', () => { openFolders.clear(); render(); });
  chooseIn($('#tf'), (f) => { timeFilter = f; timeShown = 12; });
  chooseIn($('#pf'), (f) => { projFilter = f; });
  chooseIn($('#af'), (f) => { appsBy = f; });
  document.addEventListener('pointermove', hover);
  document.addEventListener('pointerdown', hover);
  window.addEventListener('hashchange', () => { if (data) showPage(); });
  window.addEventListener('resize', () => render());
  // A tab hidden for a minute disconnects (so the laptop stops streaming); it reconnects when it is visible again.
  let hideTimer = null;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { clearTimeout(rd?.timer); hideTimer = setTimeout(() => { paused = true; clearTimeout(timer); disconnectRelay(); }, 60e3); return; }
    clearTimeout(hideTimer);
    if (!keyCache.key || !data) return;
    if (paused) { paused = false; connectRelay(); }
    if (rd) readMore();
    poll();
  });
  setInterval(render, 5000);

  if (!crypto.subtle) { $('#login-error').textContent = 'This page needs a secure address (https) to open the feed.'; return; }
  if (await restoreKey()) {
    try {
      const env = await fetchEnvelope();
      if (env.salt === keyCache.salt) { data = await decrypt(env); lastEtag = env.iv; lastFetchOk = Date.now(); enterApp(); return; }
      lock();
    } catch (e) {
      // Only a key that no longer fits is forgotten; without a connection the password screen says so and keeps it.
      if (e.name === 'OperationError') lock(); else { keyCache = { salt: null, key: null }; $('#login-error').textContent = 'No connection. Reload to try again.'; }
    }
  }
}

window.addEventListener?.('error', (ev) => showError('Page error', ev.error || ev.message));
window.addEventListener?.('unhandledrejection', (ev) => showError('Page error', ev.reason));
boot();
