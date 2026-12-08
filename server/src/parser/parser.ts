import type { Token } from '../lexer/token.js';
import type * as ast from './ast/index.js';
import { parseProgram } from './parseTopLevel.js';
import { ParserState, type ParseError } from './state.js';

export type { ParseError } from './state.js';

export interface ParseResult {
	readonly program: ast.Program;
	readonly errors: readonly ParseError[];
}

/**
 * Recursive-descent parser for P4_16. It never throws and never uses a symbol
 * table; parser/README.md explains why.
 */
export function parse(tokens: readonly Token[]): ParseResult {
	const state = new ParserState(tokens);
	return { program: parseProgram(state), errors: state.errors };
}
