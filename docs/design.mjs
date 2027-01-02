// Design and Art are two pages over the same entries. Design has everything, planned and built, each by its concept.
// Art has only what was really built. What is built stands on both, and its card in Design leads to it in Art.
// A level is an entry in the group "Level Design". It opens, full size and with all its versions, on the project's level page.
const list = (x) => (Array.isArray(x) ? x : []);
export const isLevel = (a) => /^level design$/i.test(a?.group || '');
/** The link to the level page stands with the research, in a group of its own, so that it never shows among the research. */
export const isDesignLink = (r) => / design$/i.test(r?.group || '');
export const levelPage = (research, name) => list(research).find((r) => r.group === `${name} design` && r.url)?.url || '';
export const slug = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
/** There is a real thing to look at: a 3D model, or every step is done. built: what was known before a page took the model away. */
export const isBuilt = (a) => a?.built ?? (typeof a?.model?.v === 'string' || (list(a?.track).length > 0 && a.track.every((k) => k.st === 'done')));
/** An entry as Design shows it, on its card and in its window: no model and no picture of the real thing, only its concept. */
export const asDesign = (a) => ({ ...a, built: isBuilt(a), model: null, rounds: list(a.rounds).filter((r) => r.kind !== 'asset') });
/** An entry as Art shows it: its model and the pictures of the real thing, never a concept. */
export const asArt = (a) => ({ ...a, built: isBuilt(a), rounds: list(a.rounds).filter((r) => r.kind === 'asset') });
/** Which questions belong on a page: about a concept in Design, about the real thing in Art. */
export const asksHere = (a, design) => (a.q?.kind === 'asset' && isBuilt(a)) !== design;
