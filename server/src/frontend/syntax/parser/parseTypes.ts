import { integerOf, T } from '../unit/lexer/token.js';
import type * as ast from '../ast/ast.js';
import { NAME_TOKENS, STOP_AT_SEMI } from './constants.js';
import type { TokenCursor } from './tokenCursor.js';
import { parseExpression } from './parseExpressions.js';
import { parseAnnotations, parseName } from './parseNames.js';

/** Parses a type, or returns `undefined` without consuming input. */
export function tryParseType(p: TokenCursor): ast.TypeNode | undefined {
	const start = p.here();
	const base = parseBaseType(p, start);
	return base && parseTypeSuffixes(p, start, base);
}

function parseBaseType(p: TokenCursor, start: number): ast.TypeNode | undefined {
	switch (p.peek().kind) {
		case T.Bit:
		case T.Int:
		case T.Varbit:
			return parseSizedType(p, start);
		case T.Bool:
		case T.Error:
		case T.MatchKind:
		case T.StringType: {
			const name = p.advanceOneOf(SIMPLE_TYPE_NAMES);
			return { kind: 'BaseType', span: p.span(start), name };
		}
		case T.Tuple: {
			p.advance();
			const args = parseTypeArgumentList(p);
			return { kind: 'TupleType', span: p.span(start), args };
		}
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

const SIZED_TYPE_NAMES = ['bit', 'int', 'varbit'] as const satisfies readonly ast.BaseTypeName[];
const SIMPLE_TYPE_NAMES = [
	'bool',
	'error',
	'match_kind',
	'string',
	'void'
] as const satisfies readonly ast.BaseTypeName[];
const DIRECTIONS: readonly T[] = [T.In, T.Out, T.Inout];
const DIRECTION_SPELLINGS = ['in', 'out', 'inout'] as const satisfies readonly ast.Direction[];

/** `bit<W>`, `int<W>`, `varbit<W>`; `bit` and `int` may omit the width. */
function parseSizedType(p: TokenCursor, start: number): ast.TypeNode {
	const name = p.advanceOneOf(SIZED_TYPE_NAMES);
	const hasWidth = p.at(T.Lt);
	const size = hasWidth ? parseAngledTypeWidth(p) : undefined;
	if (!hasWidth && name === 'varbit') {
		p.error('`varbit` requires a width, as in `varbit<16>`.');
	}
	return { kind: 'BaseType', span: p.span(start), name, ...(size ? { size } : {}) };
}

/** `list` is also a legal identifier; it is a type only when `<` follows. */
function parseListType(p: TokenCursor, start: number): ast.TypeNode | undefined {
	if (!p.at(T.Lt, 1)) {
		return undefined;
	}
	p.advance();
	const args = parseTypeArgumentList(p);
	const element = args[0] ?? { kind: 'ErrorNode', span: p.span(start), skipped: [] };
	return { kind: 'ListType', span: p.span(start), element };
}

function parseTypeName(p: TokenCursor, start: number): ast.TypeNode | undefined {
	if (p.at(T.Dot) && !NAME_TOKENS.has(p.peek(1).kind)) {
		return undefined;
	}
	const name = parseName(p);
	return name.missing ? undefined : { kind: 'TypeName', span: p.span(start), name };
}

/** `void`, which only a function can return; spans the keyword alone. */
export function parseVoidType(p: TokenCursor): ast.BaseTypeNode | undefined {
	const token = p.eat(T.Void);
	return token && { kind: 'BaseType', name: 'void', span: token.span };
}

/** `<...>` specialisation and `[...]` header stacks, in any order. */
function parseTypeSuffixes(p: TokenCursor, start: number, base: ast.TypeNode): ast.TypeNode {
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

/** `<16>` in `bit<16>`. */
function parseAngledTypeWidth(p: TokenCursor): ast.Expr {
	p.advance();
	const size = parseTypeWidth(p);
	if (!p.eatCloseAngle()) {
		p.error('Expected `>` to close the type width.');
	}
	return size;
}

/**
 * The width in `bit<>`, `int<>` or `varbit<>`: an integer, a name or `(expr)`. Not a full
 * expression, or `bit<48> dstAddr` would read as `bit<(48 > dstAddr)`.
 */
function parseTypeWidth(p: TokenCursor): ast.Expr {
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
			value: integerOf(token),
			text: token.text
		};
	}

	if (NAME_TOKENS.has(token.kind) || token.kind === T.Dot) {
		// A dotted name is allowed so that `bit<Consts.WIDTH>` resolves, but no
		// operators: those must be parenthesised.
		const name = parseName(p);
		let expr: ast.Expr = { kind: 'NameExpr', span: p.span(start), name };
		while (p.at(T.Dot)) {
			const dotSpan = p.advance().span;
			const member = parseName(p);
			expr = { kind: 'MemberExpr', span: p.span(start), object: expr, member, dotSpan };
		}
		return expr;
	}

	p.error('Expected a bit width: an integer, a constant name, or a parenthesised expression.');
	return p.skipAsErrorNode(start, AFTER_TYPE_WIDTH);
}

const AFTER_TYPE_WIDTH: ReadonlySet<T> = new Set([T.Gt, T.Shr, T.Semicolon, T.RBrace]);

/** How far ahead a `<` looks for the `>` that would close it as a type argument list. */
const MAX_TYPE_ARGUMENTS_LOOKAHEAD = 96;

/** How each token changes the number of open type argument lists; `>>` closes one per `>`. */
const ANGLE_DEPTH: ReadonlyMap<T, number> = new Map([
	[T.Lt, 1],
	[T.Gt, -1],
	[T.Shr, -'>>'.length]
]);

/** Tokens that cannot occur inside a type argument list. */
const NOT_IN_TYPE_ARGUMENTS: ReadonlySet<T> = new Set([
	T.Semicolon,
	T.LBrace,
	T.RBrace,
	T.RParen,
	T.EOF,
	T.AndAnd,
	T.OrOr,
	T.Question
]);

/**
 * The offset of the `>` closing the type arguments that start here, or undefined when
 * this `<` is less-than: it scans ahead, stopping at any token a type cannot contain.
 */
export function findTypeArgumentsEnd(p: TokenCursor): number | undefined {
	let depth = 0;
	for (let offset = 0; offset < MAX_TYPE_ARGUMENTS_LOOKAHEAD; offset++) {
		const kind = p.peek(offset).kind;
		if (NOT_IN_TYPE_ARGUMENTS.has(kind)) {
			return undefined;
		}
		depth += ANGLE_DEPTH.get(kind) ?? 0;
		if ((kind === T.Gt || kind === T.Shr) && depth <= 0) {
			return offset;
		}
	}
	return undefined;
}

function canBeTypeArgumentList(p: TokenCursor): boolean {
	return findTypeArgumentsEnd(p) !== undefined;
}

const AFTER_TYPE_ARGUMENT: ReadonlySet<T> = new Set([T.Comma, T.Gt, T.Shr]);

export function parseTypeArgumentList(p: TokenCursor): ast.TypeNode[] {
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
			args.push(p.skipAsErrorNode(p.here(), AFTER_TYPE_ARGUMENT));
		}
	} while (p.eat(T.Comma));

	if (!p.eatCloseAngle()) {
		p.error('Expected `>` to close the type arguments.');
	}
	return args;
}

export function parseOptionalTypeParameters(p: TokenCursor): ast.Name[] {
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

export function parseType(p: TokenCursor): ast.TypeNode {
	const start = p.here();
	const type = tryParseType(p);
	if (type) {
		return type;
	}
	p.error(`Expected a type, found \`${p.describe(p.peek())}\`.`);
	return p.skipAsErrorNode(start, STOP_AT_SEMI);
}

export function parseParameterList(p: TokenCursor): ast.Parameter[] {
	if (!p.expect(T.LParen, 'to open the parameter list')) {
		return [];
	}
	const params = p.commaList(T.RParen, () => parseParameter(p));
	p.expect(T.RParen, 'to close the parameter list');
	return params;
}

function parseParameter(p: TokenCursor): ast.Parameter {
	const start = p.here();
	const annotations = parseAnnotations(p);

	const hasDirection = DIRECTIONS.some((kind) => p.at(kind));
	const directionSpan = hasDirection ? p.peek().span : undefined;
	const direction = hasDirection ? p.advanceOneOf(DIRECTION_SPELLINGS) : 'none';

	const type = parseType(p);
	const name = parseName(p);
	const defaultValue = p.eat(T.Assign) ? parseExpression(p) : undefined;
	const optional = annotations.some((annotation) => annotation.name.text === 'optional');

	return {
		kind: 'Parameter',
		span: p.span(start),
		annotations,
		direction,
		...(directionSpan ? { directionSpan } : {}),
		type,
		name,
		...(defaultValue ? { defaultValue } : {}),
		optional
	};
}
