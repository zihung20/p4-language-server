// Bundles the extension (client) and the language server into dist/.
// `node tools/build.ts [--watch] [--production]`
import esbuild, { type BuildOptions } from 'esbuild';

/** Options shared by the client and server bundles. */
const nodeBundle: BuildOptions = {
	bundle: true,
	format: 'esm',
	platform: 'node',
	target: 'node24',
	logLevel: 'warning',
	// jsonc-parser's default (UMD) build uses dynamic requires esbuild cannot follow.
	alias: { 'jsonc-parser': 'jsonc-parser/lib/esm/main.js' },
	// Bundled CommonJS dependencies still call require(): `fs` and the like, and in the
	// client `vscode`, which VS Code resolves for require() as well as for import.
	banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" }
};

const ENTRIES: BuildOptions[] = [
	{ entryPoints: ['client/src/extension.ts'], outfile: 'dist/client.js' },
	{ entryPoints: ['server/src/lsp/server.ts'], outfile: 'dist/server.js' }
];

async function main(): Promise<void> {
	const production = process.argv.includes('--production');
	const builds = ENTRIES.map((entry) => ({
		...nodeBundle,
		...entry,
		external: ['vscode'],
		sourcemap: !production,
		minify: production,
		logLevel: 'info' as const
	}));
	if (!process.argv.includes('--watch')) {
		return void (await Promise.all(builds.map((b) => esbuild.build(b))));
	}
	for (const options of builds) {
		await (await esbuild.context(options)).watch();
	}
}

if (import.meta.main) {
	await main();
}
