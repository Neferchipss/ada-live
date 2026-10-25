// Pure helpers for the "Launch terminal" sheet (shared by the page and tests). No DOM, no globals.
// The laptop builds and validates the real command; these only mirror its shape for display.

export const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Same rule as collector/lib/launch.mjs: only [A-Za-z0-9 ._-], spaces collapsed, 40 characters.
export function sanitizeName(s, fallback = 'Ada', max = 40) {
  const v = String(s ?? '').replace(/[^A-Za-z0-9 ._-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
  return v || fallback;
}

export const baseName = (folder) => String(folder || '').split(/[\\/]+/).filter(Boolean).pop() || '';

// The claude part of the command line the laptop will run, as shown read-only in the sheet.
export function launchCommand({ folder, session = null, remote = false } = {}) {
  const parts = ['claude'];
  if (session && SESSION_ID.test(session)) parts.push('--resume', session.toLowerCase());
  if (remote === true) parts.push('--remote-control', `"${sanitizeName(baseName(folder))}"`);
  return parts.join(' ');
}

// Picker rows from a list-sessions answer: well-formed entries only, at most 10, newest first as sent.
export function sessionRows(list) {
  return (Array.isArray(list) ? list : [])
    .filter((s) => s && typeof s.id === 'string' && SESSION_ID.test(s.id))
    .slice(0, 10)
    .map((s) => ({ id: s.id.toLowerCase(), title: String(s.title || 'Untitled session').slice(0, 60), lastAt: Number.isFinite(s.lastAt) ? s.lastAt : 0, open: s.open === true, context: s.context || null }));
}

// Warning lines for the sheet and the approval card. known: true | false | 'unknown'.
export function trustNote(known) {
  if (known === true) return '';
  if (known === false) return "New folder: the window will wait at Claude's trust prompt until you answer it on the laptop.";
  return "Claude may not trust this folder yet; if not, the window waits at Claude's trust prompt on the laptop.";
}

export function openNote(openHere) {
  const n = Array.isArray(openHere) ? openHere.length : 0;
  if (!n) return '';
  const where = [...new Set(openHere.map((o) => o?.where).filter(Boolean))].slice(0, 3).join(', ');
  return `A terminal is already open here${where ? ` (${where})` : ''}${n > 1 ? ` · ${n} sessions` : ''}.`;
}

// Resuming a chat that a terminal has open means two windows writing one transcript.
export const resumeOpenNote = (row) => (row?.open ? 'This chat is open in a terminal now. Continuing it here means two windows write to the same chat.' : '');

// After propose-launch: the job the laptop created for this command id, or the refusal it posted.
export const launchJobFor = (jobs, cid) => (cid ? (jobs || []).find((j) => j?.mode === 'launch' && j.cid === cid) || null : null);
export const launchRefusal = (messages, cid) => (cid ? (messages || []).find((m) => m?.role === 'system' && m.cid === cid && !m.jobs?.length)?.text || '' : '');

// Read-only text for the approval dialog and job cards.
export function launchSummary(j) {
  const L = j?.launch || {};
  return [
    `Folder: ${j?.folder || ''}`,
    `Session: ${L.session ? `continue ${j.sessionTitle ? `"${j.sessionTitle}" ` : ''}(${L.session})` : 'new chat'}`,
    `Remote Control: ${L.remote ? `on (${L.name || ''})` : 'off'}`,
    `Command: ${L.command || 'claude'}`,
    'Opens a visible terminal on the laptop with a normal interactive Claude session that you drive.',
  ].join('\n');
}
