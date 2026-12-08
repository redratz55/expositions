import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const wf = (name: string) => readFileSync(path.join(__dirname, '..', '..', '.github', 'workflows', name), 'utf8');

describe('workflows', () => {
  it('trusted workflows restore no GitHub cache', () => {
    // extract.yml's untrusted job can reach the cache service token, so nothing trusted may restore from it.
    for (const name of ['gate.yml', 'on-merge.yml', 'sync.yml', 'extract.yml', 'site.yml', 'desk.yml']) expect(wf(name)).not.toMatch(/^\s*cache:/m);
  });
  it('the extract commit job takes only planned artifacts and pushes on top of main', () => {
    const commit = wf('extract.yml').split(/^  commit:/m)[1];
    expect(commit).toContain('ref: main');
    expect(commit).not.toContain('merge-multiple');
    expect(commit).toContain('--ids "$IDS"');
    expect(commit).toContain('IDS: ${{ needs.plan.outputs.ids }}');
  });
  it('gate failures reach the desk only as codes, only for the lease holder', () => {
    const g = wf('gate.yml');
    for (const o of ['codes', 'author_holds']) expect(g).toContain(`${o}: \${{ steps.gate.outputs.${o} }}`);
    const report = g.split(/^  report:/m)[1];
    expect(report).toBeDefined();
    expect(report).toContain('needs: gate');
    expect(report).toContain("if: needs.gate.outputs.ok == 'false' && needs.gate.outputs.author_holds == 'true' && needs.gate.outputs.lease_id != ''");
    expect(report).toContain('permissions: {}');
    expect(report).not.toContain('actions/checkout');
    expect(report).toContain('^L[a-z2-7]{12}$');
    expect(report).toContain('^[a-z_]{1,40}$');
    expect(report).toContain('/gate-result');
    expect(report).toContain('continue-on-error: true');
  });
  it('the bots push and merge with a GitHub App token, so their pushes start other workflows', () => {
    const app = 'actions/create-github-app-token@v1';
    const sync = wf('sync.yml');
    expect(sync).toContain(app);
    expect(sync).toContain('token: ${{ steps.app.outputs.token }}');
    const commit = wf('extract.yml').split(/^  commit:/m)[1];
    expect(commit).toContain(app);
    expect(commit).toContain('token: ${{ steps.app.outputs.token }}');
    const merge = wf('gate.yml').split(/^  merge:/m)[1].split(/^  report:/m)[0];
    expect(merge).toContain(app);
    expect(merge).toContain('GH_TOKEN: ${{ steps.app.outputs.token }}');
    expect(wf('gate.yml')).not.toContain('MERGE_TOKEN');
    for (const w of [sync, commit, merge]) {
      expect(w).toContain('app-id: ${{ vars.BOT_APP_ID }}');
      expect(w).toContain('private-key: ${{ secrets.BOT_APP_PRIVATE_KEY }}');
    }
  });
  it('the site rebuilds on every push to main and hourly, with full history and the desk URL', () => {
    const site = wf('site.yml');
    expect(site).toMatch(/push:\s*\n\s*branches: \[main\]/);
    expect(site).toMatch(/cron: '\d+ \* \* \* \*'/);
    expect(site).toContain('fetch-depth: 0');
    expect(site).toContain('PUBLIC_DESK_URL: ${{ vars.DESK_URL }}');
    expect(site).toContain('SITE_URL: ${{ vars.SITE_URL }}');
    expect(site).toContain('wrangler pages deploy');
    expect(site).toContain('CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}');
    expect(site).not.toContain('pull_request');
  });
  it('the desk deploys from main only: migrations first, then the Worker', () => {
    const desk = wf('desk.yml');
    expect(desk).toMatch(/push:\s*\n\s*branches: \[main\]/);
    expect(desk).not.toContain('pull_request');
    const m = desk.indexOf('d1 migrations apply');
    const d = desk.indexOf('wrangler deploy');
    expect(m).toBeGreaterThan(-1);
    expect(d).toBeGreaterThan(m);
    expect(desk).toContain('--remote');
  });

  it('workflows that hold secrets install packages without running their scripts', () => {
    for (const name of ['sync.yml', 'site.yml', 'desk.yml', 'extract.yml', 'gate.yml']) {
      const installs = wf(name).match(/pnpm install[^\n]*/g) ?? [];
      expect(installs.length, name).toBeGreaterThan(0);
      for (const line of installs) expect(line, name).toContain('--ignore-scripts');
    }
  });

  it('every workflow runs on Node 22 or newer, which wrangler requires', () => {
    const dir = path.join(__dirname, '..', '..', '.github', 'workflows');
    for (const name of readdirSync(dir)) {
      for (const [, v] of wf(name).matchAll(/node-version: (\d+)/g)) expect(Number(v), name).toBeGreaterThanOrEqual(22);
    }
  });

  it('extract starts the next run only after a successful commit, while proofs are waiting', () => {
    const x = wf('extract.yml');
    expect(x).toMatch(/more: \$\{\{ steps\.plan\.outputs\.more \}\}/);
    const again = x.split(/^  again:/m)[1];
    expect(again).toBeDefined();
    expect(again).toContain("needs.commit.result == 'success'");
    expect(again).toContain("needs.plan.outputs.more == 'true'");
    expect(again).toMatch(/permissions:\s*\n\s*actions: write/);
    expect(again).toContain('gh workflow run extract.yml');
    expect(again).not.toContain('secrets.');
    expect(again).not.toContain('checkout');
  });

  it('verify records a reviewer against the published snapshot, run by hand only', () => {
    const v = wf('verify.yml');
    expect(v).toMatch(/^on:\s*\n\s*workflow_dispatch:/m);
    expect(v).not.toMatch(/pull_request|schedule|push:/);
    expect(v).toContain('/snapshot.json');
    expect(v).toContain('verified.json');
    // Inputs reach the script only as environment variables, never pasted into it.
    const run = v.split('run: |')[1];
    expect(run).not.toContain('${{');
    expect(v).toContain('steps.app.outputs.token');
  });

  it('the default token only reads where the bot app pushes', () => {
    expect(wf('sync.yml')).not.toContain('contents: write');
    expect(wf('extract.yml')).not.toContain('contents: write');
  });
});
