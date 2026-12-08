import { canonicalHash, type Declarations, type Structure } from '@expositions/schema';
import type { LeaseInfo } from '../src/gate';

export const L = 'Labcdefghijkl';

export const D: Declarations = {
  proofId: 'p1',
  extractorVersion: '0.1.0',
  root: 'OMA.solution',
  premises: ['Nat'],
  nodes: [
    { id: 'Fix.double', kind: 'def', statement: 's', deps: [] },
    { id: 'Fix.double_even', kind: 'theorem', statement: 's', deps: ['Fix.double'] },
    { id: 'OMA.solution', kind: 'theorem', statement: 's', deps: ['Fix.double_even'] },
  ],
};

export const sha = () => canonicalHash(D);

export async function structure(over: Partial<Structure> = {}): Promise<Structure> {
  return {
    proofId: 'p1',
    declarationsSha: await sha(),
    nodes: [
      { id: 'main', kind: 'theorem', title: 'Main theorem', statement: 'The answer is $x$.', decls: ['OMA.solution'] },
      { id: 'parity', kind: 'lemma', title: 'Parity', statement: 'Doubles are even.', decls: ['Fix.double', 'Fix.double_even'] },
    ],
    ...over,
  };
}

export const KEY = '0123456789abcdef';

export const lease = (taskType: LeaseInfo['taskType'], over: Partial<LeaseInfo> = {}): LeaseInfo => ({
  id: L,
  taskType,
  proofId: 'p1',
  nodeKey: taskType === 'draft' ? KEY : null,
  level: taskType === 'draft' ? 'full' : null,
  githubUser: 'alice',
  status: 'active',
  taskStatus: 'open',
  proofStatus: 'open',
  decls: taskType === 'draft' ? ['Fix.double', 'Fix.double_even'] : null,
  ...over,
});

export const draft = (o: { lease?: string; node?: string; level?: string; refs?: string } = {}) =>
  `---\nnode: "${o.node ?? KEY}"\nlevel: ${o.level ?? 'full'}\nlease: ${o.lease ?? L}\nleanRefs: ${o.refs ?? '[Fix.double_even, Fix.double]'}\n---\nThe vertex $v$ works.\n`;
