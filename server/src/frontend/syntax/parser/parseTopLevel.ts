import { T } from '../unit/lexer/token.js';
import type * as ast from '../ast/ast.js';
import { NAME_TOKENS, STOP_AT_SEMI } from './constants.js';
import type { TokenCursor } from './tokenCursor.js';
import { parseControlDecl, parseTableDecl } from './parseControlBlock.js';
import {
	parseConstDecl,
	parseStructLikeDecl,
	parseEnumDecl,
	parseTypedefDecl,
	parseErrorDecl,
	parseMatchKindDecl,
	parseExternDecl,
	parseActionDecl,
	parsePackageDecl,
	parseValueSetDecl
} from './parseDeclarations.js';
import { parseExpression, parseArgumentList } from './parseExpressions.js';
import { parseAnnotations, parseName } from './parseNames.js';
import { parseParserDecl } from './parseParserBlock.js';
import { parseBlockStatement } from './parseStatements.js';
import { tryParseType, parseOptionalTypeParameters, parseParameterList, parseVoidType } from './parseTypes.js';

export function parseProgram(p: TokenCursor): ast.Program {
	const start = p.here();
	const declarations = p.listUntil(T.EOF, () => parseDeclaration(p));
	return { kind: 'Program', span: p.span(start), declarations };
}

function parseDeclaration(p: TokenCursor): ast.Decl | undefined {
	const start = p.here();

	if (p.at(T.Semicolon)) {
		p.advance();
		return { kind: 'EmptyStmt', span: p.span(start) };
	}

	const annotations = parseAnnotations(p);

	switch (p.peek().kind) {
		case T.Const:
			return parseConstDecl(p, start, annotations);
		case T.Extern:
			return parseExternDecl(p, start, annotations);
		case T.Action:
			return parseActionDecl(p, start, annotations);
		case T.Parser:
			return parseParserDecl(p, start, annotations);
		case T.Control:
			return parseControlDecl(p, start, annotations);
		case T.Package:
			return parsePackageDecl(p, start, annotations);
		case T.Header:
		case T.HeaderUnion:
		case T.Struct:
			return parseStructLikeDecl(p, start, annotations);
		case T.Enum:
			return parseEnumDecl(p, start, annotations);
		case T.Typedef:
		case T.Type:
			return parseTypedefDecl(p, start, annotations);
		case T.Error:
			return parseErrorDecl(p, start);
		case T.MatchKind:
			return parseMatchKindDecl(p, start);
		case T.Table:
			return parseTableDecl(p, start, annotations);
		case T.ValueSet:
			return parseValueSetDecl(p, start, annotations);
		default:
			break;
	}

	// What remains is an instantiation, a function, or a variable declaration,
	// all of which begin with a type.
	const decl = parseTypedDeclaration(p, start, annotations);
	if (decl) {
		return decl;
	}

	p.error(`Expected a declaration, found \`${p.describe(p.peek())}\`.`);
	return p.skipAsErrorNode(start, STOP_AT_SEMI);
}

/**
 * Parses the declaration forms that begin with a type: functions,
 * instantiations and variables. Returns `undefined` when the input is none of
 * them, possibly after consuming a type.
 */
export function parseTypedDeclaration(
	p: TokenCursor,
	start: number,
	annotations: readonly ast.Annotation[]
): ast.Decl | undefined {
	const fn = p.speculate(() => parseFunctionHead(p));
	if (fn) {
		return parseFunctionRest(p, start, annotations, fn);
	}

	const type = p.speculate(() => tryParseType(p));
	if (!type) {
		return undefined;
	}
	if (p.at(T.LParen)) {
		return parseInstantiationRest(p, start, annotations, type);
	}
	if (NAME_TOKENS.has(p.peek().kind)) {
		return parseVariableRest(p, start, annotations, type);
	}
	return undefined;
}

interface FunctionHead {
	readonly returnType: ast.TypeNode;
	readonly name: ast.Name;
	readonly typeParams: ast.Name[];
}

/** `void` or a type, then a name, optional type parameters, and `(`. */
function parseFunctionHead(p: TokenCursor): FunctionHead | undefined {
	const returnType = parseVoidType(p) ?? tryParseType(p);
	if (!returnType || !NAME_TOKENS.has(p.peek().kind)) {
		return undefined;
	}
	const name = parseName(p);
	const typeParams = parseOptionalTypeParameters(p);
	return p.at(T.LParen) ? { returnType, name, typeParams } : undefined;
}

function parseFunctionRest(
	p: TokenCursor,
	start: number,
	annotations: readonly ast.Annotation[],
	head: FunctionHead
): ast.FunctionDecl {
	const params = parseParameterList(p);
	const body = p.at(T.LBrace) ? parseBlockStatement(p, []) : undefined;
	if (!body) {
		p.expectSemicolon('the declaration');
	}
	return {
		kind: 'FunctionDecl',
		span: p.span(start),
		annotations,
		isExtern: false,
		isConstructor: false,
		abstract: false,
		...head,
		params,
		...(body ? { body } : {})
	};
}

/** `Type(args) name;`, optionally with `= { abstract method bodies }`. */
function parseInstantiationRest(
	p: TokenCursor,
	start: number,
	annotations: readonly ast.Annotation[],
	type: ast.TypeNode
): ast.InstantiationDecl {
	const args = parseArgumentList(p);
	const name = parseName(p);
	const body = p.eat(T.Assign) ? parseInstantiationBody(p) : undefined;
	p.expectSemicolon('the instantiation');
	return { kind: 'InstantiationDecl', span: p.span(start), annotations, type, args, name, ...(body ? { body } : {}) };
}

function parseInstantiationBody(p: TokenCursor): ast.Decl[] {
	p.expect(T.LBrace, 'to open the abstract method implementations');
	const body = p.listUntil(T.RBrace, () => parseDeclaration(p));
	p.expect(T.RBrace);
	return body;
}

function parseVariableRest(
	p: TokenCursor,
	start: number,
	annotations: readonly ast.Annotation[],
	type: ast.TypeNode
): ast.VarDecl {
	const name = parseName(p);
	const init = p.eat(T.Assign) ? parseExpression(p) : undefined;
	p.expectSemicolon('the declaration');
	return { kind: 'VarDecl', span: p.span(start), annotations, type, name, ...(init ? { init } : {}) };
}
