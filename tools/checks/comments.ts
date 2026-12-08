// Flags comment blocks longer than MAX_LINES in our TypeScript, and a doc
// comment followed straight by another, which no longer sits on its code.
// A long comment usually means the code needs a better name, a smaller
// function, or a note in docs/ instead (see CLAUDE.md, "Comments").
import { readFileSync } from 'node:fs';
import { globSync } from 'tinyglobby';

const MAX_LINES = 10;
const SOURCES = ['{server,client}/src/**/*.ts', '{shared,test,tools}/**/*.ts'];

interface LongComment {
	readonly line: number;
	readonly length: number;
}

function longComments(text: string): LongComment[] {
	const found: LongComment[] = [];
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

/** Lines where a doc comment starts right after another ends; the first has lost its declaration. */
function strandedDocComments(text: string): number[] {
	const lines = text.split('\n').map((line) => line.trim());
	return lines.flatMap((line, i) => (i > 0 && line.startsWith('/**') && lines[i - 1]!.endsWith('*/') ? [i + 1] : []));
}

let problems = 0;
for (const file of globSync(SOURCES, { ignore: ['**/node_modules/**'] }).sort()) {
	for (const { line, length } of longComments(readFileSync(file, 'utf8'))) {
		console.log(`${file}:${line}  comment is ${length} lines (max ${MAX_LINES})`);
		problems++;
	}
	for (const line of strandedDocComments(readFileSync(file, 'utf8'))) {
		console.log(`${file}:${line}  doc comment right after another; move the first back onto its declaration`);
		problems++;
	}
}
if (problems) {
	console.log(
		`\n${problems} comment problem(s). Shorten a long one or move it to docs/; put a stranded one back on its code.`
	);
	process.exit(1);
}
console.log('Comments OK.');
