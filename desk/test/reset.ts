import { env } from 'cloudflare:test';
export async function resetDb() {
  const tables = ['leases', 'tasks', 'proofs', 'structures', 'structure_nodes', 'notes', 'checkouts', 'merged_events'];
  await env.DB.batch(tables.map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
}
