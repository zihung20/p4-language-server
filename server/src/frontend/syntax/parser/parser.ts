import type { Token } from '../unit/lexer/token.js';
import type * as ast from '../ast/ast.js';
import { parseProgram } from './parseTopLevel.js';
import { TokenCursor, type ParseError } from './tokenCursor.js';

export type { ParseError } from './tokenCursor.js';

export interface ParseResult {
	readonly program: ast.Program;
	readonly errors: readonly ParseError[];
}

/**
 * Recursive-descent parser for P4_16. It never throws and never uses a symbol
 * table; docs/architecture/server/frontend/syntax.md explains why.
 */
export function parse(tokens: readonly Token[]): ParseResult {
	const cursor = new TokenCursor(tokens);
	const program = parseProgram(cursor);
	return { program, errors: cursor.errors };
}
