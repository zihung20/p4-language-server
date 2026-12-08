import { T, type Span } from '../lexer/token.js';
import type * as ast from './ast/index.js';
import type { ParserState } from './state.js';
import { parseConstDecl, parseValueSetDecl } from './parseDeclarations.js';
import { parseExpression } from './parseExpressions.js';
import { parseStatementOrDeclaration } from './parseStatements.js';
import { parseTypedDeclaration, parseAnnotations, parseName } from './parseTopLevel.js';
import { parseOptTypeParameters, parseParameterList } from './parseTypes.js';

/** Parser declarations, states, transitions and select. */

export function parseParserDecl(
	p: ParserState,
	start: number,
	annotations: readonly ast.Annotation[]
): ast.ParserDecl | ast.ParserTypeDecl {
	p.expect(T.Parser);
	const name = parseName(p);
	const typeParams = parseOptTypeParameters(p);
	const params = parseParameterList(p);

	// `parser P(...);` declares a parser *type*, with no body.
	if (p.eat(T.Semicolon)) {
		return { kind: 'ParserTypeDecl', span: p.span(start), annotations, name, typeParams, params };
	}

	const constructorParams = p.at(T.LParen) ? parseParameterList(p) : [];
	const bodyStart = p.here();
	const locals: ast.Decl[] = [];
	const states: ast.ParserState[] = [];

	if (!p.expect(T.LBrace, 'to open the parser body')) {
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

	while (!p.at(T.RBrace) && !p.atEnd()) {
		const before = p.pos;
		const memberAnnotations = parseAnnotations(p);

		if (p.at(T.State)) {
			states.push(parseParserState(p, p.here(), memberAnnotations));
		} else {
			const local = parseParserLocal(p, p.here(), memberAnnotations);
			if (local) {
				locals.push(local);
			}
		}

		if (p.pos === before) {
			p.advance();
		}
	}

	p.expect(T.RBrace, 'to close the parser body');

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

function parseParserLocal(p: ParserState, start: number, annotations: readonly ast.Annotation[]): ast.Decl | undefined {
	if (p.at(T.Const)) {
		return parseConstDecl(p, start, annotations);
	}
	if (p.at(T.ValueSet)) {
		return parseValueSetDecl(p, start, annotations);
	}

	const decl = parseTypedDeclaration(p, start, annotations, { allowVariable: true });
	if (decl) {
		return decl;
	}

	p.error(`Expected a parser state or a local declaration, found \`${p.describe(p.peek())}\`.`);
	return p.errorNode(start, new Set([T.Semicolon, T.RBrace, T.State]));
}

function parseParserState(p: ParserState, start: number, annotations: readonly ast.Annotation[]): ast.ParserState {
	p.expect(T.State);
	const name = parseName(p);
	const bodyStart = p.here();
	const statements: ast.Stmt[] = [];
	let transition: ast.TransitionStmt | undefined;
	/** Set once whatever follows the transition has been reported. */
	let trailing = false;

	if (!p.expect(T.LBrace, 'to open the state body')) {
		return {
			kind: 'ParserState',
			span: p.span(start),
			annotations,
			name,
			statements,
			bodySpan: { start: bodyStart, end: p.lastEnd() }
		};
	}

	while (!p.at(T.RBrace) && !p.atEnd()) {
		const before = p.pos;

		if (p.at(T.Transition)) {
			if (transition) {
				p.error('A parser state can only have one `transition` statement.');
			}
			transition = parseTransitionStatement(p);
			continue;
		}

		// The grammar puts the transition last and gives it no trailing `;`,
		// so anything after it is an error. Report only the first such token
		// -- p4c stops at it too -- but keep parsing so the rest of the state
		// still contributes symbols.
		if (transition && !trailing) {
			trailing = true;
			p.error(
				p.at(T.Semicolon)
					? 'A parser state takes no `;` after its `transition` statement.'
					: 'The `transition` statement must be the last statement in a parser state.'
			);
		}

		const stmt = parseStatementOrDeclaration(p);
		if (stmt) {
			statements.push(stmt);
		}
		if (p.pos === before) {
			p.advance();
		}
	}

	p.expect(T.RBrace, 'to close the state body');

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

export function parseTransitionStatement(p: ParserState): ast.TransitionStmt {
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

function parseSelectExpression(p: ParserState): ast.SelectExpr {
	const start = p.here();
	p.expect(T.Select);

	const keysStart = p.here();
	const keys: ast.Expr[] = [];
	p.expect(T.LParen, 'to open the select keys');
	if (!p.at(T.RParen)) {
		do {
			if (p.at(T.RParen)) {
				break;
			}
			keys.push(parseExpression(p));
		} while (p.eat(T.Comma));
	}
	p.expect(T.RParen, 'to close the select keys');
	const keysSpan: Span = { start: keysStart, end: p.lastEnd() };

	const casesStart = p.here();
	const cases: ast.SelectCase[] = [];
	if (!p.expect(T.LBrace, 'to open the select cases')) {
		return {
			kind: 'SelectExpr',
			span: p.span(start),
			keys,
			cases,
			keysSpan,
			casesSpan: { start: casesStart, end: p.lastEnd() }
		};
	}

	while (!p.at(T.RBrace) && !p.atEnd()) {
		const before = p.pos;
		cases.push(parseSelectCase(p));
		if (p.pos === before) {
			p.advance();
		}
	}

	p.expect(T.RBrace, 'to close the select cases');
	const casesSpan: Span = { start: casesStart, end: p.lastEnd() };

	return { kind: 'SelectExpr', span: p.span(start), keys, cases, keysSpan, casesSpan };
}

function parseSelectCase(p: ParserState): ast.SelectCase {
	const start = p.here();
	const { keyset, isDefault } = parseKeysetExpression(p);
	p.expect(T.Colon, 'between a select label and its target state');
	const target = parseName(p);
	p.expectSemicolon('the select case');
	return { kind: 'SelectCase', span: p.span(start), keyset, target, isDefault };
}

/**
 * Parses a keyset: a single value, a tuple of values, `default`, or `_`, with
 * optional `&&&` masks and `..` ranges.
 */
export function parseKeysetExpression(p: ParserState): { keyset: ast.Expr[]; isDefault: boolean } {
	if (p.at(T.Default) || p.at(T.Underscore)) {
		const start = p.here();
		const isUnderscore = p.at(T.Underscore);
		p.advance();
		return {
			keyset: [isUnderscore ? { kind: 'DontCareExpr', span: p.span(start) } : { kind: 'DefaultExpr', span: p.span(start) }],
			isDefault: true
		};
	}

	if (p.at(T.LParen)) {
		// A parenthesised keyset list, matching a tuple-valued select key.
		const tuple = p.speculate(() => {
			p.advance();
			const list: ast.Expr[] = [];
			if (!p.at(T.RParen)) {
				do {
					if (p.at(T.RParen)) {
						break;
					}
					list.push(parseSimpleKeyset(p));
				} while (p.eat(T.Comma));
			}
			return p.at(T.RParen) ? (p.advance(), list) : undefined;
		});
		if (tuple) {
			return {
				keyset: tuple,
				isDefault: tuple.length > 0 && tuple.every((e) => e.kind === 'DontCareExpr' || e.kind === 'DefaultExpr')
			};
		}
	}

	const single = parseSimpleKeyset(p);
	return {
		keyset: [single],
		isDefault: single.kind === 'DefaultExpr' || single.kind === 'DontCareExpr'
	};
}

function parseSimpleKeyset(p: ParserState): ast.Expr {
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
