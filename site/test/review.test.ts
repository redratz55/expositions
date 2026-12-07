import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { mergedAtFromGit } from '../src/lib/content';
import { renderMarkdown } from '../src/lib/markdown';

describe('renderMarkdown limits', () => {
  it('caps KaTeX sizes so a draft cannot cover the page', async () => {
    const html = await renderMarkdown(String.raw`$\rule{5000em}{5000em}$`);
    expect(html).toContain('katex');
    // The TeX source stays in the MathML annotation; what matters is that no style uses the size.
    const styles = html.match(/style="[^"]*"/g) ?? [];
    expect(styles.length).toBeGreaterThan(0);
    expect(styles.filter((st) => st.includes('5000em'))).toEqual([]);
  });
  it('drops images', async () => {
    const html = await renderMarkdown('see ![x](https://evil.example/pixel.png)');
    expect(html).not.toContain('<img');
  });
});

describe('mergedAtFromGit', () => {
  it('uses the commit that added the file, not the last one to touch it', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'expo-git-'));
    try {
      const git = (args: string[], date: string) =>
        execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
          cwd: dir,
          env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
        });
      execFileSync('git', ['init', '-q'], { cwd: dir });
      mkdirSync(path.join(dir, 'content'));
      writeFileSync(path.join(dir, 'content', 'd.md'), 'a');
      git(['add', '.'], '2026-01-01T00:00:00Z');
      git(['commit', '-qm', 'add'], '2026-01-01T00:00:00Z');
      writeFileSync(path.join(dir, 'content', 'd.md'), 'b');
      git(['commit', '-qam', 'edit'], '2026-02-01T00:00:00Z');
      expect(await mergedAtFromGit(dir)('content/d.md')).toBe(Date.parse('2026-01-01T00:00:00Z') / 1000);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
