// Bundles the TypeScript test files with esbuild, then runs them under
// `node --test`. Avoids a separate ts-node/tsx dependency, and means tests
// exercise exactly the module graph the server bundles.
import esbuild from 'esbuild';
import { globSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';

const outdir = '.test-build';
rmSync(outdir, { recursive: true, force: true });
mkdirSync(outdir, { recursive: true });

const entryPoints = globSync('test/**/*.test.ts');
if (entryPoints.length === 0) {
	console.error('No test files found.');
	process.exit(1);
}

await esbuild.build({
	entryPoints,
	outdir,
	bundle: true,
	format: 'cjs',
	platform: 'node',
	target: 'node20',
	sourcemap: 'inline',
	logLevel: 'warning'
});

const result = spawnSync(
	process.execPath,
	['--test', '--enable-source-maps', ...globSync(`${outdir}/**/*.js`)],
	{ stdio: 'inherit' }
);
process.exit(result.status ?? 1);
