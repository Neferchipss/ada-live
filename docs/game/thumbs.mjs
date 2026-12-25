// The small pictures of the art page: from this device when it has them, else from the laptop, several in one answer.
// They are fetched ahead, kept on the device sealed with the page's own key, and locking the page throws them away.
import { deviceShelf } from './models.mjs?v=sm-25';

const CAP = 40e6, AT_ONCE = 6, PER_MINUTE = 22;    // the relay drops the 31st request of a minute: room is left for his own
const AGAIN = 15e3, NONE_FOR = 3 * 60e3;           // after a lost answer, and after "there is no such picture"
const B64 = /^[A-Za-z0-9+/=]+$/;
const bytesOf = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

export function thumbStore({ feed, shelf = deviceShelf('ada-pictures'), cap = CAP, onChange = () => {}, now = () => Date.now(), pause = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const have = new Map(), looked = new Map(), failed = new Map(); // have: key -> { v, url }, looked: key -> the version the shelf was asked for
  let wanted = [], running = null, turns = 0, one = false, kept = true; // one: an older laptop, which sends one picture at a time
  const fresh = (x) => have.get(x.key)?.v === String(x.v);
  function hold(key, v, bytes, type) {
    const had = have.get(key);
    if (had) URL.revokeObjectURL(had.url);
    have.set(key, { v: String(v), url: URL.createObjectURL(new Blob([bytes], { type })) });
  }
  async function fromShelf(x, turn) {
    try {
      const id = await feed.nameFor(`pic|${x.key}`), r = await shelf.get(id);
      if (!r) return false;
      let bytes = null, note = null;
      try { note = JSON.parse(new TextDecoder().decode(await feed.openBytes(r.v))); bytes = await feed.openBytes(r.data); } catch { await shelf.remove(id); return false; }
      if (turn !== turns) return false;
      hold(x.key, note.v, bytes, note.type); // an older version is shown until the new one is here
      shelf.note(id, { used: now(), size: r.size }).catch(() => {});
      return note.v === String(x.v);
    } catch { return false; }
  }
  async function keepIt(key, v, bytes, type, turn) {
    if (!kept) return;
    try {
      const id = await feed.nameFor(`pic|${key}`), record = { v: await feed.sealBytes(new TextEncoder().encode(JSON.stringify({ v: String(v), type }))), data: await feed.sealBytes(bytes), size: bytes.byteLength };
      if (turn !== turns) return;
      await shelf.put(id, record, { used: now(), size: record.size });
      if (turn !== turns) { await shelf.clear(); return; }
      const all = (await shelf.list()).sort((a, b) => b.used - a.used); let sum = 0;
      for (const x of all) if ((sum += x.size) > cap) await shelf.remove(x.id);
    } catch { kept = false; /* no storage: the pictures are only kept while the page is open */ }
  }
  async function took(x, got, turn) {
    const data = got?.webp || got?.jpg;
    if (!data || !B64.test(data)) { failed.set(x.key, now() + NONE_FOR); return; }
    const bytes = bytesOf(data), type = got.webp ? 'image/webp' : 'image/jpeg';
    if (turn !== turns) return;
    hold(x.key, x.v, bytes, type); onChange();
    await keepIt(x.key, x.v, bytes, type, turn);
  }
  const cmdOf = ([a, b, c]) => (a ? { art: a, round: b, pic: c } : { task: b });
  async function ask(batch, turn) {
    const swarm = batch[0].swarm;
    if (!one) {
      const r = await feed.ask({ type: 'swarm-picture', swarm, thumbs: batch.map((x) => x.cmd) });
      if (turn !== turns) return;
      if (r.ok && Array.isArray(r.pics)) { for (let i = 0; i < batch.length; i++) await took(batch[i], r.pics[i], turn); return; }
      one = true;
    }
    const x = batch[0], r = await feed.ask({ type: 'swarm-picture', swarm, ...cmdOf(x.cmd) });
    if (turn === turns) await took(x, r.ok ? r : null, turn);
  }
  async function run(turn) {
    for (;;) {
      if (turn !== turns) return;
      // first everything this device already has: that needs no laptop
      const unread = wanted.find((x) => !fresh(x) && looked.get(x.key) !== String(x.v));
      if (unread) { looked.set(unread.key, String(unread.v)); if (await fromShelf(unread, turn) || have.has(unread.key)) onChange(); continue; }
      const missing = wanted.filter((x) => !fresh(x) && !(failed.get(x.key) > now()));
      if (!missing.length || !feed.isLive()) return;
      if (feed.asked() >= PER_MINUTE) { await pause(1000); continue; }
      const batch = missing.filter((x) => x.swarm === missing[0].swarm).slice(0, one ? 1 : AT_ONCE);
      try { await ask(batch, turn); } catch { if (turn !== turns) return; for (const x of batch) failed.set(x.key, now() + AGAIN); }
    }
  }
  const pump = () => { if (!running) { const mine = run(turns).finally(() => { if (running === mine) running = null; }); running = mine; } };

  return {
    src: (key) => have.get(key)?.url || '',
    has: (key, v) => have.get(key)?.v === String(v),
    /** Everything the page would like to show, the most wanted first: { key, v, swarm, cmd: [art, round, pic] or [0, task] }. Call it as often as you like. */
    want(list) { wanted = list; pump(); },
    /** Still fetching? Then the quiet work on the models waits. */
    busy: () => !!running && feed.isLive() && wanted.some((x) => !fresh(x) && !(failed.get(x.key) > now())),
    /** A picture the page made itself, from a model. */
    async keep(key, v, blob) { const turn = turns, bytes = new Uint8Array(await blob.arrayBuffer()); if (turn !== turns) return; hold(key, v, bytes, blob.type); onChange(); await keepIt(key, v, bytes, blob.type, turn); },
    /** Looks on the device only: true when this version is there. */
    async recall(key, v) { if (have.get(key)?.v === String(v)) return true; return fromShelf({ key, v }, turns); },
    idle: () => running || Promise.resolve(),
    /** Locked: no picture stays, not here and not on the device. */
    async clear() {
      turns++; wanted = []; running = null; one = false;
      for (const x of have.values()) URL.revokeObjectURL(x.url);
      have.clear(); looked.clear(); failed.clear();
      await shelf.clear().catch(() => {});
    },
  };
}
