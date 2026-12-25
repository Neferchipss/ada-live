// Ada chat: one long-running conversation between Nefer and Ada, from the page.
// Ada is his assistant first; when work is needed she routes jobs to project folders.
// Commands arrive sealed with the page password (see collect.mjs). Ada herself can only read;
// workers default to safe mode (runner.mjs). Every ops/full job needs its own expiring
// phone approval and PIN; their conversations never share safe-mode sessions.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { STATE_DIR } from './config.mjs';
import { runAgent, runOperation, killProcessTree } from './runner.mjs';
import { FullModePolicy, normalizeMode, approvalWindowText } from './fullmode.mjs';
import { appendTaskEvent } from './tasks.mjs';
import { limits as sharedLimits } from './limits.mjs';
import { clip } from './util.mjs';
import { MediaStore, checkAttachPath, cacheKey, validKey, formatSize, transcribe, MAX_ATTACH_PER_REPLY, CHUNK } from './media.mjs';
import { UploadManager, UPLOAD } from './uploads.mjs';
import { activeMap, findConflict, liveLine, locate, isAdaSession, sessionState, taskActive, openNear } from './journal.mjs';
import { launchTerminal, folderSessions, folderKnown, PICKER_MAX, SESSION_ID } from './launch.mjs';
import { sessionTranscript } from './transcript.mjs';
import { claudeSessionContext } from './claude.mjs';
import { codexSessionContext } from './codex.mjs';
import { StreamTracker, Throttle, appendTiming } from './stream.mjs';
import { learnWindow, learnedWindows, loadWindows, makeContext } from './context.mjs';

const THREAD = 'ada';
const MAX_WORKERS = 2;
const MAX_JOBS_PER_TURN = 5;
const MAX_TEXT = 8000;
const MAX_BATCH = 20;       // jobs in one approve-batch / deny-batch
const CLOCK_SKEW = 10 * 60e3;
const RECAP_MESSAGES = 30;
const newId = () => crypto.randomBytes(5).toString('hex');
const MAX_NEED = 800;       // chunks one media request may ask for
const HOLD_NOTICE_MS = 10 * 60e3;   // a held job is announced in chat after this long
const DIGEST_FIRST_MS = 24 * 3600e3; // first activity digest looks back this far
const MAX_SENDS = 3;        // media transfers running at once
const SV_MIN_GAP = 1000;     // session-view: one request per second per session
const SV_SEEN_MAX = 1000;   // session-view request ids remembered for replay protection (kept apart from the 500-entry window)
const SV_CHUNK = 90000;     // characters of response JSON per sealed chunk (the relay carries 192 KB per message)
const SV_LIST = 30;         // sessions in the switcher
const SV_RECENT_MS = 24 * 3600e3;
const THUMB_KEEP = 16;      // newest attachments that keep their inline thumbnail in the snapshot
const LS_MIN_GAP = 1000;     // list-sessions: one request per second per folder
const LS_PER_MIN = 30;      // ...and at most this many a minute in total
const MAX_LAUNCH_WAITING = 3; // launch jobs awaiting approval at once

/** Prompt lines describing what Nefer uploaded, for Ada's head turn. Only his own uploads (they carry 'up'). */
export function attachmentLines(atts = []) {
  const lines = [];
  for (const a of atts) {
    if (!a?.up || !a.src) continue;
    lines.push(`[Nefer attached: ${a.src} (${a.kind}, ${formatSize(a.size)})]`);
    if (a.kind !== 'video') continue;
    lines.push(a.frames?.length
      ? `[Video frames from ${a.name}, evenly spaced across the clip. You cannot play video, only look at these stills: ${a.frames.join(' ; ')}]`
      : `[${a.name}: no frames could be extracted (ffmpeg missing or failed). You cannot watch it.]`);
    lines.push(a.transcript ? `[Transcript of ${a.name}: ${a.transcript}]` : '[No transcript: no local speech-to-text tool is installed, so frames only.]');
  }
  return lines;
}

// Ada's ghost: public soul + private memory (local clones).
const GHOST = path.join(os.homedir(), 'Desktop', 'Ada', 'Ada', 'ada-ghost');
const GHOST_PRIVATE = path.join(os.homedir(), 'Desktop', 'Ada', 'Ada', 'ada-ghost-private');
const read = (p, max = Infinity) => { try { const s = fs.readFileSync(p, 'utf8'); return s.length > max ? s.slice(0, max) + '\n…(truncated — read the file for the rest)' : s; } catch { return ''; } };

// Ada's head is always Claude (workers still choose Claude or Codex per job). Anthropic models only.
export const HEAD_MODELS = ['', 'opus', 'sonnet', 'haiku'];
export function headBrain(b) {
  const model = String(b?.model || '').slice(0, 60);
  return { agent: 'claude', model: HEAD_MODELS.includes(model) || /^claude-[a-z0-9._-]+$/i.test(model) ? model : '' };
}
const STREAM_GAP = 333; // the page gets about three streamed updates a second

export class ChatHub {
  constructor({ workRoot, projects, onChange, onRestart, stateDir = STATE_DIR, services = {}, mediaOut, relayMedia }) {
    this.workRoot = path.resolve(workRoot);
    this.projects = projects; // () => project list (Ada's map of the Work folder)
    this.onChange = onChange || (() => {});
    this.onRestart = onRestart;
    this.stateDir = stateDir;
    this.file = path.join(stateDir, 'chat.json');
    // Explicit dependencies keep offline lifecycle tests away from real profiles/CLIs.
    this.now = services.now || Date.now;
    this.runAgent = services.runAgent || runAgent;
    this.runOperation = services.runOperation || runOperation;
    this.killProcessTree = services.killProcessTree || killProcessTree;
    this.appendTaskEvent = services.appendTaskEvent || appendTaskEvent;
    this.limits = services.limits || sharedLimits;
    // (agent, session id) -> { used, window, model, src } | null: how full that conversation's context is, read from its transcript.
    this.sessionContext = services.sessionContext || ((agent, id) => (agent === 'codex' ? codexSessionContext(id) : claudeSessionContext(id)));
    // Who else is working: () => { sessions, tasks } (external Claude/Codex sessions and delegated tasks), and the change journal.
    this.external = services.external || (() => ({ sessions: [], tasks: [] }));
    this.journal = services.journal || null;
    this.policy = services.policy || new FullModePolicy({ stateDir, workRoot: this.workRoot, projects, now: this.now });
    this.approvalTimer = null;
    this.pumping = false;
    // Media: files Ada shows (cache) and files Nefer uploads (inbox). Chunks go out through mediaOut.
    this.inbox = path.join(stateDir, 'inbox');
    this.media = services.media || new MediaStore({ dir: path.join(stateDir, 'media-cache') });
    this.transcribe = services.transcribe || transcribe;
    this.mediaOut = mediaOut || (async () => {});          // async (plain object) -> sealed + sent by collect.mjs
    this.relayMedia = relayMedia || (() => false);          // does the deployed relay carry media?
    this.transcript = services.transcript || sessionTranscript;
    this.svSeen = new Map();                                // session-view request id -> time (bounded, apart from state.seen)
    this.svLast = new Map();                                // "agent:session" -> time of the last answered request
    this.sending = new Map();                               // "id:part" -> start time of a running transfer
    // Launch jobs: the visible terminal (never spawned in tests: they inject a fake), the folder session index,
    // Claude's trust record for a folder, and the open terminals (pid files) for the picker's "open now" tag.
    this.launch = services.launch || launchTerminal;
    this.folderSessions = services.folderSessions || folderSessions;
    this.folderKnown = services.folderKnown || folderKnown;
    this.openTerminals = services.openTerminals || null;
    // The simplified page only looks, answers swarm notes and starts sessions. With `only`, every other command is refused.
    this.only = services.only ? new Set(services.only) : null;
    this.swarmAct = services.swarmAct || null;
    this.swarmPicture = services.swarmPicture || null;
    this.pictured = new Map(); // ids of picture requests, against replays
    this.setPin = services.setPin || null;
    this.lsTimes = [];                                      // list-sessions answer times (last minute)
    this.ffmpegOk = undefined;
    try { this.policy.operations(); } catch { /* invalid ops config is reported when proposed */ }
    this.procs = new Map(); // job id or 'head' -> child
    this.streaming = null; // { text, status, at } while the head turn runs. Memory only: never written to chat.json.
    this.timingFile = path.join(stateDir, 'timing.jsonl');
    this.state = { thread: null, jobs: [], projectSessions: {}, seen: [] };
    try { Object.assign(this.state, JSON.parse(fs.readFileSync(this.file, 'utf8'))); } catch {}
    this.state.uploadsDone ||= [];
    loadWindows(this.state.windows); // context-window sizes the CLI reported earlier, so terminal sessions of those models can show a percentage
    this.uploads = services.uploads || new UploadManager({ dir: this.inbox, now: this.now, recent: this.state.uploadsDone, onGroup: (g) => this.#uploadGroup(g) });
    this.uploads.init();
    const sweeper = setInterval(() => this.uploads.sweep(), 30e3);
    sweeper.unref?.();
    this.state.thread ||= { id: THREAD, brain: { agent: 'claude', model: '' }, heads: {}, lastAgent: null, messages: [], pending: [], busy: false };
    const t = this.state.thread;
    t.brain = headBrain(t.brain); // a saved Codex brain from before the Claude-only head moves over to Claude
    t.context ||= {}; // per brain: { agent, model, used, window, at } after the last head turn
    // Anything mid-flight when the collector stopped is gone now.
    for (const j of this.state.jobs) if (['running', 'queued', 'killing', 'awaiting-approval'].includes(j.status)) {
      j.mode = normalizeMode(j.mode);
      j.status = 'failed'; j.result = 'Stopped: the collector restarted. Propose a new job for a new approval.'; j.endedAt = this.now();
      const auditError = this.#audit(j, 'collector-restarted');
      if (auditError) j.result += ` ${auditError}`;
      this.appendTaskEvent({ id: j.id, mode: j.mode, status: 'failed', preview: j.result });
      if (j.mode !== 'safe') {
        this.#post({ role: 'system', text: `${j.mode.toUpperCase()} job "${j.title}": ${j.result}` });
        if (j.by !== 'page') t.pending.push({ title: j.title, folder: j.folder, mode: j.mode, status: 'failed', result: j.result });
      }
    }
    // Attachments or held uploads mid-flight when the collector stopped will not finish.
    for (const m of t.messages) {
      m.hold = undefined;
      for (const a of m.atts || []) if (a.state === 'processing') { a.state = 'failed'; a.error = 'The collector restarted while this was being prepared.'; }
    }
    t.busy = false;
    this.#save();
  }

  get t() { return this.state.thread; }

  #save() {
    fs.mkdirSync(this.stateDir, { recursive: true });
    if (this.uploads) this.state.uploadsDone = this.uploads.dumpRecent();
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.state));
    fs.renameSync(tmp, this.file);
  }

  #changed() { this.#save(); this.onChange(); }

  #post(msg) {
    const t = this.t;
    t.messages.push({ id: newId(), t: this.now(), ...msg });
    if (t.messages.length > 600) t.messages = t.messages.slice(-600);
    t.updatedAt = this.now();
  }

  /** Entry point for a decrypted command from the page. Returns a reason string when rejected. */
  handle(cmd) {
    if (!cmd || cmd.kind !== 'cmd' || typeof cmd.id !== 'string' || !cmd.id || cmd.id.length > 128) return 'not a command';
    if (!Number.isFinite(cmd.ts) || Math.abs(this.now() - cmd.ts) > CLOCK_SKEW) return 'stale';
    if (this.only && !this.only.has(cmd.type)) return 'switched off';
    // Upload chunks are far too many for the 500-entry replay window below, so they are
    // deduplicated per upload instead (index + finished-upload ids; see uploads.mjs).
    // Session-view polls come every few seconds: they have their own bounded replay map and never touch the saved state.
    if (cmd.type === 'session-view') return this.#sessionView(cmd);
    if (cmd.type === 'list-sessions') return this.#listSessions(cmd);
    // A picture or a part of a model only reads: it is answered at once, without the saved state being written first.
    if (cmd.type === 'swarm-picture') return this.#picture(cmd);
    if (cmd.type === 'upload-chunk') { const why = this.uploads.chunk(cmd); return why === 'duplicate' ? null : why; }
    if (this.state.seen.includes(cmd.id)) return 'replayed';
    this.state.seen.push(cmd.id);
    this.state.seen = this.state.seen.slice(-500);

    // Save rejected command IDs too: a wrong-PIN envelope cannot be replayed later.
    this.#save();
    this.#expireApprovals();
    if (cmd.type === 'say') return this.#say(cmd);
    if (cmd.type === 'cancel') return this.#cancel(cmd.job);
    if (cmd.type === 'approve') return this.#approve(cmd);
    if (cmd.type === 'deny') return this.#deny(cmd);
    if (cmd.type === 'approve-batch') return this.#approveBatch(cmd);
    if (cmd.type === 'deny-batch') return this.#denyBatch(cmd);
    if (cmd.type === 'kill') return this.#kill(cmd.job);
    if (cmd.type === 'override-hold') return this.#overrideHold(cmd);
    if (cmd.type === 'stop') return this.#stop();
    if (cmd.type === 'reset') return this.#reset();
    if (cmd.type === 'media-get') return this.#mediaGet(cmd);
    if (cmd.type === 'propose-launch') return this.#proposeLaunch(cmd);
    if (cmd.type === 'swarm') return this.#answer(this.swarmAct, cmd);
    if (cmd.type === 'pin') return this.#answer(this.setPin, cmd);
    return 'unknown type';
  }

  #picture(cmd) {
    const now = this.now();
    if (this.pictured.has(cmd.id)) return 'replayed';
    this.pictured.set(cmd.id, now);
    for (const [id, t] of this.pictured) { if (now - t <= 2 * CLOCK_SKEW) break; this.pictured.delete(id); }
    return this.#answer(this.swarmPicture, cmd, true);
  }

  // Swarm notes, pause/resume, pins. The result goes back to the page that asked.
  #answer(service, cmd, quiet = false) {
    if (!service) return 'unknown type';
    service(cmd).catch((e) => ({ ok: false, err: clip(e.message, 120) })).then((r) => { this.#svSend(cmd.id, r); if (!quiet) this.onChange(); });
    return null;
  }

  #say(cmd) {
    const text = String(cmd.text || '').trim().slice(0, MAX_TEXT);
    if (!text) return 'empty';
    const t = this.t;
    if (cmd.brain) t.brain = headBrain(cmd.brain); // the agent is always claude, whatever the page sent
    this.#post({ role: 'user', text, cid: cmd.id, brain: { ...t.brain } });
    this.#changed();
    if (!t.busy) this.#headTurn();
    return null;
  }

  // Start Ada on a fresh session (both brains). History stays visible; memory files still load.
  #reset() {
    const t = this.t;
    if (t.busy) return 'busy';
    t.heads = {};
    t.context = {};
    t.lastAgent = null;
    this.#post({ role: 'system', text: 'Fresh context. Ada starts a new session from here; her memory files still load.', reset: true });
    this.#changed();
    return null;
  }

  #cancel(jobId) {
    const j = this.state.jobs.find((x) => x.id === jobId);
    if (!j || (j.status !== 'running' && j.status !== 'queued')) return 'not running';
    if (normalizeMode(j.mode) !== 'safe') return this.#kill(jobId);
    this.procs.get(j.id)?.kill();
    this.#finishJob(j, { ok: false, text: '', error: 'Cancelled by Nefer.' }, 'cancelled');
    return null;
  }

  // ---- ops/full jobs: approval, kill, audit ----

  #audit(j, outcome, batchId) {
    try { this.policy.audit(j, outcome, batchId); return null; }
    catch (e) { return `(audit log failed: ${e.message})`; }
  }

  // Tells Ada (and the chat) about a job that ended without running to completion.
  #report(j, status, result, batchId) {
    const t = this.t;
    j.status = status; j.endedAt = this.now(); j.result = result;
    const auditError = this.#audit(j, status, batchId);
    if (auditError) j.result += ` ${auditError}`;
    this.appendTaskEvent({ id: j.id, mode: j.mode, agent: j.agent, title: j.title, cwd: j.folder, by: 'ada-chat', status: 'failed', preview: clip(j.result, 240) });
    this.#post({ role: 'system', text: `${j.mode.toUpperCase()} job "${j.title}": ${j.result}`, ...(j.by === 'page' ? { jobs: [j.id] } : {}) });
    // A terminal Nefer launched from the page is his own business: Ada is not woken up for it.
    if (j.by !== 'page') t.pending.push({ title: j.title, folder: j.folder, mode: j.mode, status, result: j.result });
  }

  #maybeReport() {
    const t = this.t;
    const inFlight = this.state.jobs.some((x) => x.status === 'running' || x.status === 'queued');
    if (!inFlight && !t.busy && t.pending.length) this.#headTurn();
  }

  /** Marks approvals past their own window (30 min ops, 5 min full) expired and tells chat. Returns true if anything changed. */
  #expireApprovals() {
    let changed = false;
    for (const j of this.state.jobs) {
      if (j.status !== 'awaiting-approval' || !this.policy.expired(j)) continue;
      this.#report(j, 'expired', `Approval expired after ${approvalWindowText(j.mode)}; nothing ran. Ask Ada to propose it again.`);
      changed = true;
    }
    if (changed) this.#maybeReport();
    return changed;
  }

  #scheduleExpiry() {
    clearTimeout(this.approvalTimer);
    const times = this.state.jobs.filter((j) => j.status === 'awaiting-approval' && Number.isFinite(j.approvalExpiresAt)).map((j) => j.approvalExpiresAt);
    if (!times.length) return;
    const wait = Math.min(3600e3, Math.max(1000, Math.min(...times) - this.now() + 100));
    this.approvalTimer = setTimeout(() => {
      if (this.#expireApprovals()) this.#changed();
      this.#scheduleExpiry();
    }, wait);
    this.approvalTimer.unref?.();
  }

  #approve(cmd) {
    const j = this.state.jobs.find((x) => x.id === cmd.job);
    const why = this.policy.approve(j, cmd);
    if (why) {
      if (j) { this.#post({ role: 'system', text: `Approval for "${j.title}" was refused: ${why}` }); this.#changed(); }
      return why;
    }
    j.status = 'queued';
    if (j.mode === 'launch') this.#audit(j, 'approved');
    this.appendTaskEvent({ id: j.id, mode: j.mode, agent: j.agent, title: j.title, cwd: j.folder, by: 'ada-chat', status: 'queued', preview: 'Approved on the phone' });
    this.#scheduleExpiry();
    this.#changed();
    this.#pump();
    return null;
  }

  #deny(cmd) {
    const j = this.state.jobs.find((x) => x.id === cmd.job);
    if (!j || j.status !== 'awaiting-approval' || normalizeMode(j.mode) === 'safe') return 'not awaiting approval';
    if (typeof cmd.approval !== 'string' || cmd.approval !== j.approvalId) return 'approval does not match this job';
    this.#report(j, 'denied', 'Nefer denied this job; nothing ran.');
    this.#scheduleExpiry();
    this.#changed();
    this.#maybeReport();
    return null;
  }

  // Shape check for approve-batch / deny-batch: 1..MAX_BATCH entries, each { job, approval } strings, job ids unique.
  #batchEntries(cmd) {
    const list = cmd.jobs;
    if (!Array.isArray(list) || !list.length) return { err: 'no jobs selected' };
    if (list.length > MAX_BATCH) return { err: `at most ${MAX_BATCH} jobs per batch` };
    const ids = new Set();
    for (const e of list) {
      if (!e || typeof e.job !== 'string' || !e.job || e.job.length > 64 || typeof e.approval !== 'string' || !e.approval || e.approval.length > 128) return { err: 'bad batch entry' };
      if (ids.has(e.job)) return { err: 'duplicate job in batch' };
      ids.add(e.job);
    }
    return { entries: list.map((e) => ({ job: e.job, approval: e.approval })), batchId: `b-${newId()}` };
  }

  #approveBatch(cmd) {
    const { err, entries, batchId } = this.#batchEntries(cmd);
    if (err) return err;
    if (typeof cmd.pin !== 'string' || !cmd.pin || cmd.pin.length > 128) return 'bad batch entry';
    const items = entries.map((e) => ({ job: this.state.jobs.find((x) => x.id === e.job), approval: e.approval }));
    const results = this.policy.approveBatch(items, cmd.pin, batchId);
    let approved = 0;
    results.forEach((r, i) => {
      const j = r.job;
      if (r.why) { if (j) this.#post({ role: 'system', text: `Approval for "${j.title}" was refused: ${r.why}` }); return; }
      approved++;
      j.status = 'queued';
      this.appendTaskEvent({ id: j.id, mode: j.mode, agent: j.agent, title: j.title, cwd: j.folder, by: 'ada-chat', status: 'queued', preview: 'Approved on the phone' });
    });
    this.#scheduleExpiry();
    this.#changed();
    this.#pump();
    return approved ? null : results.find((r) => r.why)?.why || 'nothing approved';
  }

  #denyBatch(cmd) {
    const { err, entries, batchId } = this.#batchEntries(cmd);
    if (err) return err;
    let denied = 0;
    for (const e of entries) {
      const j = this.state.jobs.find((x) => x.id === e.job);
      if (!j || j.status !== 'awaiting-approval' || normalizeMode(j.mode) === 'safe' || e.approval !== j.approvalId) continue;
      this.#report(j, 'denied', 'Nefer denied this job; nothing ran.', batchId);
      denied++;
    }
    if (!denied) return 'nothing denied';
    this.#scheduleExpiry();
    this.#changed();
    this.#maybeReport();
    return null;
  }

  #kill(jobId) {
    const j = this.state.jobs.find((x) => x.id === jobId);
    if (!j || normalizeMode(j.mode) === 'safe' || (j.status !== 'running' && j.status !== 'queued')) return 'not a running ops/full job';
    const proc = this.procs.get(j.id);
    if (proc) this.killProcessTree(proc);
    this.#finishJob(j, { ok: false, text: '', error: 'Killed by Nefer from the phone.' }, 'failed', 'killed');
    return null;
  }

  #stop() {
    const p = this.procs.get('head');
    if (p) { p.stopped = true; p.kill(); }
    return null;
  }

  #system() {
    const list = this.projects()
      .filter((p) => !p.looseOnly)
      .sort((a, b) => (b.lastActivity || 0) - (a.lastActivity || 0))
      .slice(0, 80)
      .map((p) => `- ${p.name} — ${p.path} — ${p.kind || 'local'}${p.repo ? ` (${p.repo})` : ''}`)
      .join('\n');
    return `# Ada — loaded from your ghost
${read(path.join(GHOST, 'identity.md'))}

${read(path.join(GHOST, 'rules.md'))}

## user.md
${read(path.join(GHOST_PRIVATE, 'user.md'))}

## memory.md
${read(path.join(GHOST_PRIVATE, 'memory.md'), 60000)}

## state.md (newest part)
${read(path.join(GHOST_PRIVATE, 'state.md'), 12000)}

Your ghost lives in ${GHOST} (soul, skills.md, refs/) and ${GHOST_PRIVATE} (user, memory, state, observations). Read more from them when it helps.

# Where you are right now
You are running headless on Nefer's laptop as the brain behind the Ada chat on Ada Live (his phone page). This is one long-running conversation: he talks to you about anything, and assigns work across his projects. You are his actual assistant, not a dispatcher: answer, think, push back, remember context from earlier in this chat. Keep replies phone-sized.

In this body you can read files but cannot edit anything or run commands. Project work goes to workers.

## Routing work to projects
To start workers, end your reply with exactly one jobs block:
<jobs>
[{"mode":"safe","folder":"<absolute project path>","agent":"claude or codex","model":"","title":"short title","prompt":"complete, self-contained instructions"}]
</jobs>
- folder must be inside ${this.workRoot}; prefer the project paths listed below. At most ${MAX_JOBS_PER_TURN} jobs per reply.
- Each worker sees only its folder and none of this chat, so its prompt must stand alone (goal, files, constraints, what "done" means).
- "mode" is "safe" (the default; leave it out for safe), "ops" or "full". Anything unrecognised counts as safe.
- Safe mode: workers can edit files inside their own folder only. Claude workers cannot run shell commands. Codex workers run commands in a sandbox with no network. Nothing can push, install, or touch other folders.
- Prefer safe mode. Propose "ops" or "full" only when safe mode genuinely cannot do the job: running or restarting servers, installing dependencies, tests that need the network. Say why in your reply.
- "ops": no model runs. Give "op" (the name of a pre-approved operation) instead of "prompt"; folder is optional because each operation has its own. Unknown names are rejected. Operations available now: ${this.#opsList()}
- "full": a Claude or Codex worker with a shell and wide access (any folder inside C:\\Work, installs, network). It can commit but must never git push, deploy or publish; that is blocked, so don't ask for it. Give a complete "prompt" as usual.
- Approval: ops, full and launch jobs never start on their own. They appear on Nefer's phone with the exact prompt or operation, and he must tap Approve and enter his approval PIN within 30 minutes for ops jobs or 5 minutes for full jobs, separately for each job. If he denies or lets it expire, you get a result saying so. Tell him in your reply that a job is waiting for his approval and what it will do.
- Full mode is never left on: propose it again for every job that needs it.
- "launch": opens a visible terminal window on the laptop in a folder, running an ordinary interactive Claude Code session that Nefer drives himself: {"mode":"launch","folder":"<absolute project path>","session":"<optional Claude session id to continue>","remote":true,"title":"short title"}. No prompt: you cannot type into that terminal or read it beyond the activity digest. Leave session out for a new chat; a session id must be one of that folder's own Claude chats or it is rejected. "remote": true turns on Remote Control so he can also steer it from the Claude app. It waits for his approval and PIN within 5 minutes like full, and the terminal is a normal unrestricted session with his own permissions, so propose it only when he wants a terminal. A folder Claude has never trusted stops at Claude's trust prompt until he answers it at the laptop. He can also launch terminals himself from the Work tab or the Map.
- Pick codex for image/asset generation and for jobs that must run code or tests; claude for frontend, code and writing. Leave model empty for the default.
- Workers keep a per-project memory between jobs, so follow-ups to the same folder can be brief.
- Don't start jobs for questions you can answer by reading.
Results arrive in later messages marked [Job results]. Tell Nefer what changed, where, and anything he must do himself.

## Activity digest and busy folders
Nefer also works directly in terminals (Claude Code, Codex) inside these projects, and so do other tools. The collector watches the projects and records commits, branch changes, uncommitted file names and finished terminal sessions in a journal, whoever made them. When something happened since your last turn, your message starts with an [Activity since your last turn] block: changes grouped by project, newest first, each tagged with who did it ("Claude terminal session", "Codex", "Ada job" or "unknown"). It lists names and subjects only, never file contents; read the files if you need detail. A [Live now] line after it lists where someone is working right now.
- Terminal sessions are visible to you only this way. Use it to answer "what did I change in X?" and to notice work you didn't start.
- Before writing a worker prompt for a project, read its notes file ${path.join(GHOST_PRIVATE, 'projects', '<name>.md')} (if it exists) and fold in anything the digest says changed.
- A folder named in [Live now] is busy. Do not start jobs in a busy folder, or above or below it, unless Nefer says to. If you propose one anyway the collector holds it until the session ends; Nefer can tap Run anyway. Tell him when you are holding off and why.

## Showing files to Nefer
To put a file on his phone, end your reply with one attach block (it can sit next to a jobs block):
<attach>
[{"path":"<absolute path>","caption":"short caption"}]
</attach>
- At most ${MAX_ATTACH_PER_REPLY} files per reply. Paths must be absolute and inside ${this.workRoot} or ${this.inbox}; links that lead elsewhere are refused.
- Allowed: images (png, jpg, jpeg, webp, gif), video (mp4, webm, mov), pdf, and text files (txt, md, json, csv). Files that look like secrets (.env, names containing secret, token, password, credential, key) are never sent.
- Images are shrunk to 1600 px. Video is converted to 720p H.264 under 20 MB (a very long clip may be refused; the chat says so). PDFs and text show as a file card, downloadable up to 8 MB.
- He sees images inline and video behind a play button. Say in your text what the file is; the caption is only a label. Only attach when it helps.

## Files from Nefer
He can attach files with the paperclip in the composer: images, video, pdf, txt, md, json, csv, up to ${UPLOAD.maxBytes / 1048576} MB each. They are saved in ${this.inbox} as <id>-<name>, and his message lists each one as [Nefer attached: <path> (<kind>, <size>)]. Read images, PDFs and text there directly.
- You cannot play video. For a video you get up to 8 evenly spaced still frames (listed in his message) and, only when a local speech-to-text tool is installed, a transcript file; otherwise frames only. If that limits your answer, say so plainly.
- Safe-mode workers cannot read ${this.inbox}. To give a worker a file, propose a full-mode job whose prompt says to copy it from the inbox into the project folder (he approves it with his PIN), or ask Nefer to put it there.

## Projects under ${this.workRoot}, most recently active first
${list}`;
  }

  #opsList() {
    try {
      const names = this.policy.operations().filter((o) => o?.name && typeof o.command === 'string' && o.command.trim()).map((o) => `${o.name} (in ${o.cwd})`);
      return names.length ? names.join('; ') : 'none configured yet';
    } catch { return 'none (ops.json is unreadable)'; }
  }

  // Messages since the given agent last spoke, so a brain switch doesn't lose the thread.
  #recap(agent) {
    const t = this.t;
    const lastIdx = t.messages.map((m) => m.role === 'ada' && m.agent === agent).lastIndexOf(true);
    const resetIdx = t.messages.map((m) => !!m.reset).lastIndexOf(true);
    const from = Math.max(lastIdx + 1, resetIdx + 1, t.messages.length - RECAP_MESSAGES);
    const lines = t.messages.slice(from)
      .filter((m) => (m.role === 'user' && m.answered) || m.role === 'ada')
      .map((m) => `${m.role === 'user' ? 'Nefer' : `Ada (${m.agent || 'other brain'})`}: ${clip(m.text, 1200)}`);
    return lines.length ? `[Earlier in this chat, while another brain was answering]\n${lines.join('\n\n')}` : '';
  }

  // What changed in the projects since Ada's last turn (terminal work included), and who is busy where right now.
  #activityBlock() {
    const t = this.t;
    const now = this.now();
    const since = Number.isFinite(t.activitySince) ? t.activitySince : now - DIGEST_FIRST_MS;
    t.activitySince = now;
    let digest = '', live = '';
    try { digest = this.journal ? this.journal.digest(since) : ''; } catch { /* journal is optional */ }
    try {
      const map = activeMap({ ...this.#ctx(), jobs: this.state.jobs });
      live = map.length ? liveLine(map) : '';
    } catch { /* ditto */ }
    if (!digest && !live) return '';
    return ['[Activity since your last turn]', digest || '(no recorded changes)', live].filter(Boolean).join('\n');
  }

  #headTurn() {
    const t = this.t;
    t.busy = true;
    const agent = 'claude';
    const { model } = t.brain;
    const results = t.pending.splice(0);
    const unanswered = t.messages.filter((m) => m.role === 'user' && !m.answered && !m.hold);
    const parts = [];
    const resume = t.heads[agent] || null;
    if (t.lastAgent && t.lastAgent !== agent) { const r = this.#recap(agent); if (r) parts.push(r); }
    if (results.length) {
      parts.push('[Job results]\n' + results.map((r) => `- ${r.title} — ${r.folder} — ${r.mode && r.mode !== 'safe' ? `${r.mode.toUpperCase()} · ` : ''}${r.status}\n${clip(r.result || '', 1500)}`).join('\n'));
    }
    if (unanswered.length) parts.push(unanswered.map((m) => [`[Nefer] ${m.text || '(no message, just the attachments)'}`, ...attachmentLines(m.atts)].join('\n')).join('\n\n'));
    unanswered.forEach((m) => { m.answered = true; });
    if (!parts.length) { t.busy = false; return; }
    const activity = this.#activityBlock();
    if (activity) parts.unshift(activity);
    const lastUser = unanswered.at(-1);

    // Streamed text and tool phases reach the page through view() only, throttled; the final reply still comes from the result.
    const startedAt = this.now();
    const tracker = new StreamTracker(this.now);
    const throttle = new Throttle((snap) => { this.streaming = { ...snap, at: this.now() }; this.onChange(); }, STREAM_GAP, { now: this.now });
    const run = this.runAgent({
      agent, role: 'head', model, cwd: this.workRoot,
      prompt: parts.join('\n\n'),
      resume,
      system: this.#system(), // Claude takes the system prompt every turn, so it stays fresh
      addDirs: [GHOST, GHOST_PRIVATE, this.inbox],
      onSession: (s) => { t.heads[agent] = s; this.#remember(s); },
      onStream: (ev) => { if (tracker.feed(ev)) throttle.push(tracker.snapshot()); },
    });
    this.procs.set('head', run.child);
    this.#changed();

    run.done.then((r) => {
      const stopped = run.child.stopped;
      throttle.cancel();
      this.streaming = null;
      const endedAt = this.now();
      this.procs.delete('head');
      if (r.session) { t.heads[agent] = r.session; this.#remember(r.session); }
      else if (resume && !r.ok) { delete t.heads[agent]; delete t.context[agent]; } // stale session: start fresh next time
      if (r.ok && !stopped) this.#noteContext(agent, model, r);
      if (!stopped) this.limits.note(agent, r);
      if (stopped) this.#post({ role: 'system', text: 'Stopped.' });
      else if (!r.ok) this.#post({ role: 'system', text: `Ada couldn't answer: ${clip(r.error || r.text || 'unknown error', 300)}` });
      else { t.lastAgent = agent; this.#reply(r.text, lastUser, { agent, model }, { took: Math.max(0, endedAt - startedAt) }); }
      if (!stopped) appendTiming(this.timingFile, { startedAt, firstTokenAt: tracker.firstTokenAt, endedAt, ok: !!r.ok });
      t.busy = false;
      this.#changed();
      // More arrived while she was thinking.
      if (t.messages.some((m) => m.role === 'user' && !m.answered && !m.hold) || t.pending.length) this.#headTurn();
    });
  }

  // After a head turn: how full Ada's context is now. Read from the session transcript (the last request's input);
  // the window comes from the CLI's own report when it gave one. A missing transcript just leaves the old value.
  #noteContext(agent, model, r) {
    try {
      if (r.contextWindow && r.contextModel) { learnWindow(r.contextModel, r.contextWindow); this.state.windows = learnedWindows(); }
      let c = r.session ? this.sessionContext(agent, r.session) : null;
      if (!c) return;
      if (agent === 'claude' && r.contextWindow) c = makeContext({ used: c.used, window: r.contextWindow, src: 'data', model: c.model || r.contextModel || model });
      this.t.context[agent] = { agent, model: c.model || model || '', used: c.used, window: c.window ?? null, ...(c.src ? { src: c.src } : {}), at: this.now() };
    } catch { /* the bar is a convenience: never fail a turn over it */ }
  }

  #reply(raw, lastUser, brain, extra = {}) {
    const t = this.t;
    const m = raw.match(/<jobs>\s*([\s\S]*?)\s*<\/jobs>/i);
    const am = raw.match(/<attach>\s*([\s\S]*?)\s*<\/attach>/i);
    const text = raw.replace(/<jobs>[\s\S]*?<\/jobs>/gi, '').replace(/<attach>[\s\S]*?<\/attach>/gi, '').trim();
    const jobs = [];
    const problems = [];
    const atts = am ? this.#attachments(am[1], problems) : [];
    if (m) {
      let specs = [];
      try { specs = JSON.parse(m[1]); } catch { problems.push('Her jobs block was not valid JSON, so nothing started.'); }
      for (const s of (Array.isArray(specs) ? specs : [specs]).slice(0, MAX_JOBS_PER_TURN)) {
        const mode = normalizeMode(s?.mode); // missing or unknown means safe
        if (mode === 'launch') {
          const job = this.#launchJob({ folder: s?.folder, session: s?.session, remote: s?.remote === true, name: s?.name, title: s?.title }, 'ada');
          if (job.rejected) problems.push(job.rejected); else jobs.push(job);
          continue;
        }
        const op = mode === 'ops' ? String(s?.op || '').slice(0, 120) : '';
        let folderArg = s?.folder;
        if (mode === 'ops' && !folderArg) { try { folderArg = this.policy.operations().find((o) => o?.name === op)?.cwd; } catch {} }
        const folder = this.#checkFolder(folderArg);
        if (!folder) { problems.push(`Skipped a job for "${clip(String(s?.folder || '?'), 80)}": not a folder inside ${this.workRoot}.`); continue; }
        if (mode === 'ops' ? !op : !s?.prompt) { problems.push(`Skipped "${s?.title || 'untitled'}": no ${mode === 'ops' ? 'operation name' : 'instructions'}.`); continue; }
        const job = this.#queueJob({
          mode,
          folder,
          agent: mode === 'ops' ? 'collector' : s.agent === 'codex' ? 'codex' : s.agent === 'claude' ? 'claude' : brain.agent,
          model: mode === 'ops' ? '' : String(s.model || '').slice(0, 60),
          title: clip(String(s.title || (mode === 'ops' ? `Run ${op}` : s.prompt)), 60),
          prompt: mode === 'ops' ? '' : String(s.prompt).slice(0, 12000),
          ...(mode === 'ops' ? { op } : {}),
        });
        if (job.rejected) problems.push(job.rejected); else jobs.push(job);
      }
    }
    const waiting = jobs.length > 0 && jobs.every((j) => j.status === 'awaiting-approval');
    this.#post({
      role: 'ada',
      text: text || (waiting ? 'Waiting for your approval.' : jobs.length ? 'On it.' : atts.length ? 'Here.' : '…'),
      jobs: jobs.map((j) => j.id), replyTo: lastUser?.id, ...(atts.length ? { atts: atts.map((a) => a.att) } : {}), ...brain, ...extra,
    });
    for (const a of atts) this.#prepareAtt(a.att, a.info, true);
    if (problems.length) this.#post({ role: 'system', text: problems.join('\n') });
    this.#scheduleExpiry();
    this.#pump();
  }

  // ---- media: files Ada shows, files Nefer uploads ----

  #roots() { return [this.workRoot, this.inbox]; }

  /** Parses an <attach> block into validated { att, info } pairs (at most MAX_ATTACH_PER_REPLY). */
  #attachments(json, problems) {
    let specs = [];
    try { specs = JSON.parse(json); } catch { problems.push('Her attach block was not valid JSON, so nothing was attached.'); return []; }
    const out = [];
    const seen = new Set();
    for (const s of (Array.isArray(specs) ? specs : [specs]).slice(0, MAX_ATTACH_PER_REPLY)) {
      const info = checkAttachPath(s?.path, this.#roots());
      if (!info.ok) { problems.push(`Skipped attachment "${clip(String(s?.path || '?'), 80)}": ${info.reason}.`); continue; }
      const id = cacheKey(info);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ info, att: { id, kind: info.kind, name: info.name, size: info.size, caption: clip(String(s?.caption || ''), 300), state: 'processing', src: info.real } });
    }
    return out;
  }

  /** Builds the phone-sized copy in the background and updates the attachment when done. */
  #prepareAtt(att, info, announce = false) {
    return this.media.prepare(info).then((meta) => {
      Object.assign(att, { kind: meta.kind, w: meta.w, h: meta.h, dur: meta.dur, thumb: meta.thumb, mime: meta.mime, bytes: meta.bytes, dl: meta.dl, poster: !!meta.poster, state: 'ready' });
    }).catch((e) => {
      att.state = 'failed';
      att.error = clip(e.message, 300);
      if (announce) this.#post({ role: 'system', text: `Couldn't send "${att.name}": ${att.error}` });
    }).finally(() => this.#changed());
  }

  // Phone upload finished (or timed out): post Nefer's message with cards, then let Ada see it once frames are ready.
  #uploadGroup(g) {
    const t = this.t;
    if (g.brain) t.brain = headBrain(g.brain);
    const items = [];
    const failed = [...g.failed];
    for (const f of g.done) {
      const info = checkAttachPath(f.path, [this.inbox]);
      if (!info.ok) { failed.push({ name: f.name, reason: info.reason }); continue; }
      items.push({ info, att: { id: cacheKey(info), kind: info.kind, name: f.name, size: info.size, state: 'processing', src: info.real, up: true } });
    }
    if (failed.length) this.#post({ role: 'system', grp: g.id, text: failed.map((x) => `Upload of "${x.name}" failed: ${x.reason}.`).join('\n') });
    if (!items.length) { this.#changed(); return; }
    const msg = { id: newId(), t: this.now(), role: 'user', text: String(g.note || '').trim(), atts: items.map((x) => x.att), grp: g.id, brain: { ...t.brain }, hold: true };
    t.messages.push(msg);
    if (t.messages.length > 600) t.messages = t.messages.slice(-600);
    t.updatedAt = this.now();
    this.#changed();
    Promise.all(items.map((x) => this.#analyzeUpload(x.att, x.info))).finally(() => {
      msg.hold = undefined;
      this.#changed();
      if (!t.busy) this.#headTurn();
    });
  }

  // Previews for the phone run in the background; frames and transcript are what Ada waits for.
  async #analyzeUpload(att, info) {
    this.#prepareAtt(att, info);
    if (att.kind !== 'video') return;
    const prefix = info.real.replace(/\.[^.\\/]+$/, '');
    try { att.frames = await this.media.frames(info.real, prefix); } catch { att.frames = []; }
    try { att.transcript = (await this.transcribe(info.real, `${prefix}.transcript.txt`)) || undefined; } catch { att.transcript = undefined; }
  }

  // ---- read-only session viewer: Ada's worker jobs and Nefer's own terminal sessions ----

  /** Every session the switcher can open, newest/active first: { agent, session, title, project, subfolder, source, mode?, status, startedAt, lastAt, context? }. */
  #sessionList() {
    const now = this.now();
    let ext = {};
    try { ext = this.external() || {}; } catch { /* a broken probe just means no terminal sessions */ }
    const sessions = ext.sessions || [];
    const byId = new Map(sessions.map((x) => [x.id, x]));
    const projects = this.projects();
    const own = this.ownSessions();
    const jobs = this.state.jobs;
    const where = (cwd) => {
      const loc = cwd ? locate(projects, this.workRoot, cwd) : null;
      return loc ? { project: loc.project, subfolder: loc.sub } : { project: cwd ? path.basename(cwd) : '', subfolder: '' };
    };
    const out = [];
    const taken = new Set();
    for (const j of jobs) {
      if (!j.session || j.mode === 'ops' || (j.agent !== 'claude' && j.agent !== 'codex')) continue;
      const active = j.status === 'running' || j.status === 'killing';
      const x = byId.get(j.session);
      const last = Math.max(j.endedAt || 0, j.startedAt || 0, j.createdAt || 0, x?.lastActivity || 0);
      if (!active && now - last > SV_RECENT_MS) continue;
      taken.add(j.session);
      out.push({
        agent: j.agent, session: j.session, title: clip(j.title, 80), ...where(j.folder), source: 'job', mode: normalizeMode(j.mode),
        status: active ? (x?.status === 'blocked' ? 'blocked' : 'working') : (j.status === 'done' ? 'done' : 'failed'),
        startedAt: j.startedAt || j.createdAt || 0, lastAt: last, ...(x?.context ? { context: x.context } : {}),
      });
    }
    for (const x of sessions) {
      if (taken.has(x.id) || own.has(x.id) || isAdaSession(x, { own, jobs })) continue;
      const state = sessionState(x, now);
      if (state === 'idle' && now - (x.lastActivity || 0) > SV_RECENT_MS) continue;
      out.push({
        agent: x.agent, session: x.id, title: clip(x.title, 80), ...where(x.cwd), source: 'terminal',
        status: state === 'working' ? (x.status === 'blocked' ? 'blocked' : 'working') : state, startedAt: x.startedAt || 0, lastAt: x.lastActivity || 0, ...(x.context ? { context: x.context } : {}),
        // Its last word was an answer to him: it is his turn, however short ago that was.
        ...(x.open && x.status === 'idle' && /^replied/.test(x.statusNote || '') ? { replied: true } : {}),
      });
    }
    // Delegated tasks (tools/delegate.mjs etc.) have no transcript; Ada's own jobs already appear above as jobs.
    const jobIds = new Set(jobs.map((j) => j.id));
    for (const k of ext.tasks || []) {
      if (!k?.id || k.by === 'ada-chat' || jobIds.has(k.id) || (k.session && (taken.has(k.session) || own.has(k.session)))) continue;
      const last = k.updatedAt || k.createdAt || 0;
      if (now - last > SV_RECENT_MS) continue;
      out.push({
        agent: 'task', session: `task-${k.id}`, title: clip(k.title, 80), ...where(k.cwd), source: 'task', taskAgent: k.agent || '',
        status: taskActive(k, now) ? 'working' : k.status === 'done' ? 'done' : k.status === 'failed' ? 'failed' : 'idle',
        startedAt: k.startedAt || k.createdAt || 0, lastAt: last,
      });
    }
    const live = (e) => (e.status === 'working' || e.status === 'blocked' ? 2 : e.status === 'waiting' ? 1 : 0);
    return out.sort((a, b) => live(b) - live(a) || b.lastAt - a.lastAt);
  }

  // On-demand reads (session-view, list-sessions) keep their own bounded replay map, apart from the saved state.
  #svReplayed(id, now) {
    for (const [k, t] of this.svSeen) { if (now - t <= 2 * CLOCK_SKEW) break; this.svSeen.delete(k); }
    if (this.svSeen.has(id)) return true;
    this.svSeen.set(id, now);
    while (this.svSeen.size > SV_SEEN_MAX) this.svSeen.delete(this.svSeen.keys().next().value);
    return false;
  }

  // The page asks for new entries of one session; the answer goes back as sealed chunks on the media channel.
  #sessionView(cmd) {
    const now = this.now();
    if (this.#svReplayed(cmd.id, now)) return 'replayed';
    const agent = cmd.agent, session = cmd.session;
    if (agent !== 'claude' && agent !== 'codex') return 'bad agent';
    if (typeof session !== 'string' || !/^[\w-]{8,64}$/.test(session)) return 'bad session';
    const after = cmd.after === undefined || cmd.after === null ? -1 : cmd.after;
    if (!Number.isSafeInteger(after) || after < -1) return 'bad cursor';
    if (!this.relayMedia()) return 'relay cannot carry sessions';
    const key = `${agent}:${session}`;
    if (now - (this.svLast.get(key) || 0) < SV_MIN_GAP) { this.#svSend(cmd.id, { ok: false, err: 'slow down' }); return 'rate limited'; }
    this.svLast.set(key, now);
    if (this.svLast.size > 200) for (const [k, t] of this.svLast) if (now - t > 60e3) this.svLast.delete(k);
    let res;
    try {
      const list = this.#sessionList();
      const known = new Set(list.map((e) => `${e.agent}:${e.session}`));
      res = this.transcript(agent, session, { after: after >= 0 ? after : undefined }, { known: (a, id) => known.has(`${a}:${id}`) });
      const meta = list.find((e) => e.agent === agent && e.session === session);
      if (res.ok && meta) res.status = meta.status, res.context = meta.context || null;
    } catch (e) { res = { ok: false, err: clip(e.message, 120) }; }
    this.#svSend(cmd.id, res);
    return res.ok ? null : res.err;
  }

  #svSend(rid, res) {
    const body = JSON.stringify(res);
    const n = Math.max(1, Math.ceil(body.length / SV_CHUNK));
    (async () => {
      for (let i = 0; i < n; i++) await this.mediaOut({ sv: rid, i, n, d: body.slice(i * SV_CHUNK, (i + 1) * SV_CHUNK) });
    })().catch(() => {});
  }

  #findAtt(id) {
    for (let i = this.t.messages.length - 1; i >= 0; i--) {
      const a = this.t.messages[i].atts?.find((x) => x.id === id);
      if (a) return a;
    }
    return null;
  }

  // Page asks for the bytes of one attachment (or its poster). They go back as sealed chunks.
  #mediaGet(cmd) {
    const id = String(cmd.media || '');
    const part = cmd.part === 'poster' ? 'poster' : 'main';
    if (!validKey(id)) return 'bad media id';
    const att = this.#findAtt(id);
    if (!att || att.state === 'failed') return 'unknown media';
    const need = Array.isArray(cmd.need) ? cmd.need.filter((i) => Number.isSafeInteger(i) && i >= 0).slice(0, MAX_NEED) : null;
    const tag = `${id}:${part}`;
    const started = this.sending.get(tag);
    if (started && !need && this.now() - started < 60e3) return null; // already on its way
    if (this.sending.size >= MAX_SENDS) { this.mediaOut({ id, part, err: 'busy: try again in a moment' }).catch(() => {}); return null; }
    this.sending.set(tag, this.now());
    this.#serveMedia(att, part, need)
      .catch((e) => this.mediaOut({ id, part, err: clip(e.message, 200) }).catch(() => {}))
      .finally(() => this.sending.delete(tag));
    return null;
  }

  async #serveMedia(att, part, need) {
    const out = (o) => this.mediaOut({ id: att.id, part, ...o });
    let file = this.media.filePath(att.id, part);
    if (!file) {
      const meta = this.media.entry(att.id);
      if (meta && part === 'main' && meta.dl === false) return out({ err: `too large to download (${formatSize(att.size)}; the limit is 8 MB)` });
      // Cache was pruned: rebuild from the original if it is still where it was and still allowed.
      const info = att.src ? checkAttachPath(att.src, this.#roots()) : null;
      if (!info?.ok || cacheKey(info) !== att.id) return out({ err: 'expired' });
      await this.media.prepare(info);
      file = this.media.filePath(att.id, part);
      if (!file) return out({ err: part === 'poster' ? 'no poster' : 'expired' });
    }
    this.media.touch(att.id);
    const size = fs.statSync(file).size;
    const n = Math.ceil(size / CHUNK);
    const mime = part === 'poster' ? 'image/jpeg' : (this.media.entry(att.id)?.mime || att.mime || 'application/octet-stream');
    const want = need ? [...new Set(need)].filter((i) => i < n) : Array.from({ length: n }, (_, i) => i);
    const fd = fs.openSync(file, 'r');
    try {
      for (const i of want) {
        const len = Math.min(CHUNK, size - i * CHUNK);
        const buf = Buffer.alloc(len);
        fs.readSync(fd, buf, 0, len, i * CHUNK);
        await out({ i, n, size, mime, d: buf.toString('base64') });
      }
    } finally { fs.closeSync(fd); }
  }

  #checkFolder(f) {
    if (typeof f !== 'string' || !f) return null;
    const p = path.resolve(this.workRoot, f);
    const rel = path.relative(this.workRoot, p);
    if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
    try { if (!fs.statSync(p).isDirectory()) return null; } catch { return null; }
    return p;
  }

  #queueJob(spec) {
    const j = { id: newId(), ...spec, mode: normalizeMode(spec.mode), status: 'queued', createdAt: this.now() };
    if (j.mode !== 'safe') {
      // ops/full never auto-start: they wait for a PIN approval bound to this job id.
      const why = this.policy.prepare(j);
      if (why) return { rejected: `Skipped ${j.mode.toUpperCase()} job "${j.title}": ${why}` };
      j.status = 'awaiting-approval';
    }
    this.state.jobs.push(j);
    if (this.state.jobs.length > 300) this.state.jobs = this.state.jobs.slice(-300);
    if (j.mode === 'safe') this.appendTaskEvent({ id: j.id, status: 'queued', agent: j.agent, title: j.title, cwd: j.folder, preview: 'Queued by Ada', by: 'ada-chat' });
    return j;
  }

  // ---- launch: a visible interactive Claude terminal in a folder (launch.mjs), gated like full ----

  /** The folder's own Claude sessions for the picker, without Ada's head/worker sessions. */
  #pickerSessions(folder, limit = PICKER_MAX, withContext = false, only = null) {
    const own = this.ownSessions();
    return this.folderSessions(folder, { exclude: (id) => own.has(id), limit, withContext, ...(only ? { only } : {}) });
  }

  /** Session ids a terminal has open right now (pid files), plus any the external probe marked open. */
  #openIds() {
    const ids = new Set();
    try { for (const o of this.openTerminals?.() || []) if (o?.agent === 'claude' && o.id) ids.add(String(o.id).toLowerCase()); } catch {}
    try { for (const s of this.external()?.sessions || []) if (s?.open && s.agent === 'claude') ids.add(String(s.id).toLowerCase()); } catch {}
    return ids;
  }

  /** For the approval card and picker: sessions open at/above/below the folder, and whether Claude trusts it (true | false | 'unknown'). */
  #launchWarnings(folder, ctx = this.#ctx()) {
    let known = 'unknown';
    try { known = this.folderKnown(folder); } catch {}
    let openHere = [];
    try { openHere = openNear(folder, ctx).slice(0, 8); } catch {}
    return { openHere, folderKnown: known === true || known === false ? known : 'unknown' };
  }

  /**
   * One launch proposal, from Ada's <jobs> block (by 'ada') or the page's propose-launch (by 'page'). Both take the same
   * path: folder inside the Work root, an optional session id that must be one of the folder's own non-Ada sessions,
   * then policy.prepare (C:\Work, real path, strict id + index check, sanitised names, PIN window and digest).
   */
  #launchJob(s, by, cid) {
    const label = clip(String(s?.folder || '?'), 80);
    const checked = this.#checkFolder(s?.folder);
    if (!checked) return { rejected: `Skipped a launch for "${label}": not a folder inside ${this.workRoot}.` };
    let folder;
    try { folder = this.policy.launchFolder(checked); } catch (e) { return { rejected: `Skipped a launch for "${label}": ${e.message}` }; }
    let session = s?.session ?? null;
    if (session === '') session = null;
    if (session !== null && (typeof session !== 'string' || !SESSION_ID.test(session))) return { rejected: `Skipped a launch in ${label}: the session id is not valid.` };
    let picked = null;
    if (session) {
      session = session.toLowerCase();
      try { picked = this.#pickerSessions(folder, 200, false, session).find((x) => x.id === session) || null; } catch {}
      if (!picked) return { rejected: `Skipped a launch in ${label}: that session is not one of this folder's Claude chats.` };
    }
    if (this.state.jobs.filter((j) => j.mode === 'launch' && j.status === 'awaiting-approval').length >= MAX_LAUNCH_WAITING) return { rejected: `Skipped a launch in ${label}: ${MAX_LAUNCH_WAITING} launches are already waiting for approval.` };
    const base = path.basename(folder);
    const title = by === 'ada' && s?.title ? clip(String(s.title), 60) : clip(`Terminal in ${base} · ${session ? 'continue chat' : 'new chat'}`, 60);
    const job = this.#queueJob({
      mode: 'launch', folder, agent: 'claude', model: '', title, prompt: '', by,
      launch: { session, remote: s?.remote === true, ...(by === 'page' && s?.orchestrator === true && !session ? { orchestrator: true } : {}), ...(by === 'ada' && s?.name ? { name: String(s.name).slice(0, 200) } : {}) },
      ...(picked ? { sessionTitle: picked.title } : {}), ...(cid ? { cid } : {}),
    });
    if (!job.rejected) this.#audit(job, 'proposed');
    return job;
  }

  // The page's Launch terminal sheet. Validated exactly like Ada's proposals; the page then opens the PIN dialog for it.
  #proposeLaunch(cmd) {
    if (typeof cmd.folder !== 'string' || !cmd.folder || cmd.folder.length > 1024) return 'bad folder';
    if (cmd.session !== undefined && cmd.session !== null && (typeof cmd.session !== 'string' || cmd.session.length > 64)) return 'bad session';
    if (typeof cmd.remote !== 'boolean') return 'bad remote';
    const j = this.#launchJob({ folder: cmd.folder, session: cmd.session ?? null, remote: cmd.remote, orchestrator: cmd.orchestrator === true }, 'page', cmd.id);
    if (j.rejected) { this.#post({ role: 'system', text: j.rejected, cid: cmd.id }); this.#changed(); return j.rejected; }
    this.#post({ role: 'system', text: `Launch terminal in ${j.folder} is waiting for your PIN.`, jobs: [j.id], cid: cmd.id });
    this.#scheduleExpiry();
    this.#changed();
    return null;
  }

  // Approved and authorised (see #startElevated): open the window. The launcher exits at once; the terminal then
  // shows up as a waiting session through the open-terminal detection. Only validated job.launch fields are passed.
  #runLaunch(j) {
    const L = j.launch;
    this.#changed();
    let p;
    try { p = Promise.resolve(this.launch({ folder: L.folder, session: L.session, remote: L.remote, name: L.name, title: L.title, ...(L.orchestrator ? { orchestrator: true } : {}) })); }
    catch (e) { p = Promise.reject(e); }
    p.then((r) => {
      if (j.status !== 'running') return;
      j.launchPid = Number.isSafeInteger(r?.pid) && r.pid > 0 ? r.pid : 0;
      const what = L.session ? `resumed "${j.sessionTitle || L.session}"` : 'new';
      this.#finishJob(j, { ok: true, text: `Opened terminal in ${L.folder} (${what}) remote: ${L.remote ? 'on' : 'off'}, pid ${j.launchPid}` }, 'done');
    }, (e) => {
      if (j.status !== 'running') return;
      this.#finishJob(j, { ok: false, text: '', error: `Could not open the terminal: ${clip(e?.message || String(e), 200)}` }, 'failed', 'start-failed');
    });
  }

  // Picker data for one folder, answered like session-view: sealed chunks on the media channel, own replay map, rate limit.
  #listSessions(cmd) {
    const now = this.now();
    if (this.#svReplayed(cmd.id, now)) return 'replayed';
    if (typeof cmd.folder !== 'string' || !cmd.folder || cmd.folder.length > 1024) return 'bad folder';
    if (!this.relayMedia()) return 'relay cannot carry sessions';
    let folder;
    try { folder = this.policy.launchFolder(this.#checkFolder(cmd.folder) || ''); }
    catch { this.#svSend(cmd.id, { ok: false, err: `not a folder inside ${this.workRoot}` }); return 'bad folder'; }
    const key = `ls:${folder.toLowerCase()}`;
    this.lsTimes = this.lsTimes.filter((t) => now - t < 60e3);
    if (now - (this.svLast.get(key) || 0) < LS_MIN_GAP || this.lsTimes.length >= LS_PER_MIN) { this.#svSend(cmd.id, { ok: false, err: 'slow down' }); return 'rate limited'; }
    this.svLast.set(key, now);
    this.lsTimes.push(now);
    let res;
    try {
      const open = this.#openIds();
      const sessions = this.#pickerSessions(folder, PICKER_MAX, true).map((s) => ({ id: s.id, title: clip(s.title, 60), lastAt: s.lastAt, open: open.has(s.id), ...(s.context ? { context: s.context } : {}) }));
      res = { ok: true, folder, sessions, ...this.#launchWarnings(folder) };
    } catch (e) { res = { ok: false, err: clip(e.message, 120) }; }
    this.#svSend(cmd.id, res);
    return res.ok ? null : res.err;
  }

  // ---- conflict guard: don't start a job where Nefer (or a task) is already working ----

  #ctx() {
    let ext = {};
    try { ext = this.external() || {}; } catch { /* fail open: a broken probe must not stall every job */ }
    return { projects: this.projects(), workRoot: this.workRoot, sessions: ext.sessions || [], tasks: ext.tasks || [], jobs: this.state.jobs, own: this.ownSessions(), now: this.now() };
  }

  /** Sets or clears holdReason on every queued job. Ops jobs and jobs Nefer overrode are exempt. Returns true if anything changed. */
  #refreshHolds() {
    let changed = false;
    const ctx = this.#ctx();
    for (const j of this.state.jobs) {
      if (j.status !== 'queued') continue;
      // Launch opens Nefer's own terminal; the approval card already warned him about sessions open there.
      const why = j.mode === 'ops' || j.mode === 'launch' || j.holdOverride ? null : findConflict(j.folder, ctx);
      if ((why || undefined) !== j.holdReason) {
        j.holdReason = why || undefined;
        j.heldSince = why ? (j.heldSince || this.now()) : undefined;
        changed = true;
      }
      if (why && !j.holdNotified && this.now() - j.heldSince > HOLD_NOTICE_MS) {
        j.holdNotified = true;
        this.#post({ role: 'system', text: `"${j.title}" has been waiting over 10 minutes: ${why}. It starts by itself when that ends; tap Run anyway to start it now.` });
        changed = true;
      }
    }
    return changed;
  }

  #overrideHold(cmd) {
    const j = typeof cmd.job === 'string' ? this.state.jobs.find((x) => x.id === cmd.job) : null;
    if (!j || j.status !== 'queued' || !j.holdReason) return 'not held';
    // Only the guard is skipped. ops/full jobs still pass policy.authorizeStart (approval, PIN, expiry) in #startElevated.
    j.holdOverride = true;
    j.holdReason = undefined; j.heldSince = undefined;
    this.#changed();
    this.#pump();
    return null;
  }

  /** Called by the collector every tick: holds are re-checked even when nothing else happened. */
  tick() {
    const expired = this.#expireApprovals();
    const held = this.#refreshHolds();
    if (expired || held) this.#changed();
    this.#pump();
  }

  /** Session ids that belong to Ada herself (head and workers); they are not "someone else's terminal". */
  ownSessions() {
    const ids = new Set([...this.headSessions(), ...Object.values(this.state.projectSessions || {}), ...Object.values(this.t.heads || {})]);
    for (const j of this.state.jobs) if (j.session) ids.add(j.session);
    return ids;
  }

  #pump() {
    if (this.pumping) return;
    this.pumping = true;
    try {
      const held = this.#refreshHolds();
      // Every pass moves one job out of 'queued', so this ends. Held jobs are skipped, not waited on.
      for (;;) {
        const running = this.state.jobs.filter((j) => j.status === 'running').length;
        const next = this.state.jobs.find((j) => j.status === 'queued' && !j.holdReason);
        if (!next || running >= MAX_WORKERS) break;
        this.#startJob(next);
      }
      if (held) this.#changed();
    } finally { this.pumping = false; }
  }

  #startJob(j) {
    j.mode = normalizeMode(j.mode);
    if (j.mode !== 'safe') return this.#startElevated(j);
    j.status = 'running';
    j.startedAt = Date.now();
    j.holdReason = undefined; j.heldSince = undefined;
    const key = `${j.agent}|${j.folder.toLowerCase()}`;
    const resume = this.state.projectSessions[key] || null;
    const prompt = `Job from Ada (Nefer's orchestrator), sent from his phone.
Safe mode: edit files inside this folder only.${j.agent === 'claude' ? ' Shell commands are not available.' : ' Commands run sandboxed with no network.'} If something needs more access, stop and say exactly what Nefer must do.
When finished, reply with a short summary: what you changed (file paths), what you checked, and anything left for Nefer.

${j.prompt}`;
    this.appendTaskEvent({ id: j.id, status: 'running', preview: resume ? 'Started (continuing this project’s session)' : 'Started' });
    const run = this.runAgent({
      agent: j.agent, role: 'worker', model: j.model, cwd: j.folder, prompt, resume,
      onSession: (s) => { j.session = s; this.appendTaskEvent({ id: j.id, session: s }); },
    });
    this.procs.set(j.id, run.child);
    this.#changed();
    run.done.then((r) => {
      this.procs.delete(j.id);
      if (j.status !== 'running') return; // cancelled meanwhile
      if (r.session && r.ok) this.state.projectSessions[key] = r.session;
      else if (resume && !r.ok) delete this.state.projectSessions[key]; // stale session: start fresh next time
      this.#finishJob(j, r, r.ok ? 'done' : 'failed');
    });
  }

  // Runs an approved ops/full job. Re-checks the approval first; never resumes a safe-mode session.
  #startElevated(j) {
    const refused = this.policy.authorizeStart(j);
    if (refused) { this.#finishJob(j, { ok: false, text: '', error: refused }, 'failed', 'refused'); return; }
    // Fail closed: no audit line, no run.
    const auditError = this.#audit(j, 'started');
    if (auditError) { this.#finishJob(j, { ok: false, text: '', error: `Not started ${auditError}` }, 'failed', 'refused'); return; }
    j.status = 'running';
    j.startedAt = this.now();
    j.holdReason = undefined; j.heldSince = undefined;
    this.appendTaskEvent({ id: j.id, mode: j.mode, agent: j.agent, title: j.title, cwd: j.folder, by: 'ada-chat', status: 'running', preview: 'Started (approved on the phone)' });
    if (j.mode === 'launch') { this.#runLaunch(j); return; }
    let run;
    try {
      if (j.mode === 'ops') run = this.runOperation(j.operation);
      else {
        const prompt = `Job from Ada (Nefer's orchestrator), sent from his phone, approved by Nefer with his PIN for this job only.
FULL mode: you may run shell commands and edit files as the task needs. Never git push, force-push, deploy or publish; committing locally is fine. Keep changes to what the task asks.
When finished, reply with a short summary: what you changed (file paths), what you ran, and anything left for Nefer.

${j.prompt}`;
        run = this.runAgent({ agent: j.agent, role: 'full', model: j.model, cwd: j.folder, prompt, resume: null,
          onSession: (sid) => { j.session = sid; this.appendTaskEvent({ id: j.id, session: sid }); },
        });
      }
    } catch (e) { this.#finishJob(j, { ok: false, text: '', error: `Could not start: ${e.message}` }, 'failed', 'start-failed'); return; }
    this.procs.set(j.id, run.child);
    this.#changed();
    run.done.then((r) => {
      this.procs.delete(j.id);
      if (j.status !== 'running') return; // killed meanwhile
      this.#finishJob(j, r, r.ok ? 'done' : 'failed');
    });
  }

  #finishJob(j, r, status, outcome = status) {
    j.status = status;
    j.endedAt = this.now();
    j.mode = normalizeMode(j.mode);
    if (r.session) j.session = r.session;
    j.denied = r.denied?.length ? [...new Set(r.denied)] : undefined;
    j.result = r.ok ? r.text : (r.error || r.text || 'failed');
    if (j.mode !== 'safe') {
      const auditError = this.#audit(j, outcome);
      if (auditError) j.result += ` ${auditError}`;
    }
    if (status !== 'cancelled' && outcome !== 'killed' && j.mode !== 'launch') this.limits.note(j.agent, r); // opening a window says nothing about limits
    this.appendTaskEvent({ id: j.id, ...(j.mode !== 'safe' ? { mode: j.mode, agent: j.agent, title: j.title, cwd: j.folder, by: 'ada-chat' } : {}), status: status === 'cancelled' ? 'failed' : status, preview: clip(j.result, 240), ...(j.session ? { session: j.session } : {}) });
    const t = this.t;
    if (j.by === 'page' && status !== 'cancelled') this.#post({ role: 'system', text: `${j.mode.toUpperCase()}: ${j.result}`, jobs: [j.id] });
    if (status !== 'cancelled' && j.by !== 'page') {
      t.pending.push({ title: j.title, folder: j.folder, mode: j.mode, status, result: j.result + (j.denied ? `\n(blocked by ${j.mode === 'safe' ? 'safe mode' : 'tool permissions'}: ${j.denied.join(', ')})` : '') });
    }
    // Ada reports back once no work is left in flight.
    this.#maybeReport();
    this.#changed();
    this.#pump();
  }

  #remember(id) {
    const h = (this.state.headSessions ||= []);
    if (!h.includes(id)) { h.push(id); this.state.headSessions = h.slice(-200); }
  }

  /** Ada's own sessions: the chat already shows them, so the activity views skip them. */
  headSessions() { return new Set(this.state.headSessions || []); }

  /** What the page sees. */
  view() {
    const t = this.t;
    if (this.ffmpegOk === undefined) {
      this.ffmpegOk = null;
      this.media.tools?.().then((x) => { this.ffmpegOk = !!x.ffmpeg; }).catch(() => { this.ffmpegOk = false; });
    }
    // Thumbnails are small but add up: only the newest few travel in the snapshot.
    let thumbs = THUMB_KEEP;
    const messages = t.messages.slice(-120).map(({ answered, hold, ...m }) => m).reverse().map((m) => {
      if (!m.atts) return m;
      const atts = m.atts.map(({ src, frames, transcript, up, ...a }) => {
        // 'expired' once neither the cached copy nor the original is still on disk.
        if (a.state === 'ready' && !this.media.entry(a.id) && !(src && fs.existsSync(src))) a.state = 'expired';
        if (a.thumb && thumbs-- <= 0) delete a.thumb;
        return a;
      });
      return { ...m, atts };
    }).reverse();
    const ids = new Set(messages.flatMap((m) => m.jobs || []));
    let launchCtx = null;
    const warn = (j) => j.mode === 'launch' && j.status === 'awaiting-approval' ? this.#launchWarnings(j.folder, launchCtx ||= this.#ctx()) : {};
    const jobs = this.state.jobs
      .filter((j) => ids.has(j.id) || ['running', 'queued', 'awaiting-approval'].includes(j.status))
      // Approval digests and PIN-record fingerprints stay on the laptop. ops/full prompts are shown in full for review.
      .map(({ prompt, approvalDigest, approvedPinVersion, approvalNote, ...j }) => {
        const mode = normalizeMode(j.mode);
        // Only these fields of the last refusal travel; never anything PIN-derived.
        const note = approvalNote && j.status === 'awaiting-approval'
          ? { approvalNote: { reason: approvalNote.reason, at: approvalNote.at, attemptsLeft: approvalNote.attemptsLeft, lockedUntil: approvalNote.lockedUntil ?? null } } : {};
        return { ...j, ...note, ...warn(j), mode, prompt: mode === 'safe' ? clip(prompt, 600) : String(prompt || '').slice(0, 12000), result: clip(j.result || '', 2000) };
      });
    return {
      thread: { id: t.id, brain: t.brain, busy: t.busy, streaming: t.busy && this.streaming ? this.streaming : null, updatedAt: t.updatedAt, messages, total: t.messages.length, context: t.context?.[t.brain.agent] || null },
      jobs,
      brains: { claude: HEAD_MODELS },
      memory: fs.existsSync(path.join(GHOST_PRIVATE, 'memory.md')),
      safeMode: true, // the default every job starts in; ops/full are per-job and need approval
      fullModePinSet: this.policy.ready(),
      // relay: the deployed relay can carry media (else the page hides the paperclip); uploads: progress + missing chunks
      media: { relay: !!this.relayMedia(), ffmpeg: this.ffmpegOk, maxUpload: UPLOAD.maxBytes, maxFiles: UPLOAD.maxGroup, chunk: 48 * 1024 },
      uploads: this.uploads.status(),
      sessions: this.#sessionList().slice(0, SV_LIST),
    };
  }
}
