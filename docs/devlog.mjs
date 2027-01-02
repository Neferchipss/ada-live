// The devlog of a project's own page: one entry a day, the newest first, with a large picture or film and the others below it.
// The days come from the swarm (`devlog`); every word from them goes through esc().
import { esc, icon } from './draw.mjs?v=sm-41';

const list = (x) => (Array.isArray(x) ? x : []);
const ID = /^[td]\d{1,6}$/, DAY = /^\d{4}-\d\d-\d\d$/;
/** The days that can be shown, with only what has a picture or a film. */
export const daysOf = (s) => list(s?.devlog).filter((d) => DAY.test(d?.day || '')).map((d) => ({ ...d, shows: list(d.shows).filter((x) => ID.test(x?.id || '') && (x.video || x.picture)) }));
/** What the picture store needs to ask for the still of something shown. */
export const stillOf = (s, x) => ({ key: `${s.id}:show:${x.id}`, v: x.video || x.picture, swarm: s.id, cmd: x.id });
/** The film of something shown, as the store that fetches things in parts knows it. */
export const filmOf = (x) => ({ id: x.id, model: { v: String(x.video) } });

function dateHtml(day) {
  const [y, m, d] = day.split('-').map(Number), t = new Date(y, m - 1, d), say = (o) => esc(t.toLocaleDateString('en-IN', o));
  return `<time class="d-date" datetime="${esc(day)}"><b>${d}</b><span>${say({ month: 'long' })}</span><span>${say({ weekday: 'long' })}</span></time>`;
}
/** The large place. film: { state: 'coming' | 'here' | 'failed', url, words } or nothing yet. */
export function stageHtml(x, src, film, live) {
  if (!x) return '';
  const says = esc(x.says || ''), pic = src ? `<img src="${esc(src)}" alt="">` : '';
  if (!x.video) return `<div class="film">${pic}</div>`;
  if (film?.state === 'here') return `<div class="film"><video src="${esc(film.url)}" controls playsinline preload="auto" data-playing="${esc(x.id)}" aria-label="${says}"></video></div>`;
  const words = film?.state === 'coming' ? 'Fetching the film from the laptop…' : film?.state === 'failed' ? film.words : live ? '' : 'It plays when the laptop is connected.';
  return `<button type="button" class="film" data-film="${esc(x.id)}" aria-label="Play: ${says}"${film?.state === 'coming' ? ' aria-busy="true"' : ''}>${pic}${film?.state === 'coming' ? '<span class="f-bar"><i></i></span>' : `<span class="f-play">${icon('play')}</span>`}${words ? `<span class="f-say" role="status">${esc(words)}</span>` : ''}</button>`;
}
/** The small ones below, when there is more than one. src: an entry -> its picture. */
export const choicesHtml = (d, on, src) => (d.shows.length < 2 ? '' : d.shows.map((x) => { const pic = src(x); return `<li><button type="button" data-show="${esc(d.day)}|${esc(x.id)}" aria-pressed="${x.id === on?.id}"><span class="shot${x.video ? ' moves' : ''}">${pic ? `<img src="${esc(pic)}" alt="">` : ''}</span><span>${esc(x.says || '')}</span></button></li>`; }).join(''));
/** The days themselves. The pictures and films are drawn into them later, so that a film that plays is never touched. */
export const pageHtml = (s, days) => `<header class="s-head"><h1>${esc(s.name)}</h1><p>What the game learned to do, day by day. The newest day comes first.</p></header>${days.length ? days.map((d) => `<article class="day" data-day="${esc(d.day)}">${dateHtml(d.day)}<div class="d-words"><h2>${esc(d.title)}</h2>${String(d.text || '').split(/\n+/).filter(Boolean).map((p) => `<p>${esc(p)}</p>`).join('')}${d.pieces > 0 ? `<p class="d-n">${Number(d.pieces) === 1 ? 'One piece' : `${Number(d.pieces)} pieces`} went into the game that day.</p>` : ''}</div>${d.shows.length ? '<div class="d-see"><div data-part="stage"></div><p class="d-says" data-part="says"></p><ol class="d-more" data-part="choices"></ol></div>' : ''}</article>`).join('') : '<p class="muted">No day has been written yet. The first one comes when a day is over.</p>'}`;
