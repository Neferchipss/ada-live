// The model at the top of an entry's window: it is there at once, next and previous are prepared beforehand, and everything
// that can be done with it is on or right under the picture. turntable.mjs does the drawing and is only loaded when needed.
import * as A from '../art.mjs?v=sm-53';
import { standing, travels } from '../moves.mjs?v=sm-53';

const KEPT = 'viewer-look', HINT = 'viewer-hint';
const PHONE_FLAT = '(orientation:landscape) and (max-height:500px) and (pointer:coarse)';
const read = (key, or) => { try { return JSON.parse(localStorage.getItem(key)) ?? or; } catch { return or; } };
const write = (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* then it lasts while the page is open */ } };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const keyOf = (s, a) => `${s.id}:${a.id}:${a.model.v}`;

/**
 * dialog: the entry window. data(): { s, l, kind } as the page has it now. models: where the bytes come from.
 * still(s, a): a picture of the entry the page already has. go(id): show another entry. put(el, html): the page's own drawing.
 */
export function viewer({ dialog, data, models, still, go, put, load = () => import('./turntable.mjs?v=sm-53') }) {
  const $ = (id) => dialog.querySelector(`#${id}`);
  const stage = $('v-stage'), at = $('v-at');
  const look = { light: 'day', look: 'colour', bones: false, person: false, ...read(KEPT, {}) };
  const calm = () => matchMedia('(prefers-reduced-motion:reduce)').matches;
  let studio = null, canvas = null, me = null, turns = 0, full = null, hint = 0, soon = 0, dragging = false, noThreeD = false, card = false; // card: it stands in a person's card. // me: the entry on the table, full: his own choice of large or not

  const say = (words) => { if ($('v-say').textContent !== words) $('v-say').textContent = words; };
  function progress(x) { const bar = $('v-bar'); bar.hidden = false; bar.style.setProperty('--done', x.toFixed(3)); bar.setAttribute('aria-valuenow', String(Math.round(x * 100))); }
  const icon = (name) => `<svg class="i" aria-hidden="true"><use href="#i-${name}"/></svg>`;

  /* ---------------- what the buttons show ---------------- */
  /** The row of colours, for an entry that has them. */
  function colours() {
    if (!me) return;
    put($('v-paint'), A.paintRowHtml(me.facts && !studio?.paints() ? [] : me.looks, me.dot, !!me.row));
    const names = $('v-names');
    names.hidden = !me.row;
    if (!me.row) return;
    names.style.gridTemplateColumns = `repeat(${me.row.cols}, 1fr)`; names.style.gridTemplateRows = `repeat(${me.row.rows}, 1fr)`;
    put(names, me.looks.map((x) => `<span><b>${esc(x.name)}</b></span>`).join(''));
  }
  function side(on) { me.row = studio.lineup(on ? me.looks.length : 0); stage.classList.toggle('row', !!me.row); unhint(); colours(); }
  function moves() {
    if (!me) return;
    const names = me.facts?.moves || me.moves;
    if (put($('v-moves'), A.movesRowHtml(names, me.move, !!me.facts)) || me.marked !== me.move) {
      me.marked = me.move;
      // the playing one stays in sight in its row
      const row = $('v-moves'), b = row.querySelector('[aria-pressed="true"]');
      if (b && (b.offsetLeft < row.scrollLeft || b.offsetLeft + b.offsetWidth > row.scrollLeft + row.clientWidth)) row.scrollLeft = b.offsetLeft - 12;
    }
    const can = !!names.length && !(me.facts && !me.move && !standing(names));
    $('v-line').classList.toggle('none', !can); $('v-play').hidden = !can || !me.facts;
    put($('v-play'), icon(me.paused ? 'play' : 'pause')); $('v-play').setAttribute('aria-label', me.paused ? 'Play' : 'Pause');
    $('v-slow').setAttribute('aria-pressed', String(!!me.slow));
  }
  function sheet(open = !$('v-sheet').hidden) {
    $('v-sheet').hidden = !open; $('v-look').setAttribute('aria-expanded', String(open));
    if (open) put($('v-sheet'), A.lookHtml(me?.facts, look));
  }
  const flat = () => matchMedia(PHONE_FLAT).matches;
  function large() {
    const on = !dialog.querySelector('#viewer').hidden && (full ?? (!card && flat()));
    dialog.classList.toggle('full', on);
    $('v-full').setAttribute('aria-pressed', String(on)); $('v-full').setAttribute('aria-label', on ? 'Back to the window' : 'Fill the screen'); put($('v-full'), icon(on ? 'small' : 'full'));
  }
  matchMedia(PHONE_FLAT).addEventListener?.('change', () => { full = null; large(); });
  function hinted() {
    const n = read(HINT, 0);
    if (n >= 2) return;
    write(HINT, n + 1);
    const touch = matchMedia('(pointer:coarse)').matches, el = $('v-hint');
    el.textContent = touch ? 'Drag to turn, pinch to come closer' : 'Drag to turn, scroll to come closer';
    el.hidden = false; clearTimeout(hint); hint = setTimeout(() => { el.hidden = true; }, 6000);
  }
  const unhint = () => { $('v-hint').hidden = true; };

  /* ---------------- the model ---------------- */
  async function theStudio() {
    const { makeStudio } = await load();
    if (studio) return studio;
    canvas = document.createElement('canvas'); canvas.tabIndex = 0;
    stage.prepend(canvas);
    studio = makeStudio(canvas, {
      calm,
      onTouch: unhint,
      onMove: (name) => { if (me) { me.move = name; moves(); } },
      onFrame: (x) => { if (!dragging) { const v = String(Math.round(x * 1000)); if (at.value !== v) at.value = v; } },
      onLost: () => { if (me) fail('The graphics stopped on this device.'); drop(); },
    });
    canvas.studio = studio; // for checking from outside
    studio.set(look);
    return studio;
  }
  function drop() { try { studio?.dispose(); } catch { /* it was gone already */ } canvas?.remove(); studio = canvas = null; }
  function fail(words) {
    stage.classList.remove('ready', 'waiting'); stage.classList.add('failed'); $('v-bar').hidden = true;
    say(words); $('v-again').hidden = noThreeD;
  }
  async function show(s, a, dot = 0) {
    const turn = ++turns, key = keyOf(s, a);
    stage.classList.remove('row'); $('v-names').hidden = true;
    me = { id: a.id, v: a.model.v, looks: A.looksOf(a), dot, row: null, moves: a.model.moves || [], facts: null, move: '', paused: false, slow: me?.slow || false, marked: null };
    stage.classList.remove('failed'); $('v-again').hidden = true; say(''); at.value = '0';
    const ready = studio?.ready(key);
    if (!ready) {
      // the asset's picture stands where the model will be
      const src = still(s, a);
      put($('v-still'), src ? `<img src="${src}" alt="">` : ''); stage.classList.remove('ready'); stage.classList.add('waiting');
      $('v-bar').hidden = true; say('Getting the model.');
    }
    const walk = !calm() && A.walkOf(me.moves);
    me.move = walk && travels(walk) ? walk : standing(me.moves);
    colours(); moves(); sheet();
    try {
      if (noThreeD) throw new Error('webgl');
      const bytes = ready ? null : await models.get(s, a, (x) => { if (turn === turns) progress(x); });
      if (turn !== turns) return;
      const t = await theStudio();
      if (!ready) await t.prepare(key, bytes, A.studioOf(a));
      if (turn !== turns) return;
      const names = a.model.moves?.length ? me.move : undefined;
      let facts = t.show(key, { intro: true, move: names });
      if (!facts) throw new Error('The model could not be opened.');
      t.dye(me.dot);
      if (!me.moves.length && facts.moves.length) { const own = !calm() && A.walkOf(facts.moves); me.move = t.move(own && travels(own) ? own : standing(facts.moves), 0); }
      // one who asks for no motion gets the model standing, and starts a movement himself
      me.facts = facts; me.paused = calm(); t.paused(me.paused); t.slow(me.slow);
      canvas.setAttribute('aria-label', `${a.title}, a 3D model. Shift and the arrow keys turn it, plus and minus bring it closer.`);
      stage.classList.remove('waiting'); stage.classList.add('ready'); say(''); colours(); moves(); sheet();
      hinted(); prepareNext(turn);
    } catch (e) {
      if (turn !== turns) return;
      const none = /webgl/i.test(e.message); noThreeD ||= none;
      fail(none ? 'This device can’t show 3D.' : /^(The|This|A|Locked)\b.*\.$/.test(e.message) ? e.message : 'The model could not be opened.');
    }
  }
  /** The next and the one before are read and made ready while he looks at this one. */
  function prepareNext(turn) {
    clearTimeout(soon);
    soon = setTimeout(async () => {
      const { s, l, kind } = data(), ids = A.modelOrder(l, kind, me?.id), i = ids.indexOf(me?.id);
      if (i < 0 || !studio) return;
      const near = [ids[(i + 1) % ids.length], ids[(i + ids.length - 1) % ids.length]].map((id) => l.find((a) => a.id === id)).filter((a) => a && a.id !== me.id);
      studio.keep([me.id, ...near.map((a) => a.id)].map((id) => keyOf(s, l.find((a) => a.id === id))));
      for (const a of near) {
        try { const bytes = await models.get(s, a); if (turn !== turns || !studio) return; await studio.prepare(keyOf(s, a), bytes, A.studioOf(a)); } catch { /* then it is loaded when he gets there */ }
        if (turn !== turns) return;
      }
    }, 350);
  }
  function step(by) {
    const { l, kind } = data(), ids = A.modelOrder(l, kind, me?.id), i = ids.indexOf(me?.id);
    if (i < 0 || ids.length < 2) return;
    go(ids[(i + by + ids.length) % ids.length]);
  }

  /* ---------------- the line under the picture ---------------- */
  at.addEventListener('input', () => { if (!studio || !me?.facts) return; dragging = true; me.paused = true; studio.seek(Number(at.value) / 1000); moves(); });
  at.addEventListener('change', () => { dragging = false; });

  // the wheel moves a long row of movements sideways
  $('v-moves').addEventListener('wheel', (e) => { const row = $('v-moves'); if (row.scrollWidth <= row.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return; e.preventDefault(); row.scrollLeft += e.deltaY; }, { passive: false });
  /* a swipe along the title goes to the next one */
  const head = $('v-head');
  let from = null;
  head.addEventListener('pointerdown', (e) => { from = e.pointerType === 'mouse' || e.target.closest('button') ? null : { x: e.clientX, y: e.clientY }; });
  head.addEventListener('pointerup', (e) => { if (!from) return; const dx = e.clientX - from.x, dy = e.clientY - from.y; from = null; if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1); });

  function tap(e) {
    const hit = (n) => e.target.closest(`[data-${n}]`);
    let b;
    if (!$('v-sheet').hidden && !e.target.closest('#v-sheet, [data-sheet]')) sheet(false);
    if ((b = hit('step'))) step(Number(b.dataset.step));
    else if (hit('again')) { const { s, l } = data(), a = l.find((x) => x.id === me?.id); if (a) show(s, a, me.dot); }
    else if (hit('full')) { full = !dialog.classList.contains('full'); large(); }
    else if (hit('sheet')) sheet($('v-sheet').hidden);
    else if ((b = hit('light'))) keep({ light: b.dataset.light });
    else if ((b = hit('shown'))) keep({ look: b.dataset.shown });
    else if ((b = hit('flip'))) keep({ [b.dataset.flip]: !look[b.dataset.flip] });
    else if (!studio || !me?.facts) return false;
    else if ((b = hit('view'))) studio.view(b.dataset.view);
    else if ((b = hit('paint'))) { me.dot = Number(b.dataset.paint); if (me.row) side(false); studio.dye(me.dot); colours(); }
    else if (hit('lineup')) side(!me.row);
    else if ((b = hit('move'))) { me.move = studio.move(b.dataset.move); me.paused = false; moves(); }
    else if (hit('play')) { me.paused = !me.paused; studio.paused(me.paused); moves(); }
    else if (hit('slow')) { me.slow = !me.slow; studio.slow(me.slow); moves(); }
    else return false;
    return true;
  }
  function keep(change) { Object.assign(look, change); write(KEPT, look); studio?.set(look); sheet(); }

  /** Keys, while the window shows a model. True when the key is used up. */
  function key(e) {
    if ($('viewer').hidden || e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('textarea, input:not([type=range])')) return false;
    const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (e.key === 'Escape') {
      if (!$('v-sheet').hidden) { sheet(false); $('v-look').focus(); } else if (dialog.classList.contains('full')) { full = false; large(); } else return false;
    } else if (arrow && e.target === at) return false;
    else if (arrow && e.shiftKey) studio?.turnBy(arrow[0] * -.2, arrow[1] * -.12);
    else if (arrow && arrow[0]) step(arrow[0]);
    else if (e.key === '+' || e.key === '=') studio?.zoomBy(.82);
    else if (e.key === '-') studio?.zoomBy(1.22);
    else if (['1', '2', '3', '4', '0'].includes(e.key)) studio?.view(['home', 'front', 'side', 'back', 'top'][Number(e.key)]);
    else if (e.key === ' ' && e.target === canvas && me?.facts) { me.paused = !me.paused; studio.paused(me.paused); moves(); }
    else if (e.key === 'f') { full = !dialog.classList.contains('full'); large(); }
    else return false;
    return true;
  }

  return {
    tap, key,
    /** Puts the whole thing into a place on a card, or back to the top of the window. Call it before that place is drawn anew. */
    into(place) { const v = $('viewer'), at = place || dialog.querySelector('.p-scroll'); card = !!place; if (v.parentNode !== at) at.prepend(v); },
    /** Draws the window's model part for this entry. picture: the thumb that is chosen, '' for the model. src: the page's pictures. */
    draw(s, a, picture, src, now, dot) {
      const { l, kind } = data(), ids = A.modelOrder(l, kind, a.id), many = ids.length > 1;
      $('viewer').hidden = false; $('v-head').hidden = card;
      if ($('v-title').textContent !== a.title) $('v-title').textContent = a.title;
      $('v-n').textContent = many ? `${ids.indexOf(a.id) + 1} of ${ids.length}` : '';
      for (const b of stage.querySelectorAll('[data-step]')) b.hidden = !many;
      put($('v-thumbs'), card ? '' : A.thumbsHtml(a, picture, src));
      const shown = picture && !card ? A.shownHtml(a, picture, src, now) : '';
      $('v-picture').hidden = !shown; put($('v-picture'), shown); stage.classList.toggle('pictured', !!shown);
      if (me?.id !== a.id || me.v !== a.model.v) { const same = me?.id === a.id; sheet(false); show(s, a, same ? me.dot : dot || 0); }
      // the picture that stands in while the model comes may arrive only now
      else if (stage.classList.contains('waiting') && !$('v-still').firstElementChild) { const first = still(s, a); if (first) put($('v-still'), `<img src="${first}" alt="">`); }
      large();
    },
    /** The window shows something else, or closes. */
    close() {
      turns++; clearTimeout(soon); clearTimeout(hint); me = null; full = null; dragging = false;
      studio?.keep([]); stage.classList.remove('row'); $('v-names').hidden = true;
      $('viewer').hidden = true; $('v-head').hidden = true; dialog.classList.remove('full'); $('v-sheet').hidden = true; unhint();
    },
    /** Locked: nothing of it stays. */
    dispose() { this.close(); this.into(null); drop(); for (const id of ['v-title', 'v-n', 'v-say']) $(id).textContent = ''; for (const id of ['v-paint', 'v-names', 'v-moves', 'v-thumbs', 'v-picture', 'v-still', 'v-sheet']) { const el = $(id); el.drawn = null; el.innerHTML = ''; } },
  };
}
