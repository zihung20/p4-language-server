import { T } from '../lexer/token.js';
import type * as ast from './ast/index.js';
import { NAME_TOKENS, STOP_AT_SEMI } from './constants.js';
import type { ParserState } from './state.js';
import { parseExpression } from './parseExpressions.js';
import { parseAnnotations, parseName } from './parseTopLevel.js';

/** Types, type arguments and parameter lists. */

/** Parses a type, or returns `undefined` without consuming input. */
export function tryParseType(p: ParserState): ast.TypeNode | undefined {
	const start = p.here();
	const base = parseBaseType(p, start);
	return base && parseTypeSuffixes(p, start, base);
}

function parseBaseType(p: ParserState, start: number): ast.TypeNode | undefined {
	switch (p.peek().kind) {
		case T.Bit:
		case T.Int:
		case T.Varbit:
			return parseSizedType(p, start);
		case T.Bool:
		case T.Error:
		case T.MatchKind:
		case T.StringType: {
			const name = p.advance().text as ast.BaseTypeName;
			return { kind: 'BaseType', span: p.span(start), name };
		}
		case T.Tuple:
			p.advance();
			return { kind: 'TupleType', args: parseTypeArgumentList(p), span: p.span(start) };
		case T.List:
			return parseListType(p, start);
		case T.Underscore:
			p.advance();
			return { kind: 'DontCareType', span: p.span(start) };
		case T.Dot:
		case T.Identifier:
		case T.Apply:
		case T.State:
		case T.Type:
			return parseTypeName(p, start);
		default:
			return undefined;
	}
}

/** `bit<W>`, `int<W>`, `varbit<W>`; `bit` and `int` may omit the width. */
function parseSizedType(p: ParserState, start: number): ast.TypeNode {
	const name = p.advance().text as 'bit' | 'int' | 'varbit';
	const hasWidth = p.at(T.Lt);
	const size = hasWidth ? parseAngledTypeWidth(p) : undefined;
	if (!hasWidth && name === 'varbit') {
		p.error('`varbit` requires a width, as in `varbit<16>`.');
	}
	return { kind: 'BaseType', span: p.span(start), name, ...(size ? { size } : {}) };
}

/** `list` is also a legal identifier; it is a type only when `<` follows. */
function parseListType(p: ParserState, start: number): ast.TypeNode | undefined {
	if (!p.at(T.Lt, 1)) {
		return undefined;
	}
	p.advance();
	const args = parseTypeArgumentList(p);
	return { kind: 'ListType', span: p.span(start), element: args[0] ?? { kind: 'ErrorNode', span: p.span(start), skipped: [] } };
}

function parseTypeName(p: ParserState, start: number): ast.TypeNode | undefined {
	if (p.at(T.Dot) && !NAME_TOKENS.has(p.peek(1).kind)) {
		return undefined;
	}
	const name = parseName(p);
	return name.missing ? undefined : { kind: 'TypeName', span: p.span(start), name };
}

/** `<...>` specialisation and `[...]` header stacks, in any order. */
function parseTypeSuffixes(p: ParserState, start: number, base: ast.TypeNode): ast.TypeNode {
	for (;;) {
		if (p.at(T.Lt) && canBeTypeArgumentList(p)) {
			const args = parseTypeArgumentList(p);
			base = { kind: 'SpecializedType', span: p.span(start), base, args };
		} else if (p.eat(T.LBracket)) {
			const size = parseExpression(p);
			p.expect(T.RBracket, 'to close the header stack size');
			base = { kind: 'HeaderStackType', span: p.span(start), element: base, size };
		} else {
			return base;
		}
	}
}

/**
 * Parses the width of `bit<>`, `int<>` or `varbit<>`.
 *
 * Deliberately *not* a full expression: the closing `>` would otherwise be
 * consumed as a greater-than operator, turning `bit<48> dstAddr` into
 * `bit<(48 > dstAddr)`. The grammar only admits an integer or a parenthesised
 * expression here; a bare name is also accepted, since a width is commonly a
 * `#define`d constant or a type parameter.
 */
const DIRECTIONS: readonly T[] = [T.In, T.Out, T.Inout];

/** `<16>` in `bit<16>`. */
function parseAngledTypeWidth(p: ParserState): ast.Expr {
	p.advance();
	const size = parseTypeWidth(p);
	if (!p.eatCloseAngle()) {
		p.error('Expected `>` to close the type width.');
	}
	return size;
}

function parseTypeWidth(p: ParserState): ast.Expr {
	const start = p.here();
	// Only the parenthesised expression: a bare `>` after it closes the type.
	if (p.eat(T.LParen)) {
		const inner = parseExpression(p);
		p.expect(T.RParen, 'to close the width expression');
		return { kind: 'ParenExpr', span: p.span(start), inner };
	}
	const token = p.peek();

	if (token.kind === T.Integer) {
		p.advance();
		return {
			kind: 'IntLiteral',
			span: p.span(start),
			value: token.value as ast.IntLiteral['value'],
			text: token.text
		};
	}

	if (NAME_TOKENS.has(token.kind) || token.kind === T.Dot) {
		// A dotted name is allowed so that `bit<Consts.WIDTH>` resolves, but no
		// operators: those must be parenthesised.
		const name = parseName(p);
		let expr: ast.Expr = { kind: 'NameExpr', span: p.span(start), name };
		while (p.at(T.Dot)) {
			const dotToken = p.advance();
			const member = parseName(p);
			expr = {
				kind: 'MemberExpr',
				span: p.span(start),
				object: expr,
				member,
				dotSpan: dotToken.span
			};
		}
		return expr;
	}

	p.error('Expected a bit width: an integer, a constant name, or a parenthesised expression.');
	return p.errorNode(start, new Set([T.Gt, T.Shr, T.Semicolon, T.RBrace]));
}

/**
 * Decides whether a `<` opens a type argument list or is a less-than operator.
 *
 * Scans ahead for a matching `>` without crossing a token that cannot occur
 * inside a type argument list. This is a heuristic, but a reliable one: the
 * contents of a type argument list are drawn from a much smaller vocabulary
 * than an arbitrary expression.
 */
export function canBeTypeArgumentList(p: ParserState): boolean {
	let depth = 0;
	for (let offset = 0; offset < 96; offset++) {
		const kind = p.peek(offset).kind;
		if (kind === T.Lt) {
			depth++;
		} else if (kind === T.Gt) {
			depth--;
			if (depth === 0) {
				return true;
			}
		} else if (kind === T.Shr) {
			depth -= 2;
			if (depth <= 0) {
				return true;
			}
		} else if (
			kind === T.Semicolon ||
			kind === T.LBrace ||
			kind === T.RBrace ||
			kind === T.RParen ||
			kind === T.EOF ||
			kind === T.AndAnd ||
			kind === T.OrOr ||
			kind === T.Question
		) {
			return false;
		}
	}
	return false;
}

export function parseTypeArgumentList(p: ParserState): ast.TypeNode[] {
	const args: ast.TypeNode[] = [];
	if (!p.eat(T.Lt)) {
		return args;
	}
	if (p.eatCloseAngle()) {
		return args;
	}

	do {
		const arg = tryParseType(p);
		if (arg) {
			args.push(arg);
		} else {
			p.error('Expected a type argument.');
			args.push(p.errorNode(p.here(), new Set([T.Comma, T.Gt, T.Shr])));
		}
	} while (p.eat(T.Comma));

	if (!p.eatCloseAngle()) {
		p.error('Expected `>` to close the type arguments.');
	}
	return args;
}

export function parseOptTypeParameters(p: ParserState): ast.Name[] {
	const params: ast.Name[] = [];
	if (!p.at(T.Lt) || !canBeTypeArgumentList(p)) {
		return params;
	}
	p.advance();
	if (p.eatCloseAngle()) {
		return params;
	}
	do {
		params.push(parseName(p));
	} while (p.eat(T.Comma));
	if (!p.eatCloseAngle()) {
		p.error('Expected `>` to close the type parameters.');
	}
	return params;
}

export function parseType(p: ParserState): ast.TypeNode {
	const start = p.here();
	const type = tryParseType(p);
	if (type) {
		return type;
	}
	p.error(`Expected a type, found \`${p.describe(p.peek())}\`.`);
	return p.errorNode(start, STOP_AT_SEMI);
}

export function parseParameterList(p: ParserState): ast.Parameter[] {
	const params: ast.Parameter[] = [];
	if (!p.expect(T.LParen, 'to open the parameter list')) {
		return params;
	}
	if (p.eat(T.RParen)) {
		return params;
	}

	do {
		if (p.at(T.RParen)) {
			break;
		}
		params.push(parseParameter(p));
	} while (p.eat(T.Comma));

	p.expect(T.RParen, 'to close the parameter list');
	return params;
}

function parseParameter(p: ParserState): ast.Parameter {
	const start = p.here();
	const annotations = parseAnnotations(p);

	const directionToken = DIRECTIONS.some((kind) => p.at(kind)) ? p.advance() : undefined;
	const direction = (directionToken?.text ?? 'none') as ast.Direction;
	const directionSpan = directionToken?.span;

	const type = parseType(p);
	const name = parseName(p);
	const defaultValue = p.eat(T.Assign) ? parseExpression(p) : undefined;

	return {
		kind: 'Parameter',
		span: p.span(start),
		annotations,
		direction,
		...(directionSpan ? { directionSpan } : {}),
		type,
		name,
		...(defaultValue ? { defaultValue } : {}),
		optional: annotations.some((a) => a.name.text === 'optional')
	};
}
