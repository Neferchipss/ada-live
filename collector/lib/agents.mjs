// What every agent of a team has done so far: the planner, the builders, the reviewer, the Coach and the others.
// Read from the team's own records (its state.db); nothing is ever written there.
import { DatabaseSync } from 'node:sqlite';

const NAME = { build: 'builder', review: 'reviewer', plan: 'planner' };
const FOUND = 'A reviewer found', ADVICE = /^The Coach tells the orchestrator:\s*/;
const SOON = 60e3;      // a check and what came of it are written within a minute of each other
const LATELY = 6, LONG = 600;
const seen = new Map(); // file -> what was read last, as long as nothing new came in

/** { [agent]: { sessions, minutes, last, models, … } }, or null when this team keeps no such records. */
export function agentWork(file) {
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const key = JSON.stringify(db.prepare('SELECT (SELECT max(id) FROM attempts) a, (SELECT count(ended) FROM attempts) b, (SELECT max(id) FROM events) c').get());
    if (seen.get(file)?.key !== key) seen.set(file, { key, work: read(db) });
    return seen.get(file).work;
  } catch { return null; } finally { db?.close(); }
}

function read(db) {
  const out = {}, of = (name) => (out[name] ||= { sessions: 0, minutes: 0, last: 0, models: {} });
  for (const a of db.prepare('SELECT agent, role, model, started, ended FROM attempts').all()) {
    const g = of(a.agent || NAME[a.role] || a.role), model = a.model === 'haiku' ? 'sonnet' : a.model; // the page calls the lightest one Sonnet everywhere
    g.sessions++; g.last = Math.max(g.last, a.ended || a.started || 0);
    if (a.ended > a.started) g.minutes += (a.ended - a.started) / 6e4;
    if (model) g.models[model] = (g.models[model] || 0) + 1;
  }
  for (const g of Object.values(out)) g.minutes = Math.round(g.minutes);

  if (out.reviewer) {
    const back = db.prepare("SELECT task, at FROM events WHERE kind = 'sent back' AND text LIKE ?").all(`${FOUND}%`);
    out.reviewer.found = back.length;
    out.reviewer.lately = db.prepare("SELECT task, ended FROM attempts WHERE role = 'review' AND outcome = 'done' AND task IS NOT NULL ORDER BY ended DESC LIMIT ?").all(LATELY)
      .map((r) => ({ task: r.task, at: r.ended, found: back.some((b) => b.task === r.task && Math.abs(b.at - r.ended) < SOON) }));
  }
  if (out.planner) {
    out.planner.helped = db.prepare("SELECT count(*) n FROM events WHERE kind = 'planner'").get().n;
    out.planner.lately = db.prepare("SELECT task, at FROM events WHERE kind = 'planner' AND task IS NOT NULL ORDER BY id DESC LIMIT ?").all(LATELY).map((r) => ({ ...r }));
  }
  if (out.coach) {
    const said = db.prepare("SELECT at, text FROM events WHERE kind = 'coach' ORDER BY id DESC").all().filter((e) => ADVICE.test(e.text || ''));
    let did = [];
    try { did = JSON.parse(db.prepare("SELECT v FROM kv WHERE k = 'coach_did'").get()?.v || '[]'); } catch { /* none yet */ }
    out.coach.advice = said.length; out.coach.changed = did.length;
    out.coach.lately = [
      ...said.slice(0, LATELY).map((e) => { const text = e.text.replace(ADVICE, ''); return { at: e.at, tasks: numbers(text), text: text.length > LONG ? `${text.slice(0, LONG).replace(/\s+\S*$/, '')}…` : text }; }),
      ...did.slice(-LATELY).map((d) => ({ at: d.at, did: d.do, tasks: d.task ? [d.task] : [] })),
    ].sort((a, b) => b.at - a.at).slice(0, LATELY);
  }
  return out;
}
const numbers = (text) => [...new Set([...text.matchAll(/#(\d{1,6})\b/g)].map((m) => Number(m[1])))].slice(0, 8);
