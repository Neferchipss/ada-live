// 'launch' jobs: open a visible terminal in a project folder running an interactive Claude session
// (new, or `--resume <id>`, optionally with `--remote-control "<name>"`). Method and quoting come from
// tools/spike-launch-terminal.md. The command line is built ONLY from validated values: a real folder path
// that contains none of cmd's special characters, a strict UUID from the collector's own session index, and
// names reduced to [A-Za-z0-9 ._-]. No free text from the page or from Ada reaches it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn as nodeSpawn } from 'node:child_process';
import { clip, normPath, safeReaddir } from './util.mjs';
import { claudeContext } from './context.mjs';

export const PROJECTS_ROOT = path.join(os.homedir(), '.claude', 'projects');
export const TRUST_FILE = path.join(os.homedir(), '.claude.json');
export const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const PICKER_MAX = 10;
const HEAD_BYTES = 256 * 1024;   // transcripts can pass 100 MB: only the first and last 256 KB are read
const NAME_MAX = 40;
const TITLE_MAX = 60;
const ADA_PROMPT = /^\s*Job from Ada\b/i;
// cmd parses the whole `start` line, so a folder holding any of these is refused rather than escaped.
const CMD_UNSAFE = /["%^&|<>!\r\n\t\0]|[\x00-\x1f]/;
// Parent Claude session variables make the new TUI act as a child session (spike §2): drop the whole family.
const CLAUDE_ENV = /^CLAUDE(CODE$|_CODE_|_PID$|_EFFORT$|$)/;

// The one opening message a launch can carry. Fixed text: nothing from the page is ever added to it.
export const ORCHESTRATOR_PROMPT = 'You are the orchestrator for this project. Run ada-swarm guide and follow it, then run ada-swarm status. Tell me where things stand and wait for me.';

/** Keeps only [A-Za-z0-9 ._-], collapses spaces, clips. Empty input gives the fallback. */
export function sanitizeName(s, fallback = 'Ada', max = NAME_MAX) {
  const v = String(s ?? '').replace(/[^A-Za-z0-9 ._-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
  return v || fallback;
}

/** ~/.claude/projects/<dir> for a cwd: every non-alphanumeric character becomes '-'. */
export const projectDirName = (cwd) => String(cwd).replace(/[^A-Za-z0-9]/g, '-');

export const launchEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([k]) => !CLAUDE_ENV.test(k)));

/**
 * The argv for one launch. Throws on anything that is not already safe; the caller validated it too.
 *   new          claude
 *   continue     claude --resume <id>
 *   + remote     ... --remote-control "<name>"     (all four forms verified in the spike)
 * Returns { file, args, line, command, options } where `command` is the claude part shown to Nefer.
 */
export function buildLaunch({ folder, session = null, remote = false, name = 'Ada', title = 'Ada', orchestrator = false } = {}) {
  if (typeof folder !== 'string' || !path.isAbsolute(folder) || CMD_UNSAFE.test(folder) || folder.endsWith('\\')) throw new Error('Folder cannot be used on a command line.');
  if (session !== null && (typeof session !== 'string' || !SESSION_ID.test(session))) throw new Error('Bad session id.');
  const rcName = sanitizeName(name);
  const winTitle = sanitizeName(title);
  const parts = ['claude'];
  if (orchestrator === true && !session) parts.push(`"${ORCHESTRATOR_PROMPT}"`);
  if (session) parts.push('--resume', session.toLowerCase());
  if (remote === true) parts.push('--remote-control', `"${rcName}"`);
  const command = parts.join(' ');
  const line = `/d /c start "${winTitle}" /D "${folder}" cmd /k ${command}`;
  return {
    file: 'cmd.exe', args: [line], line, command,
    options: { detached: true, windowsHide: false, stdio: 'ignore', shell: false, windowsVerbatimArguments: true },
  };
}

/** Spawns the launcher (cmd.exe, which exits right away). Resolves { pid } once spawned; rejects on a spawn error. */
export function launchTerminal(spec, { spawn = nodeSpawn, env = process.env } = {}) {
  return new Promise((resolve, reject) => {
    let b, child;
    try { b = buildLaunch(spec); child = spawn(b.file, b.args, { ...b.options, env: launchEnv(env) }); } catch (e) { reject(e); return; }
    child.once?.('error', (e) => reject(e));
    child.once?.('spawn', () => { try { child.unref?.(); } catch {} resolve({ pid: child.pid || 0, command: b.command }); });
  });
}

function readHead(file, bytes = HEAD_BYTES) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(Math.min(bytes, fs.fstatSync(fd).size));
    fs.readSync(fd, buf, 0, buf.length, 0);
    const lines = buf.toString('utf8').split('\n');
    if (buf.length === bytes) lines.pop(); // partial last line
    return lines.filter(Boolean);
  } catch { return []; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

function readTail(file, bytes = HEAD_BYTES) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const start = Math.max(0, size - bytes);
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    const lines = buf.toString('utf8').split('\n');
    if (start > 0) lines.shift();
    return lines.filter(Boolean);
  } catch { return []; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

const parse = (lines) => { const out = []; for (const l of lines) { try { out.push(JSON.parse(l)); } catch {} } return out; };
const promptText = (e) => {
  const c = e.message?.content;
  return typeof c === 'string' ? c : Array.isArray(c) ? c.filter((b) => b?.type === 'text').map((b) => b.text || '').join(' ') : '';
};

/** What the picker needs from one transcript head: cwd, entrypoint and the first real prompt. */
function headInfo(file) {
  let cwd = '', entrypoint = '', first = '', aiTitle = '';
  for (const e of parse(readHead(file))) {
    if (!cwd && typeof e.cwd === 'string') cwd = e.cwd;
    if (!entrypoint && typeof e.entrypoint === 'string') entrypoint = e.entrypoint;
    if (e.type === 'ai-title' && e.aiTitle) aiTitle = String(e.aiTitle);
    if (!first && e.type === 'user' && !e.isMeta && !e.isSidechain) {
      const t = promptText(e).trim();
      if (t && !t.startsWith('<')) first = t;
    }
    if (cwd && entrypoint && first) break;
  }
  return { cwd, entrypoint, first, aiTitle };
}

/**
 * Claude sessions recorded for exactly this folder, newest first, at most `limit`.
 * Only files in the folder's own ~/.claude/projects/<dir> whose name is a UUID and whose recorded cwd IS this
 * folder (two folders can share an encoded dir name). `-p` runs (entrypoint sdk-*), Ada's own sessions
 * (`exclude(id, info)` true) and "Job from Ada" prompts are left out.
 * Returns [{ id, title, lastAt, entrypoint, context? }]; title is the first prompt clipped to 60 characters.
 * `only` restricts the scan to one id (the approval re-checks read a single transcript head).
 */
export function folderSessions(folder, { root = PROJECTS_ROOT, exclude = () => false, limit = PICKER_MAX, withContext = false, only = null } = {}) {
  const dir = path.join(root, projectDirName(folder));
  const want = normPath(folder);
  const files = [];
  for (const d of safeReaddir(dir)) {
    if (!d.isFile() || !d.name.endsWith('.jsonl')) continue;
    const id = d.name.slice(0, -6);
    if (!SESSION_ID.test(id) || (only && id.toLowerCase() !== String(only).toLowerCase())) continue;
    try { files.push({ id: id.toLowerCase(), file: path.join(dir, d.name), lastAt: fs.statSync(path.join(dir, d.name)).mtimeMs }); } catch {}
  }
  files.sort((a, b) => b.lastAt - a.lastAt || (a.id < b.id ? -1 : 1));
  const out = [];
  for (const f of files) {
    if (out.length >= limit) break;
    const h = headInfo(f.file);
    if (!h.cwd || normPath(h.cwd) !== want) continue;
    if (h.entrypoint.startsWith('sdk')) continue;
    if (ADA_PROMPT.test(h.first) || exclude(f.id, h)) continue;
    const s = { id: f.id, title: clip(h.first || h.aiTitle || 'Untitled session', TITLE_MAX), lastAt: f.lastAt, entrypoint: h.entrypoint || 'cli' };
    if (withContext) { try { const c = claudeContext(parse(readTail(f.file))); if (c) s.context = c; } catch {} }
    out.push(s);
  }
  return out;
}

let trustCache = { t: 0, file: '', data: null };
/**
 * Has Claude been told to trust this folder? true | false | 'unknown'. Read-only: the trust entry lives in
 * ~/.claude.json projects["C:/Work/x"].hasTrustDialogAccepted (spike §3; this file is never written here).
 * An ancestor with trust accepted counts, and so does an interactive (cli) session already recorded for the
 * folder, since an interactive launch cannot get past the trust prompt without it. Unreadable file: 'unknown'.
 */
export function folderKnown(folder, { file = TRUST_FILE, root = PROJECTS_ROOT, now = Date.now() } = {}) {
  try {
    if (folderSessions(folder, { root, limit: 1 }).some((s) => s.entrypoint === 'cli')) return true;
  } catch {}
  let projects = null;
  if (trustCache.file === file && now - trustCache.t < 30e3) projects = trustCache.data;
  else {
    try {
      const st = fs.statSync(file);
      if (st.size > 32 * 1024 * 1024) throw new Error('too large');
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));
      projects = {};
      for (const [k, v] of Object.entries(j?.projects || {})) projects[normPath(k)] = v?.hasTrustDialogAccepted === true;
    } catch { projects = null; }
    trustCache = { t: now, file, data: projects };
  }
  if (!projects) return 'unknown';
  for (let p = normPath(folder), prev = ''; p && p !== prev; prev = p, p = path.dirname(p)) if (projects[p]) return true;
  return false;
}
