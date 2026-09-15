import esbuild from 'esbuild';

const watch = process.argv.includes('--watch');
const production = process.argv.includes('--production');

/** @type {import('esbuild').BuildOptions} */
const shared = {
	bundle: true,
	format: 'cjs',
	platform: 'node',
	target: 'node20',
	sourcemap: !production,
	minify: production,
	logLevel: 'info'
};

const builds = [
	{
		...shared,
		entryPoints: ['client/src/extension.ts'],
		outfile: 'dist/client.js',
		external: ['vscode']
	},
	{
		...shared,
		entryPoints: ['server/src/server.ts'],
		outfile: 'dist/server.js',
		external: ['vscode']
	}
];

if (watch) {
	for (const options of builds) {
		const ctx = await esbuild.context(options);
		await ctx.watch();
	}
} else {
	await Promise.all(builds.map((options) => esbuild.build(options)));
}
