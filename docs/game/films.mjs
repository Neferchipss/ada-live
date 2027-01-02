// Playing films: each is fetched in parts when he presses play, kept on the device sealed like the models, and only one plays at a time.
import { deviceShelf, modelStore } from './models.mjs?v=sm-44';
import { filmOf } from '../devlog.mjs?v=sm-44';

const HELD = 6; // films ready to play at once; older ones come from the device again

/** onChange: a film arrived or failed. onHeard: one is a little further on its way. */
export function filmStore({ feed, shelf = deviceShelf('ada-films'), onChange = () => {}, onHeard = () => {}, urlOf = (bytes) => URL.createObjectURL(new Blob([bytes], { type: 'video/mp4' })), forget = (u) => URL.revokeObjectURL(u) }) {
  const store = modelStore({ feed, shelf, cap: 250e6, held: 1, unpack: async (b) => b, ask: (job, part) => ({ type: 'swarm-picture', swarm: job.s.id, video: job.a.id, part }) });
  const all = new Map(); let turn = 0; // all: project, thing and version -> { state, url, words, share }
  const keyOf = (s, x) => `${s.id}:${x.id}:${x.video}`;
  return {
    state: (s, x) => all.get(keyOf(s, x)) || null,
    /** He pressed play. Gives true when it has just come and should start. */
    async play(s, x) {
      const key = keyOf(s, x), had = all.get(key), mine = turn;
      if (had && had.state !== 'failed') return had.state === 'here';
      const f = { state: 'coming', url: '', words: '', share: 0 };
      all.delete(key); all.set(key, f); onChange();
      try {
        const bytes = await store.get(s, filmOf(x), (share) => { f.share = share; onHeard(); });
        if (mine !== turn) return false;
        f.url = urlOf(bytes); f.state = 'here';
        const ready = [...all].filter(([, y]) => y.state === 'here');
        for (const [k, y] of ready.slice(0, Math.max(0, ready.length - HELD))) { forget(y.url); all.delete(k); }
      } catch (e) {
        if (mine !== turn) return false;
        f.state = 'failed'; f.words = `${e.message || 'It could not be fetched.'} Press play to try again.`;
      }
      onChange();
      return f.state === 'here';
    },
    /** Locked: no film stays, not here and not on the device. */
    async clear() { turn++; for (const f of all.values()) if (f.url) forget(f.url); all.clear(); await store.clear(); },
  };
}
