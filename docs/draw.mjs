// Drawings as SVG text: the swarm map, one project's workers, the chats map, rings, bars and the temperature line.
// Every value that comes from a snapshot goes through esc().
import { STAGES } from './model.mjs?v=sm-18';
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const icon = (n) => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const at = (n, x, y, s, color = '') => `<svg class="i" x="${x - s / 2}" y="${y - s / 2}" width="${s}" height="${s}" style="width:${s}px;height:${s}px${color ? `;color:${color}` : ''}"><use href="#i-${n}"/></svg>`;
export const fit = (s, px, per = 7.6) => { s = String(s ?? ''); const n = Math.max(4, Math.floor(px / per)); return s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s; };
export const mins = (ms) => { const m = Math.max(0, Math.round(ms / 60e3)); return m < 1 ? 'now' : m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h${m % 60 && m < 600 ? ` ${m % 60}` : ''}` : `${Math.round(m / 1440)} d`; };

/** An icon that fits a project's name; always the same one for the same project. */
const HINTS = [[/swarm/i, 'web'], [/dashboard|viewer|monitor|stat|live/i, 'gauge'], [/pump|dead|zombie|horror/i, 'skull'], [/game|cat|road|sim|play|unreal|godot/i, 'game'], [/engine|cad|3d|blender|houdini|rig|model/i, 'cube'], [/video|film|edit|motion|portfolio/i, 'film'], [/chat|bot|agent|ada\b/i, 'chat'], [/site|web|store|page|app/i, 'laptop'], [/visual|audio|music|sound/i, 'pulse']];
export const projectIcon = (name) => HINTS.find(([re]) => re.test(name || ''))?.[1] || 'folder';

const ring = (cx, cy, r, share, cls) => { const l = 2 * Math.PI * r; return share > 0 ? `<circle class="${cls}" cx="${cx}" cy="${cy}" r="${r}" stroke-dasharray="${(l * Math.min(1, share)).toFixed(1)} ${l.toFixed(1)}" transform="rotate(-90 ${cx} ${cy})"/>` : ''; };
const press = (attrs, label) => `${attrs} tabindex="0" role="button" aria-label="${esc(label)}"`;

/** Laptop, then every project, then its workers. */
export function swarmMap(sw, W, now) {
  const ph = W < 500, hx = ph ? 86 : 122, bx = ph ? 142 : 204, row = 42, wires = [], g = [];
  let y = 8;
  const hubs = sw.map((s) => { const n = Math.max(1, s.workersNow.length), c = { s, y, h: 30 + n * row + 22, m: y + 30 + (n * row) / 2 - 4 }; y += c.h; return c; });
  const rm = hubs.reduce((a, c) => a + c.m, 0) / (hubs.length || 1);
  for (const { s, y: top, h, m } of hubs) {
    const on = s.workersNow.length > 0;
    wires.push(`<path class="${on ? 'past' : 'wire'}" d="M20 ${rm}C${hx - 24} ${rm} 30 ${m} ${hx} ${m}"/>`);
    let o = `<g ${press(`class="go1${on ? '' : ' off'}" data-swarm="${esc(s.id)}"`, `${s.name}, ${s.counts.done} of ${s.counts.total} done, ${s.workersNow.length} workers`)}><text class="pn" x="${bx - 14}" y="${top + 18}">${esc(fit(s.name, W - bx - 60, 9.5))}</text><text x="${W}" y="${top + 18}" text-anchor="end">${s.state === 'finished' ? 'done' : `${s.counts.done} of ${s.counts.total}`}</text>`;
    s.workersNow.forEach((w, i) => {
      const wy = top + 30 + i * row + 17, side = [w.login, w.since ? mins(now - w.since) : ''].filter(Boolean).join(', ');
      o += `<path class="past" d="M${hx} ${m}C${hx + 34} ${m} ${bx - 36} ${wy} ${bx - 14} ${wy}"/><rect x="${bx - 14}" y="${wy - 14}" width="28" height="28" rx="8" fill="#f3ece4"/>${at('bot', bx, wy, 18, '#17151a')}<circle cx="${bx + 34}" cy="${wy}" r="13" fill="#d0213a"/>${at(STAGES[w.stage][0], bx + 34, wy, 15, '#fff')}<text class="tk" x="${bx + 56}" y="${wy + 5}">${esc(fit(w.title, W - bx - 60 - (ph ? 0 : 125), 7.5))}</text>${ph ? '' : `<text x="${W}" y="${wy + 5}" text-anchor="end">${esc(side)}</text>`}`;
    });
    if (!on) o += `<text x="${bx - 14}" y="${m + 6}">${esc({ finished: `Finished ${mins(now - s.last)} ago`.replace('now ago', 'just now'), stopped: 'Not running', paused: 'Paused', held: 'On hold', running: s.merging.length ? 'Merging' : 'Getting ready' }[s.state])}</text>`;
    o += `<circle class="hub" cx="${hx}" cy="${m}" r="23"/>${ring(hx, m, 23, s.counts.total ? s.counts.done / s.counts.total : 0, 'arc')}${at(projectIcon(s.name), hx, m, 22)}<rect class="hit" x="${hx - 26}" y="${top}" width="${W - hx + 26}" height="${h - 8}"/></g>`;
    g.push(o);
  }
  return `<svg class="map" height="${y}">${wires.join('')}${g.join('')}<circle cx="20" cy="${rm}" r="20" fill="#f3ece4"/>${at('laptop', 20, rm, 22, '#17151a')}</svg>`;
}

/** One project: Ada hands each worker a task, it passes build, test and review, and everything meets at Merge. */
export function lanes(s, W, now) {
  const L = s.workersNow, n = L.length;
  if (!n) return '';
  const H = 92, top = 30, x0 = 20, x1 = W - 20, mid = top + (H * n) / 2 - 8, small = W < 500, w0 = small ? 70 : 92, s0 = small ? 134 : 178, s1 = W - (small ? 76 : 112), sx = (i) => s0 + ((s1 - s0) * i) / 2, g = [];
  const Y = (k) => top + H * k + 36;
  L.forEach((l, k) => { const y = Y(k), a = `M${x0} ${mid}C${x0 + 30} ${mid} ${w0 - 40} ${y} ${w0} ${y}`; g.push(`<path class="wire" d="${a}L${s1} ${y}C${s1 + 40} ${y} ${x1 - 32} ${mid} ${x1} ${mid}"/><path class="past" d="${a}L${sx(l.stage)} ${y}"/>`); });
  L.forEach((l, k) => {
    const y = Y(k), word = l.fixing ? 'Fixing' : STAGES[l.stage][1], time = l.since ? ` ${mins(now - l.since)}` : '';
    g.push(`<g ${press(`class="go1" data-task="${l.id}"`, `Worker ${k + 1}, ${l.title}: ${word}${time}`)}><text class="nm" x="${w0 - 16}" y="${y - 27}"><tspan style="fill:var(--muted);font-weight:400">Worker ${k + 1}</tspan><tspan dx="8">${esc(fit(l.title, W - w0 - 60, 8))}</tspan></text><rect x="${w0 - 16}" y="${y - 16}" width="32" height="32" rx="9" fill="#f3ece4"/>${at('bot', w0, y, 20, '#17151a')}`);
    STAGES.forEach(([ic], i) => {
      const c = i < l.stage ? 'd' : i === l.stage ? 'n' : '', x = sx(i);
      g.push(`${c === 'n' ? `<circle class="halo" cx="${x}" cy="${y}" r="16"/>` : ''}<circle class="st ${c}" cx="${x}" cy="${y}" r="15"/>${at(ic, x, y, 17, c === 'n' ? '#fff' : c === 'd' ? 'var(--text)' : 'var(--muted)')}`);
      if (c === 'n') g.push(`<text class="on" text-anchor="${i === 2 ? 'end' : 'middle'}" x="${i === 2 ? x + 4 : x}" y="${y + 32}">${word}${time}</text>`);
    });
    g.push(`<rect class="hit" x="${w0 - 18}" y="${y - 44}" width="${s1 - w0 + 36}" height="${H - 8}"/></g>`);
  });
  const m = s.merging.length;
  g.push(`<circle cx="${x0}" cy="${mid}" r="20" fill="#f3ece4"/><text x="${x0}" y="${mid + 6}" text-anchor="middle" style="fill:#17151a;font-weight:700;font-size:17px">A</text><circle cx="${x1}" cy="${mid}" r="20" fill="${m ? '#d0213a' : '#17151a'}" stroke="${m ? '#d0213a' : '#f3ece4'}" stroke-width="2"/>${at('merge', x1, mid, 20, '#fff')}<text x="0" y="${mid + 40}">Ada</text><text class="${m ? 'on' : ''}" text-anchor="end" x="${W}" y="${mid + 40}">${m ? `Merging ${m}` : 'Merge'}</text>`);
  return `<svg class="map" height="${top + H * n}">${g.join('')}</svg>`;
}

const CHAT_ICON = { work: 'pulse', wait: 'hand', idle: 'dots', done: 'check' };
export const chatIcon = (state) => CHAT_ICON[state] || 'chat';
/** Laptop, then project, then the chats open in it. */
export function chatMap(ch, W, now) {
  const ph = W < 500, hx = ph ? 86 : 122, bx = ph ? 142 : 204, row = 54, wires = [], g = [];
  let y = 8;
  const hubs = [...new Set(ch.map((c) => c.project || 'Other'))].map((name) => { const l = ch.filter((c) => (c.project || 'Other') === name), z = { name, l, y, m: y + 30 + (l.length * row) / 2 - 6 }; y += 48 + l.length * row; return z; });
  const rm = hubs.reduce((a, z) => a + z.m, 0) / (hubs.length || 1);
  for (const z of hubs) {
    wires.push(`<path class="past" d="M20 ${rm}C${hx - 24} ${rm} 30 ${z.m} ${hx} ${z.m}"/>`);
    let o = `<text class="pn" x="${bx - 14}" y="${z.y + 18}">${esc(fit(z.name, W - bx, 9.5))}</text>`;
    z.l.forEach((c, i) => {
      const cy = z.y + 30 + i * row + 19, wait = c.state === 'wait', work = c.state === 'work', edge = work ? '#d0213a' : wait ? '#f0a43a' : '#4b4451', pct = c.context?.pct;
      const time = c.lastAt ? mins(now - c.lastAt) : '', line = [c.agent === 'codex' ? 'Codex' : 'Claude', work ? 'working' : wait ? `waiting ${time}` : `quiet ${time}`].join(', ');
      wires.push(`<path class="${c.state === 'idle' ? 'wire' : 'past'}" d="M${hx} ${z.m}C${hx + 34} ${z.m} ${bx - 36} ${cy} ${bx - 14} ${cy}"/>`);
      o += `<g ${press(`class="go1" data-chat="${esc(c.agent)}|${esc(c.session)}"`, `${c.title}, ${line}`)}><circle cx="${bx + 2}" cy="${cy}" r="16" fill="${work ? '#d0213a' : '#0b0a0c'}" stroke="${edge}" stroke-width="2"/>${at(CHAT_ICON[c.state], bx + 2, cy, 18, work ? '#fff' : wait ? '#f0a43a' : '#a39aa8')}<text class="tk" style="font-size:15px;font-weight:500" x="${bx + 30}" y="${cy - 3}">${esc(fit(c.title, W - bx - 34 - (ph ? 0 : 125), 8.2))}</text><text${wait ? ' class="am"' : ''} x="${bx + 30}" y="${cy + 15}">${esc(line)}</text>`;
      if (!ph && Number.isFinite(pct)) o += `<text x="${W}" y="${cy - 3}" text-anchor="end">${pct}% memory used</text><rect x="${W - 90}" y="${cy + 7}" width="90" height="5" rx="2.5" fill="#2c2830"/><rect x="${W - 90}" y="${cy + 7}" width="${0.9 * Math.min(100, pct)}" height="5" rx="2.5" fill="${pct >= 80 ? '#f0a43a' : '#f3ece4'}"/>`;
      o += `<rect class="hit" x="${bx - 16}" y="${cy - 24}" width="${W - bx + 16}" height="48"/></g>`;
    });
    g.push(`${o}<circle class="hub" cx="${hx}" cy="${z.m}" r="23"/>${at(projectIcon(z.name), hx, z.m, 22)}`);
  }
  return `<svg class="map" height="${y}">${wires.join('')}${g.join('')}<circle cx="20" cy="${rm}" r="20" fill="#f3ece4"/>${at('laptop', 20, rm, 22, '#17151a')}</svg>`;
}

export const progressRing = (share, name, quiet) => `<svg class="r" viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="21" class="r0"/>${ring(24, 24, 21, share, quiet ? 'r1 q' : 'r1')}${at(projectIcon(name), 24, 24, 20)}</svg>`;

export function loginRing(l) {
  const c = (r, w, cls) => (w ? `<circle cx="32" cy="32" r="${r}"/>${ring(32, 32, r, w.pct / 100, cls)}` : '');
  const main = l.session || l.weekly;
  return `<svg viewBox="0 0 64 64" role="img" aria-label="${esc(l.name)}: ${l.session ? `5-hour ${l.session.pct}%, ` : ''}${l.weekly ? `weekly ${l.weekly.pct}%` : 'not known'}">${l.known ? c(29, l.session, 'a') + c(21.5, l.weekly, 'w') : '<circle cx="32" cy="32" r="29"/>'}<text x="32" y="37">${main ? `${main.pct}%` : '–'}</text></svg>`;
}

/** Bars with a name under each. The highest and the last one carry their number; the rest show it on touch. */
export function bars(rows, W, unit = '', H = 120, days = true) {
  const max = Math.max(1, ...rows.map((r) => r[1])), st = W / rows.length, bw = Math.min(30, st - 8), top = rows.findIndex((r) => r[1] === max);
  return `<svg height="${H + 24}" role="img" aria-label="${esc(rows.map((r) => r.join(' ')).join(', '))}"><path d="M0 ${H}H${W}" stroke="#3a343f"/>${rows.map(([name, n], i) => {
    const h = (n / max) * (H - 24), x = st * i + (st - bw) / 2, y = H - h, r = Math.min(4, h), last = days && i === rows.length - 1, named = days ? i === top || last : rows.length <= 7 || i === top;
    return `<g data-tip="${esc(`${name}: ${n}${unit ? ` ${unit}` : ''}`)}" data-x="${(st * i + st / 2).toFixed(1)}" data-y="${y.toFixed(1)}"><rect x="${st * i}" y="0" width="${st}" height="${H}" fill="transparent"/>${n ? `<path class="bar1${last ? ' now' : ''}" d="M${x} ${H}V${y + r}q0-${r} ${r}-${r}h${bw - 2 * r}q${r} 0 ${r} ${r}V${H}z"/>` : ''}${n && named ? `<text class="v" text-anchor="middle" x="${x + bw / 2}" y="${y - 7}">${n}</text>` : ''}<text text-anchor="middle" x="${x + bw / 2}" y="${H + 19}">${esc(fit(name, st, 7))}</text></g>`;
  }).join('')}</svg>`;
}
export function miniBars(days) {
  const max = Math.max(1, ...days);
  return `<svg viewBox="0 0 86 28" preserveAspectRatio="none" width="100%" height="28" role="img" aria-label="${days.reduce((a, b) => a + b, 0)} saved changes in 14 days">${days.map((v, i) => { const h = v ? Math.max(3, (v / max) * 26) : 1; return `<rect class="${i === 13 ? 't' : ''}" x="${(i * 6.2).toFixed(1)}" y="${(27 - h).toFixed(1)}" width="4.2" height="${h.toFixed(1)}" rx="1"/>`; }).join('')}</svg>`;
}

/** The temperature line. Returns the drawing and where its points are, for the finger or mouse. */
export function tempLine(values, W, spanText, H = 150) {
  const R = 34, known = values.filter((v) => v != null);
  if (known.length < 2) return null;
  const lo = Math.min(40, ...known) - 2, hi = Math.max(90, ...known) + 2, x = (i) => (i * (W - R - 8)) / (values.length - 1), y = (v) => H - 6 - ((v - lo) / (hi - lo)) * (H - 18);
  let d = '', pen = false;
  values.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`; pen = true; });
  const top = values.indexOf(Math.max(...known)), last = values.findLastIndex((v) => v != null);
  return { points: values.map((v, i) => (v == null ? null : [x(i), y(v), v])), html: `<svg height="${H + 20}" role="img" aria-label="Graphics temperature, highest ${values[top]} degrees, now ${values[last]}">${[50, 70, 90].map((v) => `<path d="M0 ${y(v)}H${W - R}" stroke="#242127"/><text x="${W}" y="${y(v) + 4}" text-anchor="end">${v}°</text>`).join('')}<path d="${d}" fill="none" stroke="#f3ece4" stroke-width="2" stroke-linejoin="round"/><circle cx="${x(last)}" cy="${y(values[last])}" r="5" fill="#ee3a52" stroke="#0b0a0c" stroke-width="2"/><text class="v" text-anchor="middle" x="${Math.max(12, Math.min(W - R - 12, x(top)))}" y="${y(values[top]) - 9}">${values[top]}°</text><text x="0" y="${H + 16}">${esc(spanText)}</text><text x="${W - R}" y="${H + 16}" text-anchor="end">Now</text></svg>` };
}
