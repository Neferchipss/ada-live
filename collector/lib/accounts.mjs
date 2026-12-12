// Signed-in accounts, plan limits (5-hour session + weekly), and separate credit balances.
// Claude: Anthropic's usage endpoint, called with Claude Code's own login (same numbers as /usage).
// Codex:  the rate-limit snapshot Codex writes into its session logs (fresh as of its last run).
// Tokens are only read here and sent to Anthropic; they never enter the snapshot.
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { safeReaddir, safeStat } from './util.mjs';
import { readHiggsfield } from './higgsfield.mjs';
import { claudeHomes } from './homes.mjs';

const HOME = os.homedir();
const claudeCaches = new Map(); // config dir -> { at, wait, data }
const agyCaches = new Map(); // label -> { at, data }
const AGY_EVERY = 5 * 60e3;
let codexCache = { file: '', mtime: 0, limits: null };

const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
// A window whose reset time has passed is back at zero, even if our snapshot is older.
const win = (pct, resetsAt, now = Date.now()) =>
  resetsAt && resetsAt < now ? { pct: 0, resetsAt: null, reset: true } : { pct: Math.round(pct ?? 0), resetsAt };

/** How long to wait before asking Anthropic again: much longer when it just said it is getting too many requests. */
export const usageDelay = (status) => (status === 429 ? 15 * 60e3 : 3 * 60e3);

/** What a failed usage check leaves: the last numbers stay (no longer "live"); only a refused login counts as signed out. */
export function claudeFailure(status, last, message = '') {
  if (status === 401) return { signedOut: true, error: 'login expired — opens again next time Claude Code runs', asOf: Date.now() };
  const { error, signedOut, note, ...kept } = last || {};
  return { asOf: 0, ...kept, live: false, note: status === 429 ? 'usage check is busy, trying again in a few minutes' : `usage check failed (${message || `HTTP ${status}`})` };
}

// Claude logins are found by themselves (~/.claude-acctN). Other folders and Google accounts are local settings
// (~/.ada-viewer/config.json), never in this public repo:
//   "claudeAccounts": [{ "label": "Claude · 2", "configDir": "C:\\Users\\me\\.claude-acct2" }]
//   "googleAccounts": [{ "label": "Google AI Pro", "email": "...", "env": { "AGY_CLI_FORCE_FILE_TOKEN_STORAGE": "1", "ANTIGRAVITY_APP_DATA_DIR": "..." } }]
function localAccounts() {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(HOME, '.ada-viewer', 'config.json'), 'utf8'));
    return { claude: Array.isArray(cfg.claudeAccounts) ? cfg.claudeAccounts : [], google: Array.isArray(cfg.googleAccounts) ? cfg.googleAccounts : [] };
  } catch { return { claude: [], google: [] }; }
}

// configDir = a CLAUDE_CONFIG_DIR login (its profile sits inside it); none = the default ~/.claude login
async function claudeAccount({ configDir, label, service = 'claude' } = {}) {
  const dir = configDir || path.join(HOME, '.claude');
  const prof = readJson(configDir ? path.join(configDir, '.claude.json') : path.join(HOME, '.claude.json'))?.oauthAccount || {};
  const cred = readJson(path.join(dir, '.credentials.json'))?.claudeAiOauth || {};
  const cached = claudeCaches.get(dir);
  let claudeCache = cached?.data || null;
  const acct = {
    service,
    name: label || 'Claude',
    email: prof.emailAddress || '',
    plan: cred.subscriptionType || (prof.organizationType || '').replace(/^claude_/, ''),
    surfaces: ['Claude Code · terminal', 'claude.ai · browser & app'],
    shared: 'Terminal, browser and app draw from the same limits.',
  };
  if (cached && Date.now() - cached.at < cached.wait && claudeCache) return { ...acct, ...claudeCache };
  let status = 200;
  const remember = () => claudeCaches.set(dir, { at: Date.now(), wait: usageDelay(status), data: claudeCache });
  if (!cred.accessToken) return { ...acct, signedOut: true, error: 'not signed in' };
  try {
    const r = await fetch('https://api.anthropic.com/api/oauth/usage', {
      headers: { Authorization: `Bearer ${cred.accessToken}`, 'anthropic-beta': 'oauth-2025-04-20' },
      signal: AbortSignal.timeout(10e3),
    });
    // Claude Code refreshes its own login when it next runs; we never touch the refresh token.
    status = r.status;
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const u = await r.json();
    const t = (s) => (s ? Date.parse(s) : null);
    claudeCache = {
      session: u.five_hour ? win(u.five_hour.utilization, t(u.five_hour.resets_at)) : null,
      weekly: u.seven_day ? win(u.seven_day.utilization, t(u.seven_day.resets_at)) : null,
      extra: u.extra_usage?.is_enabled ? 'extra usage on' : null,
      asOf: Date.now(),
      live: true,
    };
  } catch (e) {
    claudeCache = claudeFailure(status, claudeCache, e.message);
  }
  remember();
  return { ...acct, ...claudeCache };
}

function newestCodexLimits() {
  const now = Date.now();
  const files = [];
  for (let d = 0; d < 8; d++) {
    const day = new Date(now - d * 86400e3);
    const dir = path.join(HOME, '.codex', 'sessions', String(day.getFullYear()),
      String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0'));
    for (const f of safeReaddir(dir)) {
      if (f.isFile() && /^rollout-.*\.jsonl(\.zst)?$/.test(f.name)) {
        const p = path.join(dir, f.name);
        files.push({ p, m: safeStat(p)?.mtimeMs || 0 });
      }
    }
  }
  files.sort((a, b) => b.m - a.m);
  if (files[0] && files[0].p === codexCache.file && files[0].m === codexCache.mtime) return codexCache.limits;
  // Walk newest first; some runs (e.g. failed ones) never report limits.
  for (const { p, m } of files.slice(0, 12)) {
    let text = '';
    try {
      const buf = fs.readFileSync(p);
      text = (p.endsWith('.zst') ? zlib.zstdDecompressSync(buf) : buf).toString('utf8');
    } catch { continue; }
    const line = text.split('\n').reverse().find((l) => l.includes('"rate_limits"'));
    if (!line) continue;
    try {
      const o = JSON.parse(line);
      const rl = o.payload?.rate_limits || o.payload?.info?.rate_limits;
      if (!rl) continue;
      const limits = { rl, at: Date.parse(o.timestamp) || m };
      codexCache = { file: files[0].p, mtime: files[0].m, limits };
      return limits;
    } catch {}
  }
  codexCache = { file: files[0]?.p || '', mtime: files[0]?.m || 0, limits: null };
  return null;
}

function codexAccount() {
  const auth = readJson(path.join(HOME, '.codex', 'auth.json'));
  let email = '', plan = '';
  try {
    const p = JSON.parse(Buffer.from(auth.tokens.id_token.split('.')[1], 'base64url'));
    email = p.email || '';
    plan = p['https://api.openai.com/auth']?.chatgpt_plan_type || '';
  } catch {}
  const acct = {
    service: 'chatgpt',
    name: 'ChatGPT',
    email,
    plan,
    surfaces: ['Codex CLI · terminal', 'chatgpt.com · browser & app'],
    shared: 'Limits shown are Codex’s (CLI, IDE and Codex on the web). Normal ChatGPT chat has separate limits that OpenAI doesn’t expose.',
  };
  if (!auth) return { ...acct, error: 'Codex not signed in' };
  const l = newestCodexLimits();
  if (!l) return { ...acct, error: 'no usage reported yet — appears after the next Codex run' };
  const rl = l.rl;
  const at = (w) => (w?.resets_at ? w.resets_at * 1000 : w?.resets_in_seconds ? l.at + w.resets_in_seconds * 1000 : null);
  return {
    ...acct,
    plan: rl.plan_type || plan,
    session: rl.primary ? win(rl.primary.used_percent, at(rl.primary)) : null,
    weekly: rl.secondary ? win(rl.secondary.used_percent, at(rl.secondary)) : null,
    extra: rl.credits?.has_credits ? `credits ${rl.credits.balance}` : null,
    asOf: l.at,
    live: false,
  };
}

// Google AI Pro through Antigravity's CLI: `agy usage` prints remaining % per pool and window, e.g.
// "Gemini Models\tFive Hour Limit Remaining\t53%\t2026-12-08T02:27:13Z". A second account runs with its
// own env (file token storage + its own app-data dir). Only the printed numbers are read.
const AGY_BIN = process.platform === 'win32' ? path.join(process.env.LOCALAPPDATA || '', 'agy', 'bin', 'agy.exe') : 'agy';
function agyUsage(env) {
  return new Promise((resolve) => {
    execFile(fs.existsSync(AGY_BIN) ? AGY_BIN : 'agy', ['usage'], { env: { ...process.env, ...(env || {}) }, timeout: 45e3, windowsHide: true },
      (err, stdout) => resolve({ err, out: String(stdout || '') }));
  });
}
export function parseAgyUsage(out, now = Date.now()) {
  const pools = {};
  for (const line of out.split(/\r?\n/)) {
    const [pool, what, pct, reset] = line.split('\t');
    const m = /^(\d+)%$/.exec((pct || '').trim());
    if (!pool || !m || !/limit remaining/i.test(what || '')) continue;
    const key = /five hour/i.test(what) ? 'session' : /weekly/i.test(what) ? 'weekly' : null;
    if (!key) continue;
    const at = Date.parse(reset);
    const resetsAt = at > 86400e3 ? at : null; // an unused window reports 1970-01-01
    (pools[pool.trim()] ||= {})[key] = win(100 - Number(m[1]), resetsAt, now);
  }
  return pools;
}
async function googleAccount({ label, email, env } = {}) {
  const key = label || 'google';
  const acct = {
    service: `google:${key}`,
    name: label || 'Google AI Pro',
    email: email || '',
    plan: 'AI Pro',
    surfaces: ['Antigravity · agy CLI & IDE'],
    shared: 'Gemini and the Claude/GPT models in Antigravity have separate limits.',
  };
  const c = agyCaches.get(key);
  if (c && Date.now() - c.at < AGY_EVERY) return { ...acct, ...c.data };
  const { err, out } = await agyUsage(env);
  let data;
  const pools = parseAgyUsage(out);
  const gem = pools['Gemini Models'];
  const other = pools['Claude and GPT models'];
  if (gem) {
    const pct = (w) => (w ? `${w.pct}%` : '—');
    data = { session: gem.session || null, weekly: gem.weekly || null,
      extra: other ? `Claude & GPT in Antigravity: session ${pct(other.session)} · weekly ${pct(other.weekly)}` : null,
      asOf: Date.now(), live: true };
  } else {
    data = { ...(c?.data || {}), error: /sign in/i.test(out) ? 'not signed in to Antigravity' : `usage check failed${err ? ` (${String(err.message).split('\n')[0]})` : ''}`, asOf: c?.data?.asOf || 0 };
  }
  agyCaches.set(key, { at: Date.now(), data });
  return { ...acct, ...data };
}

// The Higgsfield sign-in email is personal, so it lives in the local config
// (~/.ada-viewer/config.json, "higgsfieldEmail"), not in this public repo.
function higgsfieldEmail() {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.ada-viewer', 'config.json'), 'utf8'));
    return typeof cfg.higgsfieldEmail === 'string' ? cfg.higgsfieldEmail : null;
  } catch { return null; }
}

async function higgsfieldAccount() {
  const acct = {
    service: 'higgsfield',
    name: 'Higgsfield',
    email: higgsfieldEmail(),
    surfaces: ['higgsfield.ai · browser'],
    shared: 'Credits are separate from ChatGPT and Claude.',
  };
  try {
    const result = await readHiggsfield();
    if (result.error) return { ...acct, error: result.error, asOf: result.asOf || 0 };
    return { ...acct, plan: result.plan, credits: result.credits, planCredits: result.planCredits, renewsAt: result.renewsAt, asOf: result.asOf, live: true };
  } catch (e) {
    return { ...acct, error: `Higgsfield check failed (${e.message})` };
  }
}

// Detected logins first, then any extra folder from the config that detection did not find.
function extraLogins(configured) {
  const found = claudeHomes(HOME).filter((h) => h.n > 1).map((h) => ({ label: `Claude · ${h.n}`, configDir: h.dir }));
  const have = new Set(found.map((a) => path.resolve(a.configDir).toLowerCase()));
  return [...found, ...configured.filter((a) => a?.configDir && !have.has(path.resolve(a.configDir).toLowerCase()))];
}

export async function collectAccounts() {
  const local = localAccounts();
  const [claude, higgsfield, ...more] = await Promise.all([
    claudeAccount(), higgsfieldAccount(),
    ...extraLogins(local.claude).map((a, i) => claudeAccount({ configDir: a.configDir, label: a.label || `Claude · ${i + 2}`, service: `claude:${a.label || i + 2}` })),
    // agy processes started together share one background service (and so one login): query accounts one at a time
    local.google.reduce((p, a) => p.then(async (acc) => [...acc, await googleAccount(a)]), Promise.resolve([])),
  ]);
  let codex;
  try { codex = codexAccount(); } catch (e) { codex = { service: 'chatgpt', name: 'ChatGPT', error: e.message }; }
  const google = more.pop() || [];
  const extraClaude = more.filter((a) => a.service.startsWith('claude:'));
  return [claude, ...extraClaude, ...google, codex, higgsfield];
}
