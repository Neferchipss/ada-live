// The Research page's list: one line per research, kept by hand in ~/.ada-viewer/research.json. Newest first.
import fs from 'node:fs';
import path from 'node:path';
import { STATE_DIR } from './config.mjs';

const FILE = path.join(STATE_DIR, 'research.json');
const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

/** Only links to Claude artifacts are passed on; an entry without one is shown as waiting for its page. */
export function readResearch(file = FILE) {
  let l; try { l = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return []; }
  if (!Array.isArray(l)) return [];
  return l.map((r) => ({ title: str(r?.title, 90), about: str(r?.about, 240), group: str(r?.group, 40) || 'Other', day: /^\d{4}-\d\d-\d\d$/.test(r?.day) ? r.day : '', url: /^https:\/\/claude\.ai\/artifact\/[\w-]+$/.test(r?.url) ? r.url : '' }))
    .filter((r) => r.title).sort((a, b) => b.day.localeCompare(a.day)).slice(0, 120);
}
