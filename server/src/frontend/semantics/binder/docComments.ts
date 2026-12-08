import type { Token, Trivia } from '../../syntax/unit/lexer/token.js';

/**
 * The comment written directly above each token, keyed by the token's offset, so the binder can attach
 * it to the declaration starting there. Like clangd, any comment style counts (`//`, `/* *\/`, `///`,
 * `/** *\/`): most P4 code documents with plain `//` comments.
 */
export function collectDocComments(tokens: readonly Token[]): Map<number, string> {
	const docs = new Map<number, string>();
	tokens.forEach((token, index) => {
		const doc = commentAbove(token.leading, index === 0);
		if (doc) {
			docs.set(token.span.start, doc);
		}
	});
	return docs;
}

/**
 * The comments on the lines just above a token. A blank line cuts them off. A comment that ends a line
 * of code belongs to that code, and so does a line indented further than the token, which continues it.
 */
function commentAbove(leading: readonly Trivia[], startOfFile: boolean): string | undefined {
	const tokenIndent = indentAfter(leading.at(-1));
	const lines: string[] = [];
	leading.forEach((trivia, index) => {
		if (trivia.kind === 'whitespace') {
			if (newlines(trivia.text) >= 2) {
				lines.length = 0;
			}
			return;
		}
		const previous = leading[index - 1];
		const startsLine = previous ? previous.kind === 'whitespace' && newlines(previous.text) > 0 : startOfFile;
		if (!startsLine) {
			lines.length = 0;
		} else if (indentAfter(previous) <= tokenIndent) {
			lines.push(cleanComment(trivia.text));
		}
	});
	const text = withoutBanners(lines.join('\n'));
	return text === '' ? undefined : text;
}

/** Banner lines such as `// -----` carry no words; blank lines stay, to keep paragraphs apart. */
function withoutBanners(text: string): string {
	return text
		.split('\n')
		.filter((line) => line === '' || /\w/.test(line))
		.join('\n')
		.trim();
}

const newlines = (text: string): number => text.split('\n').length - 1;

/** Columns of indentation that whitespace trivia leaves on its last line. */
function indentAfter(trivia: Trivia | undefined): number {
	if (trivia?.kind !== 'whitespace' || newlines(trivia.text) === 0) {
		return 0;
	}
	return trivia.text.slice(trivia.text.lastIndexOf('\n') + 1).length;
}

function cleanComment(text: string): string {
	if (text.startsWith('//')) {
		return text.replace(/^\/\/\/?/, '').trim();
	}
	return text
		.replace(/^\/\*\*?/, '')
		.replace(/\*\/$/, '')
		.split('\n')
		.map((line) => line.replace(/^\s*\* ?/, '').trim())
		.join('\n')
		.trim();
}
