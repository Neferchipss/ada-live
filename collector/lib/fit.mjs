// The relay drops any message over 512 KB without a word. Sealing packs a snapshot to about a third, then adds base64;
// the limit here leaves room for parts that do not pack (thumbnails). A snapshot that has grown past it loses its least useful parts here, so the phone gets a slightly shorter list instead of nothing.
export const MAX_PLAIN = 700_000;

const size = (x) => Buffer.byteLength(JSON.stringify(x) ?? '');

export function fitSnapshot(snap, max = MAX_PLAIN) {
  let over = size(snap) - max;
  if (over <= 0) return snap;
  const out = { ...snap };
  // Drops entries from the end of a list (oldest last) until enough is saved; `keep` protects an entry.
  const shed = (key, min, keep = () => false) => {
    if (over <= 0 || !Array.isArray(out[key])) return;
    const list = [...out[key]];
    for (let i = list.length - 1; i >= min && over > 0; i--) {
      if (keep(list[i])) continue;
      over -= size(list[i]) + 1;
      list.splice(i, 1);
    }
    out[key] = list;
  };
  const busy = (s) => s.state && s.state !== 'idle';
  shed('sessions', 10, busy);
  shed('timeline', 20);
  if (over > 0 && Array.isArray(out.projects)) {
    const old = new Set([...out.projects].sort((a, b) => (a.lastActivity || 0) - (b.lastActivity || 0)).slice(0, Math.max(0, out.projects.length - 30)));
    out.projects = out.projects.map((p) => {
      if (over <= 0 || !old.has(p) || !p.recent?.length) return p;
      const slim = { ...p, recent: [] };
      over -= size(p) - size(slim);
      return slim;
    });
  }
  shed('gitActivity', 5);
  return out;
}
