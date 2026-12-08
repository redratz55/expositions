// The exact versions a fully explained proof shows. The verify workflow (.github/workflows/verify.yml)
// copies it into content/proofs/<id>/verified.json with the reviewer's name, so a verification names
// what was read and stops counting once any of those versions is replaced.
import type { APIRoute, GetStaticPaths } from 'astro';
import { explainedSnapshot, type ProofView } from '../../../lib/content';
import { proofs } from '../../../lib/data';

export const getStaticPaths: GetStaticPaths = async () =>
  (await proofs())
    .filter((p) => !p.source.withdrawn && explainedSnapshot(p) !== null)
    .map((p) => ({ params: { id: p.id }, props: { proof: p } }));

export const GET: APIRoute = ({ props }) =>
  new Response(JSON.stringify(explainedSnapshot(props.proof as ProofView), null, 2) + '\n', {
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
