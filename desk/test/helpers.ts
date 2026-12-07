import { env } from 'cloudflare:test';

export async function seedProof(id: string, status: 'extracting' | 'open' | 'frozen' | 'withdrawn' = 'open') {
  await env.DB.prepare(`INSERT INTO proofs (id, status) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET status = excluded.status`)
    .bind(id, status)
    .run();
}

export async function setProofStatus(id: string, status: string) {
  await env.DB.prepare('UPDATE proofs SET status = ? WHERE id = ?').bind(status, id).run();
}

/** Insert a structure row and its nodes directly (the merge path is tested in advance.test.ts). */
export async function seedStructure(s: {
  leaseId: string;
  proofId: string;
  user: string;
  status?: 'live' | 'superseded' | 'duplicate';
  mergedAt?: number;
  rootKey: string;
  nodes: { key: string; deps: string[] }[];
}) {
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO structures (lease_id, proof_id, github_user, grouping_hash, merged_at, status, root_key) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).bind(s.leaseId, s.proofId, s.user, 'g-' + s.leaseId, s.mergedAt ?? 0, s.status ?? 'live', s.rootKey),
    ...s.nodes.map((n) =>
      env.DB.prepare(`INSERT INTO structure_nodes (lease_id, node_key, deps) VALUES (?, ?, ?)`).bind(s.leaseId, n.key, JSON.stringify(n.deps)),
    ),
  ]);
}

export async function leaseStatus(id: string): Promise<string | undefined> {
  return (await env.DB.prepare('SELECT status FROM leases WHERE id = ?').bind(id).first<{ status: string }>())?.status;
}

/** A merged draft: a completed lease on the proof's draft task for (nodeKey, level). */
export async function seedDraft(d: { leaseId: string; proofId: string; user: string; nodeKey: string; level?: 'full' | 'summary' }) {
  const level = d.level ?? 'full';
  const taskId = `t-${d.proofId}-${d.nodeKey}-${level}`;
  await env.DB.batch([
    env.DB.prepare(`INSERT OR IGNORE INTO tasks (id, proof_id, type, node_key, level, status, created_at) VALUES (?, ?, 'draft', ?, ?, 'done', 0)`)
      .bind(taskId, d.proofId, d.nodeKey, level),
    env.DB.prepare(`INSERT INTO leases (id, task_id, github_user, created_at, expires_at, status, pr_number) VALUES (?, ?, ?, 0, 0, 'completed', 1)`)
      .bind(d.leaseId, taskId, d.user),
  ]);
}
