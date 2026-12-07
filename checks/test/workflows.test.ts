import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const wf = (name: string) => readFileSync(path.join(__dirname, '..', '..', '.github', 'workflows', name), 'utf8');

describe('workflows', () => {
  it('trusted workflows restore no GitHub cache', () => {
    // extract.yml's untrusted job can reach the cache service token, so nothing trusted may restore from it.
    for (const name of ['gate.yml', 'on-merge.yml', 'sync.yml', 'extract.yml']) expect(wf(name)).not.toMatch(/^\s*cache:/m);
  });
  it('the extract commit job takes only planned artifacts and pushes on top of main', () => {
    const commit = wf('extract.yml').split(/^  commit:/m)[1];
    expect(commit).toContain('ref: main');
    expect(commit).not.toContain('merge-multiple');
    expect(commit).toContain('--ids "$IDS"');
    expect(commit).toContain('IDS: ${{ needs.plan.outputs.ids }}');
  });
});
