#!/usr/bin/env node
// Starts the collector in the background unless one is already running. Runs at sign-in.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const running = () => execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command',
  "@(Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'collector[\\\\/]collect\\.mjs' }).Count"],
{ windowsHide: true, encoding: 'utf8', timeout: 120e3 }).trim();

if (running() !== '0') console.log('The collector is already running.');
else {
  const log = fs.openSync(path.join(os.homedir(), '.ada-viewer', 'collector.log'), 'w'); // what it says, or why it ended
  spawn(process.execPath, [path.join(ROOT, 'collector', 'collect.mjs')], { cwd: ROOT, detached: true, stdio: ['ignore', log, log], windowsHide: true }).unref();
  console.log('The collector was started.');
}
