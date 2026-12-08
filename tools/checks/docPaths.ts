/**
 * Fails when a doc, or a comment in code, names a repo file or folder that does
 * not exist, so neither keeps pointing at code that moved. Checks backticked
 * paths such as `docs/index.md`, folders (`rules/builtin/`) and relative
 * Markdown links. Decisions are history, so they may name old paths and are
 * skipped.
 */
import { existsSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { globSync } from 'tinyglobby';

const DOCS = ['docs/**/*.md', '*.md', '**/README.md', '{server,client}/src/**/*.ts', '{shared,test,tools}/**/*.ts'];
const SKIP = [
	'**/node_modules/**',
	'.cache/**',
	'.vscode-test/**',
	'dist/**',
	'docs/decisions/**',
	'docs/.vitepress/**'
];
// Where a short path like `features/outline.ts` may be rooted; a page about one
// folder names its subfolders without the folder, as in `hover/`.
const BASES = [
	'.',
	'server/src',
	'server/src/lsp',
	'server/src/features',
	'server/src/targets',
	'server/src/frontend',
	'server/src/frontend/syntax',
	'server/src/frontend/syntax/unit',
	'server/src/frontend/semantics',
	'server/src/frontend/semantics/checks',
	'client/src',
	'test',
	'packs/tna-tofino',
	'packs/v1model-bmv2'
];
// Paths in examples that live in the user's project, not this repo.
const EXAMPLES = /^(src\/|\.vscode\/|old\/|mypack\/|\.p4packs\/|\.cache\/|build\/)|(^|\/)(X|Y|NNN)\b/;

const looksLikePath = (token: string): boolean =>
	/^[\w.@-]+(\/[\w.@-]+)*(\/|\.[a-z]{1,5})$/.test(token) && token.includes('/');

/** In code, only comments are prose; backticks elsewhere are template literals. */
function proseOf(file: string): string {
	const text = readFileSync(file, 'utf8');
	return file.endsWith('.md') ? text : (text.match(/\/\*[\s\S]*?\*\/|\/\/.*$/gm) ?? []).join('\n');
}

function missingIn(file: string): string[] {
	const text = proseOf(file);
	const here = path.dirname(file);
	const ticked = [...text.matchAll(/`([^`\s]+)`/g)]
		.map((m) => m[1] ?? '')
		.filter((t) => looksLikePath(t) && !EXAMPLES.test(t));
	const linked = [...text.matchAll(/\]\(((?:\.\.?\/)[^)#\s]+\.md)(?:#[^)]*)?\)/g)].map((m) => m[1] ?? '');
	const missing = ticked.filter(
		(t) => !BASES.some((base) => existsSync(path.join(base, t))) && !existsSync(path.join(here, t))
	);
	return [...missing, ...linked.filter((link) => !existsSync(path.join(here, link)))].map((p) => `${file}: ${p}`);
}

const problems = globSync(DOCS, { ignore: SKIP }).flatMap(missingIn);
if (problems.length > 0) {
	console.error(`Docs and comments point at paths that do not exist:\n${problems.join('\n')}`);
	process.exit(1);
}
