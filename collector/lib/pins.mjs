// Folders and projects pinned to the top of the Projects page. Kept on the laptop, so every device shows the same ones.
import fs from 'node:fs';
import path from 'node:path';
import { normPath } from './util.mjs';
import { STATE_DIR } from './config.mjs';

const FILE = path.join(STATE_DIR, 'pins.json');
const MAX = 60;

export function readPins(file = FILE) {
  try { const l = JSON.parse(fs.readFileSync(file, 'utf8')); return Array.isArray(l) ? l.filter((p) => typeof p === 'string').slice(0, MAX) : []; } catch { return []; }
}

/** Only a listed project, or a folder that holds one, can be pinned. Taking a pin off always works. */
export function setPin(cmd, { projects, root, file = FILE }) {
  if (typeof cmd.path !== 'string' || !cmd.path || cmd.path.length > 400 || typeof cmd.on !== 'boolean') return { ok: false, err: 'bad pin' };
  const want = normPath(cmd.path), pins = readPins(file), rest = pins.filter((p) => normPath(p) !== want);
  if (cmd.on) {
    const known = projects.some((p) => normPath(p.path) === want || normPath(p.path).startsWith(want + path.sep));
    if (!known || !want.startsWith(normPath(root) + path.sep)) return { ok: false, err: 'that folder is not in the list' };
    if (rest.length >= MAX) return { ok: false, err: `at most ${MAX} pins` };
    rest.push(want);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.new`, JSON.stringify(rest));
  fs.renameSync(`${file}.new`, file);
  return { ok: true };
}
