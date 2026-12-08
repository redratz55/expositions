/**
 * Print the proof ids extract.yml should extract now, as a JSON array (also written to GITHUB_OUTPUT
 * as `ids=`, with `more=true` when proofs are still waiting after this batch).
 * Reads content/proofs from the current checkout; runs nothing from it.
 *
 *   node checks/dist/extract-plan-cli.js [--only <id>] [--max <n>]
 */
import { appendFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { BATCH, planBatch, proofStates } from './extract-plan';

function main() {
  const { values } = parseArgs({ options: { only: { type: 'string' }, max: { type: 'string', default: String(BATCH) } } });
  const max = Number(values.max);
  if (!Number.isInteger(max) || max < 1) throw new Error('--max must be a positive integer');
  const today = new Date().toISOString().slice(0, 10);
  let states = proofStates(path.join(process.cwd(), 'content'));
  if (values.only) states = states.filter((s) => s.id === values.only).map((s) => ({ ...s, failure: null }));
  const { ids, more } = planBatch(states, today, max);
  console.log(JSON.stringify({ ids, more }));
  // A run for one proof (--only) never starts another.
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, `ids=${JSON.stringify(ids)}\nmore=${String(more && !values.only)}\n`);
}

main();
