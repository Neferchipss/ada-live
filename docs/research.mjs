// The Research page: every research that became an artifact, grouped by what it's for.
import { esc, icon } from './draw.mjs?v=sm-57';

const day = (d) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

export function researchHtml(list = [], q = '', { heads = true, arrow = 'next' } = {}) {
  const want = q.trim().toLowerCase(), hit = list.filter((r) => !want || `${r.title} ${r.about} ${r.group}`.toLowerCase().includes(want));
  if (!hit.length) return `<p class="muted note">${list.length ? 'No research has that in it.' : 'No research here yet.'}</p>`;
  const groups = new Map();
  for (const r of hit) groups.set(r.group, [...(groups.get(r.group) || []), r]);
  const inner = (r) => `<b>${esc(r.title)}</b><span>${esc(r.about)}</span><small>${esc([day(r.day), r.url ? '' : 'its page is not up yet'].filter(Boolean).join(', '))}</small>`;
  return [...groups].map(([g, l]) => `${heads ? `<h2 class="part">${esc(g)}</h2>` : ''}<div class="papers">${l.map((r) => (r.url
    ? `<a class="paper" href="${esc(r.url)}" target="_blank" rel="noopener noreferrer"><div>${inner(r)}</div>${icon(arrow)}</a>`
    : `<div class="paper wait"><div>${inner(r)}</div></div>`)).join('')}</div>`).join('');
}
