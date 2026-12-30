// The films of the diary and of single pieces. ada-swarm keeps them as videos/t12.mp4 (made by whoever built piece 12) and
// videos/d3.mp4 (put into the diary by hand). The page asks for one when he presses play, in parts, each sealed like a picture.
import fs from 'node:fs';
import path from 'node:path';

const PART = 250_000, MOST_PARTS = 16, LARGE = 14_000_000;
let known = []; // the swarms of the last look, for answering at once
export const rememberFilms = (swarms) => { known = swarms; };

/** What the page was told about something it can show: { video, picture }, or null. */
function shown(s, id) {
  if (!s || typeof id !== 'string' || !/^[td]\d{1,6}$/.test(id)) return null;
  return (s.devlog || []).flatMap((d) => d.shows || []).find((x) => x.id === id) || (id[0] === 't' && s.tasks?.find((t) => t.id === Number(id.slice(1)))) || null;
}
/** The file that stands for it on the page: its film, or else its picture. The page only sends its name in the list; the file's name is made here. */
export function showFile(s, id, home) {
  const x = shown(s, id);
  return x?.video ? path.join(home, 'projects', s.id, 'videos', `${id}.mp4`) : x?.picture ? path.join(home, 'projects', s.id, 'pictures', `${id}.png`) : null;
}
/** One part of a film: { video: 't12', part: 0 }. v: which film it is, n: how many parts there are. */
export async function filmPart({ swarm, video, part }, { swarms, home }) {
  const s = swarms.find((x) => x.id === swarm), file = shown(s, video)?.video ? showFile(s, video, home) : null;
  if (!file) return { ok: false, err: 'no such film' };
  let f;
  try {
    f = await fs.promises.open(file, 'r');
    const st = await f.stat(), size = Math.max(PART, Math.ceil(st.size / MOST_PARTS)), n = Math.max(1, Math.ceil(st.size / size));
    if (!st.size || st.size > LARGE) return { ok: false, err: 'the film is too large' };
    if (!Number.isSafeInteger(part) || part < 0 || part >= n) return { ok: false, err: 'no such part' };
    const b = Buffer.alloc(Math.min(size, st.size - part * size)), { bytesRead } = await f.read(b, 0, b.length, part * size);
    return bytesRead === b.length ? { ok: true, v: String(Math.round(st.mtimeMs)), n, d: b.toString('base64') } : { ok: false, err: 'the film is just being replaced' };
  } catch { return { ok: false, err: 'the film could not be read' }; } finally { await f?.close(); }
}
/** The same from the last look. null: not asked for, or not known yet. */
export const knownFilm = (cmd, home) => (cmd?.video != null && known.some((s) => s.id === cmd.swarm) ? filmPart(cmd, { swarms: known, home }) : null);
