// Getting the 3D models to the page: from this device when it has them, else from the laptop in parts.
// What is kept on the device is sealed with the page's own key, and locking the page throws it away.
// While the art page is open the missing ones are fetched quietly, so that a model opens at once.
const CAP = 60e6, HELD = 3, AT_ONCE = 2;
const PER_MINUTE = 28, QUIET_PER_MINUTE = 16; // the relay drops the 31st request of a minute; the quiet work leaves room for his
const AGAIN_AFTER = 5 * 60e3;                 // a model that could not be fetched quietly is left alone for a while

const bytesOf = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const unzip = (packed) => new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
const stop = (message) => Object.assign(new Error(message), { final: true });

/** The browser's own database. Every call gives a promise; where there is none they all fail, and the page does without. */
export function deviceShelf(name = 'ada-models') {
  let opened = null;
  const db = () => (opened ||= new Promise((ok, no) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('data'); r.result.createObjectStore('list'); };
    r.onsuccess = () => ok(r.result); r.onerror = r.onblocked = () => no(r.error || new Error('no storage'));
  }).catch((e) => { opened = null; throw e; }));
  const tx = async (mode, fn) => {
    const t = (await db()).transaction(['data', 'list'], mode);
    return new Promise((ok, no) => { const out = fn(t.objectStore('data'), t.objectStore('list')); t.oncomplete = () => ok(out?.result); t.onerror = t.onabort = () => no(t.error || new Error('no storage')); });
  };
  return {
    get: (id) => tx('readonly', (data) => data.get(id)),
    put: (id, record, note) => tx('readwrite', (data, list) => { data.put(record, id); list.put({ id, ...note }, id); }),
    note: (id, note) => tx('readwrite', (data, list) => { list.put({ id, ...note }, id); }),
    list: () => tx('readonly', (data, list) => list.getAll()),
    remove: (id) => tx('readwrite', (data, list) => { data.delete(id); list.delete(id); }),
    clear: () => tx('readwrite', (data, list) => { data.clear(); list.clear(); }),
  };
}

/** feed: the page's sealed feed. shelf: where models are kept. */
export function modelStore({ feed, shelf = deviceShelf(), cap = CAP, saving = () => !!globalThis.navigator?.connection?.saveData, busy = () => false, pause = (ms) => new Promise((r) => setTimeout(r, ms)),
  held = HELD, unpack = unzip, ask = (job, part) => ({ type: 'swarm-picture', swarm: job.s.id, art: job.a.id, model: true, part }) }) {
  const memory = new Map(), jobs = new Map(), failed = new Map(), have = new Set(); // have: seen on the shelf, not looked at again
  let turns = 0, urgent = 0, quiet = false, usable = true, wanted = null;
  const keyOf = (s, a) => `${s.id}:${a.id}:${a.model.v}`, nameOf = (s, a) => feed.nameFor(`${s.id}|${a.id}`);
  const remember = (key, bytes) => { memory.delete(key); while (memory.size >= held) memory.delete(memory.keys().next().value); memory.set(key, bytes); };

  /** What the shelf has of this version, still packed, or null. An older version is thrown away. */
  async function stored(s, a) {
    try {
      const id = await nameOf(s, a), r = await shelf.get(id);
      if (!r) return null;
      let v = '', packed = null;
      try { v = new TextDecoder().decode(await feed.openBytes(r.v)); if (v === a.model.v) packed = await feed.openBytes(r.data); } catch { /* sealed with an older password, or damaged */ }
      if (!packed) { await shelf.remove(id); return null; }
      await shelf.note(id, { used: Date.now(), size: r.size }).catch(() => {});
      return packed;
    } catch { return null; }
  }
  async function keepIt(s, a, packed, turn) {
    try {
      const id = await nameOf(s, a), record = { v: await feed.sealBytes(new TextEncoder().encode(a.model.v)), data: await feed.sealBytes(packed), size: packed.byteLength };
      if (turn !== turns || packed.byteLength > cap) return;
      await shelf.put(id, record, { used: Date.now(), size: record.size });
      if (turn !== turns) { await shelf.clear(); return; }
      const all = (await shelf.list()).sort((x, y) => y.used - x.used); let sum = 0;
      for (const x of all) if ((sum += x.size) > cap) await shelf.remove(x.id);
    } catch { usable = false; /* no room, or no storage: everything else works as before */ }
  }

  /** Waits until this job may send its next request. */
  async function myTurn(job) {
    while (job.turn === turns && feed.isLive() && ((!job.urgent && (urgent || busy())) || feed.asked() >= (job.urgent ? PER_MINUTE : QUIET_PER_MINUTE))) await pause(400);
    if (job.turn !== turns) throw stop('Locked.');
  }
  /** One part, asked for up to three times. The pieces that did arrive are kept between the tries. */
  async function part(job, i, heard) {
    const keep = new Map();
    for (let go = 1; ; go++) {
      await myTurn(job);
      try {
        const x = await feed.ask(ask(job, i), { keep, heard });
        if (!x.ok) throw stop(`The laptop could not send it: ${x.err}.`);
        if (x.v !== job.a.model.v) throw stop('A newer one has just come in, so open it again.');
        return x;
      } catch (e) { if (e.final || go === 3 || !feed.isLive()) throw e; }
    }
  }
  /** All parts of one model, two at a time, put together. */
  async function parts(job) {
    const got = [], some = [];
    let n = 0;
    const say = () => job.hear(n ? Math.min(1, some.reduce((t, x) => t + (x || 0), 0) / n) : (some[0] || 0) * .2);
    const one = async (i) => {
      const x = await part(job, i, (f) => { some[i] = f; say(); });
      if (n && x.n !== n) throw new Error('The model came through damaged.');
      n = x.n; got[i] = bytesOf(x.d); some[i] = 1; say();
    };
    await one(0);
    let next = 1, broken = false;
    await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (next < n && !broken) await one(next++).catch((e) => { broken = true; throw e; }); }));
    return new Uint8Array(await new Blob(got).arrayBuffer());
  }
  async function fromLaptop(job) {
    for (let go = 1; ; go++) {
      const packed = await parts(job);
      try { return { packed, bytes: await unpack(packed) }; } catch { if (go === 2) throw new Error('The model came through damaged.'); }
    }
  }

  /** One fetch per model: whoever asks while it is under way joins it. */
  function load(s, a, { quietly = false, heard } = {}) {
    const key = keyOf(s, a);
    let job = jobs.get(key);
    if (!job) {
      job = { s, a, turn: turns, urgent: false, listeners: new Set(), hear: (x) => { for (const f of job.listeners) f(x); } };
      jobs.set(key, job);
      job.done = (async () => {
        const had = await stored(s, a);
        if (had) { const bytes = await unpack(had); if (job.turn !== turns) throw stop('Locked.'); return bytes; }
        const { packed, bytes } = await fromLaptop(job);
        if (job.turn !== turns) throw stop('Locked.');
        await keepIt(s, a, packed, job.turn);
        return bytes;
      })().finally(() => { if (jobs.get(key) === job) jobs.delete(key); if (job.urgent && job.turn === turns) urgent--; });
    }
    if (heard) job.listeners.add(heard);
    if (!quietly && !job.urgent) { job.urgent = true; urgent++; }
    return job.done;
  }

  return {
    /** The model of an entry, unpacked. heard: how far it is, 0 to 1. */
    async get(s, a, heard) {
      const key = keyOf(s, a);
      if (memory.has(key)) return memory.get(key);
      const turn = turns, bytes = await load(s, a, { heard });
      if (turn === turns) remember(key, bytes);
      return bytes;
    },
    /** The model if it is already here, in memory or on the device, else null. Nothing is asked of the laptop. */
    async peek(s, a) {
      const had = memory.get(keyOf(s, a)) || null;
      if (had) return had;
      const turn = turns, packed = await stored(s, a);
      if (!packed || turn !== turns) return null;
      try { return await unpack(packed); } catch { return null; }
    },
    /** Fetches what is missing, one model at a time, those with movements first. Call it as often as you like. */
    async fill(s, entries) {
      wanted = { s, entries: [...entries].sort((x, y) => (y.model.moves?.length ? 1 : 0) - (x.model.moves?.length ? 1 : 0) || x.id - y.id) };
      if (quiet) return;
      quiet = true;
      const turn = turns, seen = new Set();
      try {
        while (turn === turns && usable && !urgent && feed.isLive() && !saving()) {
          const { s: now, entries: l } = wanted, a = l.find((x) => { const k = keyOf(now, x); return !have.has(k) && !seen.has(k) && !(Date.now() - failed.get(k) < AGAIN_AFTER); });
          if (!a) break;
          const key = keyOf(now, a); seen.add(key);
          try {
            if (await stored(now, a)) { have.add(key); continue; }
            await shelf.list(); // nowhere to keep it: then there is no point
          } catch { usable = false; break; }
          await load(now, a, { quietly: true }).then(() => have.add(key), () => failed.set(key, Date.now()));
        }
      } finally { quiet = false; }
    },
    /** Locked: nothing of the models stays, not here and not on the device. */
    async clear() {
      turns++; urgent = 0; wanted = null; memory.clear(); jobs.clear(); failed.clear(); have.clear();
      await shelf.clear().catch(() => {});
    },
  };
}
