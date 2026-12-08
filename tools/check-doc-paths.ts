/**
 * Fails when a doc names a repo file or folder that does not exist, so docs
 * cannot keep pointing at code that moved. Checks `backticked/paths.ts`, folders
 * (`rules/builtin/`) and relative Markdown links. Decisions are history, so
 * they may name old paths and are skipped.
 */
import { existsSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { globSync } from 'tinyglobby';

const DOCS = ['docs/**/*.md', '*.md', 'server/src/**/README.md'];
const SKIP = ['**/node_modules/**', 'docs/decisions/**', 'docs/.vitepress/**'];
// Where a short path like `features/hover.ts` may be rooted.
const BASES = ['.', 'server/src', 'server/src/analysis', 'server/src/analysis/checks', 'client/src', 'test', 'packs/tna', 'packs/v1model'];
// Paths in examples that live in the user's project, not this repo.
const EXAMPLES = /^(src\/|old\/|mypack\/|\.p4packs\/|\.cache\/|build\/)|(^|\/)(X|Y|NNN)\b/;

const looksLikePath = (token: string): boolean => /^[\w.@-]+(\/[\w.@-]+)*(\/|\.[a-z]{1,5})$/.test(token) && token.includes('/');

function missingIn(file: string): string[] {
	const text = readFileSync(file, 'utf8');
	const here = path.dirname(file);
	const ticked = [...text.matchAll(/`([^`\s]+)`/g)].map((m) => m[1] ?? '').filter((t) => looksLikePath(t) && !EXAMPLES.test(t));
	const linked = [...text.matchAll(/\]\(((?:\.\.?\/)[^)#\s]+\.md)(?:#[^)]*)?\)/g)].map((m) => m[1] ?? '');
	const missing = ticked.filter((t) => !BASES.some((base) => existsSync(path.join(base, t))) && !existsSync(path.join(here, t)));
	return [...missing, ...linked.filter((link) => !existsSync(path.join(here, link)))].map((p) => `${file}: ${p}`);
}

const problems = globSync(DOCS, { ignore: SKIP }).flatMap(missingIn);
if (problems.length > 0) {
	console.error(`Docs point at paths that do not exist:\n${problems.join('\n')}`);
	process.exit(1);
}
