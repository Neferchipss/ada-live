// Listening to the voices of a character. One plays at a time, on one player for the whole page. A sample is fetched when he
// presses play or opens the entry, and kept on the device like the pictures: sealed, and gone when the page is locked.
import { deviceShelf } from './models.mjs?v=sm-34';
import { thumbStore } from './thumbs.mjs?v=sm-34';

const PER_MINUTE = 26, AGAIN = 30e3, JOIN = 6000; // the relay drops the 31st request of a minute; after a lost answer the quiet work waits. JOIN: a phone that was just woken needs a moment to reach the laptop
const B64 = /^[A-Za-z0-9+/=]+$/;
const bytesOf = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
/** A tenth of a second of nothing. An iPhone lets a player make sound later only when it was started inside the tap itself. */
const SILENCE = (() => {
  const n = 800, le = (x, size) => Array.from({ length: size }, (_, i) => String.fromCharCode((x >> (8 * i)) & 255)).join('');
  return `data:audio/wav;base64,${btoa(`RIFF${le(36 + n, 4)}WAVEfmt ${le(16, 4)}${le(1, 2)}${le(1, 2)}${le(8000, 4)}${le(8000, 4)}${le(1, 2)}${le(8, 2)}data${le(n, 4)}${'\x80'.repeat(n)}`)}`;
})();

/** onChange: something else is on a button now. onTime: the voice that plays is a little further. */
export function voicePlayer({ feed, shelf = deviceShelf('ada-voices'), onChange = () => {}, onTime = () => {}, sound = () => new Audio(), now = () => Date.now() }) {
  const clips = thumbStore({ feed, shelf, cap: 30e6 }), coming = new Map();
  let audio = null, on = null, turns = 0, opened = '', later = 0; // on: { key, v, state, words }, opened: the entry whose samples were fetched ahead
  const keyOf = (s, a, x) => `${s.id}:${a.id}:${x.id}`, mine = (s, a) => (on?.key.startsWith(`${s.id}:${a.id}:`) ? on : null);

  function player() {
    if (audio) return audio;
    audio = sound(); audio.preload = 'auto';
    audio.addEventListener('timeupdate', () => { if (on?.state === 'playing') onTime(); });
    audio.addEventListener('ended', () => { if (on?.state === 'playing' && audio.ended) { on = null; onTime(); onChange(); } });
    // a call, or the buttons of the headphones
    audio.addEventListener('pause', () => { if (on?.state === 'playing' && audio.paused && !audio.ended) { on.state = 'paused'; onChange(); } });
    audio.addEventListener('play', () => { if (on?.state === 'paused') { on.state = 'playing'; onChange(); } });
    return audio;
  }
  /** The page is still connecting when he presses: a little patience instead of an error. */
  async function joined() { for (const end = now() + JOIN; !feed.isLive() && now() < end;) await new Promise((r) => setTimeout(r, 150)); }
  /** One sample: from this device when it has this take, else from the laptop. */
  function fetchOne(s, a, x) {
    const key = keyOf(s, a, x), job = `${key}|${x.v}`, turn = turns;
    if (coming.has(job)) return coming.get(job);
    const p = (async () => {
      if (clips.has(key, x.v) || await clips.recall(key, x.v)) return;
      await joined();
      if (turn !== turns) throw new Error('Locked.');
      const r = await feed.ask({ type: 'swarm-picture', swarm: s.id, art: a.id, voice: x.id });
      if (turn !== turns) throw new Error('Locked.');
      if (!r.ok || !B64.test(r.mp3 || '')) throw new Error(`The laptop could not send it${r.err ? `: ${r.err}` : ''}.`);
      await clips.keep(key, x.v, new Blob([bytesOf(r.mp3)], { type: 'audio/mpeg' }));
    })().finally(() => { if (coming.get(job) === p) coming.delete(job); });
    coming.set(job, p);
    return p;
  }
  function fail(me, words) { if (on !== me) return; me.state = 'failed'; me.words = words; onChange(); }
  function go(me) {
    me.state = 'playing';
    Promise.resolve(player().play()).catch((e) => {
      if (on !== me || me.state !== 'playing' || e?.name === 'AbortError') return;
      if (e?.name !== 'NotAllowedError') { fail(me, 'This voice can’t be played here.'); return; }
      me.state = 'paused'; me.words = 'Press play once more.'; onChange(); // it is here now, so the next tap starts it at once
    });
  }
  function start(me) { player().src = clips.src(me.key); go(me); }
  function stop() { if (!on) return; on = null; audio?.pause(); onTime(); onChange(); }

  return {
    /** What a button does. Call it straight from the tap: the sound has to begin there. */
    press(s, a, x) {
      const key = keyOf(s, a, x), same = on?.key === key && on.v === x.v, p = player();
      if (same && on.state === 'playing') { on.state = 'paused'; p.pause(); onChange(); return; }
      if (same && on.state === 'coming') { stop(); return; }
      if (same && on.state === 'paused') { on.words = ''; go(on); onChange(); return; }
      p.pause();
      const me = on = { key, v: x.v, state: 'coming', words: '' };
      if (clips.has(key, x.v)) start(me);
      else {
        p.src = SILENCE; Promise.resolve(p.play()).catch(() => {});
        fetchOne(s, a, x).then(() => { if (on === me) { start(me); onChange(); } }, (e) => fail(me, e.message));
      }
      onTime(); onChange();
    },
    /** The samples of the entry he has opened, one after the other, so that each starts at once. Call it as often as you like. */
    async ahead(s, a, list) {
      const mark = `${s.id}:${a.id}:${list.map((x) => x.v)}`;
      if (opened === mark || now() < later) return;
      opened = mark;
      for (const x of list) {
        if (opened !== mark) return;
        if (!clips.has(keyOf(s, a, x), x.v) && feed.asked() >= PER_MINUTE) { opened = ''; return; }
        try { await fetchOne(s, a, x); } catch { if (opened === mark) { opened = ''; later = now() + AGAIN; } return; }
      }
    },
    /** '', coming, playing or paused */
    state: (s, a, x) => (on?.key === keyOf(s, a, x) && on.state !== 'failed' ? on.state : ''),
    /** Why the last one of this entry isn't playing, if there is something to say. */
    words: (s, a) => mine(s, a)?.words || '',
    /** How far the voice is, 0 to 1, and which one. */
    at: () => ({ key: on?.key || '', share: on && ['playing', 'paused'].includes(on.state) && audio?.duration > 0 && Number.isFinite(audio.duration) ? Math.min(1, audio.currentTime / audio.duration) : 0 }),
    stop,
    /** Another entry is shown: only its own voice may go on. start: how the keys of that entry begin. */
    only(start) { if (on && !on.key.startsWith(start)) stop(); },
    /** The window is closed. */
    leave() { opened = ''; stop(); },
    /** Locked: no sound stays, not here and not on the device. */
    async clear() { turns++; opened = ''; later = 0; coming.clear(); on = null; if (audio) { audio.pause(); audio.removeAttribute('src'); audio.load(); } await clips.clear(); },
  };
}
