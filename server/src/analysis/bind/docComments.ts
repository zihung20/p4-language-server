import { countNewlines } from '../../common/text.js';
import type { Token } from '../../lexer/token.js';

/** *\/` doc comments, keyed by the offset of the token
 * they precede, so the binder can attach them to declarations.
 */
export function collectDocComments(tokens: readonly Token[]): Map<number, string> {
	const docs = new Map<number, string>();

	for (const token of tokens) {
		const doc = docCommentBefore(token);
		if (doc) {
			docs.set(token.span.start, doc);
		}
	}
	return docs;
}

/** The doc comments directly above a token. A blank line or a plain comment in between cuts them off. */
function docCommentBefore(token: Token): string | undefined {
	const lines: string[] = [];
	for (const trivia of token.leading) {
		if (trivia.kind === 'doc-comment') {
			lines.push(cleanDocComment(trivia.text));
			continue;
		}
		const isLineBreakOnly = trivia.kind === 'whitespace' && countNewlines(trivia.text) <= 1;
		if (!isLineBreakOnly) {
			lines.length = 0;
		}
	}
	return lines.length > 0 ? lines.join('\n').trim() : undefined;
}

function cleanDocComment(text: string): string {
	if (text.startsWith('///')) {
		return text.slice(3).trim();
	}
	return text
		.replace(/^\/\*\*/, '')
		.replace(/\*\/$/, '')
		.split('\n')
		.map((line) => line.replace(/^\s*\* ?/, '').trim())
		.join('\n')
		.trim();
}
