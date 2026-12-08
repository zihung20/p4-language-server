import type { Token } from '../lexer/token.js';
import type { Analysis } from '../analysis/analyzer.js';

/** A position in a file, as every position feature receives it (see `Session.locate`). */
export interface Cursor {
	readonly analysis: Analysis;
	/** The file the position is in; any file of the unit. */
	readonly uri: string;
	/** The position as an offset in the unit. */
	readonly offset: number;
	/** The file's own tokens as written, at their unit offsets. */
	readonly tokens: readonly Token[];
}

/** The token under `offset`, touching either end; `tokens` are in offset order. */
export function tokenAt(tokens: readonly Token[], offset: number): Token | undefined {
	for (const token of tokens) {
		if (offset >= token.span.start && offset <= token.span.end) {
			return token;
		}
		if (token.span.start > offset) {
			break;
		}
	}
	return undefined;
}
