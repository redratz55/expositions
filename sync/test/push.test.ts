import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { pushRebasing } from '../src/push';

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const commitFile = (repo: string, file: string) => {
  writeFileSync(path.join(repo, file), file);
  git(repo, 'add', file);
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', file);
};

let dir = '';
afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));

describe('pushRebasing', () => {
  it('lands the commit even when main moved on while the sync ran', () => {
    dir = mkdtempSync(path.join(tmpdir(), 'push-test-'));
    git(dir, 'init', '-q', '--bare', '-b', 'main', 'origin.git');
    const origin = path.join(dir, 'origin.git');
    git(dir, 'clone', '-q', origin, 'sync');
    git(dir, 'clone', '-q', origin, 'other');
    const sync = path.join(dir, 'sync');
    const other = path.join(dir, 'other');
    commitFile(other, 'base.txt');
    git(other, 'push', '-q', 'origin', 'HEAD:main');
    git(sync, 'pull', '-q', 'origin', 'main');
    commitFile(sync, 'ingested.txt'); // the sync's content commit
    commitFile(other, 'badges.txt'); // someone else pushes meanwhile
    git(other, 'push', '-q', 'origin', 'HEAD:main');

    pushRebasing(sync, 'main');

    const files = git(origin, 'ls-tree', '--name-only', 'main').split('\n').filter(Boolean).sort();
    expect(files).toEqual(['badges.txt', 'base.txt', 'ingested.txt']);
  });
});
