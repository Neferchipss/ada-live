// The movements of a 3D model: their plain names, the order of their buttons, which play only once, and how fast the
// ground passes under a model that walks. Nothing here needs a browser.

const NAMES = { idle: 'Stand still', walk: 'Walk', run: 'Run', lie: 'Lie down', 'lie down': 'Lie down', 'lie idle': 'Lie still', sit: 'Sit down', 'sit down': 'Sit down', 'sit idle': 'Sit still', scared: 'Startled', die: 'Die' };
const SIDE = /^(turn|left|right|back|backward|backwards|start|stop)\b/;

/** 'mixamo.com|run_fwd' is "Run fwd", 'Walk Turn Left' is "Walk, turn left". */
export function moveName(raw) {
  const words = String(raw).split('|').pop().replace(/([a-z])([A-Z0-9])/g, '$1 $2').replace(/[_.\-]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase()
    .replace(/ r$/, ' right').replace(/ l$/, ' left');
  if (!words) return 'Movement';
  if (NAMES[words]) return NAMES[words];
  const [first, ...rest] = words.split(' '), tail = rest.join(' '), [, stem, count] = /^(.*?)(?: (\d+))?$/.exec(words);
  if (count && NAMES[stem]) return `${NAMES[stem]} ${count}`;
  const text = SIDE.test(tail) ? `${NAMES[first] || first}, ${tail}` : words;
  return text[0].toUpperCase() + text.slice(1);
}

// standing first, then walking and running, then what one most likely wants to see
const ORDER = [/^stand still$/, /^walk$/, /^run$/, /^trot/, /^gallop/, /^eat/, /^drink/, /^lie/, /^sit/, /^jump/, /^attack/, /^bite/, /^(bark|roar)/, /^(sniff|look|shake|startled|scared)/, /walk/, /run/];
function rank(label) {
  const l = label.toLowerCase(), i = ORDER.findIndex((r) => r.test(l));
  return (i < 0 ? ORDER.length : i) + (/ \d+$|,|^(die|death)/.test(l) ? 40 : 0);
}
/** Every movement with its plain name, in the order of the buttons. No idle among them: standing still is added, as ''. */
export function moveList(moves) {
  const used = new Map(), all = (Array.isArray(moves) ? moves : []).map((name, at) => {
    let label = moveName(name); const n = (used.get(label) || 0) + 1; used.set(label, n);
    if (n > 1) label = `${label} (${n})`;
    return { name, label, at };
  });
  if (all.length && !all.some((m) => m.label === 'Stand still')) all.push({ name: '', label: 'Stand still', at: -1 });
  return all.sort((a, b) => rank(a.label) - rank(b.label) || a.at - b.at);
}
/** The movement in which the model just stands: its idle one, or '' for none. */
export const standing = (moves) => moveList(moves).find((m) => m.label === 'Stand still')?.name || '';
/** For the shelf: "walk, run, eat and 5 more". Standing still is not counted. */
export function movesInShort(moves, most = 3) {
  const l = moveList(moves).filter((m) => !/^stand still/i.test(m.label)).map((m) => m.label.toLowerCase());
  if (!l.length) return '';
  if (l.length > most) return `${l.slice(0, most).join(', ')} and ${l.length - most} more`;
  return l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0];
}

/** Walking and the like: the ground should pass underneath. */
export const travels = (name) => /walk|run|trot|gallop|crawl|sprint|jog/i.test(name) && !/jump|turn|idle/i.test(name);
/** Does this movement play only once? closed: its last pose is about its first one, which the name can overrule. */
export function playsOnce(name, closed) {
  const words = String(name).split('|').pop().replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_.\-\d]+/g, ' ').toLowerCase();
  if (/\b(die|dies|death|dead|jump|fall)/.test(words)) return true;
  if (/idle|walk|run|trot|gallop|crawl|swim|fly|breath/.test(words)) return false;
  if (/\b(lie|lay|sit|bite|attack|hit|bow|scared|startle|stand up|get up)/.test(words)) return true;
  return !closed;
}

const median = (l) => { const s = [...l].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
/**
 * How fast the ground passes under the feet: on a model that walks on the spot, a foot that stands moves towards its back.
 * times: seconds, bones: per bone one [x, y, z] per time, tall: the model's height. The speed is along Z: above 0 for a model
 * that looks along -Z, below 0 for one that looks the other way. 0 when it can't be told reliably, and then the floor stays still.
 */
export function footSpeed(times, bones, tall) {
  // A foot lifts and swings. What doesn't (a root on the floor, bobbing with the body) is none, and says nothing about the ground.
  const range = (b, c) => { const l = b.map((p) => p[c]); return { low: Math.min(...l), high: Math.max(...l) }; }, span = (r) => r.high - r.low;
  const moving = bones.map((b) => ({ b, ...range(b, 1) })).filter((x) => span(x) >= tall * .015 && span(range(x.b, 2)) >= tall * .05);
  const ground = Math.min(...moving.map((x) => x.low)), feet = [];
  for (const { b, low, high } of moving) {
    if (low - ground > tall * .12) continue; // too high to be a foot
    const down = low + Math.max((high - low) * .2, tall * .006), v = [];
    for (let i = 1; i < b.length; i++) if (b[i - 1][1] <= down && b[i][1] <= down) v.push((b[i][2] - b[i - 1][2]) / (times[i] - times[i - 1]));
    if (v.length < 3) continue;
    const speed = median(v);
    if (Math.abs(speed) > tall * .08 && v.filter((x) => x * speed > 0).length >= v.length * .7) feet.push(speed);
  }
  if (feet.length < 2) return 0;
  const speed = median(feet), agree = feet.filter((f) => f / speed > .6 && f / speed < 1.6).length;
  return agree >= 2 && agree >= feet.length * .6 ? speed : 0;
}
