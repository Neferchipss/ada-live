// Why a PIN was not accepted, in words (shared by the page and tests). No DOM, no globals.
const isOpen = (j, now) => Number.isFinite(j.approvalExpiresAt) && now < j.approvalExpiresAt;

// "4:32" for under an hour, "1h 05m" beyond; "0:00" once past.
export function countdown(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// Stable id for one refusal: a late message or snapshot from an older attempt has a different key.
export const noteKey = (j) => (j?.approvalNote ? `${j.id}:${j.approvalNote.at}` : '');

// kind: 'none' | 'wrong-pin' | 'locked' | 'expired' | 'mismatch'. locked is true while trying again must stay off.
export function approvalMessage(j, now) {
  const say = (kind, text = '', locked = false) => ({ kind, text, locked });
  const expired = say('expired', 'That start has expired. Try again.');
  if (!j || j.status === 'expired' || (j.status === 'awaiting-approval' && !isOpen(j, now))) return expired;
  const n = j.approvalNote;
  if (!n || j.status !== 'awaiting-approval') return say('none');
  if (n.reason === 'locked' || (Number.isFinite(n.lockedUntil) && now < n.lockedUntil)) {
    const left = Number.isFinite(n.lockedUntil) ? n.lockedUntil - now : 0;
    return left > 0 ? say('locked', `Too many wrong PINs. Try again in ${countdown(left)}.`, true) : say('none');
  }
  if (n.reason === 'wrong-pin') {
    const left = Math.max(0, n.attemptsLeft | 0);
    return say('wrong-pin', `Wrong PIN. ${left} ${left === 1 ? 'try' : 'tries'} left.`);
  }
  if (n.reason === 'expired') return expired;
  if (n.reason === 'mismatch') return say('mismatch', 'That start changed. Try again.');
  return say('none');
}
