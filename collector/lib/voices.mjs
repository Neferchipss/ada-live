// The voices of the art page: short samples a character's owner listens to and chooses from. ada-swarm keeps the files beside
// the pictures; the page gets their names with the snapshot, and the sound of one only when it asks for it, sealed like a picture.
import fs from 'node:fs';
import path from 'node:path';

const LARGE = 2_500_000;
const known = new Map(); // a project's folder in ada-swarm -> its entries as the last look found them, for answering at once
const fileOf = (root, art, letter) => path.join(root, 'art', `${Number(art)}-voice-${letter}.mp3`);
const text = (s, n) => (typeof s === 'string' ? s.slice(0, n) : '');

/** Notes on every entry which voices it has and what he said about them. kept: the entries as ada-swarm keeps them. */
export function withVoices(art, kept, root) {
  for (const x of kept) {
    const a = art.find((y) => y.id === x.id), v = x.voices;
    if (!a || !Array.isArray(v?.list)) continue;
    const list = v.list.filter((y) => /^[A-Z]$/.test(y?.id)).map((y) => {
      // v: which take it is, so that the page asks again only for a new one
      try { return { id: y.id, name: text(y.name, 40), about: text(y.about, 140), n: y.n, v: `${y.n}.${Math.round(fs.statSync(fileOf(root, x.id, y.id)).mtimeMs)}` }; } catch { return null; /* its file is gone */ }
    }).filter(Boolean), said = v.answer;
    if (list.length) a.voices = { n: v.n, line: text(v.line, 300), means: text(v.means, 300), list, answer: said ? { pick: said.pick ?? null, text: text(said.text, 600), at: said.at } : null };
  }
  known.set(path.resolve(root), art);
}
/** The sound of one voice: { art: 12, voice: 'B' }. The page only names what it was shown; the file's name is made here. */
export async function voiceSample({ art, voice }, { list, root }) {
  const x = Number.isSafeInteger(art) && typeof voice === 'string' && list?.find((a) => a.id === art)?.voices?.list.find((y) => y.id === voice);
  if (!x) return { ok: false, err: 'no such voice' };
  const b = await fs.promises.readFile(fileOf(root, art, x.id)).catch(() => null);
  return b?.length && b.length <= LARGE ? { ok: true, v: x.v, mp3: b.toString('base64') } : { ok: false, err: 'the sound could not be read' };
}
/** The same from the last look, without reading every project again. null: not asked for, or not known yet. */
export function knownVoice(cmd, home) {
  if (cmd?.voice == null) return null;
  const root = path.resolve(home, 'projects', String(cmd.swarm)), list = known.get(root);
  return list?.some((a) => a.id === cmd.art && a.voices?.list.some((y) => y.id === cmd.voice)) ? voiceSample(cmd, { list, root }) : null;
}
