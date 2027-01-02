// What the page shows, worked out from one snapshot. No DOM, no globals: shared by the page and the tests.
export const DAY = 86400e3;
const list = (x) => (Array.isArray(x) ? x : []);
const num = (x) => (Number.isFinite(x) ? x : 0);
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
export const count = (n, one, many = `${one}s`) => `${WORDS[n] ?? n} ${n === 1 ? one : many}`;
const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1);
const norm = (p) => String(p || '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
export const midnight = (t) => new Date(t).setHours(0, 0, 0, 0);

// ---------- swarms ----------
export const STAGES = [['build', 'Build'], ['test', 'Test'], ['eye', 'Review']];
const STAGE_OF = { testing: 1, reviewing: 2 };
/** Handed in, and nobody is at it: the computer tests it, or it waits until somebody is free to check it. */
const inLine = (t) => t.phase === 'testing' || /^waiting for a turn/.test(t.doing || '');
/** Each swarm with its workers (tasks being worked on now) and the tasks around them. */
export function swarms(data) {
  return list(data?.swarms).map((s) => {
    const by = (...st) => s.tasks.filter((t) => st.includes(t.status));
    const workers = s.running ? by('working').map((t) => ({ ...t, stage: STAGE_OF[t.phase] ?? 0, fixing: t.phase === 'fixing', ...(inLine(t) ? { login: null, model: null, inLine: true } : {}) })) : [];
    const merging = by('queued', 'merging');
    const rest = by('ready', 'proposed', 'asking', 'replan', 'owner', 'stuck', ...(s.running ? [] : ['working']));
    const state = !s.running ? (s.counts.total && s.counts.done === s.counts.total ? 'finished' : 'stopped') : s.paused ? 'paused' : s.guard || s.hold ? 'held' : 'running';
    return { ...s, workersNow: workers, merging, rest, finishedTasks: by('done').sort((a, b) => num(b.finished) - num(a.finished)), state, blocks: list(s.blocks), posts: list(s.posts), events: list(s.events) };
  });
}
/** One line of a swarm's news, with the task it is about. */
export function eventText(s, e) {
  const t = s.tasks.find((x) => x.id === e.task)?.title;
  if (!t) return e.text;
  return { merged: `${t}: merged`, work: `${t}: work started`, approved: `${t}: passed the review`, 'sent back': `${t}: sent back for changes` }[e.kind] || `${t}: ${lower(String(e.text || ''))}`;
}
export const swarmOfProject = (sw, project) => sw.find((s) => norm(s.dir) === norm(project?.path)) || null;

/** Finished tasks per day, seven numbers, today last. */
export function finishedPerDay(sw, now) {
  const days = Array(7).fill(0), today = midnight(now);
  for (const s of sw) for (const t of s.finishedTasks) { const back = Math.round((today - midnight(t.finished)) / DAY); if (t.finished && back >= 0 && back < 7) days[6 - back]++; }
  return days;
}

// ---------- chats opened by hand ----------
export const YOUR_TURN_MS = 30 * 60e3;
/** 'work' | 'wait' (needs you) | 'idle' (open but quiet) | 'done' (closed) */
export function chatState(s, now) {
  if (s.replied && now - num(s.lastAt) < YOUR_TURN_MS) return 'wait';
  if (s.status === 'working') return 'work';
  if (s.status === 'blocked') return 'wait';
  if (s.status === 'waiting') return now - num(s.lastAt) < YOUR_TURN_MS ? 'wait' : 'idle';
  return 'done';
}
export function chats(data, now) {
  const rank = { wait: 0, work: 1, idle: 2, done: 3 };
  return list(data?.chat?.sessions).filter((s) => s?.session && s.source !== 'job')
    .map((s) => ({ ...s, title: String(s.title || s.project || 'Chat').replace(/\s+/g, ' ').trim(), state: chatState(s, now) }))
    .sort((a, b) => rank[a.state] - rank[b.state] || num(b.lastAt) - num(a.lastAt));
}
export const openChats = (c) => c.filter((s) => s.state !== 'done');

// ---------- for you ----------
const NOTE = { attention: 'Worth a look', decision: 'Decided for you', info: 'Good to know' };
export const noteLabel = (kind) => NOTE[kind] || NOTE.info;
/** A note in one look: the plain sentence when there is one, otherwise how it begins. */
export const brief = (p) => { const t = String(p.plain || p.text || '').trim(); return p.plain || t.length <= 180 ? t : `${t.slice(0, 170).replace(/\s+\S*$/, '')}…`; };
/** Everything that may want him: held swarms, chats waiting for an answer, unread notes. Amber ones first. */
export function forYou(sw, ch, now) {
  const out = [];
  for (const s of sw) {
    if (s.running && s.guard) out.push({ type: 'guard', key: `g${s.id}`, amber: true, swarm: s.id, where: s.name, text: s.guard, at: s.last });
    for (const p of s.posts) if (!p.seen && !p.reply && !p.late) out.push({ type: 'note', key: `n${s.id}:${p.id}`, amber: p.kind === 'attention', swarm: s.id, note: p.id, kind: p.kind, where: s.name, text: brief(p), more: brief(p) === String(p.text || '').trim() ? '' : p.text, at: p.at });
  }
  for (const c of ch) if (c.state === 'wait') out.push({ type: 'chat', key: `c${c.session}`, amber: true, agent: c.agent, session: c.session, where: c.project, text: c.status === 'blocked' ? 'It has been waiting on one step. It may need your OK on the laptop.' : 'It has answered and is waiting for you.', title: c.title, at: c.lastAt });
  const order = { guard: 0, chat: 1, note: 2 };
  return out.sort((a, b) => b.amber - a.amber || order[a.type] - order[b.type] || num(b.at) - num(a.at));
}

/** The one sentence on Home. */
export function headline(sw, ch, you) {
  const busy = sw.filter((s) => s.workersNow.length), workers = busy.reduce((n, s) => n + s.workersNow.length, 0), amber = you.filter((x) => x.amber).length;
  const working = ch.filter((c) => c.state === 'work').length;
  const first = workers ? `${count(workers, 'worker')} on ${busy.length === 1 ? busy[0].name : lower(count(busy.length, 'project'))}.`
    : sw.some((s) => s.state === 'paused') ? 'The swarm is paused.' : working ? `${count(working, 'chat')} working.` : 'All quiet.';
  return `${first} ${amber ? `${count(amber, 'thing')} for you.` : 'Nothing needs you.'}`;
}
export function swarmLine(s) {
  const n = `${s.counts.done} of ${s.counts.total} done`;
  if (s.state === 'finished') return `Finished, ${plural(s.counts.done, 'task')}`;
  if (s.state === 'stopped') return s.counts.total ? `Stopped, ${n}` : 'Not started yet';
  if (s.state === 'paused') return `Paused, ${n}`;
  if (s.state === 'held') return `On hold, ${n}`;
  return `${n}, ${s.workersNow.length ? plural(s.workersNow.length, 'worker') : s.merging.length ? 'merging' : 'getting ready'}`;
}

/** claude2 -> Claude 2, the way he says it. */
export const loginWord = (n) => String(n || '').replace(/^codex(?=\d*$)/, 'ChatGPT ').trim().replace(/^(claude|gemini)(\d*)$/, (_, n, d) => `${n} ${d || 1}`).replace(/^[a-z]/, (c) => c.toUpperCase());
const GPT = /^(sol|terra|astra|luna)(?:-(\d+(?:\.\d+)?))?$/i;
/** Opus, Sonnet, or another maker's model by its own name. ChatGPT's come with their number: sol-6.2 -> GPT 6.2 Sol. Without one it is 6.1, the first we had. */
export const modelWord = (m) => GPT.test(m || '') ? String(m).replace(GPT, (_, n, v) => `GPT ${v || '6.1'} ${n.charAt(0).toUpperCase()}${n.slice(1).toLowerCase()}`) : (m === 'opus' ? 'Opus' : !m || ['sonnet', 'haiku'].includes(m) ? 'Sonnet' : String(m).replace(/^[a-z]/, (c) => c.toUpperCase()));

// ---------- limits ----------
export const HIGH = 70;
/** claude, claude2 … as he starts them on the laptop. */
export const loginName = (name) => { const n = /·\s*(\d+)/.exec(name || '')?.[1]; return n ? `claude${n}` : 'claude'; };
/** max 5x -> Max 5x, plus -> Plus. */
export const planWord = (p) => String(p || '').replace(/^prolite$/i, 'pro').replace(/_/g, ' ').replace(/^[a-z]/, (c) => c.toUpperCase());
const KINDS = ['claude', 'chatgpt', 'google'], kindOf = (a) => String(a.service || '').split(':')[0];
/** The Claude logins. With all also ChatGPT and Google, once somebody is signed in there. */
export function logins(data, now, all = false) {
  const nth = {};
  return list(data?.accounts).filter((a) => kindOf(a) === 'claude' || (all && KINDS.includes(kindOf(a)) && !/not signed in/i.test(a.error || ''))).map((a) => {
    const live = (w) => (w && Number.isFinite(w.pct) ? (w.resetsAt && w.resetsAt <= now ? { pct: 0, resetsAt: null } : { pct: w.pct, resetsAt: w.resetsAt || null }) : null);
    const session = live(a.session), weekly = live(a.weekly), hot = [session, weekly].filter((w) => w && w.pct >= HIGH).sort((x, y) => y.pct - x.pct)[0] || null;
    const kind = kindOf(a), n = (nth[kind] = (nth[kind] || 0) + 1), name = kind === 'claude' ? loginName(a.name) : kind === 'google' ? `gemini${n > 1 ? n : ''}` : a.name;
    return { kind, name, session, weekly, noSession: !!a.noSession || (!a.session && !!a.weekly), out: !!a.signedOut || (kind === 'claude' && !a.email && !a.weekly), known: !!(session || weekly), hot, plan: planWord(a.plan), note: a.error || a.note || '' };
  }).sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || a.name.localeCompare(b.name, undefined, { numeric: true }));
}
/** The amber lines above the rings: a login running high, and anything at its limit. */
export function limitWarnings(data, now) {
  const out = logins(data, now, true).filter((l) => l.hot).map((l) => ({ text: l.hot.pct >= 100 ? `${l.name} is used up.` : `${l.name} is running high.`, resetsAt: l.hot.resetsAt }));
  for (const l of list(data?.limits)) if (l?.limited && l.service === 'chatgpt' && (!l.resetsAt || l.resetsAt > now)) out.push({ text: 'ChatGPT and Codex are at their limit.', resetsAt: l.resetsAt || null });
  return out;
}

// ---------- projects ----------
export function projects(data, sw, now) {
  const git = new Map(list(data?.gitActivity).map((g) => [norm(g.path), g]));
  return list(data?.projects).map((p) => {
    const g = git.get(norm(p.path)) || null, s = swarmOfProject(sw, p);
    const ahead = num(g?.ahead), dirty = num(g?.dirty ?? p.git?.changed), local = !g && p.kind !== 'github' && p.kind !== 'pages';
    const agents = list(p.agents).filter((a) => a.state === 'working').length;
    const at = Math.max(num(p.lastActivity), num(s?.last));
    return { ...p, activity: g, swarm: s, ahead, dirty, local, at, live: !!s?.workersNow.length || agents > 0,
      status: s?.workersNow.length ? 'Swarm working' : agents ? 'Being worked on' : ahead ? `${plural(ahead, 'change')} not uploaded` : dirty ? `${plural(dirty, 'file')} not saved to GitHub` : '', unsaved: ahead > 0 || dirty > 0 };
  }).sort((a, b) => b.live - a.live || b.at - a.at);
}
export function filterProjects(all, { filter = 'active', q = '' } = {}, now) {
  const words = q.trim().toLowerCase();
  if (words) return all.filter((p) => `${p.name} ${p.group || ''}`.toLowerCase().includes(words)); // a search looks everywhere
  if (filter === 'active') return all.filter((p) => p.live || p.swarm?.running || now - p.at < 7 * DAY);
  if (filter === 'unsaved') return all.filter((p) => p.unsaved);
  return all;
}

const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
export const pathKey = norm;
/** The listed projects the way they lie on the disk: one row per folder in the work folder, A to Z, projects inside.
 *  `all` decides what is a folder, so filtering never changes the shape. */
export function folders(listed, all, root) {
  const base = `${norm(root)}\\`, parts = (p) => (norm(p.path).startsWith(base) ? String(p.path).replace(/\//g, '\\').replace(/\\+$/, '').slice(base.length).split('\\') : [p.name]);
  const holds = new Set(all.map(parts).filter((x) => x.length > 1).map((x) => x[0].toLowerCase()));
  const out = new Map();
  for (const p of listed) {
    const x = parts(p), key = x[0].toLowerCase();
    if (!holds.has(key)) { out.set(`p${norm(p.path)}`, { name: p.name, project: p }); continue; }
    if (!out.has(key)) out.set(key, { key, name: x[0], path: norm(root) + `\\${key}`, items: [] });
    // Files lying directly in a folder that holds projects are listed as such, not as a second folder of the same name.
    out.get(key).items.push(x.length === 1 ? { ...p, name: p.isRepo ? p.name : 'Loose files', own: true } : { ...p, name: x.slice(1).join(' / ') });
  }
  const rows = [...out.values()].sort(byName);
  for (const f of rows) if (f.items) {
    f.items.sort((a, b) => !!a.own - !!b.own || byName(a, b));
    Object.assign(f, { count: f.items.filter((p) => !p.own || p.isRepo).length, live: f.items.some((p) => p.live), unsaved: f.items.filter((p) => p.unsaved).length, at: Math.max(...f.items.map((p) => p.at)) });
  }
  return rows;
}

/** The pinned folders and projects, A to Z. `pins` holds path keys; one that is no longer on the disk is left out. */
export function pinned(all, root, pins) {
  const rows = folders(all, all, root), out = [];
  for (const f of rows) {
    if (pins.has(f.items ? f.path : norm(f.project.path))) out.push(f);
    for (const p of f.items || []) if (!p.own && pins.has(norm(p.path))) out.push({ name: p.name, project: p, within: f.name });
  }
  return out.sort(byName);
}

// ---------- timeline ----------
const NEWS = new Set(['merged', 'finished', 'problem', 'guard', 'stuck', 'plan']);
export function timeline(data, sw, ch, { filter = '' } = {}, now) {
  const out = [];
  for (const c of ch) {
    if (c.state === 'work') out.push({ kind: 'chat', icon: 'chat', at: num(c.lastAt), text: `${c.title} is working`, where: c.project });
    else out.push({ kind: 'chat', icon: 'chat', at: num(c.lastAt), text: c.state === 'done' ? `${c.title} finished` : c.state === 'wait' ? `${c.title} is waiting for you` : `${c.title} went quiet`, where: c.project });
  }
  // A task a swarm merged is listed once, as the swarm's news, not again as a saved change.
  const seen = new Set(), tasks = new Set(sw.flatMap((s) => s.tasks.map((t) => `${norm(s.dir)}|${t.title}`)));
  const commit = (path, name, hash, subject, at) => { const k = `${norm(path)}|${String(hash).slice(0, 7)}`; if (!at || seen.has(k) || tasks.has(`${norm(path)}|${String(subject).replace(/ \(#\d+\)$/, '')}`)) return; seen.add(k); out.push({ kind: 'up', icon: 'merge', at, text: subject, where: name }); };
  for (const g of list(data?.gitActivity)) for (const c of list(g.commits)) commit(g.path, g.name, c.h, c.s, num(c.t));
  for (const e of list(data?.journal)) {
    if (e.kind === 'commit') commit(e.path, e.project, e.hash, e.subject, num(e.ct || e.t));
    else if (e.kind === 'dirty') out.push({ kind: 'up', icon: 'folder', at: num(e.t), text: `${plural(num(e.count), 'file')} changed, not uploaded`, where: e.project });
    else if (e.kind === 'session') out.push({ kind: 'chat', icon: 'chat', at: num(e.t), text: `Chat finished after ${Math.max(1, Math.round(num(e.durMs) / 60e3))} min`, where: e.project });
  }
  for (const s of sw) for (const e of s.events) if (NEWS.has(e.kind)) out.push({ kind: 'up', icon: e.kind === 'finished' ? 'check' : e.kind === 'plan' ? 'web' : e.kind === 'merged' ? 'merge' : 'flag', at: e.at, text: eventText(s, e), where: `${s.name}, swarm` });
  return out.filter((x) => x.at && x.at <= now + 60e3 && now - x.at < 7 * DAY && (!filter || x.kind === filter)).sort((a, b) => b.at - a.at).slice(0, 60);
}
export function dayName(t, now) {
  const back = Math.round((midnight(now) - midnight(t)) / DAY);
  return back <= 0 ? 'Today' : back === 1 ? 'Yesterday' : new Date(t).toLocaleDateString([], { weekday: 'long' });
}

// ---------- laptop ----------
const size = (mb) => (mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`);
const pct = (x) => (!(x > 0) ? '0' : x < 1 ? 'under 1%' : `${Math.round(x)}%`);
/** The programs using most of one thing (ram, cpu, gpu or io), biggest first, with every number as text. */
export function programs(st, by, now, max = 8) {
  const total = num(st?.now?.ramTotalGB) * 1024, all = list(st?.apps?.list);
  const rows = all.filter((a) => num(a[by]) > 0).sort((a, b) => num(b[by]) - num(a[by])).slice(0, max), top = num(rows[0]?.io) || 1;
  return rows.map((a) => ({
    name: String(a.n), count: num(a.c), ram: size(num(a.ram)), cpu: pct(num(a.cpu)), gpu: pct(num(a.gpu)), io: num(a.io) < 0.1 ? '0' : `${num(a.io) < 10 ? num(a.io).toFixed(1) : Math.round(num(a.io))} MB/s`,
    vram: num(a.vram) >= 1 ? size(num(a.vram)) : '',
    share: by === 'ram' ? (total ? (100 * num(a.ram)) / total : 0) : by === 'io' ? (100 * num(a.io)) / top : num(a[by]),
  }));
}
/** Programs that held far more memory at some point in the last hour than they do now. */
export const spikes = (st, now) => list(st?.apps?.list).filter((a) => a.peak && now - num(a.peak.t) < 3600e3).sort((a, b) => b.peak.ram - a.peak.ram).slice(0, 3)
  .map((a) => ({ name: String(a.n), text: `${a.n} held ${size(num(a.peak.ram))} ${Math.max(1, Math.round((now - num(a.peak.t)) / 60e3))} min ago. ${num(a.c) ? `Now ${size(num(a.ram))}.` : 'It is closed now.'}` }));
export function laptopLine(st) {
  const n = st?.now;
  if (!n) return 'Waiting for the laptop.';
  const g = n.gpu, hot = num(g?.temp) >= 85, slow = list(g?.throttle).length > 0;
  const full = n.disk && n.disk.freeGB < 25, low = n.battery && !n.battery.plugged && n.battery.pct <= 20;
  const first = hot ? 'The laptop is running hot.' : slow ? 'The graphics card is being held back.' : full ? 'The disk is almost full.' : low ? 'The battery is low.' : 'The laptop is fine.';
  return `${first} ${n.battery ? (n.battery.plugged ? 'Plugged in.' : `On battery, ${n.battery.pct}%.`) : g?.temp != null ? `Graphics at ${g.temp}°.` : ''}`.trim();
}
