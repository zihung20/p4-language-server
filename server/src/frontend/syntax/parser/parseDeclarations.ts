import { T } from '../unit/lexer/token.js';
import type * as ast from '../ast/ast.js';
import { NAME_TOKENS } from './constants.js';
import type { TokenCursor } from './tokenCursor.js';
import { parseExpression } from './parseExpressions.js';
import { parseBlockStatement } from './parseStatements.js';
import { parseAnnotations, parseName } from './parseNames.js';
import {
	tryParseType,
	parseTypeArgumentList,
	parseOptionalTypeParameters,
	parseType,
	parseParameterList,
	parseVoidType
} from './parseTypes.js';

export function parseConstDecl(p: TokenCursor, start: number, annotations: readonly ast.Annotation[]): ast.ConstDecl {
	p.expect(T.Const);
	const type = parseType(p);
	const name = parseName(p);
	const value = p.eat(T.Assign) ? parseExpression(p) : undefined;
	p.expectSemicolon('the declaration');
	return {
		kind: 'ConstDecl',
		span: p.span(start),
		annotations,
		type,
		name,
		...(value ? { value } : {})
	};
}

const STRUCT_KEYWORDS = [
	'header',
	'header_union',
	'struct'
] as const satisfies readonly ast.StructLikeDecl['keyword'][];
const TYPEDEF_KEYWORDS = ['typedef', 'type'] as const satisfies readonly ast.TypedefDecl['keyword'][];

export function parseStructLikeDecl(
	p: TokenCursor,
	start: number,
	annotations: readonly ast.Annotation[]
): ast.StructLikeDecl {
	const keyword = p.advanceOneOf(STRUCT_KEYWORDS);
	const name = parseName(p);
	const typeParams = parseOptionalTypeParameters(p);

	if (!p.expect(T.LBrace, `to open the body of \`${keyword}\``)) {
		// Without an opening brace there is no body to read, and pressing on
		// would consume the following declarations as if they were fields.
		return { kind: 'StructLikeDecl', span: p.span(start), keyword, annotations, name, typeParams, fields: [] };
	}
	const fields = p.listUntil(T.RBrace, () => parseField(p));
	p.expect(T.RBrace, `to close the body of \`${keyword}\``);

	return { kind: 'StructLikeDecl', span: p.span(start), keyword, annotations, name, typeParams, fields };
}

function parseField(p: TokenCursor): ast.FieldDecl {
	const start = p.here();
	const annotations = parseAnnotations(p);
	const type = parseType(p);
	const name = parseName(p);
	p.expectSemicolon('the field');
	return { kind: 'FieldDecl', span: p.span(start), annotations, type, name };
}

export function parseEnumDecl(p: TokenCursor, start: number, annotations: readonly ast.Annotation[]): ast.EnumDecl {
	p.expect(T.Enum);
	const underlying = p.at(T.Bit) || p.at(T.Int) ? tryParseType(p) : undefined;
	const name = parseName(p);
	const members = parseEnumBody(p, underlying !== undefined);
	return {
		kind: 'EnumDecl',
		span: p.span(start),
		annotations,
		name,
		...(underlying ? { underlying } : {}),
		members
	};
}

function parseEnumBody(p: TokenCursor, serializable: boolean): ast.EnumMember[] {
	if (!p.expect(T.LBrace, 'to open the enum body')) {
		return [];
	}
	const members = p.commaList(T.RBrace, () => parseEnumMember(p, serializable));
	p.expect(T.RBrace, 'to close the enum body');
	return members;
}

function parseEnumMember(p: TokenCursor, serializable: boolean): ast.EnumMember {
	const start = p.here();
	const annotations = parseAnnotations(p);
	const name = parseName(p);
	// Every member of a serializable enum needs a value: parse one even without
	// its `=`, so that a missing value is reported.
	const hasValue = serializable || p.at(T.Assign);
	if (hasValue) {
		p.eat(T.Assign);
	}
	const value = hasValue ? parseExpression(p) : undefined;
	return { kind: 'EnumMember', span: p.span(start), annotations, name, ...(value ? { value } : {}) };
}

export function parseTypedefDecl(
	p: TokenCursor,
	start: number,
	annotations: readonly ast.Annotation[]
): ast.TypedefDecl {
	const keyword = p.advanceOneOf(TYPEDEF_KEYWORDS);
	const type = parseType(p);
	const name = parseName(p);
	p.expectSemicolon('the declaration');
	return { kind: 'TypedefDecl', span: p.span(start), keyword, annotations, type, name };
}

export function parseErrorDecl(p: TokenCursor, start: number): ast.ErrorDecl {
	p.expect(T.Error);
	const members = parseEnumBody(p, false);
	return { kind: 'ErrorDecl', span: p.span(start), members };
}

export function parseMatchKindDecl(p: TokenCursor, start: number): ast.MatchKindDecl {
	p.expect(T.MatchKind);
	const members = parseEnumBody(p, false);
	return { kind: 'MatchKindDecl', span: p.span(start), members };
}

export function parseExternDecl(
	p: TokenCursor,
	start: number,
	annotations: readonly ast.Annotation[]
): ast.ExternObjectDecl | ast.FunctionDecl | ast.ErrorNode {
	p.expect(T.Extern);

	// `extern Name<T> { ... }` declares an object; anything else is a function.
	const isObject = p.lookahead(() => {
		if (!NAME_TOKENS.has(p.peek().kind)) {
			return undefined;
		}
		parseName(p);
		parseOptionalTypeParameters(p);
		return p.at(T.LBrace) ? true : undefined;
	});

	if (isObject) {
		return parseExternObjectRest(p, start, annotations);
	}

	const fn = parseFunctionPrototype(p, start, annotations, false);
	p.expectSemicolon('the declaration');
	return fn;
}

/** After `extern`: `Name<T> { method prototypes }`. */
function parseExternObjectRest(
	p: TokenCursor,
	start: number,
	annotations: readonly ast.Annotation[]
): ast.ExternObjectDecl {
	const name = parseName(p);
	const typeParams = parseOptionalTypeParameters(p);
	if (!p.expect(T.LBrace, 'to open the extern body')) {
		return { kind: 'ExternObjectDecl', span: p.span(start), annotations, name, typeParams, methods: [] };
	}
	const methods = p.listUntil(T.RBrace, () => parseMethodPrototype(p, name.text));
	p.expect(T.RBrace, 'to close the extern body');
	return { kind: 'ExternObjectDecl', span: p.span(start), annotations, name, typeParams, methods };
}

function parseMethodPrototype(p: TokenCursor, externName: string): ast.FunctionDecl {
	const start = p.here();
	const annotations = parseAnnotations(p);
	const isAbstract = p.eat(T.Abstract) !== undefined;

	// A constructor repeats the extern's own name and has no return type.
	const isConstructor = NAME_TOKENS.has(p.peek().kind) && p.peek().text === externName && p.at(T.LParen, 1);
	if (isConstructor) {
		const name = parseName(p);
		const params = parseParameterList(p);
		p.expectSemicolon('the declaration');
		return {
			kind: 'FunctionDecl',
			span: p.span(start),
			annotations,
			isExtern: true,
			isConstructor: true,
			abstract: isAbstract,
			name,
			typeParams: [],
			params
		};
	}

	const fn = parseFunctionPrototype(p, start, annotations, isAbstract);
	p.expectSemicolon('the declaration');
	return fn;
}

function parseFunctionPrototype(
	p: TokenCursor,
	start: number,
	annotations: readonly ast.Annotation[],
	isAbstract: boolean
): ast.FunctionDecl {
	const returnType = parseVoidType(p) ?? parseType(p);
	const name = parseName(p);
	const typeParams = parseOptionalTypeParameters(p);
	const params = parseParameterList(p);
	return {
		kind: 'FunctionDecl',
		span: p.span(start),
		annotations,
		isExtern: true,
		isConstructor: false,
		abstract: isAbstract,
		returnType,
		name,
		typeParams,
		params
	};
}

export function parseActionDecl(p: TokenCursor, start: number, annotations: readonly ast.Annotation[]): ast.ActionDecl {
	p.expect(T.Action);
	const name = parseName(p);
	const params = parseParameterList(p);
	const body = p.at(T.LBrace) ? parseBlockStatement(p, []) : undefined;
	if (!body) {
		p.error('An action must have a body.');
		p.expectSemicolon();
	}
	return {
		kind: 'ActionDecl',
		span: p.span(start),
		annotations,
		name,
		params,
		...(body ? { body } : {})
	};
}

export function parsePackageDecl(
	p: TokenCursor,
	start: number,
	annotations: readonly ast.Annotation[]
): ast.PackageDecl {
	p.expect(T.Package);
	const name = parseName(p);
	const typeParams = parseOptionalTypeParameters(p);
	const params = parseParameterList(p);
	p.expectSemicolon('the declaration');
	return { kind: 'PackageDecl', span: p.span(start), annotations, name, typeParams, params };
}

export function parseValueSetDecl(
	p: TokenCursor,
	start: number,
	annotations: readonly ast.Annotation[]
): ast.ValueSetDecl {
	p.expect(T.ValueSet);
	const args = parseTypeArgumentList(p);
	const elementType = args[0] ?? ({ kind: 'ErrorNode', span: p.span(start), skipped: [] } satisfies ast.ErrorNode);
	p.expect(T.LParen, 'to open the value set size');
	const size = parseExpression(p);
	p.expect(T.RParen, 'to close the value set size');
	const name = parseName(p);
	p.expectSemicolon('the declaration');
	return { kind: 'ValueSetDecl', span: p.span(start), annotations, elementType, size, name };
}
