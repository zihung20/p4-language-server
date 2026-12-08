import { integerOf, stringOf, T } from '../unit/lexer/token.js';
import type * as ast from '../ast/ast.js';
import { NAME_TOKENS, BINARY_PRECEDENCE, EXPRESSION_START } from './constants.js';
import type { TokenCursor } from './tokenCursor.js';
import { parseName } from './parseNames.js';
import { tryParseType, findTypeArgumentsEnd, parseTypeArgumentList } from './parseTypes.js';

export function parseExpression(p: TokenCursor): ast.Expr {
	return parseTernaryExpression(p);
}

function parseTernaryExpression(p: TokenCursor): ast.Expr {
	const start = p.here();
	const condition = parseBinaryExpression(p, 0);

	if (p.at(T.Question)) {
		p.advance();
		const whenTrue = parseTernaryExpression(p);
		p.expect(T.Colon, 'in a conditional expression');
		const whenFalse = parseTernaryExpression(p);
		return { kind: 'TernaryExpr', span: p.span(start), condition, whenTrue, whenFalse };
	}

	return condition;
}

function parseBinaryExpression(p: TokenCursor, level: number): ast.Expr {
	if (level >= BINARY_PRECEDENCE.length) {
		return parseUnaryExpression(p);
	}

	const start = p.here();
	const operatorsAtLevel = BINARY_PRECEDENCE[level]!;
	let left = parseBinaryExpression(p, level + 1);

	for (;;) {
		if (!operatorsAtLevel.includes(p.peek().kind)) {
			return left;
		}

		const operatorSpan = p.peek().span;
		const operator = p.advanceOneOf(BINARY_OPERATORS);
		const right = parseBinaryExpression(p, level + 1);
		left = {
			kind: 'BinaryExpr',
			span: p.span(start),
			operator,
			operatorSpan,
			left,
			right
		};
	}
}

const PREFIX_OPERATORS: readonly T[] = [T.Bang, T.Tilde, T.Minus, T.Plus];

const UNARY_OPERATORS = ['!', '~', '-', '+'] as const satisfies readonly ast.UnaryExpr['operator'][];

const BINARY_OPERATORS = [
	'*',
	'/',
	'%',
	'+',
	'-',
	'|+|',
	'|-|',
	'<<',
	'>>',
	'<',
	'>',
	'<=',
	'>=',
	'==',
	'!=',
	'&',
	'^',
	'|',
	'++',
	'&&',
	'||'
] as const satisfies readonly ast.BinaryOperator[];

function parseUnaryExpression(p: TokenCursor): ast.Expr {
	const start = p.here();

	if (PREFIX_OPERATORS.some((kind) => p.at(kind))) {
		const operator = p.advanceOneOf(UNARY_OPERATORS);
		const operand = parseUnaryExpression(p);
		return { kind: 'UnaryExpr', span: p.span(start), operator, operand };
	}

	const primary = parsePrimaryExpression(p);
	return parsePostfixExpression(p, primary);
}

/** Member access, indexing, slices and calls, applied left to right. */
function parsePostfixExpression(p: TokenCursor, base: ast.Expr): ast.Expr {
	const start = base.span.start;
	let expr = base;
	for (;;) {
		const next = parsePostfix(p, start, expr);
		if (!next) {
			return expr;
		}
		expr = next;
	}
}

function parsePostfix(p: TokenCursor, start: number, expr: ast.Expr): ast.Expr | undefined {
	if (p.at(T.Dot)) {
		const dotSpan = p.advance().span;
		const member = parseName(p);
		return { kind: 'MemberExpr', span: p.span(start), object: expr, member, dotSpan };
	}
	if (p.eat(T.LBracket)) {
		return parseIndexOrSlice(p, start, expr);
	}
	// An explicit type argument list, as in `packet.lookahead<bit<16>>()`.
	if (p.at(T.Lt) && isGenericCall(p)) {
		return parseCall(p, start, expr, parseTypeArgumentList(p));
	}
	if (p.at(T.LParen)) {
		return parseCall(p, start, expr, []);
	}
	return undefined;
}

/** After `[`: `a[i]`, `a[hi:lo]` or `a[base +: width]`. */
function parseIndexOrSlice(p: TokenCursor, start: number, value: ast.Expr): ast.Expr {
	const first = parseExpression(p);
	if (p.eat(T.PlusColon)) {
		const width = parseExpression(p);
		p.expect(T.RBracket, 'to close a bit slice');
		return { kind: 'SliceExpr', span: p.span(start), value, hi: first, lo: width, indexed: true };
	}
	if (p.eat(T.Colon)) {
		const lo = parseExpression(p);
		p.expect(T.RBracket, 'to close a bit slice');
		return { kind: 'SliceExpr', span: p.span(start), value, hi: first, lo };
	}
	p.expect(T.RBracket, 'to close an index');
	return { kind: 'IndexExpr', span: p.span(start), array: value, index: first };
}

function parseCall(p: TokenCursor, start: number, callee: ast.Expr, typeArgs: ast.TypeNode[]): ast.CallExpr {
	const argsStart = p.here();
	const args = parseArgumentList(p);
	return {
		kind: 'CallExpr',
		span: p.span(start),
		callee,
		typeArgs,
		args,
		argsSpan: { start: argsStart, end: p.lastEnd() }
	};
}

/** True when the `<` here opens type arguments that a `(` follows. */
function isGenericCall(p: TokenCursor): boolean {
	const end = findTypeArgumentsEnd(p);
	return end !== undefined && p.at(T.LParen, end + 1);
}

/** Tokens that are a whole expression on their own, with nothing but a span. */
const KEYWORD_EXPRESSIONS: ReadonlyMap<T, KeywordExpr['kind']> = new Map([
	[T.This, 'ThisExpr'],
	[T.Underscore, 'DontCareExpr'],
	[T.DotDotDot, 'DotsExpr'],
	[T.InvalidHeader, 'InvalidHeaderExpr'],
	[T.Default, 'DefaultExpr']
]);

type KeywordExpr = Extract<
	ast.Expr,
	{ kind: 'ThisExpr' | 'DontCareExpr' | 'DotsExpr' | 'InvalidHeaderExpr' | 'DefaultExpr' }
>;

function parsePrimaryExpression(p: TokenCursor): ast.Expr {
	const start = p.here();
	const token = p.peek();
	const keywordKind = KEYWORD_EXPRESSIONS.get(token.kind);
	if (keywordKind) {
		p.advance();
		return { kind: keywordKind, span: p.span(start) };
	}

	switch (token.kind) {
		case T.Integer:
			p.advance();
			return {
				kind: 'IntLiteral',
				span: p.span(start),
				value: integerOf(token),
				text: token.text
			};

		case T.String:
			p.advance();
			return { kind: 'StringLiteral', span: p.span(start), value: stringOf(token) };

		case T.True:
		case T.False:
			p.advance();
			return { kind: 'BoolLiteral', span: p.span(start), value: token.kind === T.True };

		case T.Error: {
			// `error.NoError` -- the `error` type used as an expression namespace.
			p.advance();
			const name: ast.Name = {
				kind: 'Name',
				span: p.span(start),
				text: 'error',
				dotPrefix: false,
				missing: false
			};
			return { kind: 'NameExpr', span: p.span(start), name };
		}

		case T.LBrace:
			return parseBraceExpression(p, start);

		case T.LParen:
			return parseParenOrCast(p, start);

		default:
			break;
	}

	if (NAME_TOKENS.has(token.kind) || token.kind === T.Dot) {
		const name = parseName(p);
		return { kind: 'NameExpr', span: p.span(start), name };
	}

	p.error(`Expected an expression, found \`${p.describe(token)}\`.`);
	return p.skipAsErrorNode(start, AFTER_EXPRESSION);
}

/** Tokens that can end an expression, where recovery from a broken one stops. */
const AFTER_EXPRESSION: ReadonlySet<T> = new Set([T.Semicolon, T.RBrace, T.RParen, T.Comma, T.Colon]);

/** `{ a, b }`, `{ f = v }`, or `{ f = v, ... }`. */
function parseBraceExpression(p: TokenCursor, start: number): ast.Expr {
	p.expect(T.LBrace);

	// A struct literal is recognised by `name =` in its first element.
	const isStruct = NAME_TOKENS.has(p.peek().kind) && p.at(T.Assign, 1);

	if (isStruct) {
		let hasDots = false;
		const fields = p
			.commaList(T.RBrace, () => {
				if (p.eat(T.DotDotDot)) {
					hasDots = true;
					return undefined;
				}
				return parseStructField(p);
			})
			.filter((field) => field !== undefined);

		p.expect(T.RBrace, 'to close a structure literal');
		return { kind: 'StructExpr', span: p.span(start), fields, hasDots };
	}

	const elements = p.commaList(T.RBrace, () => parseExpression(p));

	p.expect(T.RBrace, 'to close a list literal');
	return { kind: 'ListExpr', span: p.span(start), elements };
}

function parseStructField(p: TokenCursor): ast.StructField {
	const start = p.here();
	const name = parseName(p);
	p.expect(T.Assign, 'in a structure literal');
	const value = parseExpression(p);
	return { kind: 'StructField', span: p.span(start), name, value };
}

/**
 * `(expr)` or `(Type)expr`. For `(name)` the parser cannot know if `name` is a
 * type, so it picks the common reading and records the other in `castCandidate`.
 */
function parseParenOrCast(p: TokenCursor, start: number): ast.Expr {
	const castType = p.speculate(() => parseCastPrefix(p));
	if (castType) {
		const operand = parseUnaryExpression(p);
		return { kind: 'CastExpr', span: p.span(start), type: castType, operand };
	}

	p.expect(T.LParen);
	const inner = parseExpression(p);
	p.expect(T.RParen, 'to close a parenthesised expression');

	const couldBeCast = inner.kind === 'NameExpr' && EXPRESSION_START.has(p.peek().kind);
	return {
		kind: 'ParenExpr',
		span: p.span(start),
		inner,
		...(couldBeCast ? { castCandidate: inner.name } : {})
	};
}

/** `(Type)` followed by a value to cast; `undefined` when it does not read as one. */
function parseCastPrefix(p: TokenCursor): ast.TypeNode | undefined {
	p.eat(T.LParen);
	const type = tryParseType(p);
	if (!type || !p.at(T.RParen)) {
		return undefined;
	}
	const next = p.peek(1).kind;
	// `(a) + b` and `(a) - b` read far more naturally as arithmetic on a
	// parenthesised value than as a cast of a signed literal, so those two
	// operators are left to the expression parser.
	const isSignAfterName = type.kind === 'TypeName' && (next === T.Plus || next === T.Minus);
	if (isSignAfterName || !EXPRESSION_START.has(next)) {
		return undefined;
	}
	p.eat(T.RParen);
	return type;
}

export function parseArgumentList(p: TokenCursor): ast.Argument[] {
	if (!p.expect(T.LParen, 'to open an argument list')) {
		return [];
	}
	const args = p.commaList(T.RParen, () => parseArgument(p));
	p.expect(T.RParen, 'to close an argument list');
	return args;
}

/** A value, or `name = value` for a named argument. */
function parseArgument(p: TokenCursor): ast.Argument {
	const start = p.here();
	const isNamed = NAME_TOKENS.has(p.peek().kind) && p.at(T.Assign, 1);
	const name = isNamed ? parseName(p) : undefined;
	if (isNamed) {
		p.eat(T.Assign);
	}
	const value = parseExpression(p);
	return { kind: 'Argument', span: p.span(start), ...(name ? { name } : {}), value };
}
