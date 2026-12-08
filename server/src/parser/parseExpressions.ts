import { T } from '../lexer/token.js';
import type * as ast from './ast/index.js';
import { NAME_TOKENS, BINARY_PRECEDENCE, BINARY_OPERATOR_TEXT, EXPRESSION_START } from './constants.js';
import type { ParserState } from './state.js';
import { parseName } from './parseTopLevel.js';
import { tryParseType, canBeTypeArgumentList, parseTypeArgumentList } from './parseTypes.js';

/** Expressions, by precedence. */

/**
 * An initializer is an expression, but also admits the `...` "rest" form and
 * brace-enclosed list and struct literals.
 */
export function parseInitializer(p: ParserState): ast.Expr {
	return parseExpression(p);
}

export function parseExpression(p: ParserState): ast.Expr {
	return parseTernaryExpression(p);
}

function parseTernaryExpression(p: ParserState): ast.Expr {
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

function parseBinaryExpression(p: ParserState, level: number): ast.Expr {
	if (level >= BINARY_PRECEDENCE.length) {
		return parseUnaryExpression(p);
	}

	const start = p.here();
	let left = parseBinaryExpression(p, level + 1);

	for (;;) {
		const kind = p.peek().kind;
		if (!BINARY_PRECEDENCE[level]!.includes(kind)) {
			return left;
		}

		const operatorToken = p.advance();
		const operator = BINARY_OPERATOR_TEXT[kind]!;
		const right = parseBinaryExpression(p, level + 1);
		left = {
			kind: 'BinaryExpr',
			span: p.span(start),
			operator,
			operatorSpan: operatorToken.span,
			left,
			right
		};
	}
}

const PREFIX_OPERATORS: readonly T[] = [T.Bang, T.Tilde, T.Minus, T.Plus];

function parseUnaryExpression(p: ParserState): ast.Expr {
	const start = p.here();

	if (PREFIX_OPERATORS.some((kind) => p.at(kind))) {
		const operator = p.advance().text as '!' | '~' | '-' | '+';
		const operand = parseUnaryExpression(p);
		return { kind: 'UnaryExpr', span: p.span(start), operator, operand };
	}

	return parsePostfixExpression(p, parsePrimaryExpression(p));
}

/** Member access, indexing, slices and calls, applied left to right. */
function parsePostfixExpression(p: ParserState, base: ast.Expr): ast.Expr {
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

function parsePostfix(p: ParserState, start: number, expr: ast.Expr): ast.Expr | undefined {
	if (p.at(T.Dot)) {
		const dotSpan = p.advance().span;
		const member = parseName(p);
		return { kind: 'MemberExpr', span: p.span(start), object: expr, member, dotSpan };
	}
	if (p.eat(T.LBracket)) {
		return parseIndexOrSlice(p, start, expr);
	}
	// An explicit type argument list, as in `packet.lookahead<bit<16>>()`.
	if (p.at(T.Lt) && canBeTypeArgumentList(p) && looksLikeGenericCall(p)) {
		return parseCall(p, start, expr, parseTypeArgumentList(p));
	}
	if (p.at(T.LParen)) {
		return parseCall(p, start, expr, []);
	}
	return undefined;
}

/** After `[`: `a[i]`, `a[hi:lo]` or `a[base +: width]`. */
function parseIndexOrSlice(p: ParserState, start: number, value: ast.Expr): ast.Expr {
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

function parseCall(p: ParserState, start: number, callee: ast.Expr, typeArgs: ast.TypeNode[]): ast.CallExpr {
	const argsStart = p.here();
	const args = parseArgumentList(p);
	return { kind: 'CallExpr', span: p.span(start), callee, typeArgs, args, argsSpan: { start: argsStart, end: p.lastEnd() } };
}

/** True when a `<` here is followed by a matching `>` and then a `(`. */
function looksLikeGenericCall(p: ParserState): boolean {
	let depth = 0;
	for (let offset = 0; offset < 96; offset++) {
		const kind = p.peek(offset).kind;
		if (kind === T.Lt) {
			depth++;
		} else if (kind === T.Gt) {
			depth--;
			if (depth === 0) {
				return p.peek(offset + 1).kind === T.LParen;
			}
		} else if (kind === T.Shr) {
			depth -= 2;
			if (depth <= 0) {
				return p.peek(offset + 1).kind === T.LParen;
			}
		} else if (kind === T.Semicolon || kind === T.LBrace || kind === T.EOF) {
			return false;
		}
	}
	return false;
}

function parsePrimaryExpression(p: ParserState): ast.Expr {
	const start = p.here();
	const token = p.peek();

	switch (token.kind) {
		case T.Integer:
			p.advance();
			return {
				kind: 'IntLiteral',
				span: p.span(start),
				value: token.value as ast.IntLiteral['value'],
				text: token.text
			};

		case T.String:
			p.advance();
			return { kind: 'StringLiteral', span: p.span(start), value: token.value as string };

		case T.True:
		case T.False:
			p.advance();
			return { kind: 'BoolLiteral', span: p.span(start), value: token.kind === T.True };

		case T.This:
			p.advance();
			return { kind: 'ThisExpr', span: p.span(start) };

		case T.Underscore:
			p.advance();
			return { kind: 'DontCareExpr', span: p.span(start) };

		case T.DotDotDot:
			p.advance();
			return { kind: 'DotsExpr', span: p.span(start) };

		case T.InvalidHeader:
			p.advance();
			return { kind: 'InvalidHeaderExpr', span: p.span(start) };

		case T.Default:
			p.advance();
			return { kind: 'DefaultExpr', span: p.span(start) };

		case T.Error: {
			// `error.NoError` -- the `error` type used as an expression namespace.
			p.advance();
			return {
				kind: 'NameExpr',
				span: p.span(start),
				name: { kind: 'Name', span: p.span(start), text: 'error', dotPrefix: false, missing: false }
			};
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
	return p.errorNode(start, new Set([T.Semicolon, T.RBrace, T.RParen, T.Comma, T.Colon]));
}

/** `{ a, b }`, `{ f = v }`, or `{ f = v, ... }`. */
function parseBraceExpression(p: ParserState, start: number): ast.Expr {
	p.expect(T.LBrace);

	// A struct literal is recognised by `name =` in its first element.
	const isStruct = NAME_TOKENS.has(p.peek().kind) && p.at(T.Assign, 1);

	if (isStruct) {
		const fields: ast.StructField[] = [];
		let hasDots = false;

		while (!p.at(T.RBrace) && !p.atEnd()) {
			const before = p.pos;
			if (p.at(T.DotDotDot)) {
				p.advance();
				hasDots = true;
			} else {
				const fieldStart = p.here();
				const name = parseName(p);
				p.expect(T.Assign, 'in a structure literal');
				const value = parseExpression(p);
				fields.push({ kind: 'StructField', span: p.span(fieldStart), name, value });
			}
			if (!p.eat(T.Comma)) {
				break;
			}
			if (p.pos === before) {
				p.advance();
			}
		}

		p.expect(T.RBrace, 'to close a structure literal');
		return { kind: 'StructExpr', span: p.span(start), fields, hasDots };
	}

	const elements: ast.Expr[] = [];
	while (!p.at(T.RBrace) && !p.atEnd()) {
		const before = p.pos;
		elements.push(parseExpression(p));
		if (!p.eat(T.Comma)) {
			break;
		}
		if (p.pos === before) {
			p.advance();
		}
	}

	p.expect(T.RBrace, 'to close a list literal');
	return { kind: 'ListExpr', span: p.span(start), elements };
}

/**
 * Disambiguates `(expr)` from `(Type)expr`.
 *
 * When the parenthesised content is unmistakably a type -- `bit<32>`, a
 * specialised type, a header stack -- this is a cast. When it is a bare name,
 * the grammar is genuinely ambiguous without knowing whether that name is a
 * type. The reading chosen here is the one that occurs in practice, and the
 * discarded alternative is recorded on the node for name resolution to check.
 */
function parseParenOrCast(p: ParserState, start: number): ast.Expr {
	const cast = p.speculate(() => {
		p.advance(); // `(`
		const type = tryParseType(p);
		if (!type) {
			return undefined;
		}
		if (!p.at(T.RParen)) {
			return undefined;
		}

		const isBareName = type.kind === 'TypeName';
		const next = p.peek(1).kind;

		if (isBareName) {
			// `(a) + b` and `(a) - b` read far more naturally as arithmetic on a
			// parenthesised value than as a cast of a signed literal, so those two
			// operators are left to the expression parser.
			if (next === T.Plus || next === T.Minus) {
				return undefined;
			}
			if (!EXPRESSION_START.has(next)) {
				return undefined;
			}
		} else if (!EXPRESSION_START.has(next)) {
			return undefined;
		}

		p.advance(); // `)`
		return type;
	});

	if (cast) {
		const operand = parseUnaryExpression(p);
		return { kind: 'CastExpr', span: p.span(start), type: cast, operand };
	}

	p.expect(T.LParen);
	const inner = parseExpression(p);
	p.expect(T.RParen, 'to close a parenthesised expression');

	// Record the discarded cast reading when the content was a bare name.
	const castCandidate = inner.kind === 'NameExpr' && EXPRESSION_START.has(p.peek().kind) ? inner.name : undefined;

	return {
		kind: 'ParenExpr',
		span: p.span(start),
		inner,
		...(castCandidate ? { castCandidate } : {})
	};
}

export function parseArgumentList(p: ParserState): ast.Argument[] {
	const args: ast.Argument[] = [];
	if (!p.expect(T.LParen, 'to open an argument list')) {
		return args;
	}
	if (p.eat(T.RParen)) {
		return args;
	}

	do {
		if (p.at(T.RParen)) {
			break;
		}
		const start = p.here();

		// The `name = value` form for named arguments.
		if (NAME_TOKENS.has(p.peek().kind) && p.at(T.Assign, 1)) {
			const name = parseName(p);
			p.advance();
			const value = parseExpression(p);
			args.push({ kind: 'Argument', span: p.span(start), name, value });
			continue;
		}

		const value = parseExpression(p);
		args.push({ kind: 'Argument', span: p.span(start), value });
	} while (p.eat(T.Comma));

	p.expect(T.RParen, 'to close an argument list');
	return args;
}
