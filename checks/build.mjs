import { build } from 'esbuild';
await build({
  entryPoints: ['src/gate-cli.ts', 'src/merged-cli.ts', 'src/extract-plan-cli.ts', 'src/extract-commit-cli.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  outdir: 'dist',
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  logLevel: 'info',
});
