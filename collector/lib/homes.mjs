// Claude logins on this PC: ~/.claude plus every ~/.claude-acctN (the CLAUDE_CONFIG_DIR of the claudeN launcher).
// Found by looking, so a new account shows up without touching a setting.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { safeReaddir } from './util.mjs';

/** [{ n, dir }], the default login first (n = 1), then by number. */
export function claudeHomes(home = os.homedir()) {
  const extra = safeReaddir(home)
    .map((e) => ({ n: Number(/^\.claude-acct(\d+)$/.exec(e.name)?.[1]), dir: path.join(home, e.name) }))
    .filter((h) => h.n)
    .sort((a, b) => a.n - b.n);
  return [{ n: 1, dir: path.join(home, '.claude') }, ...extra];
}

/** The <sub> folder of every login, once each: some logins link to the same folder. */
export function sharedDirs(sub, home = os.homedir()) {
  const seen = new Map();
  for (const h of claudeHomes(home)) {
    try {
      const real = fs.realpathSync(path.join(h.dir, sub));
      if (!seen.has(real.toLowerCase())) seen.set(real.toLowerCase(), real);
    } catch { /* this login has none */ }
  }
  return [...seen.values()];
}
