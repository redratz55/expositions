import { describe, expect, it } from 'vitest';
import { allowedPath, parseItem, parseWhy, poolKey, trackOf, TaskType, WHY_MAX, WHY_MIN, itemId } from '../src';

const L = 'Labcdefghijkl';
const body = 'Engineers who build networks need to know how quickly a signal fades. '.repeat(2).trim();
const why = (fm: string, b = body) => `---\n${fm}\n---\n${b}\n`;

describe('why it matters', () => {
  it('is a task type with one path per proof and lease', () => {
    expect(TaskType.options).toContain('why');
    expect(allowedPath({ type: 'why', proofId: 'mo-1', nodeKey: null, level: null }, { id: L, githubUser: 'Ann' }))
      .toBe(`content/proofs/mo-1/why/ann-${L}.md`);
  });
  it('parses a short plain-language note with its proof and lease', () => {
    expect(parseWhy(why(`proof: mo-1\nlease: ${L}`))).toEqual({ frontmatter: { proof: 'mo-1', lease: L }, body: body + '\n' });
  });
  it('refuses a missing field, a body too short or too long, and non-YAML front matter', () => {
    expect(() => parseWhy(why(`lease: ${L}`))).toThrow(/proof/);
    expect(() => parseWhy(why(`proof: mo-1\nlease: ${L}`, 'Too short.'))).toThrow(new RegExp(String(WHY_MIN)));
    expect(() => parseWhy(why(`proof: mo-1\nlease: ${L}`, 'x '.repeat(WHY_MAX)))).toThrow(new RegExp(String(WHY_MAX)));
    expect(() => parseWhy(`---js\n{}\n---\n${body}`)).toThrow();
  });
  it('is voted on in its own pool, in the steps track', () => {
    expect(poolKey({ kind: 'w', proofId: 'mo-1' })).toBe('w:mo-1');
    expect(parseItem(`w:${L}`)).toEqual({ kind: 'w', leaseId: L });
    expect(itemId({ kind: 'w', leaseId: L })).toBe(`w:${L}`);
    expect(trackOf('w:mo-1')).toBe('steps');
  });
});
