import { $ } from 'bun';
import { rm } from 'node:fs/promises';
import pkg from '../package.json';

const root = new URL('..', import.meta.url).pathname;
const subpaths = ['openapi', 'platform-bun', 'typebox'];

await rm(`${root}dist`, { recursive: true, force: true });

const result = await Bun.build({
  entrypoints: subpaths.map((s) => `${root}src/${s}/index.ts`),
  root: `${root}src`,
  outdir: `${root}dist`,
  format: 'esm',
  target: 'node',
  splitting: true,
  sourcemap: 'linked',
  external: [...Object.keys(pkg.peerDependencies), 'node:*'],
});
if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}

await $`tsc -p ${root}tsconfig.json`;
console.log(`built ${result.outputs.length} files + declarations`);
