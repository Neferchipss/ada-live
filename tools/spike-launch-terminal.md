# Spike: open a visible Claude Code terminal from the collector

Date: 2026-10-25. Windows 11 Home 10.0.26200, Claude Code 2.1.310, Windows Terminal 1.24.12741.
Feasibility only; nothing in the collector changed. Helper: `tools/launch-terminal-test.mjs` (re-spawns itself
detached + hidden + stdio ignored, exactly like `restart-collector.mjs` starts the collector, then launches).
Legend: **[obs]** observed today, **[inf]** inference.

## 1. Where the collector runs

- `node.exe` pid 18236, started 2026-10-25 15:29:23, **SessionId 2** (same as explorer.exe and the user's terminals),
  MainWindowHandle 0. **[obs]**
- Parent pid 37680 no longer exists. The repo starts it via `tools/restart-collector.mjs`: `spawn(node, [collect.mjs],
  { detached: true, stdio: 'ignore', windowsHide: true })` from a short-lived helper, so it is an orphaned,
  console-less process in the interactive desktop session (not Session 0, not a service). **[obs]**
- Consequence: a child it spawns can show windows on the user's desktop. Verified with the helper below. **[obs]**
  Confidence: high.

## 2. Terminal hosts and the working launch method

Present: `wt.exe` (Store alias, WindowsApps), `powershell.exe` 5.1, `cmd.exe`. Not present: `pwsh.exe`. **[obs]**
No `HKCU\Console\%%Startup` delegation key, i.e. "Let Windows decide" = Windows Terminal on Win11; every new console
window opened in Windows Terminal (an extra window of the user's existing `WindowsTerminal.exe`). **[obs]**

Results from a detached, hidden, console-less parent (all shells landed in SessionId 2):

| Method | Result |
|---|---|
| `cmd.exe /d /c start "<title>" /D "<folder>" cmd /k <command>` with `windowsVerbatimArguments: true` | **Works.** Visible WT window, titled `<title>` until the program retitles it; cwd correct incl. spaces. |
| `wt.exe -w new -d <folder> --title <title> cmd /k <command>` (normal Node arg quoting) | **Works.** Visible WT window; cwd correct incl. spaces. |
| `cmd.exe /c start <title> ...` with Node's default quoting | Broken: Node only quotes args containing spaces, so `start` took the bare title as the program. Use verbatim args. |
| `powershell.exe -NoExit -Command ...`, detached | No window (DETACHED_PROCESS = no console), exits. |
| same, not detached | No window, exits: `stdio: 'ignore'` gives it NUL stdin, so `-NoExit` reads EOF. Also libuv would kill it with the collector. |

Spawn options for both working methods: `{ detached: true, windowsHide: false, stdio: 'ignore', shell: false, env }`, then
`unref()`. Neither returns the pid of the shell: `cmd /c start` and `wt.exe` exit immediately; the shell's parent is the
dead `cmd` (start) or `WindowsTerminal.exe` (wt). Find the session afterwards via `~/.claude/sessions/<pid>.json`.

Quoting a folder with spaces (verified with `C:\Work\_launch-test\space dir x`):
- start: `/D "C:\Work\Personal\live performance viewer"` inside the verbatim string. The whole line is parsed by cmd, so
  `%`, `^`, `&`, `|`, `<`, `>`, `"` in the folder or command must be rejected or escaped. Session ids are UUIDs; restrict
  Remote Control names to `[\w .-]` and quote them.
- wt: pass the folder as its own argv element after `-d`; Node quotes it. wt treats `;` as a sub-command separator
  (escape as `\;`). Requires the Windows Terminal app alias to exist.

**Environment (important).** The new window inherits the launcher's env with both methods (probe var arrived in both).
When the launcher itself runs inside a Claude session, `CLAUDECODE`, `CLAUDE_CODE_SESSION_ID`,
`CLAUDE_CODE_CHILD_SESSION`, `CLAUDE_CODE_MESSAGING_SOCKET/TOKEN`, etc. leak in. Observed effect: the TUI ran, but wrote
no `sessions/<pid>.json` and its new turn was not persisted to the resumed transcript. With those vars removed
(`/^CLAUDE(CODE$|_CODE_|_PID$|_EFFORT$|$)/`) everything behaved normally. The collector currently deletes only
`CLAUDECODE` in `runner.mjs`; a launch feature must strip the whole family. **[obs]**

## 3. Claude in the launched window (throwaway folder `C:\Work\_launch-test`)

- `claude -p "Reply with the word ok"` created session `f49ea345-…` (result `ok`). **[obs]**
- **Folder trust:** first interactive launch in a never-trusted folder stops at "Quick safety check: Is this a project you
  created or one you trust?" (default "No, exit"). The user's existing project folders are already trusted, so this only
  hits new folders. The `-p` run does not count as trusting. **[obs]**
- **Resume:** `claude --resume f49ea345-…` in a visible window → transcript history shown; `sessions/<pid>.json`:
  `sessionId=f49ea345-…`, `cwd=C:\Work\_launch-test`, `kind=interactive`, `entrypoint=cli`, `status=idle`. Same session id,
  no fork. Works. **[obs]**
- **Remote Control, new:** `claude --remote-control launch-test` → new session `8fd912cb-…`; sessions file has the same
  keys plus `bridgeSessionId`; `name=launch-test-b6` (`nameSource=derived`, a suffix is added). **[obs]**
- **Resume + Remote Control:** `claude --resume f49ea345-… --remote-control launch-test` → same session id, `bridgeSessionId`
  present, window shows the old history and "/remote-control is active · Continue here, on your phone, or at <url>".
  `--help` does not mention the combination, but it works. **[obs]** No error text in any run.
- Where the RC link is written: the transcript `~/.claude/projects/<enc-cwd>/<id>.jsonl` gets a `type:"bridge-session"`
  record (`bridgeSessionId`, owner account/org uuids) and a `type:"system", subtype:"bridge_status"` record whose `url`
  and `content` hold the `https://claude.ai/code/session_…` link. The sessions file only has `bridgeSessionId`. (Link not
  copied here.)
- Not verified: the phone/web app side (that the session shows up and accepts messages), behaviour when the user already
  has the same session open in another terminal, and `--session-id <uuid>` for new sessions (a way to know the id before
  launch; untested).

## 4. Listing a folder's old sessions for a picker

Folder: `~/.claude/projects/<cwd with every non-alphanumeric char → '->/*.jsonl`
(`C:\Work\babajee-site` → `C--Work-babajee-site`). Per file: id = file name, last-modified = mtime, title = the last
`type:"ai-title"` record in the file tail (the same title Claude puts in the terminal tab), else the first `type:"user"`
record that is not `isMeta` and does not start with `<`. Read only the first and last 256 KB: these files can exceed
100 MB. `entrypoint` (`cli` vs `sdk-cli`) separates real terminals from `-p` jobs (Claude hides `-p` sessions from its
own picker). Example output for babajee-site (times UTC):

```
6 sessions in C--Work-babajee-site; title-like tail types: ai-title
2026-10-25 18:03  7deab5d8-bd37-4d80-a2b1-99cf7d4cc314  [cli]  Viewing project on phone over WiFi
2026-10-17 10:48  112d58cb-925a-4783-ae5f-8aea3557b307  [cli]  Local server
2026-10-17 01:45  044f1dc2-04cc-452b-94f3-a5e8351b1b9f  [cli]  Babajee 3D scroll landing
2026-10-03 18:52  b0f216ba-0e67-4fdb-9301-592d41480f37  [cli]  Baba night theme refinement
2026-09-28 10:36  ba0247ab-988a-4fb4-936f-e5316d6c8a5c  [cli]  Baba theme strip vertical thinning and sticky scroll
2026-09-26 18:18  1bfc21b2-1717-4499-b40b-d9f3144b51a5  [cli]  Sunshine and refined styles enhancement
```

The collector's `claudeSessionFile(id)` finds a transcript by id; a picker needs the reverse (cwd → dir), which is the
encoding above. Sessions currently open (`sessions/*.json` with that `sessionId`, as `terminals.mjs` already reads)
should be marked, since resuming one in a second window interleaves two writers in one transcript (see
`spike-remote-control.md`).

## 5. Cleanup done

Killed only my own windows (`taskkill /T /F` on their shells); removed `C:\Work\_launch-test`,
`~/.claude/projects/C--Work--launch-test`, the stale `sessions/4856.{json,key}` and plugin `.in_use/<pid>` markers left by
force-killed test pids, and temp result files. Collector (18236) and the five pre-existing claude processes untouched.
Left behind: a trust entry for `C:\Work\_launch-test` in `~/.claude.json` (not edited while other sessions use the file),
one "Reply with the word ok" line in `~/.claude/history.jsonl`, and two Remote Control sessions named `launch-test-*`
on the account, which should show as disconnected in the app.

Side note: force-killing a TUI with `/F` skips its cleanup, so its `sessions/<pid>.json` stays until something prunes it.
`terminals.mjs` already guards with pid + process start time.

## Recommendation

Feasible. Shape for a "Open terminal" action in the collector:

```js
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^CLAUDE(CODE$|_CODE_|_PID$|_EFFORT$|$)/.test(k)));
// args: ['--resume', uuid] and/or ['--remote-control', name]; validate uuid and name, folder from the known project list
const line = `/d /c start "Ada" /D "${folder}" cmd /k claude ${args.join(' ')}`;
spawn('cmd.exe', [line], { detached: true, windowsHide: false, stdio: 'ignore', shell: false, windowsVerbatimArguments: true, env }).unref();
```

`cmd start` honours the user's default terminal (falls back to a classic console if Windows Terminal is missing);
`wt.exe -w new -d <folder> --title Ada cmd /k claude ...` is the equivalent with less cmd parsing but depends on WT.
`cmd /k` keeps the window open if claude exits with an error. Then confirm by polling `~/.claude/sessions/*.json` for
`cwd` = folder (and `sessionId` for resume) with `startedAt` after the launch, and read the RC link from the transcript's
`bridge_status` record. Only offer folders that are already trusted (or tell the user the window will ask once), and warn
before resuming a session that is already open elsewhere.
