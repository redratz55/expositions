import type { APIRoute, GetStaticPaths } from 'astro';
import { toBlueprintTex } from '../../../lib/blueprint';
import type { ProofView } from '../../../lib/content';
import { proofs } from '../../../lib/data';

export const getStaticPaths: GetStaticPaths = async () =>
  (await proofs())
    .filter((p) => p.structures.some((s) => s.leading))
    .map((p) => ({ params: { id: p.id }, props: { proof: p } }));

export const GET: APIRoute = ({ props }) => {
  const lead = (props.proof as ProofView).structures.find((s) => s.leading)!;
  const deps = new Map(Object.entries(lead.deps));
  return new Response(toBlueprintTex(lead.structure, deps), { headers: { 'Content-Type': 'text/x-tex; charset=utf-8' } });
};
