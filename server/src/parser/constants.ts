import { T } from '../lexer/token.js';
import type * as ast from './ast/index.js';

/**
 * Tokens that may appear where the grammar writes `name`.
 *
 * `apply`, `state`, `type` and `list` are reserved words that the grammar
 * nevertheless permits as ordinary names (`nonTypeName` in Appendix G), which is
 * why they cannot simply be rejected here.
 */
export const NAME_TOKENS: ReadonlySet<T> = new Set([T.Identifier, T.Apply, T.State, T.Type, T.List]);

export const ASSIGN_OPERATORS: ReadonlySet<T> = new Set([T.Assign, T.CompoundAssign]);

/** Binary operator precedence, loosest first. Mirrors Section 8 of the spec. */
export const BINARY_PRECEDENCE: ReadonlyArray<readonly T[]> = [
	[T.OrOr],
	[T.AndAnd],
	[T.Pipe],
	[T.Caret],
	[T.Amp],
	[T.Eq, T.Ne],
	[T.Lt, T.Gt, T.Le, T.Ge],
	[T.Shl, T.Shr],
	[T.PlusPlus],
	[T.Plus, T.Minus, T.PlusSat, T.MinusSat],
	[T.Star, T.Slash, T.Percent]
];

export const BINARY_OPERATOR_TEXT: Partial<Record<T, ast.BinaryOperator>> = {
	[T.OrOr]: '||',
	[T.AndAnd]: '&&',
	[T.Pipe]: '|',
	[T.Caret]: '^',
	[T.Amp]: '&',
	[T.Eq]: '==',
	[T.Ne]: '!=',
	[T.Lt]: '<',
	[T.Gt]: '>',
	[T.Le]: '<=',
	[T.Ge]: '>=',
	[T.Shl]: '<<',
	[T.Shr]: '>>',
	[T.PlusPlus]: '++',
	[T.Plus]: '+',
	[T.Minus]: '-',
	[T.PlusSat]: '|+|',
	[T.MinusSat]: '|-|',
	[T.Star]: '*',
	[T.Slash]: '/',
	[T.Percent]: '%'
};

/**
 * Recovery synchronisation sets.
 */
export const STOP_AT_SEMI: ReadonlySet<T> = new Set([T.Semicolon, T.RBrace]);
export const STOP_AT_BRACE: ReadonlySet<T> = new Set([T.RBrace]);

/** Tokens that can begin an expression, used by the cast/paren heuristic. */
export const EXPRESSION_START: ReadonlySet<T> = new Set([
	T.Identifier,
	T.Integer,
	T.String,
	T.True,
	T.False,
	T.This,
	T.Error,
	T.LParen,
	T.LBrace,
	T.Bang,
	T.Tilde,
	T.Minus,
	T.Plus,
	T.InvalidHeader,
	T.Underscore,
	T.Default,
	T.Dot
]);
