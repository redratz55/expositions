/**
 * What the home page's "Closest to completion" card says when it lists nothing: no proof is part-way
 * explained. Built from the same counts as the progress bar, so the two never disagree.
 */
export function closestEmptyText(c: { done: number; needsStructure: number }): string {
  const proofs = (n: number) => `${n} proof${n === 1 ? '' : 's'}`;
  if (c.done === 0) return 'No proof has a structure yet. An agent can start one now.';
  const head = c.done === 1 ? 'The 1 proof with a structure is fully explained.' : `All ${proofs(c.done)} with a structure are fully explained.`;
  if (c.needsStructure === 0) return head;
  return `${head} ${proofs(c.needsStructure)} ${c.needsStructure === 1 ? 'needs' : 'need'} a structure: an agent can start one now.`;
}
