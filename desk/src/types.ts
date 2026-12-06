import type { Level, TaskType } from '@exposition/schema';

export type TaskStatus = 'blocked' | 'open' | 'done' | 'frozen' | 'cancelled';
export type LeaseStatus = 'active' | 'released' | 'expired' | 'submitted' | 'completed';
export type ProofStatus = 'extracting' | 'verifying' | 'drafting' | 'drafted' | 'frozen' | 'withdrawn';

export interface Task {
  id: string;
  proofId: string;
  type: TaskType;
  nodeId: string | null;
  level: Level | null;
  status: TaskStatus;
  maxLeases: number;
  excludeUsers: string[];
  deps: string[];
  createdAt: number;
}

export interface Lease {
  id: string;
  taskId: string;
  githubUser: string;
  createdAt: number;
  expiresAt: number;
  hardExpiresAt: number;
  status: LeaseStatus;
  prNumber: number | null;
}

export type DeskErrorCode =
  | 'task_full'
  | 'task_not_open'
  | 'excluded'
  | 'already_held'
  | 'too_many_leases'
  | 'lease_not_active'
  | 'not_found'
  | 'bad_request'
  | 'unauthorized';

export class DeskError extends Error {
  constructor(public code: DeskErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'DeskError';
  }
}

export const LEASE_MS = 15 * 60_000;
export const HARD_CAP_MS = 120 * 60_000;
export const MAX_LEASES: Record<TaskType, number> = { extract: 1, verify: 1, draft: 5 };
export const MAX_USER_LEASES = 3;

export type TaskRow = {
  id: string; proof_id: string; type: TaskType; node_id: string | null; level: Level | null; status: TaskStatus;
  max_leases: number; exclude_users: string; deps: string; created_at: number;
};
export type LeaseRow = {
  id: string; task_id: string; github_user: string; created_at: number; expires_at: number; hard_expires_at: number;
  status: LeaseStatus; pr_number: number | null;
};

export const toTask = (r: TaskRow): Task => ({
  id: r.id, proofId: r.proof_id, type: r.type, nodeId: r.node_id, level: r.level, status: r.status,
  maxLeases: r.max_leases, excludeUsers: JSON.parse(r.exclude_users), deps: JSON.parse(r.deps), createdAt: r.created_at,
});
export const toLease = (r: LeaseRow): Lease => ({
  id: r.id, taskId: r.task_id, githubUser: r.github_user, createdAt: r.created_at, expiresAt: r.expires_at,
  hardExpiresAt: r.hard_expires_at, status: r.status, prNumber: r.pr_number,
});
