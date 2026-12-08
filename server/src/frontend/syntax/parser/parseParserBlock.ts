import { T, type Span } from '../unit/lexer/token.js';
import type * as ast from '../ast/ast.js';
import type { TokenCursor } from './tokenCursor.js';
import { parseConstDecl, parseValueSetDecl } from './parseDeclarations.js';
import { parseExpression } from './parseExpressions.js';
import { parseStatementOrDeclaration } from './parseStatements.js';
import { parseAnnotations, parseName } from './parseNames.js';
import { parseTypedDeclaration } from './parseTopLevel.js';
import { parseOptionalTypeParameters, parseParameterList } from './parseTypes.js';

export function parseParserDecl(
	p: TokenCursor,
	start: number,
	annotations: readonly ast.Annotation[]
): ast.ParserDecl | ast.ParserTypeDecl {
	p.expect(T.Parser);
	const name = parseName(p);
	const typeParams = parseOptionalTypeParameters(p);
	const params = parseParameterList(p);

	// `parser P(...);` declares a parser *type*, with no body.
	if (p.eat(T.Semicolon)) {
		return { kind: 'ParserTypeDecl', span: p.span(start), annotations, name, typeParams, params };
	}

	const constructorParams = p.at(T.LParen) ? parseParameterList(p) : [];
	const bodyStart = p.here();
	const { locals, states } = p.expect(T.LBrace, 'to open the parser body') ? parseParserBody(p) : NO_PARSER_MEMBERS;
	return {
		kind: 'ParserDecl',
		span: p.span(start),
		annotations,
		name,
		typeParams,
		params,
		constructorParams,
		locals,
		states,
		bodySpan: { start: bodyStart, end: p.lastEnd() }
	};
}

type ParserMembers = Pick<ast.ParserDecl, 'locals' | 'states'>;

const NO_PARSER_MEMBERS: ParserMembers = { locals: [], states: [] };

/** The states and locals up to the closing `}`, after the opening one. */
function parseParserBody(p: TokenCursor): ParserMembers {
	const locals: ast.Decl[] = [];
	const states: ast.ParserState[] = [];
	p.listUntil(T.RBrace, () => {
		const memberAnnotations = parseAnnotations(p);
		if (p.at(T.State)) {
			states.push(parseParserState(p, p.here(), memberAnnotations));
		} else {
			locals.push(parseParserLocal(p, p.here(), memberAnnotations));
		}
	});
	p.expect(T.RBrace, 'to close the parser body');
	return { locals, states };
}

function parseParserLocal(p: TokenCursor, start: number, annotations: readonly ast.Annotation[]): ast.Decl {
	if (p.at(T.Const)) {
		return parseConstDecl(p, start, annotations);
	}
	if (p.at(T.ValueSet)) {
		return parseValueSetDecl(p, start, annotations);
	}

	const decl = parseTypedDeclaration(p, start, annotations);
	if (decl) {
		return decl;
	}

	p.error(`Expected a parser state or a local declaration, found \`${p.describe(p.peek())}\`.`);
	return p.skipAsErrorNode(start, new Set([T.Semicolon, T.RBrace, T.State]));
}

function parseParserState(p: TokenCursor, start: number, annotations: readonly ast.Annotation[]): ast.ParserState {
	p.expect(T.State);
	const name = parseName(p);
	const bodyStart = p.here();
	const opened = p.expect(T.LBrace, 'to open the state body');
	const { statements, transition } = opened ? parseStateBody(p) : NO_STATE_BODY;
	return {
		kind: 'ParserState',
		span: p.span(start),
		annotations,
		name,
		statements,
		...(transition ? { transition } : {}),
		bodySpan: { start: bodyStart, end: p.lastEnd() }
	};
}

type StateBody = Pick<ast.ParserState, 'statements' | 'transition'>;

const NO_STATE_BODY: StateBody = { statements: [] };

/** The statements and the transition up to the closing `}`, after the opening one. */
function parseStateBody(p: TokenCursor): StateBody {
	let transition: ast.TransitionStmt | undefined;
	let reportedTrailing = false;

	const statements = p.listUntil(T.RBrace, () => {
		if (p.at(T.Transition)) {
			if (transition) {
				p.error('A parser state can only have one `transition` statement.');
			}
			transition = parseTransitionStatement(p);
			return undefined;
		}

		// The grammar puts the transition last and gives it no trailing `;`,
		// so anything after it is an error. Report only the first such token
		// -- p4c stops at it too -- but keep parsing so the rest of the state
		// still contributes symbols.
		if (transition && !reportedTrailing) {
			reportedTrailing = true;
			const message = p.at(T.Semicolon)
				? 'A parser state takes no `;` after its `transition` statement.'
				: 'The `transition` statement must be the last statement in a parser state.';
			p.error(message);
		}

		return parseStatementOrDeclaration(p);
	});
	p.expect(T.RBrace, 'to close the state body');

	return { statements, ...(transition ? { transition } : {}) };
}

export function parseTransitionStatement(p: TokenCursor): ast.TransitionStmt {
	const start = p.here();
	const keyword = p.advance();

	if (p.at(T.Select)) {
		const select = parseSelectExpression(p);
		// A `transition select(...) { }` ends at its `}`; p4c rejects a `;`
		// there. Consume it anyway so the state body still parses.
		if (p.at(T.Semicolon)) {
			p.error('A `transition select` block takes no `;` after its closing `}`.', p.peek().span);
			p.advance();
		}
		return { kind: 'TransitionStmt', span: p.span(start), select, keywordSpan: keyword.span };
	}

	const target = parseName(p);
	p.expectSemicolon();
	return { kind: 'TransitionStmt', span: p.span(start), target, keywordSpan: keyword.span };
}

function parseSelectExpression(p: TokenCursor): ast.SelectExpr {
	const start = p.here();
	p.expect(T.Select);

	const keysStart = p.here();
	p.expect(T.LParen, 'to open the select keys');
	const keys = p.commaList(T.RParen, () => parseExpression(p));
	p.expect(T.RParen, 'to close the select keys');
	const keysSpan: Span = { start: keysStart, end: p.lastEnd() };

	const casesStart = p.here();
	const cases = parseSelectCases(p);
	const casesSpan: Span = { start: casesStart, end: p.lastEnd() };

	return { kind: 'SelectExpr', span: p.span(start), keys, cases, keysSpan, casesSpan };
}

function parseSelectCases(p: TokenCursor): ast.SelectCase[] {
	if (!p.expect(T.LBrace, 'to open the select cases')) {
		return [];
	}
	const cases = p.listUntil(T.RBrace, () => parseSelectCase(p));
	p.expect(T.RBrace, 'to close the select cases');
	return cases;
}

function parseSelectCase(p: TokenCursor): ast.SelectCase {
	const start = p.here();
	const { keyset, isDefault } = parseKeysetExpression(p);
	p.expect(T.Colon, 'between a select label and its target state');
	const target = parseName(p);
	p.expectSemicolon('the select case');
	return { kind: 'SelectCase', span: p.span(start), keyset, target, isDefault };
}

interface Keyset {
	readonly keyset: ast.Expr[];
	readonly isDefault: boolean;
}

/**
 * Parses a keyset: a single value, a tuple of values, `default`, or `_`, with
 * optional `&&&` masks and `..` ranges.
 */
export function parseKeysetExpression(p: TokenCursor): Keyset {
	if (p.at(T.LParen)) {
		// A parenthesised keyset list, matching a tuple-valued select key.
		const tuple = p.speculate(() => {
			p.advance();
			const list = p.commaList(T.RParen, () => parseSimpleKeyset(p));
			return p.eat(T.RParen) ? list : undefined;
		});
		if (tuple) {
			const isDefault = tuple.length > 0 && tuple.every(matchesAnything);
			return { keyset: tuple, isDefault };
		}
	}

	const single = parseSimpleKeyset(p);
	return { keyset: [single], isDefault: matchesAnything(single) };
}

/** `default` or `_`. */
function matchesAnything(keyset: ast.Expr): boolean {
	return keyset.kind === 'DefaultExpr' || keyset.kind === 'DontCareExpr';
}

function parseSimpleKeyset(p: TokenCursor): ast.Expr {
	const start = p.here();

	if (p.at(T.Default)) {
		p.advance();
		return { kind: 'DefaultExpr', span: p.span(start) };
	}
	if (p.at(T.Underscore)) {
		p.advance();
		return { kind: 'DontCareExpr', span: p.span(start) };
	}

	const value = parseExpression(p);

	if (p.at(T.Mask)) {
		p.advance();
		const mask = parseExpression(p);
		return { kind: 'MaskExpr', span: p.span(start), value, mask };
	}
	if (p.at(T.DotDot)) {
		p.advance();
		const hi = parseExpression(p);
		return { kind: 'RangeExpr', span: p.span(start), lo: value, hi };
	}

	return value;
}
