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
const codexCaches = new Map(); // CODEX_HOME -> { file, mtime, limits }

const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
// A window whose reset time has passed is back at zero, even if our snapshot is older.
const win = (pct, resetsAt, now = Date.now()) =>
  resetsAt && resetsAt < now ? { pct: 0, resetsAt: null, reset: true } : { pct: pct < 100 ? Math.min(99, Math.round(pct)) : Math.round(pct ?? 0), resetsAt };

/** Numbers kept from an earlier check: a window that has reset since then is back at zero. */
export function settleWindows(data, now = Date.now()) {
  const out = { ...data };
  for (const k of ['session', 'weekly']) if (out[k]?.resetsAt && out[k].resetsAt < now) out[k] = win(0, out[k].resetsAt, now);
  return out;
}

/** Anthropic's usage reply -> session/weekly. Some plans (Max 20x) have no 5-hour window at all: five_hour is null there. */
export function claudeUsage(u, now = Date.now()) {
  const t = (s) => (s ? Date.parse(s) : null);
  return {
    session: u.five_hour ? win(u.five_hour.utilization, t(u.five_hour.resets_at), now) : null,
    weekly: u.seven_day ? win(u.seven_day.utilization, t(u.seven_day.resets_at), now) : null,
    noSession: !u.five_hour && !!u.seven_day,
    extra: u.extra_usage?.is_enabled ? 'extra usage on' : null,
  };
}

// ---- Renewing an expired login ----
// A login's token lasts about 8 hours and only Claude Code renews it, so an account nobody opened today has an expired one.
// That is not a sign-out: `claude -p /usage` makes Claude Code renew it (no model call, no usage spent).
// We still never read or touch the refresh token ourselves.
const RENEW_RETRY = 30 * 60e3;
export const loginExpired = (cred, now = Date.now()) => !!cred?.accessToken && !!cred.expiresAt && cred.expiresAt <= now;

/** What the page shows while a login has no working token. outcome: 'running' | 'ok' | 'failed' | 'refused' */
export function claudeStale(outcome, last) {
  if (outcome === 'refused') return { signedOut: true, error: 'login expired, sign in again', asOf: Date.now() };
  const { error, signedOut, note, ...kept } = last || {};
  return { asOf: 0, ...kept, live: false, note: outcome === 'running' ? 'renewing this login…' : 'could not renew this login, trying again within 30 minutes' };
}

/** The environment for that login's own Claude Code: nothing inherited from a session the collector was started in. */
export function renewEnv(dir, isDefault, base = process.env) {
  const env = Object.fromEntries(Object.entries(base).filter(([k]) => !/^(CLAUDECODE|CLAUDE_CODE_.*|CLAUDE_CONFIG_DIR|ANTHROPIC_.*)$/i.test(k)));
  return isDefault ? env : { ...env, CLAUDE_CONFIG_DIR: dir };
}

const readCred = (dir) => readJson(path.join(dir, '.credentials.json'))?.claudeAiOauth || {};
function renewLogin(dir) {
  return new Promise((resolve) => {
    const child = execFile('claude', ['-p', '/usage', '--no-session-persistence', '--strict-mcp-config', '--setting-sources', ''],
      { env: renewEnv(dir, dir === path.join(HOME, '.claude')), cwd: os.tmpdir(), timeout: 90e3, windowsHide: true },
      (err, stdout, stderr) => {
        if (!loginExpired(readCred(dir))) return resolve('ok');
        resolve(/\/login|not logged in|sign in|authenticat/i.test(`${stdout}${stderr}`) ? 'refused' : 'failed');
      });
    child.stdin?.end();
  });
}

/** One renewal at a time, in the background; a login is tried again only after RENEW_RETRY. */
export class Renewals {
  constructor({ run = renewLogin, now = Date.now, onDone = () => {} } = {}) {
    Object.assign(this, { run, now, onDone, state: new Map(), chain: Promise.resolve() });
  }
  request(dir) {
    const s = this.state.get(dir);
    if (s && (s.outcome === 'running' || this.now() - s.at < RENEW_RETRY)) return s.outcome;
    this.state.set(dir, { outcome: 'running', at: this.now() });
    this.chain = this.chain.then(() => this.run(dir)).catch(() => 'failed').then((outcome) => {
      this.state.set(dir, { outcome, at: this.now() });
      this.onDone(dir, outcome);
    });
    return 'running';
  }
  idle() { return this.chain; }
}
const renewals = new Renewals({ onDone: (dir) => { const c = claudeCaches.get(dir); if (c) c.at = 0; } }); // ask for fresh numbers on the next tick

/** How long to wait before asking Anthropic again: much longer when it just said it is getting too many requests. */
export const usageDelay = (status) => (status === 429 ? 15 * 60e3 : 3 * 60e3);

/** What a failed usage check leaves: the last numbers stay (no longer "live"). A 401 goes to the renewal instead. */
export function claudeFailure(status, last, message = '') {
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
    return { claude: Array.isArray(cfg.claudeAccounts) ? cfg.claudeAccounts : [], google: Array.isArray(cfg.googleAccounts) ? cfg.googleAccounts : [], hidden: Array.isArray(cfg.hiddenClaude) ? cfg.hiddenClaude : [] };
  } catch { return { claude: [], google: [], hidden: [] }; }
}

/** "max 5x", "pro" … The profile is renewed while the login is in use; what the login itself says can be from before an upgrade. */
export function claudePlan(prof = {}, cred = {}) {
  const type = String(prof.organizationType || '').replace(/^claude_/, '') || cred.subscriptionType || '';
  const size = /max_(\d+x)/.exec(prof.organizationRateLimitTier || cred.rateLimitTier || '')?.[1];
  return type === 'max' && size ? `max ${size}` : type;
}

// configDir = a CLAUDE_CONFIG_DIR login (its profile sits inside it); none = the default ~/.claude login
async function claudeAccount({ configDir, label, service = 'claude' } = {}) {
  const dir = configDir || path.join(HOME, '.claude');
  const prof = readJson(configDir ? path.join(configDir, '.claude.json') : path.join(HOME, '.claude.json'))?.oauthAccount || {};
  const cred = readCred(dir);
  const cached = claudeCaches.get(dir);
  let claudeCache = cached?.data || null;
  const acct = {
    service,
    name: label || 'Claude',
    email: prof.emailAddress || '',
    plan: claudePlan(prof, cred),
    surfaces: ['Claude Code · terminal', 'claude.ai · browser & app'],
    shared: 'Terminal, browser and app draw from the same limits.',
  };
  if (!cred.accessToken) return { ...acct, signedOut: true, error: 'not signed in' };
  if (loginExpired(cred)) return { ...acct, ...settleWindows(claudeStale(renewals.request(dir), claudeCache)) };
  if (cached && Date.now() - cached.at < cached.wait && claudeCache) return { ...acct, ...settleWindows(claudeCache) };
  let status = 200;
  const remember = () => claudeCaches.set(dir, { at: Date.now(), wait: usageDelay(status), data: claudeCache });
  try {
    const r = await fetch('https://api.anthropic.com/api/oauth/usage', {
      headers: { Authorization: `Bearer ${cred.accessToken}`, 'anthropic-beta': 'oauth-2025-04-20' },
      signal: AbortSignal.timeout(10e3),
    });
    status = r.status;
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    claudeCache = { ...claudeUsage(await r.json()), asOf: Date.now(), live: true };
  } catch (e) {
    claudeCache = status === 401 ? claudeStale(renewals.request(dir), claudeCache) : claudeFailure(status, claudeCache, e.message);
  }
  remember();
  return { ...acct, ...settleWindows(claudeCache) };
}

function newestCodexLimits(home) {
  const now = Date.now(), cached = codexCaches.get(home);
  const files = [];
  for (let d = 0; d < 8; d++) {
    const day = new Date(now - d * 86400e3);
    const dir = path.join(home, 'sessions', String(day.getFullYear()),
      String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0'));
    for (const f of safeReaddir(dir)) {
      if (f.isFile() && /^rollout-.*\.jsonl(\.zst)?$/.test(f.name)) {
        const p = path.join(dir, f.name);
        files.push({ p, m: safeStat(p)?.mtimeMs || 0 });
      }
    }
  }
  files.sort((a, b) => b.m - a.m);
  if (files[0] && files[0].p === cached?.file && files[0].m === cached.mtime) return cached.limits;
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
      codexCaches.set(home, { file: files[0].p, mtime: files[0].m, limits });
      return limits;
    } catch {}
  }
  codexCaches.set(home, { file: files[0]?.p || '', mtime: files[0]?.m || 0, limits: null });
  return null;
}

/** Codex's two windows -> 5 hours and week, by their length: a plan without a 5-hour limit reports the week first. */
export function codexWindows(rl, asOf, now = Date.now()) {
  const at = (w) => (w.resets_at ? w.resets_at * 1000 : w.resets_in_seconds ? asOf + w.resets_in_seconds * 1000 : null);
  const out = { session: null, weekly: null };
  for (const [w, usual] of [[rl.primary, 'session'], [rl.secondary, 'weekly']]) {
    if (w) out[w.window_minutes ? (w.window_minutes > 1440 ? 'weekly' : 'session') : usual] = win(w.used_percent, at(w), now);
  }
  return { ...out, noSession: !out.session && !!out.weekly };
}

/** The Codex folders somebody is signed in to: his own ~/.codex and the swarm's ~/.codex-swarm, ~/.codex-swarm2 … With none, his own. */
export function codexHomes(home = HOME) {
  const own = path.join(home, '.codex'), swarm = safeReaddir(home).filter((e) => /^\.codex-swarm\d*$/.test(e.name)).map((e) => path.join(home, e.name)).sort();
  const signedIn = [own, ...swarm].filter((d) => fs.existsSync(path.join(d, 'auth.json')));
  return signedIn.length ? signedIn : [own];
}

/** The same ChatGPT account can be signed in to two folders. Its week then ends at the same second, and a folder nobody worked in has no numbers. */
export function oneEach(accounts) {
  const known = accounts.filter((a) => a.weekly || a.session).sort((a, b) => (b.asOf || 0) - (a.asOf || 0)), ends = (a) => a.weekly?.resetsAt;
  const out = known.filter((a, i) => !ends(a) || known.findIndex((b) => ends(b) === ends(a)) === i);
  return (out.length ? out.sort((a, b) => accounts.indexOf(a) - accounts.indexOf(b)) : accounts.slice(0, 1)).map((a, i) => ({ ...a, name: i ? `ChatGPT · ${i + 1}` : 'ChatGPT' }));
}

function codexAccount(home) {
  const own = home === path.join(HOME, '.codex'), signedIn = fs.existsSync(path.join(home, 'auth.json'));
  let email = '', plan = '';
  if (own) try {
    const auth = readJson(path.join(home, 'auth.json'));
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
  if (!signedIn) return { ...acct, error: 'Codex not signed in' };
  const l = newestCodexLimits(home);
  if (!l) return { ...acct, error: 'no usage reported yet — appears after the next Codex run' };
  const rl = l.rl;
  return {
    ...acct,
    plan: rl.plan_type || plan,
    ...codexWindows(rl, l.at),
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
/** More Google accounts for agy, each signed in inside a home folder of its own (~/.agy-acct2 …), found by looking like the Claude logins. */
export function googleHomes(home = HOME) {
  return safeReaddir(home).filter((e) => /^\.agy-acct\d+$/.test(e.name) && fs.existsSync(path.join(home, e.name, '.gemini'))).map((e) => path.join(home, e.name)).sort()
    .map((dir) => ({ label: `Google · ${/\d+$/.exec(dir)[0]}`, env: { AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1', USERPROFILE: dir, HOME: dir } }));
}
function googleAccount({ label, email, env } = {}) {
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
  // agy can take up to 45 s, so it runs in the background and never holds up the other accounts.
  // agy processes started together share one background service (and so one login): one at a time.
  if (!agyBusy.has(key) && !(c && Date.now() - c.at < AGY_EVERY)) {
    agyBusy.add(key);
    agyChain = agyChain.then(() => checkAgy(key, env)).catch(() => {}).finally(() => agyBusy.delete(key));
  }
  return { ...acct, ...(c ? settleWindows(c.data) : { asOf: 0, live: false, error: 'checking…' }) };
}
const agyBusy = new Set();
let agyChain = Promise.resolve();
async function checkAgy(key, env) {
  const c = agyCaches.get(key);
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
    data = { ...(c?.data || {}), error: /sign in/i.test(out) ? 'not signed in to Antigravity' : `usage check failed${err ? ` (${String(err.message).split('\n')[0]})` : ''}`, asOf: c?.data?.asOf || 0, live: false };
  }
  agyCaches.set(key, { at: Date.now(), data });
}

// The Higgsfield sign-in email is personal, so it lives in the local config
// (~/.ada-viewer/config.json, "higgsfieldEmail"), not in this public repo.
function higgsfieldEmail() {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.ada-viewer', 'config.json'), 'utf8'));
    return typeof cfg.higgsfieldEmail === 'string' ? cfg.higgsfieldEmail : null;
  } catch { return null; }
}

let higgsLast = null;
async function higgsfieldAccount() {
  const acct = {
    service: 'higgsfield',
    name: 'Higgsfield',
    email: higgsfieldEmail(),
    surfaces: ['higgsfield.ai · browser'],
    shared: 'Credits are separate from ChatGPT and Claude.',
  };
  try {
    // The browser check takes up to 30 s: it runs in the background, the last result stays on show meanwhile.
    readHiggsfield().then((r) => { higgsLast = r; }).catch(() => {});
    await new Promise((ok) => setTimeout(ok, 50)); // a cached answer is there at once
    const result = higgsLast || { error: 'checking…' };
    if (result.error) return { ...acct, error: result.error, asOf: result.asOf || 0 };
    return { ...acct, plan: result.plan, credits: result.credits, planCredits: result.planCredits, renewsAt: result.renewsAt, asOf: result.asOf, live: true };
  } catch (e) {
    return { ...acct, error: `Higgsfield check failed (${e.message})` };
  }
}

// Detected logins first, then any extra folder from the config that detection did not find.
// hidden: numbers of logins he doesn't use any more ("hiddenClaude": [5] in the local config); their folders stay.
export function extraLogins(configured, hidden = [], home = HOME) {
  const found = claudeHomes(home).filter((h) => h.n > 1 && !hidden.includes(h.n)).map((h) => ({ label: `Claude · ${h.n}`, configDir: h.dir }));
  const have = new Set(found.map((a) => path.resolve(a.configDir).toLowerCase()));
  return [...found, ...configured.filter((a) => a?.configDir && !have.has(path.resolve(a.configDir).toLowerCase()))];
}

export async function collectAccounts() {
  const local = localAccounts();
  const [claude, higgsfield, ...more] = await Promise.all([
    claudeAccount(), higgsfieldAccount(),
    ...extraLogins(local.claude, local.hidden).map((a, i) => claudeAccount({ configDir: a.configDir, label: a.label || `Claude · ${i + 2}`, service: `claude:${a.label || i + 2}` })),
  ]);
  const codex = oneEach(codexHomes().map((home) => { try { return codexAccount(home); } catch (e) { return { service: 'chatgpt', name: 'ChatGPT', error: e.message }; } }));
  const google = [...local.google, ...googleHomes().filter((h) => !local.google.some((g) => g.env?.USERPROFILE && path.resolve(g.env.USERPROFILE) === h.env.USERPROFILE))];
  return [claude, ...more, ...google.map(googleAccount), ...codex, higgsfield];
}
