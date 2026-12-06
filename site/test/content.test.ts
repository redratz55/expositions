import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Graph } from '@exposition/schema';
import { loadProofs, orderNodes } from '../src/lib/content';
import { renderMarkdown } from '../src/lib/markdown';

const SITE = path.resolve(__dirname, '..');
const FIXTURE = path.join(__dirname, 'fixtures', 'content');

describe('content', () => {
  it('leading draft is the earliest merged', async () => {
    const times: Record<string, number> = { alice: 200, bob: 100 };
    const mergedAt = async (rel: string) => times[path.basename(rel).split('-')[0]] ?? 50;
    const [demo] = await loadProofs(FIXTURE, mergedAt);
    expect(demo.id).toBe('demo');
    expect(demo.drafts.A.full!.leading.author).toBe('bob');
    expect(demo.drafts.A.full!.leading.leaseId).toBe('Lbbbbbbbbbbbb');
    expect(demo.drafts.A.full!.others).toBe(1);
    expect(demo.drafts.R.full!.others).toBe(0);
    expect(demo.drafts.R.summary!.leading.html).toContain('<strong>true</strong>');
    expect(demo.drafts.R.full!.leading.html).not.toContain('<script');
  });
  it('orderNodes puts deps first and root last', () => {
    const g: Graph = {
      proofId: 'x', extractorVersion: '0.1.0', root: 'R', premises: [],
      nodes: [
        { id: 'R', kind: 'theorem', statement: '', deps: ['C', 'A'] },
        { id: 'Z', kind: 'theorem', statement: '', deps: [] },
        { id: 'C', kind: 'theorem', statement: '', deps: ['B'] },
        { id: 'B', kind: 'theorem', statement: '', deps: [] },
        { id: 'A', kind: 'theorem', statement: '', deps: [] },
      ],
    };
    expect(orderNodes(g)).toEqual(['A', 'B', 'C', 'Z', 'R']);
  });
  it('sanitizes untrusted draft html', async () => {
    const html = await renderMarkdown('<script>x</script><img src=x onerror=alert(1)> $a^2$');
    expect(html).toContain('katex');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('onerror');
  });
});

describe('build', () => {
  it('withdrawn proof renders banner', () => {
    execFileSync(process.execPath, [path.join(SITE, 'node_modules', 'astro', 'astro.js'), 'build'], {
      cwd: SITE,
      env: { ...process.env, CONTENT_DIR: 'test/fixtures/content' },
      stdio: 'pipe',
    });
    const page = path.join(SITE, 'dist', 'proofs', 'demo', 'index.html');
    expect(existsSync(page)).toBe(true);
    const html = readFileSync(page, 'utf8');
    expect(html).toContain('Withdrawn: verdict changed to known');
    expect(html).toContain('PR 30488');
    expect(html).not.toContain('<script>alert');
  }, 180_000);
});
