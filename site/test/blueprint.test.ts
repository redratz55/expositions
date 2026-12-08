import { describe, expect, it } from 'vitest';
import type { Structure } from '@expositions/schema';
import { toBlueprintTex } from '../src/lib/blueprint';

const s: Structure = {
  proofId: 'p',
  declarationsSha: '',
  nodes: [
    { id: 'main', kind: 'theorem', title: 'Main theorem', statement: 'If $n$ is even then 50% & #1 hold_{x}.', decls: ['OMA.solution'] },
    { id: 'parity', kind: 'lemma', title: 'Parity', statement: 'Doubles are even.', decls: ['Fix.double_even', 'Fix.two_mul_mod'] },
    { id: 'double', kind: 'definition', title: 'Doubling', statement: 'The map.', decls: ['Fix.double'] },
  ],
};
const deps = new Map([['main', ['double', 'parity']], ['parity', ['double']], ['double', []]]);

describe('toBlueprintTex', () => {
  it('emits lean, uses and leanok for each node', () => {
    const tex = toBlueprintTex(s, deps);
    expect(tex).toContain('\\begin{lemma}[Parity]\\label{parity}');
    expect(tex).toContain('\\lean{Fix.double_even, Fix.two_mul_mod}');
    expect(tex).toContain('\\uses{double, parity}');
    expect(tex).toContain('\\begin{definition}[Doubling]\\label{double}');
    expect(tex.match(/\\leanok/g)).toHaveLength(3);
    expect(tex).not.toContain('\\uses{}');
  });
  it('keeps math and escapes LaTeX specials outside it', () => {
    const tex = toBlueprintTex(s, deps);
    expect(tex).toContain('If $n$ is even then 50\\% \\& \\#1 hold\\_\\{x\\}.');
  });
});
