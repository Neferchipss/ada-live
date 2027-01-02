// The ada-swarm projects on this laptop. Each one writes ~/.ada-swarm/projects/<id>/view.json (see ada-swarm's README);
// this only reads those files. Answers from the page go back through `ada-swarm act`, run in the project's folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { normPath } from './util.mjs';
import { agentWork } from './agents.mjs';
import { withModels, modelPart } from './models3d.mjs';
import { pictures } from './pictures.mjs';
import { filmPart } from './films.mjs';
import { withVoices, voiceSample } from './voices.mjs';

export const SWARM_HOME = process.env.ADA_SWARM_HOME || path.join(os.homedir(), '.ada-swarm');
const FRESH_MS = 30e3;         // a running swarm writes every 2 s; older than this and it is not running any more
const KEEP_MS = 30 * 86400e3;  // finished swarms stay listed for a month
const MAX_SWARMS = 12, MAX_BYTES = 1_500_000; // an art page of 150 entries makes about 600 KB
// What the page may do. Everything else (plans, retries, approvals) is the orchestrator's job on the laptop.
const ACTIONS = new Set(['pause', 'resume', 'seen', 'reply', 'art-yes', 'art-no', 'art-card', 'art-voice']);

/** Is this a worker's own folder? Those sessions belong to the swarm page, not to the list of chats. */
export const inSwarmCopy = (cwd, home = SWARM_HOME) => normPath(cwd || '').startsWith(normPath(home) + path.sep);

export function readSwarms({ home = SWARM_HOME, now = Date.now() } = {}) {
  const root = path.join(home, 'projects');
  let dirs = [];
  try { dirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()); } catch { return []; }
  const out = [];
  for (const d of dirs) {
    try {
      const file = path.join(root, d.name, 'view.json');
      if (fs.statSync(file).size > MAX_BYTES) continue;
      const v = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (v?.v !== 1 || v.id !== d.name || !Array.isArray(v.tasks) || !Number.isFinite(v.at)) continue;
      const last = Math.max(0, ...[v.events, v.posts, v.blocks].flatMap((l) => (l || []).map((e) => e.at || 0))) || v.at; // brand new: when it was written
      const running = v.running === true && now - v.at < FRESH_MS;
      if (!running && now - last > KEEP_MS) continue;
      const kept = v.art?.length ? artKept(path.join(root, d.name, 'state.db')) : [];
      withCards(kept, v.art); withSteps(kept, v.art, v.tasks); withOpen(v.art || [], v.tasks, openTasks(path.join(root, d.name, 'state.db'))); if (v.dir) withModels(v.art || [], kept, { dir: v.dir, root: path.join(root, d.name) }); withVoices(v.art || [], kept, path.join(root, d.name));
      stepTimes(v, now); withFocus(v, path.join(root, d.name));
      const agents = agentWork(path.join(root, d.name, 'state.db')); // what each agent did so far
      const { at, ...rest } = v; // `at` moves every 2 s and would make every snapshot look new
      out.push({ ...rest, ...(agents ? { agents } : {}), running, last });
    } catch { /* being written, or not ours */ }
  }
  return out.sort((a, b) => b.running - a.running || b.last - a.last).slice(0, MAX_SWARMS);
}

/** What the owner looks at for now, such as one chapter: focus.json beside the project names its parts by folder. Every piece that was planned for it gets its part, by the first of its files that lies in one. */
export function withFocus(v, dir, rows = focusRows) {
  let f; try { f = JSON.parse(fs.readFileSync(path.join(dir, 'focus.json'), 'utf8')); } catch { return; }
  if (!Array.isArray(f?.parts) || !f.parts.length || !Array.isArray(f.ideas)) return;
  const at = new Map(rows(path.join(dir, 'state.db')).filter((r) => f.ideas.some((x) => String(r.idea || '').startsWith(x))).map((r) => [r.id, (r.touches || []).map((t) => f.parts.find((p) => (p.paths || []).some((x) => String(t).startsWith(x)))).find(Boolean) || f.parts.at(-1)]));
  if (!at.size) return;
  for (const t of v.tasks) if (at.has(t.id)) t.part = `f-${at.get(t.id).id}`;
  v.focus = { name: String(f.name || ''), parts: f.parts.map((p) => ({ id: `f-${p.id}`, name: String(p.name), about: String(p.about || '') })) };
}
const rowsOf = new Map();
function focusRows(file) { // plans change rarely: read once a minute
  const had = rowsOf.get(file); if (had && Date.now() - had.at < 60e3) return had.rows;
  try { const db = new DatabaseSync(file, { readOnly: true }); try { const rows = db.prepare("SELECT id, json_extract(data,'$.idea') idea, json_extract(data,'$.touches') touches FROM tasks WHERE status NOT IN ('replaced','cancelled')").all().map((r) => ({ id: r.id, idea: r.idea, touches: JSON.parse(r.touches || '[]') })); rowsOf.set(file, { at: Date.now(), rows }); return rows; } finally { db.close(); } } catch { return had?.rows || []; }
}

const steps = new Map(); // swarm and piece -> the step it is in, and since when
/** The swarm says since when a piece is being worked on, all steps together. The page shows how long the step it is in takes: that is seen here. A step that was under way at the first look keeps the swarm's time. */
export function stepTimes(v, now = Date.now(), seen = steps) {
  const first = !seen.has(v.id), here = new Set(); seen.set(v.id, true);
  for (const t of v.tasks) {
    if (t.status !== 'working') continue;
    const k = `${v.id}:${t.id}`, step = /^waiting for a turn/.test(t.doing || '') ? 'waiting' : t.phase, had = seen.get(k); here.add(k);
    if (had?.step !== step) seen.set(k, { step, since: had || !first ? now : t.since });
    t.since = Math.max(t.since || 0, seen.get(k).since || 0) || t.since;
  }
  for (const k of seen.keys()) if (k.startsWith(`${v.id}:`) && !here.has(k)) seen.delete(k);
}

/** The art page's entries as ada-swarm keeps them. */
function artKept(file) {
  if (!fs.existsSync(file)) return [];
  try { const db = new DatabaseSync(file, { readOnly: true }); try { return JSON.parse(db.prepare("SELECT v FROM kv WHERE k='art'").get()?.v || '[]'); } finally { db.close(); } } catch { return []; /* busy: the next look has them */ }
}
/** The tasks that are not finished, also those the page doesn't get, such as the ones on hold. */
function openTasks(file) {
  try { const db = new DatabaseSync(file, { readOnly: true }); try { return new Set(db.prepare("SELECT id FROM tasks WHERE status NOT IN ('done','replaced','cancelled')").all().map((r) => r.id)); } finally { db.close(); } } catch { return new Set(); }
}
/** open: how many tasks of a step are unfinished and not in the page's list. Without it they would look finished. */
export function withOpen(art, tasks, open) {
  const here = new Set(tasks.map((t) => t.id));
  for (const a of art) if (Array.isArray(a.steps)) a.steps = a.steps.map((s) => { const n = (s.tasks || []).filter((id) => open.has(id) && !here.has(id)).length; return n ? { ...s, open: n } : s; });
}
/** A team that was started before cards existed doesn't hand them on yet. */
function withCards(kept, art) {
  if (!Array.isArray(art) || art.some((a) => 'card' in a)) return;
  for (const x of kept) { const a = art.find((y) => y.id === x.id); if (a && x.card) { const { n, at, role, details, looks, credits, go, choices, choice } = x.card; a.card = { n, at, role, details, looks, credits, go, choices, choice }; } }
}

/** The same for the steps of an entry and what each round of pictures shows. Tasks that were dropped leave their step. */
function withSteps(kept, art, tasks) {
  if (!Array.isArray(art) || art.some((a) => 'steps' in a)) return;
  const here = new Set(tasks.map((t) => t.id));
  for (const x of kept) {
    const a = art.find((y) => y.id === x.id);
    if (!a) continue;
    // a dashboard only gets the tasks that still count; one that is older than the list it gets has long been done
    if (Array.isArray(x.steps)) a.steps = x.steps.map((s) => (s.tasks ? { ...s, tasks: s.tasks.filter((id) => here.has(id) || tasks.length >= 200) } : s));
    for (const r of a.rounds || []) { const kind = x.rounds?.find((y) => y.n === r.n)?.kind; if (kind) r.kind = kind; }
  }
}

/** The installed ada-swarm program, or null. */
export function swarmProgram(env = process.env) {
  const file = path.join(env.APPDATA || path.join(os.homedir(), '.npm-global'), 'npm', 'node_modules', 'ada-swarm', 'bin', 'ada-swarm.mjs');
  return fs.existsSync(file) ? file : null;
}

/** Checks one request from the page. Returns { err } or { dir, input }. */
export function checkAct(cmd, swarms) {
  if (!ACTIONS.has(cmd.action)) return { err: 'not allowed from here' };
  const s = swarms.find((x) => x.id === cmd.swarm);
  if (!s) return { err: 'no such swarm' };
  const input = { action: cmd.action };
  if (cmd.action === 'seen' || cmd.action === 'reply') {
    if (!Number.isSafeInteger(cmd.note) || !s.posts?.some((p) => p.id === cmd.note)) return { err: 'no such note' };
    input.id = cmd.note;
  }
  if (cmd.action === 'reply') {
    const text = typeof cmd.text === 'string' ? cmd.text.trim() : '';
    if (!text || text.length > 4000) return { err: 'write what should change' };
    input.text = text;
  }
  if (cmd.action === 'art-yes' || cmd.action === 'art-no') {
    // exactly the version that was on the screen; ada-swarm refuses it when a newer one has come in
    const a = Number.isSafeInteger(cmd.art) && s.art?.find((x) => x.id === cmd.art), r = a && a.rounds?.find((x) => x.n === cmd.round && x.ask);
    if (!r) return { err: 'no such picture' };
    const text = typeof cmd.text === 'string' ? cmd.text.trim() : '';
    if (text.length > 4000 || (cmd.action === 'art-no' && !text)) return { err: 'write what should change' };
    Object.assign(input, { id: a.id, round: r.n, text });
    if (cmd.action === 'art-yes') {
      if (r.pics.length > 1 && !(Number.isSafeInteger(cmd.pick) && cmd.pick >= 1 && cmd.pick <= r.pics.length)) return { err: 'choose one of the pictures' };
      input.pick = r.pics.length > 1 ? cmd.pick : 1;
    }
  }
  if (cmd.action === 'art-card') {
    // his words for one card, exactly the version that was on the screen, and whether its pictures may be made
    const a = Number.isSafeInteger(cmd.art) && s.art?.find((x) => x.id === cmd.art), c = a && a.card;
    if (!c || c.n !== cmd.round) return { err: 'the card has changed, look at it again' };
    const t = cmd.texts ?? null, n = c.details?.length || 0;
    if (t !== null && (!Array.isArray(t) || t.length < n || t.length > n + 1 || t.some((x) => typeof x !== 'string' || x.length > 600))) return { err: 'keep every detail under 600 letters' };
    if (cmd.choice != null && !(Number.isSafeInteger(cmd.choice) && c.choices?.[cmd.choice])) return { err: 'choose one of the ways' };
    if (!t && cmd.go !== true && cmd.choice == null) return { err: 'nothing was changed' };
    Object.assign(input, { id: a.id, round: c.n, texts: t, go: cmd.go === true, ...(cmd.choice != null ? { choice: cmd.choice } : {}) });
  }
  if (cmd.action === 'art-voice') {
    // the take he heard, or none of them: then nothing may have come in since
    const a = Number.isSafeInteger(cmd.art) && s.art?.find((x) => x.id === cmd.art), v = a ? a.voices : null, none = cmd.pick === null, one = !none && v?.list.find((x) => x.id === cmd.pick);
    if (!v || (!none && !one)) return { err: 'no such voice' };
    if (cmd.round !== (none ? v.n : one.n)) return { err: none ? 'the voices have changed, listen to them again' : 'this voice has changed, listen to it again' };
    const text = none && typeof cmd.text === 'string' ? cmd.text.trim() : '';
    if (text.length > 600) return { err: 'keep the note under 600 letters' };
    Object.assign(input, { id: a.id, round: cmd.round, pick: none ? null : one.id, text });
  }
  return { dir: s.dir, input };
}

const kept = new Map(); // small copies of pictures already sent
/** The newest picture of one task, small enough for a phone. Only the pictures a listed swarm keeps itself. */
export async function swarmPicture(cmd, { swarms = readSwarms(), home = SWARM_HOME, shrink = small } = {}) {
  const s = swarms.find((x) => x.id === cmd.swarm), big = cmd.big === true;
  if (cmd.thumbs != null) return pictures(cmd, { swarms, home });
  if (cmd.video != null) return filmPart(cmd, { swarms, home });
  if (cmd.model === true) { const root = path.join(home, 'projects', String(s?.id)); return modelPart(cmd, { swarm: s, list: s ? artKept(path.join(root, 'state.db')) : [], root }); }
  if (cmd.voice != null) return voiceSample(cmd, { list: s?.art, root: path.join(home, 'projects', String(s?.id)) });
  let file = null, st;
  if (cmd.art != null) file = artFile(s, cmd, home);
  else { const t = Number.isSafeInteger(cmd.task) && s?.tasks.find((x) => x.id === cmd.task); if (t) file = path.join(home, 'projects', s.id, 'pictures', `t${t.id}.png`); }
  if (!file) return { ok: false, err: cmd.art != null ? 'no such picture' : 'no such task' };
  try { st = fs.statSync(file); } catch { return { ok: false, err: 'no picture yet' }; }
  const key = `${file}|${big ? 'big' : 'small'}|${Math.round(st.mtimeMs)}`;
  if (!kept.has(key)) {
    const jpg = await shrink(file, big ? 1600 : 720);
    if (!jpg?.length || jpg.length > (big ? 1_200_000 : 600_000)) return { ok: false, err: 'the picture could not be made small' };
    for (const k of [...kept.keys()].filter((k) => k.startsWith(`${file}|${big ? 'big' : 'small'}|`)).concat(kept.size > 80 ? [kept.keys().next().value] : [])) kept.delete(k);
    kept.set(key, jpg.toString('base64'));
  }
  return { ok: true, at: Math.round(st.mtimeMs), jpg: kept.get(key) };
}
/** One picture of the art page. The page only sends numbers; the file's name is made here. */
function artFile(s, { art, round, pic }, home) {
  const r = [art, round, pic].every(Number.isSafeInteger) && s?.art?.find((x) => x.id === art)?.rounds?.find((x) => x.n === round);
  if (!r || pic < 1 || pic > r.pics.length) return null;
  return ['png', 'jpg', 'jpeg', 'webp'].map((e) => path.join(home, 'projects', s.id, 'art', `${art}-${round}-${pic}.${e}`)).find((f) => fs.existsSync(f)) || null;
}
function small(file, width) {
  return new Promise((resolve) => {
    const out = [], p = spawn('ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1', '-vf', `scale='min(${width},iw)':-2`, '-q:v', '6', '-f', 'mjpeg', 'pipe:1'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], timeout: 15e3 });
    p.stdout.on('data', (d) => out.push(d)); p.on('error', () => resolve(null)); p.on('close', (code) => resolve(code === 0 ? Buffer.concat(out) : null));
  });
}

export function swarmAct(cmd, { swarms = readSwarms(), program = swarmProgram(), timeoutMs = 12e3 } = {}) {
  const c = checkAct(cmd, swarms);
  if (c.err) return Promise.resolve({ ok: false, err: c.err });
  if (!program) return Promise.resolve({ ok: false, err: 'ada-swarm is not installed on the laptop' });
  return new Promise((resolve) => {
    let err = '';
    // The text travels on standard input, never on a command line.
    const p = spawn(process.execPath, [program, 'act'], { cwd: c.dir, windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'], timeout: timeoutMs });
    p.stderr.on('data', (d) => { err = (err + d).slice(-400); });
    p.on('error', (e) => resolve({ ok: false, err: e.message }));
    p.on('close', (code) => resolve(code === 0 ? { ok: true } : { ok: false, err: err.trim().split('\n').pop() || 'the swarm did not answer' }));
    p.stdin.on('error', () => {});
    p.stdin.end(JSON.stringify(c.input));
  });
}
