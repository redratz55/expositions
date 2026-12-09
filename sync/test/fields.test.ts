import { describe, expect, it } from 'vitest';
import { fieldIndex } from '../src/fields';

// The four shapes of LeftToSolve's catalogue (data/catalog.json, extra.json, extra2.json, extra3.json.gz).
const catalog = { meta: {}, problems: [{ id: 'erdos-1', title: 'x', fields: ['Number Theory'] }, { id: 'opg-a', fields: ['Combinatorics'] }] };
const extra = { meta: {}, problems: [{ id: 'opg-a', fields: ['Geometry'] }, { id: 'opg-b', fields: ['Combinatorics', 'Combinatorics', ' Geometry '] }] };
const extra2 = { meta: {}, sources: {}, licenses: {}, rows: [['oeis-a000001', 'Title', 3, ['Number Theory'], 'statement'], ['mse-1', 'T', 1, ['Uncategorised']]] };
const extra3 = { meta: {}, rows: [[64146, 'GT conjecture', ['Algebraic Geometry', 'Number Theory'], ['ag.algebraic-geometry'], 153]] };

describe('fieldIndex', () => {
  it('reads every shape; MathOverflow rows are keyed mo-<number>', () => {
    const ix = fieldIndex({ catalog, extra, extra2, extra3 });
    expect(ix.get('erdos-1')).toEqual(['Number Theory']);
    expect(ix.get('oeis-a000001')).toEqual(['Number Theory']);
    expect(ix.get('mo-64146')).toEqual(['Algebraic Geometry', 'Number Theory']);
  });
  it('takes the first file that lists a problem (catalog, then extra, extra2, extra3)', () => {
    expect(fieldIndex({ catalog, extra }).get('opg-a')).toEqual(['Combinatorics']);
  });
  it('trims and de-duplicates; "Uncategorised" counts as no field', () => {
    const ix = fieldIndex({ extra, extra2 });
    expect(ix.get('opg-b')).toEqual(['Combinatorics', 'Geometry']);
    expect(ix.has('mse-1')).toBe(false);
  });
  it('ignores files that are missing or not in a known shape, and bad entries', () => {
    const ix = fieldIndex({ catalog: { nope: true }, extra: null, extra2: { rows: [null, [5], ['x-1', 't', 1, 'not a list'], ['x-2', 't', 1, [7, '', 'A'.repeat(81), 'Logic']]] } });
    expect([...ix.entries()]).toEqual([['x-2', ['Logic']]]);
  });
});
