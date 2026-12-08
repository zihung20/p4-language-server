import { T, type Token } from '../lexer/token.js';
import type * as ast from './ast/index.js';
import { NAME_TOKENS, STOP_AT_SEMI } from './constants.js';
import type { ParserState } from './state.js';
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
import { parseInitializer, parseExpression, parseArgumentList } from './parseExpressions.js';
import { parseParserDecl } from './parseParserBlock.js';
import { parseBlockStatement } from './parseStatements.js';
import { tryParseType, parseOptTypeParameters, parseParameterList } from './parseTypes.js';

/** Programs, declarations dispatch, annotations and names. */

export function parseProgram(p: ParserState): ast.Program {
	const start = p.here();
	const declarations: ast.Decl[] = [];
	let guard = p.tokens.length + 1;

	while (!p.atEnd() && guard-- > 0) {
		const before = p.pos;
		const decl = parseDeclaration(p);
		if (decl) {
			declarations.push(decl);
		}
		// Defensive: a production that consumed nothing would spin forever.
		if (p.pos === before) {
			p.advance();
		}
	}

	return { kind: 'Program', span: p.span(start), declarations };
}

function parseDeclaration(p: ParserState): ast.Decl | undefined {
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
	const decl = parseTypedDeclaration(p, start, annotations, { allowVariable: true });
	if (decl) {
		return decl;
	}

	p.error(`Expected a declaration, found \`${p.describe(p.peek())}\`.`);
	return p.errorNode(start, STOP_AT_SEMI);
}

/**
 * Parses the declaration forms that begin with a type: functions,
 * instantiations, constants and variables. Returns `undefined`, with the
 * cursor untouched, when the input does not start with a plausible type.
 */
export function parseTypedDeclaration(
	p: ParserState,
	start: number,
	annotations: readonly ast.Annotation[],
	options: { allowVariable: boolean }
): ast.Decl | undefined {
	const fn = p.speculate(() => parseFunctionHead(p, start));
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
	if (options.allowVariable && NAME_TOKENS.has(p.peek().kind)) {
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
function parseFunctionHead(p: ParserState, start: number): FunctionHead | undefined {
	const returnType = p.at(T.Void)
		? ({ kind: 'BaseType', name: 'void', span: (p.advance(), p.span(start)) } as ast.BaseTypeNode)
		: tryParseType(p);
	if (!returnType || !NAME_TOKENS.has(p.peek().kind)) {
		return undefined;
	}
	const name = parseName(p);
	const typeParams = parseOptTypeParameters(p);
	return p.at(T.LParen) ? { returnType, name, typeParams } : undefined;
}

function parseFunctionRest(p: ParserState, start: number, annotations: readonly ast.Annotation[], head: FunctionHead): ast.FunctionDecl {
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
	p: ParserState,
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

function parseInstantiationBody(p: ParserState): ast.Decl[] {
	p.expect(T.LBrace, 'to open the abstract method implementations');
	const body: ast.Decl[] = [];
	while (!p.at(T.RBrace) && !p.atEnd()) {
		const before = p.pos;
		const member = parseDeclaration(p);
		if (member) {
			body.push(member);
		}
		if (p.pos === before) {
			p.advance();
		}
	}
	p.expect(T.RBrace);
	return body;
}

function parseVariableRest(p: ParserState, start: number, annotations: readonly ast.Annotation[], type: ast.TypeNode): ast.VarDecl {
	const name = parseName(p);
	const init = p.eat(T.Assign) ? parseInitializer(p) : undefined;
	p.expectSemicolon('the declaration');
	return { kind: 'VarDecl', span: p.span(start), annotations, type, name, ...(init ? { init } : {}) };
}

export function parseAnnotations(p: ParserState): ast.Annotation[] {
	const annotations: ast.Annotation[] = [];
	while (p.at(T.At)) {
		annotations.push(parseAnnotation(p));
	}
	return annotations;
}

function parseAnnotation(p: ParserState): ast.Annotation {
	const start = p.here();
	p.expect(T.At);
	const name = parseName(p);

	let body: Token[] = [];
	let args: ast.Expr[] = [];
	let structured = false;

	if (p.at(T.LParen)) {
		// Annotation bodies are only loosely constrained by the grammar, so try
		// to read an expression list and fall back to raw tokens.
		const parsed = p.speculate(() => {
			const opened = p.here();
			p.expect(T.LParen);
			const list: ast.Expr[] = [];
			if (!p.at(T.RParen)) {
				do {
					list.push(parseExpression(p));
				} while (p.eat(T.Comma) && !p.at(T.RParen));
			}
			return p.at(T.RParen) ? (p.advance(), { list, opened }) : undefined;
		});
		if (parsed) {
			args = parsed.list;
		} else {
			body = readBalanced(p, T.LParen, T.RParen);
		}
	} else if (p.at(T.LBracket)) {
		structured = true;
		body = readBalanced(p, T.LBracket, T.RBracket);
	}

	return { kind: 'Annotation', span: p.span(start), name, body, args, structured };
}

/** Consumes a balanced bracketed run, returning the tokens inside it. */
function readBalanced(p: ParserState, open: T, close: T): Token[] {
	const inner: Token[] = [];
	if (!p.eat(open)) {
		return inner;
	}
	let depth = 1;
	while (!p.atEnd()) {
		if (p.at(open)) {
			depth++;
		} else if (p.at(close)) {
			depth--;
			if (depth === 0) {
				p.advance();
				return inner;
			}
		}
		inner.push(p.advance());
	}
	p.error('Unterminated annotation body.');
	return inner;
}

export function parseName(p: ParserState): ast.Name {
	const start = p.here();
	const dotPrefix = p.eat(T.Dot) !== undefined;

	if (NAME_TOKENS.has(p.peek().kind)) {
		const token = p.advance();
		return {
			kind: 'Name',
			span: p.span(start),
			text: token.text,
			dotPrefix,
			missing: false
		};
	}

	p.error(`Expected a name, found \`${p.describe(p.peek())}\`.`);
	// A zero-width synthetic name keeps the tree shape intact so that
	// completion still has a node to anchor to at the cursor.
	const at0 = p.peek().span.start;
	return {
		kind: 'Name',
		span: { start: at0, end: at0 },
		text: '',
		dotPrefix,
		missing: true
	};
}
