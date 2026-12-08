import { T } from '../lexer/token.js';
import type * as ast from './ast/index.js';
import { NAME_TOKENS } from './constants.js';
import type { ParserState } from './state.js';
import { parseInitializer, parseExpression } from './parseExpressions.js';
import { parseBlockStatement } from './parseStatements.js';
import { parseAnnotations, parseName } from './parseTopLevel.js';
import { tryParseType, parseTypeArgumentList, parseOptTypeParameters, parseType, parseParameterList } from './parseTypes.js';

/** Top-level declarations other than parsers, controls and tables. */

export function parseConstDecl(p: ParserState, start: number, annotations: readonly ast.Annotation[]): ast.ConstDecl {
	p.expect(T.Const);
	const type = parseType(p);
	const name = parseName(p);
	const value = p.eat(T.Assign) ? parseInitializer(p) : undefined;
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

export function parseStructLikeDecl(p: ParserState, start: number, annotations: readonly ast.Annotation[]): ast.StructLikeDecl {
	const keyword = p.advance().text as 'header' | 'header_union' | 'struct';
	const name = parseName(p);
	const typeParams = parseOptTypeParameters(p);
	const fields: ast.FieldDecl[] = [];

	if (!p.expect(T.LBrace, `to open the body of \`${keyword}\``)) {
		// Without an opening brace there is no body to read, and pressing on
		// would consume the following declarations as if they were fields.
		return { kind: 'StructLikeDecl', span: p.span(start), keyword, annotations, name, typeParams, fields };
	}

	while (!p.at(T.RBrace) && !p.atEnd()) {
		const before = p.pos;
		const fieldStart = p.here();
		const fieldAnnotations = parseAnnotations(p);
		const type = parseType(p);
		const fieldName = parseName(p);
		p.expectSemicolon('the field');
		fields.push({
			kind: 'FieldDecl',
			span: p.span(fieldStart),
			annotations: fieldAnnotations,
			type,
			name: fieldName
		});
		if (p.pos === before) {
			p.advance();
		}
	}
	p.expect(T.RBrace, `to close the body of \`${keyword}\``);

	return { kind: 'StructLikeDecl', span: p.span(start), keyword, annotations, name, typeParams, fields };
}

export function parseEnumDecl(p: ParserState, start: number, annotations: readonly ast.Annotation[]): ast.EnumDecl {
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

function parseEnumBody(p: ParserState, serializable: boolean): ast.EnumMember[] {
	const members: ast.EnumMember[] = [];
	if (!p.expect(T.LBrace, 'to open the enum body')) {
		return members;
	}

	while (!p.at(T.RBrace) && !p.atEnd()) {
		const before = p.pos;
		const memberStart = p.here();
		const memberAnnotations = parseAnnotations(p);
		const memberName = parseName(p);
		const value = serializable || p.at(T.Assign) ? (p.eat(T.Assign), parseExpression(p)) : undefined;
		members.push({
			kind: 'EnumMember',
			span: p.span(memberStart),
			annotations: memberAnnotations,
			name: memberName,
			...(value ? { value } : {})
		});
		if (!p.eat(T.Comma)) {
			break;
		}
		if (p.pos === before) {
			p.advance();
		}
	}

	p.expect(T.RBrace, 'to close the enum body');
	return members;
}

export function parseTypedefDecl(p: ParserState, start: number, annotations: readonly ast.Annotation[]): ast.TypedefDecl {
	const keyword = p.advance().text as 'typedef' | 'type';
	const type = parseType(p);
	const name = parseName(p);
	p.expectSemicolon('the declaration');
	return { kind: 'TypedefDecl', span: p.span(start), keyword, annotations, type, name };
}

export function parseErrorDecl(p: ParserState, start: number): ast.ErrorDecl {
	p.expect(T.Error);
	const members = parseEnumBody(p, false);
	return { kind: 'ErrorDecl', span: p.span(start), members };
}

export function parseMatchKindDecl(p: ParserState, start: number): ast.MatchKindDecl {
	p.expect(T.MatchKind);
	const members = parseEnumBody(p, false);
	return { kind: 'MatchKindDecl', span: p.span(start), members };
}

export function parseExternDecl(
	p: ParserState,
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
		parseOptTypeParameters(p);
		return p.at(T.LBrace) ? true : undefined;
	});

	if (isObject) {
		const name = parseName(p);
		const typeParams = parseOptTypeParameters(p);
		const methods: ast.FunctionDecl[] = [];
		if (!p.expect(T.LBrace, 'to open the extern body')) {
			return { kind: 'ExternObjectDecl', span: p.span(start), annotations, name, typeParams, methods };
		}

		while (!p.at(T.RBrace) && !p.atEnd()) {
			const before = p.pos;
			const method = parseMethodPrototype(p, name.text);
			if (method) {
				methods.push(method);
			}
			if (p.pos === before) {
				p.advance();
			}
		}
		p.expect(T.RBrace, 'to close the extern body');

		return { kind: 'ExternObjectDecl', span: p.span(start), annotations, name, typeParams, methods };
	}

	const fn = parseFunctionPrototype(p, annotations, start, true, false);
	p.expectSemicolon('the declaration');
	return fn;
}

function parseMethodPrototype(p: ParserState, externName: string): ast.FunctionDecl | undefined {
	const start = p.here();
	const annotations = parseAnnotations(p);
	const isAbstract = p.eat(T.Abstract) !== undefined;

	// A constructor repeats the extern's own name and has no return type.
	if (NAME_TOKENS.has(p.peek().kind) && p.peek().text === externName && p.at(T.LParen, 1)) {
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

	const fn = parseFunctionPrototype(p, annotations, start, true, isAbstract);
	p.expectSemicolon('the declaration');
	return fn;
}

function parseFunctionPrototype(
	p: ParserState,
	annotations: readonly ast.Annotation[],
	start: number,
	isExtern: boolean,
	isAbstract: boolean
): ast.FunctionDecl {
	const returnType = p.at(T.Void)
		? ({ kind: 'BaseType', name: 'void', span: (p.advance(), p.span(start)) } as ast.BaseTypeNode)
		: parseType(p);
	const name = parseName(p);
	const typeParams = parseOptTypeParameters(p);
	const params = parseParameterList(p);
	return {
		kind: 'FunctionDecl',
		span: p.span(start),
		annotations,
		isExtern,
		isConstructor: false,
		abstract: isAbstract,
		returnType,
		name,
		typeParams,
		params
	};
}

export function parseActionDecl(p: ParserState, start: number, annotations: readonly ast.Annotation[]): ast.ActionDecl {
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

export function parsePackageDecl(p: ParserState, start: number, annotations: readonly ast.Annotation[]): ast.PackageDecl {
	p.expect(T.Package);
	const name = parseName(p);
	const typeParams = parseOptTypeParameters(p);
	const params = parseParameterList(p);
	p.expectSemicolon('the declaration');
	return { kind: 'PackageDecl', span: p.span(start), annotations, name, typeParams, params };
}

export function parseValueSetDecl(p: ParserState, start: number, annotations: readonly ast.Annotation[]): ast.ValueSetDecl {
	p.expect(T.ValueSet);
	const args = parseTypeArgumentList(p);
	const elementType = args[0] ?? ({ kind: 'ErrorNode', span: p.span(start), skipped: [] } as ast.ErrorNode);
	p.expect(T.LParen, 'to open the value set size');
	const size = parseExpression(p);
	p.expect(T.RParen, 'to close the value set size');
	const name = parseName(p);
	p.expectSemicolon('the declaration');
	return { kind: 'ValueSetDecl', span: p.span(start), annotations, elementType, size, name };
}
