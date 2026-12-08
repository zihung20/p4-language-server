import { type Analysis, T, type Token } from '../frontend/index.js';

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

/** The call whose argument list holds the cursor. */
export interface EnclosingCall {
	/** The name before the `(`. */
	readonly callee: Token;
	/** Zero-based index of the argument the cursor is in. */
	readonly argumentIndex: number;
}

/**
 * Walks backwards to the unclosed `(` the cursor sits inside, counting the
 * commas at that nesting level. Stops at a statement boundary or an unclosed `[`.
 */
export function enclosingCall(tokens: readonly Token[], offset: number): EnclosingCall | undefined {
	let depth = 0;
	let commas = 0;
	for (let i = tokens.length - 1; i >= 0; i--) {
		const token = tokens[i]!;
		if (token.span.start >= offset) {
			continue;
		}
		if (token.kind === T.RParen || token.kind === T.RBracket) {
			depth++;
		} else if ((token.kind === T.LParen || token.kind === T.LBracket) && depth > 0) {
			depth--;
		} else if (token.kind === T.LParen) {
			return callAt(tokens[i - 1], commas);
		} else if (token.kind === T.Comma && depth === 0) {
			commas++;
		} else if (token.kind === T.LBracket || STATEMENT_BOUNDARIES.has(token.kind)) {
			return undefined;
		}
	}
	return undefined;
}

const STATEMENT_BOUNDARIES: ReadonlySet<T> = new Set([T.Semicolon, T.LBrace, T.RBrace]);

/** A `(` not preceded by a name is a grouping paren or a cast. */
function callAt(callee: Token | undefined, argumentIndex: number): EnclosingCall | undefined {
	return callee && (callee.kind === T.Identifier || callee.kind === T.Apply) ? { callee, argumentIndex } : undefined;
}
