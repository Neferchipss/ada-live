// After the page asks for a start: the job the laptop made for that request, or the reason it refused. No DOM, no globals.
export const launchJobFor = (jobs, cid) => (cid ? (jobs || []).find((j) => j?.mode === 'launch' && j.cid === cid) || null : null);
export const launchRefusal = (messages, cid) => (cid ? (messages || []).find((m) => m?.role === 'system' && m.cid === cid && !m.jobs?.length)?.text || '' : '');
