# Ada Live

A password-protected dashboard for this laptop: swarms, open chats, projects, limits and health.

- `docs/` — the static page (GitHub Pages). Decrypts the feed in the browser. `model.mjs` works out what to show, `draw.mjs` draws it, `app.js` does the rest.
- `collector/collect.mjs` — reads Claude Code + Codex session logs, delegated tasks and `C:\Work`,
  encrypts a snapshot (PBKDF2-SHA256 600k → AES-256-GCM) into `docs/data/live.enc.json`.
- `tools/delegate.mjs` — hand a job to Codex and log it as a task.
- `tools/ada-task.mjs` — log any task manually (start / update / done / fail).

Local settings (never committed): `~/.ada-viewer/config.json` → `{ "password": "...", "workRoot": "C:\Work" }`.

Run locally:

    node collector/collect.mjs          # keeps the feed fresh every 10 s
    cd docs && python -m http.server 8787 --bind 127.0.0.1

Claude logins are found by themselves: `~/.claude` and every `~/.claude-acctN` (accounts, sessions, open terminals).
A login nobody used today has an expired token; the collector has Claude Code renew it (`claude -p /usage`, no model call,
one login at a time, in the background). Only a refused renewal shows as signed out. Max 20x has no 5-hour window.
The 80 newest sessions plus any open terminal are listed; a log is parsed again only when its file changed.
A folder holding four or more linked worktrees (an agent swarm) counts as one project.

## What the page can do

Five pages: Home, Swarm, Activity, Projects, Laptop. Every project with an `ada-swarm` gets its own page at `#/swarm/<project>`,
linked from its row in Projects. `collector/lib/swarms.mjs` reads the status file each swarm writes, blocks of its own included.

A project with an art page can offer voices for its characters (`ada-swarm art --voice`). They are listened to and chosen on the
project's own page (`docs/game/`). A sample is fetched when it is played or its character is opened, sealed like the pictures,
and kept on the device until the page is locked.

The page can send seven commands, each sealed with the password's key and accepted once, within a short time:

- `session-view`, `list-sessions`: read a chat. There is no way to write into one.
- `swarm`: pause, resume, mark an orchestrator's note as seen or answer it, answer about art and voices. Runs `ada-swarm act` in that project's folder.
- `pin`: star a folder or project so it sits on top of Projects. Kept in `~/.ada-viewer/pins.json`.
- `propose-launch`, `approve`, `deny`: open an orchestrator on the laptop. Needs the approval PIN.

The laptop refuses everything else (`COMMANDS` in `collect.mjs`), including the old chat, uploads and jobs. Their code is still
in `collector/` but switched off. The version before this change is tagged `before-simplify`.

## Active work, conflict guard and change journal

- **Active-work map** (`activeMap` in the snapshot): per project folder, who is working there right now: terminal
  Claude/Codex sessions (same `working` status the session readers already compute; a `blocked` session counts for
  30 minutes), Ada chat jobs (running, queued, awaiting approval) and delegated tasks. Ada's own sessions are left
  out. - **Conflict guard**: before a safe or full job starts, `ChatHub` looks for an active terminal session or task whose
  folder equals, contains or sits inside the job's folder. If there is one the job stays `queued` with a
  `holdReason`, is re-checked on every pump and collector tick, and starts by itself when clear. After 10 minutes
  a notice is posted in chat. **Run anyway** sends the sealed `override-hold` command, which only skips this check:
  full jobs still need their approval and PIN. Ops jobs are exempt. A session sitting at the Work root itself does
  not block anything.
- **Change journal** (`~/.ada-viewer/journal.json`, newest 400 entries, 30 days): on each git refresh, new commits,
  branch changes and uncommitted file *names* (never contents; secret-looking names are dropped), credited to the
  session or job that was working in that project, plus a line when a terminal session goes from working to idle.
  The last 50 show in the timeline under Activity, and Ada gets a digest of what changed since her last turn.

### Proposed follow-up: Claude Code hooks (design note, not implemented)

Polling git and session logs can only guess who changed what and when. Claude Code hooks could report it directly:

- A `PostToolUse` hook (matcher `Edit|Write|MultiEdit`) and a `Stop` hook run a tiny script that appends one JSON line
  (`{t, cwd, session_id, event, tool, file}`; file *name* only) to `~/.ada-viewer/hook-events.jsonl` and exits at once.
- The collector tails that file each tick and turns it into journal entries: exact attribution (no 3-minute grace
  guess), accurate session start/stop times, and sub-second "a session is editing X" for the conflict guard instead of
  waiting for the log-based `working` status.
- Hooks live in the user's Claude Code settings, so installing them is Nefer's decision: ship the script under
  `tools/` plus the settings snippet to paste, and keep the collector working unchanged when the file is absent.
  The script must never read stdin payload fields beyond those names and must fail silent so it cannot slow or break a session.
