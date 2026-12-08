import type { Level, ProofStatus, TaskType } from '@expositions/schema';

export type { ProofStatus };
export type TaskStatus = 'open' | 'done' | 'cancelled';
export type LeaseStatus = 'active' | 'expired' | 'submitted' | 'completed' | 'released' | 'settled';

export interface Task {
  id: string;
  proofId: string;
  type: TaskType;
  nodeKey: string | null;
  level: Level | null;
  status: TaskStatus;
  doneBy: string | null;
  createdAt: number;
}

export interface Lease {
  id: string;
  taskId: string;
  githubUser: string;
  createdAt: number;
  expiresAt: number;
  status: LeaseStatus;
  prNumber: number | null;
}

export type DeskErrorCode =
  | 'task_not_open'
  | 'already_held'
  | 'too_many_leases'
  | 'rate_limited'
  | 'lease_not_active'
  | 'note_too_short'
  | 'note_too_long'
  | 'too_many_notes'
  | 'not_found'
  | 'bad_request'
  | 'unauthorized'
  | 'own_work'
  | 'too_many_votes'
  | 'bad_about';

export class DeskError extends Error {
  constructor(public code: DeskErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'DeskError';
  }
}

/** A lease is live while it heartbeats within this window (agents heartbeat every 10 minutes). */
export const LEASE_MS = 15 * 60_000;
/** Live leases per handle, as on LeftToSolve (021_lease_cap_10). Submitted leases do not count. */
export const MAX_USER_LEASES = 10;
/** New checkouts per salted client IP per minute (LeftToSolve 007_rate_limit). */
export const MAX_CHECKOUTS_PER_MINUTE = 30;
/** Backstop for submitted leases whose PR is never merged or closed-and-reported. */
export const SUBMITTED_MS = 7 * 24 * 3600_000;

export type TaskRow = {
  id: string; proof_id: string; type: TaskType; node_key: string | null; level: Level | null; status: TaskStatus;
  done_by: string | null; created_at: number;
};
export type LeaseRow = {
  id: string; task_id: string; github_user: string; created_at: number; expires_at: number; status: LeaseStatus;
  pr_number: number | null;
};

export const toTask = (r: TaskRow): Task => ({
  id: r.id, proofId: r.proof_id, type: r.type, nodeKey: r.node_key, level: r.level, status: r.status,
  doneBy: r.done_by, createdAt: r.created_at,
});
export const toLease = (r: LeaseRow): Lease => ({
  id: r.id, taskId: r.task_id, githubUser: r.github_user, createdAt: r.created_at, expiresAt: r.expires_at,
  status: r.status, prNumber: r.pr_number,
});
