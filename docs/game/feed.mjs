// The sealed feed: opened in the browser with the password, live over the relay, or read every minute when that is down.
// It can also ask the laptop something. The laptop only acts on what the same key sealed.
const STORE_KEY = 'ada-live-key'; // the same place the main dashboard uses, so one sign-in opens both
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const toB64 = (buf) => { const u = new Uint8Array(buf); let bin = ''; for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(bin); };
const AES = { name: 'AES-GCM', length: 256 }, USE = ['decrypt', 'encrypt'];

export function openFeed({ config, onData, onState = () => {}, onLocked = () => {} }) {
  let key = null, salt = '', last = '', ws = null, live = false, sleeping = false, timer = null, again = null, wait = 2000, rawUntil = 0;
  const pending = new Map();

  async function derive(env, password) {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: b64(env.salt), iterations: env.iter }, base, AES, true, USE);
  }
  async function open(env, k = key) {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(env.iv) }, k, b64(env.ct));
    const bytes = env.gz ? await new Response(new Blob([plain]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : plain;
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  async function seal(obj) {
    const iv = crypto.getRandomValues(new Uint8Array(12)), ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(obj)));
    return { v: 1, kdf: 'pbkdf2-sha256', iter: 600000, salt, iv: toB64(iv), gz: false, ct: toB64(ct) };
  }
  const json = async (r) => { if (!r.ok) throw new Error(`feed ${r.status}`); return r.json(); };
  // GitHub's API is fresh but limited per hour; the raw address can be a few minutes behind and takes over then.
  async function read() {
    if (config.source === 'local') return json(await fetch(`${config.path}?t=${Date.now()}`, { cache: 'no-store' }));
    const { owner, repo, branch, file } = config;
    if (Date.now() > rawUntil) {
      const r = await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/${file}?ref=${branch}`, { cache: 'no-cache', headers: { Accept: 'application/vnd.github.raw+json' } });
      if (![403, 429].includes(r.status)) return json(r);
      rawUntil = Math.max(Number(r.headers.get('x-ratelimit-reset')) * 1000 || 0, Date.now() + 10 * 60e3);
    }
    return json(await fetch(`https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${file}?t=${Math.floor(Date.now() / 60e3)}`));
  }
  async function take(env) { if (env.iv === last) return; const next = await open(env); if (!key) return; last = env.iv; onData(next); }
  async function poll() {
    clearTimeout(timer);
    if (live || sleeping || !key) return;
    try { await take(await read()); } catch (e) { if (e.name === 'OperationError') { lock(); onLocked('That password no longer opens the feed.'); return; } }
    onState(live);
    timer = setTimeout(poll, (config.pollSec || 60) * 1000);
  }
  function connect() {
    clearTimeout(again);
    if (!config.relayUrl || ws || sleeping || !key) return;
    try { ws = new WebSocket(`${config.relayUrl.replace(/^http/, 'ws').replace(/\/$/, '')}/ws?role=viewer`); } catch { ws = null; return; }
    ws.onopen = () => { wait = 2000; live = true; clearTimeout(timer); onState(true); };
    ws.onmessage = async (ev) => { try { const env = JSON.parse(ev.data); if (env.m === 1) piece(await open(env)); else if (env.ct) await take(env); } catch (e) { console.warn('[feed]', e); } };
    ws.onclose = () => { const was = live; ws = null; live = false; if (!key) return; onState(false); if (was) poll(); again = setTimeout(connect, wait); wait = Math.min(wait * 2, 60e3); };
  }
  function drop() { clearTimeout(again); if (ws) { const w = ws; ws = null; w.onclose = null; w.close(); } live = false; }
  function piece(o) {
    const p = pending.get(o?.sv);
    if (!p || !Number.isInteger(o.i) || !Number.isInteger(o.n) || o.i < 0 || o.i >= o.n || o.n > 64) return;
    p.parts.set(o.i, String(o.d));
    if (p.parts.size < o.n) return;
    clearTimeout(p.timer); pending.delete(o.sv);
    try { p.ok(JSON.parse([...Array(o.n).keys()].map((i) => p.parts.get(i)).join(''))); } catch { p.no(new Error('The answer could not be read.')); }
  }
  /** Sends one request and waits for its answer, which comes back in sealed pieces. */
  function ask(cmd) {
    return new Promise((ok, no) => {
      if (!live || ws?.readyState !== 1 || !key) { no(new Error('The laptop is not connected right now.')); return; }
      const id = [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, '0')).join('');
      pending.set(id, { parts: new Map(), ok, no, timer: setTimeout(() => { pending.delete(id); no(new Error('The laptop did not answer.')); }, 15e3) });
      seal({ kind: 'cmd', ts: Date.now(), ...cmd, id }).then((x) => ws.send(JSON.stringify(x))).catch((e) => { clearTimeout(pending.get(id)?.timer); pending.delete(id); no(e); });
    });
  }
  function begin(data, env) { last = env.iv; onData(data); timer = setTimeout(poll, (config.pollSec || 60) * 1000); connect(); }
  async function unlock(password, remember) {
    const env = await read(), k = await derive(env, password), data = await open(env, k);
    key = k; salt = env.salt;
    if (remember) try { localStorage.setItem(STORE_KEY, JSON.stringify({ salt, k: toB64(await crypto.subtle.exportKey('raw', key)) })); } catch {}
    begin(data, env);
  }
  /** Opens with the remembered key. False when there is none, or it no longer fits. */
  async function restore() {
    let s = null;
    try { s = JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch {}
    if (!s) return false;
    const env = await read();
    if (env.salt !== s.salt) return false;
    try { const k = await crypto.subtle.importKey('raw', b64(s.k), 'AES-GCM', true, USE), data = await open(env, k); key = k; salt = s.salt; begin(data, env); return true; } catch { return false; }
  }
  function lock() {
    clearTimeout(timer); key = null; salt = ''; last = ''; drop();
    for (const p of pending.values()) { clearTimeout(p.timer); p.no(new Error('Locked.')); }
    pending.clear();
    try { localStorage.removeItem(STORE_KEY); } catch {}
  }
  function sleep(on) { sleeping = on; if (on) { clearTimeout(timer); drop(); } else { connect(); poll(); } }
  return { unlock, restore, lock, ask, sleep, isLive: () => live, isOpen: () => !!key };
}
