/**
 * Shared cases for structure statuses, run by both the desk (SQL) and the site (git): each lists
 * structures in merge order and the status each must get. A handle's claim to a grouping starts at
 * the first of its unbroken run of submissions with that grouping, so resubmitting your own
 * grouping keeps your claim.
 */
export type StatusVector = {
  name: string;
  merged: { author: string; grouping: string }[];
  expected: ('live' | 'superseded' | 'duplicate')[];
};

export const STATUS_VECTORS: StatusVector[] = [
  { name: 'another handle repeating a grouping is a duplicate', merged: [{ author: 'alice', grouping: 'G1' }, { author: 'bob', grouping: 'G1' }], expected: ['live', 'duplicate'] },
  { name: 'a later structure supersedes the same handle', merged: [{ author: 'alice', grouping: 'G1' }, { author: 'alice', grouping: 'G2' }], expected: ['superseded', 'live'] },
  {
    name: 'resubmitting your own grouping keeps your claim',
    merged: [{ author: 'alice', grouping: 'G1' }, { author: 'bob', grouping: 'G1' }, { author: 'alice', grouping: 'G1' }],
    expected: ['superseded', 'duplicate', 'live'],
  },
  {
    name: 'leaving a grouping and coming back restarts the claim',
    merged: [{ author: 'alice', grouping: 'G1' }, { author: 'bob', grouping: 'G1' }, { author: 'alice', grouping: 'G2' }, { author: 'alice', grouping: 'G1' }],
    expected: ['superseded', 'live', 'superseded', 'duplicate'],
  },
  {
    name: 'replacing your grouping frees an identical one',
    merged: [{ author: 'alice', grouping: 'G1' }, { author: 'bob', grouping: 'G1' }, { author: 'alice', grouping: 'G2' }],
    expected: ['superseded', 'live', 'live'],
  },
  {
    name: 'both handles resubmitting: the earlier claim wins',
    merged: [{ author: 'alice', grouping: 'G1' }, { author: 'bob', grouping: 'G1' }, { author: 'bob', grouping: 'G1' }, { author: 'alice', grouping: 'G1' }],
    expected: ['superseded', 'superseded', 'duplicate', 'live'],
  },
];
