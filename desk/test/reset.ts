import { env } from 'cloudflare:test';
export async function resetDb() {
  await env.DB.batch(['leases', 'tasks', 'proofs', 'merged_events'].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
}
