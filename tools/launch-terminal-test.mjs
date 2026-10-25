#!/usr/bin/env node
// Spike helper (see tools/spike-launch-terminal.md): can a hidden, detached node process like the
// collector open a VISIBLE terminal window running a command in a chosen folder?
//   node tools/launch-terminal-test.mjs <method> <folder> <marker> [command...]
// It first re-spawns itself the way restart-collector.mjs starts the collector (detached, hidden,
// no console, stdio ignored), and that copy does the launch, so the test matches the real parent.
// Result (launcher pid, error) goes to %TEMP%\launch-test-<marker>.json. Methods:
//   start   cmd.exe /c start "<marker>" /D <folder> cmd /k <command>
//   wt      wt.exe -w new -d <folder> --title <marker> cmd /k <command>
//   ps      powershell.exe -NoExit -Command <command>   (cwd: folder, detached)
//   psnd    same as ps but not detached (child of the launcher)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(import.meta.url);
const [mode, ...rest] = process.argv.slice(2);

if (mode !== '--inner') {
  if (rest.length < 2) { console.error('usage: launch-terminal-test.mjs <start|wt|ps|psnd> <folder> <marker> [command...]'); process.exit(2); }
  spawn(process.execPath, [HERE, '--inner', mode, ...rest], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  console.log(`launcher started; result -> ${path.join(os.tmpdir(), `launch-test-${rest[1]}.json`)}`);
} else {
  const [method, folder, marker, ...cmd] = rest;
  const command = cmd.length ? cmd : ['echo', marker];
  const out = path.join(os.tmpdir(), `launch-test-${marker}.json`);
  // Drop the parent Claude's session vars (CLAUDECODE, CLAUDE_CODE_SESSION_ID, CLAUDE_CODE_CHILD_SESSION, messaging
  // socket/token...): inherited, they make the new TUI act as a child session (no sessions/<pid>.json, odd persistence).
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^CLAUDE(CODE$|_CODE_|_PID$|_EFFORT$|$)/.test(k)));
  const opts = { detached: true, windowsHide: false, stdio: 'ignore', shell: false, env };
  let file, args;
  // start: Node only quotes args with spaces, but start needs a quoted title, so build the line verbatim.
  if (method === 'start') { file = 'cmd.exe'; args = [`/d /c start "${marker}" /D "${folder}" cmd /k ${command.join(' ')}`]; opts.windowsVerbatimArguments = true; }
  else if (method === 'wt') { file = 'wt.exe'; args = ['-w', 'new', '-d', folder, '--title', marker, 'cmd', '/k', ...command]; }
  else if (method === 'ps' || method === 'psnd') {
    file = 'powershell.exe'; args = ['-NoExit', '-Command', command.join(' ')];
    opts.cwd = folder; if (method === 'psnd') opts.detached = false;
  } else { fs.writeFileSync(out, JSON.stringify({ error: `unknown method ${method}` })); process.exit(1); }
  const child = spawn(file, args, opts);
  child.on('error', (e) => { fs.writeFileSync(out, JSON.stringify({ method, error: String(e.message).slice(0, 200) })); process.exit(1); });
  child.on('spawn', () => {
    fs.writeFileSync(out, JSON.stringify({ method, launcherPid: process.pid, childPid: child.pid }));
    if (opts.detached) { child.unref(); process.exit(0); }
    // Non-detached: stay alive briefly so the window can be inspected while its parent lives.
    setTimeout(() => process.exit(0), 15000);
  });
}
