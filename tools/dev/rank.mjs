#!/usr/bin/env node
// Print the proofs most worth explaining, to help pick content/featured.json by hand.
//   pnpm --filter site build && node tools/dev/rank.mjs [--top 40]
// Reads site/dist/interest.json (written by the site build).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { top: { type: 'string', default: '40' } } });
const top = Number(values.top);
const file = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..', 'site', 'dist', 'interest.json');
let data;
try {
  data = JSON.parse(readFileSync(file, 'utf8'));
} catch {
  console.error(`No ${file}: build the site first (pnpm --filter site build).`);
  process.exit(1);
}
for (const p of data.proofs.slice(0, top)) console.log(`${String(p.score).padStart(3)}  ${p.id.padEnd(28)} ${p.title}\n     ${p.why}`);
