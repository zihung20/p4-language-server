// Flags comment blocks longer than MAX_LINES in the server and client sources.
// A long comment usually means the code needs a better name, a smaller
// function, or a note in docs/ instead (see CLAUDE.md, "Comments").
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const MAX_LINES = 10;
const ROOTS = ['server/src', 'client/src'];

function* sourceFiles(dir: string): Generator<string> {
	for (const name of readdirSync(dir)) {
		const full = join(dir, name);
		if (statSync(full).isDirectory()) {
			yield* sourceFiles(full);
		} else if (full.endsWith('.ts')) {
			yield full;
		}
	}
}

function longComments(text: string): { line: number; length: number }[] {
	const found: { line: number; length: number }[] = [];
	let start = -1;
	let inBlock = false;
	text.split('\n').forEach((raw, i) => {
		const line = raw.trim();
		const isComment = inBlock || line.startsWith('//') || line.startsWith('/*');
		if (line.startsWith('/*') && !line.includes('*/')) {
			inBlock = true;
		} else if (inBlock && line.includes('*/')) {
			inBlock = false;
		}
		if (isComment && start < 0) {
			start = i;
		}
		if (!isComment && start >= 0) {
			if (i - start > MAX_LINES) {
				found.push({ line: start + 1, length: i - start });
			}
			start = -1;
		}
	});
	return found;
}

let problems = 0;
for (const root of ROOTS) {
	for (const file of sourceFiles(root)) {
		for (const { line, length } of longComments(readFileSync(file, 'utf8'))) {
			console.log(`${relative(process.cwd(), file)}:${line}  comment is ${length} lines (max ${MAX_LINES})`);
			problems++;
		}
	}
}
if (problems) {
	console.log(`\n${problems} long comment(s). Shorten them, or move the explanation to docs/.`);
	process.exit(1);
}
console.log('Comments OK.');
