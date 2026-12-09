/**
 * The opening of a reviewer's note, for the "Why this is new" box: whole sentences up to `max` characters
 * (at least the first, cut at a word with "…" if that alone is too long). The note itself is never
 * reworded; the page offers the full text beside the excerpt.
 */
export function noteExcerpt(note: string, max = 280): { text: string; cut: boolean } {
  const s = note.trim().replace(/\s+/g, ' ');
  if (s.length <= max) return { text: s, cut: false };
  // A sentence ends at . ! or ? followed by a space and a capital or an opening bracket/quote;
  // so "e.g. rho" and "1.5" do not end one.
  const ends = [...s.matchAll(/[.!?](?=\s+[A-Z("'[])/g)].map((m) => m.index! + 1);
  let end = 0;
  for (const e of ends) {
    if (e > max) break;
    end = e;
  }
  if (end > 0) return { text: s.slice(0, end), cut: true };
  const cutAt = s.lastIndexOf(' ', max);
  return { text: s.slice(0, cutAt > 0 ? cutAt : max).replace(/[\s,;:]+$/, '') + '…', cut: true };
}
