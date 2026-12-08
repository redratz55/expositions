import { describe, it, expect } from 'vitest';
import {
  AGENT_NOTE_KINDS, GATE_ADVICE, GATE_CODES, NOTE_KINDS, canonicalHash, validateStructure, validateStructureIssues,
  type Declarations, type Structure,
} from '../src';

const D: Declarations = {
  proofId: 'p',
  extractorVersion: '0.1.0',
  root: 'OMA.solution',
  premises: [],
  nodes: [
    { id: 'A.x', kind: 'theorem', statement: 's', deps: ['A.y'] },
    { id: 'A.y', kind: 'theorem', statement: 's', deps: ['A.x'] },
    { id: 'A.z', kind: 'theorem', statement: 's', deps: [] },
    { id: 'OMA.solution', kind: 'theorem', statement: 's', deps: ['A.x', 'A.z'] },
  ],
};
const n = (id: string, decls: string[], kind: 'lemma' | 'theorem' | 'definition' = 'lemma') =>
  ({ id, kind, title: 'T', statement: 'S', decls });

describe('gate codes', () => {
  it('every code is a short snake_case word with advice', () => {
    expect(GATE_CODES.length).toBeGreaterThan(20);
    for (const c of GATE_CODES) {
      expect(c).toMatch(/^[a-z_]{1,40}$/);
      expect(GATE_ADVICE[c].length).toBeGreaterThan(10);
    }
    expect(Object.keys(GATE_ADVICE).sort()).toEqual([...GATE_CODES].sort());
  });
  it('agents post status, finding and problem notes; handoff and gate come another way', () => {
    expect(NOTE_KINDS).toEqual(['status', 'finding', 'problem', 'handoff', 'gate']);
    expect(AGENT_NOTE_KINDS).toEqual(['status', 'finding', 'problem']);
  });
});

describe('validateStructureIssues', () => {
  const codes = async (s: unknown, sha?: string) =>
    validateStructureIssues(D, sha ?? (await canonicalHash(D)), s, 'p').map((i) => i.code);
  const ok = (): Structure => ({ proofId: 'p', declarationsSha: '', nodes: [n('r', ['OMA.solution'], 'theorem'), n('a', ['A.x', 'A.y']), n('b', ['A.z'])] });
  const withSha = async (s: Structure) => ({ ...s, declarationsSha: await canonicalHash(D) });

  it('is empty for a valid structure, and validateStructure agrees', async () => {
    const s = await withSha(ok());
    expect(await codes(s)).toEqual([]);
    expect(validateStructure(D, s.declarationsSha, s, 'p')).toEqual([]);
  });
  it('codes each failure', async () => {
    const miss = await withSha(ok());
    miss.nodes[2].decls = [];
    expect(await codes(miss)).toEqual(['empty_node', 'declaration_missing']);
    const twice = await withSha(ok());
    twice.nodes[2].decls = ['A.z', 'A.x'];
    expect(await codes(twice)).toEqual(['declaration_twice']);
    const cyc = await withSha({ ...ok(), nodes: [n('r', ['OMA.solution'], 'theorem'), n('a', ['A.x']), n('b', ['A.y', 'A.z'])] });
    expect(await codes(cyc)).toEqual(['cycle']);
    const root = await withSha({ ...ok(), nodes: [n('r', ['OMA.solution']), n('a', ['A.x', 'A.y']), n('b', ['A.z'])] });
    expect(await codes(root)).toEqual(['root_not_theorem']);
    expect(await codes(ok(), 'f'.repeat(64))).toEqual(['stale_declarations']);
    expect(await codes({ nope: 1 })).toContain('schema');
    expect(await codes({ ...(await withSha(ok())), proofId: 'q' })).toEqual(['proof_mismatch']);
    const unk = await withSha(ok());
    unk.nodes[2].decls = ['A.z', 'B.w'];
    expect(await codes(unk)).toEqual(['unknown_declaration']);
  });
  it('messages match validateStructure', async () => {
    const s = await withSha(ok());
    s.nodes[2].decls = [];
    expect(validateStructureIssues(D, s.declarationsSha, s, 'p').map((i) => i.message)).toEqual(validateStructure(D, s.declarationsSha, s, 'p'));
  });
});
