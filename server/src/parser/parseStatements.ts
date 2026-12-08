import { T } from '../lexer/token.js';
import type * as ast from './ast/index.js';
import { NAME_TOKENS, ASSIGN_OPERATORS, STOP_AT_SEMI, EXPRESSION_START } from './constants.js';
import type { ParserState } from './state.js';
import { parseConstDecl } from './parseDeclarations.js';
import { parseInitializer, parseExpression } from './parseExpressions.js';
import { parseTransitionStatement } from './parseParserBlock.js';
import { parseAnnotations, parseName } from './parseTopLevel.js';
import { tryParseType } from './parseTypes.js';

/** Statements, including for loops. */

export function parseBlockStatement(p: ParserState, annotations: readonly ast.Annotation[]): ast.BlockStmt {
	const start = p.here();
	const statements: ast.Stmt[] = [];
	if (!p.expect(T.LBrace, 'to open a block')) {
		return { kind: 'BlockStmt', span: p.span(start), annotations, statements };
	}

	while (!p.at(T.RBrace) && !p.atEnd()) {
		const before = p.pos;
		const stmt = parseStatementOrDeclaration(p);
		if (stmt) {
			statements.push(stmt);
		}
		if (p.pos === before) {
			p.advance();
		}
	}

	p.expect(T.RBrace, 'to close a block');
	return { kind: 'BlockStmt', span: p.span(start), annotations, statements };
}

export function parseStatementOrDeclaration(p: ParserState): ast.Stmt | undefined {
	const start = p.here();
	const annotations = parseAnnotations(p);
	return parseKeywordStatement(p, start, annotations) ?? parseLocalVariable(p, start, annotations) ?? parseExpressionStatement(p, start);
}

/** Statements that start with a keyword or punctuation; `undefined` otherwise. */
function parseKeywordStatement(p: ParserState, start: number, annotations: readonly ast.Annotation[]): ast.Stmt | undefined {
	switch (p.peek().kind) {
		case T.Semicolon:
			p.advance();
			return { kind: 'EmptyStmt', span: p.span(start) };

		case T.LBrace:
			return parseBlockStatement(p, annotations);

		case T.If:
			return parseIfStatement(p, start);

		case T.Switch:
			return parseSwitchStatement(p, start);

		case T.Return: {
			p.advance();
			const value = p.at(T.Semicolon) ? undefined : parseExpression(p);
			p.expectSemicolon();
			return { kind: 'ReturnStmt', span: p.span(start), ...(value ? { value } : {}) };
		}

		case T.Exit:
			p.advance();
			p.expectSemicolon();
			return { kind: 'ExitStmt', span: p.span(start) };

		case T.For:
			return parseForStatement(p, start, annotations);

		case T.Break:
		case T.Continue: {
			const kind = p.advance().kind === T.Break ? 'BreakStmt' : 'ContinueStmt';
			p.expectSemicolon();
			return { kind, span: p.span(start) };
		}

		case T.Transition: {
			// Only parser states take a transition, and parseParserState consumes
			// it before getting here. Skip the whole statement so a `select`
			// body does not produce a cascade of errors.
			p.error('A `transition` statement is only allowed in a parser state.');
			parseTransitionStatement(p);
			return { kind: 'ErrorNode', span: p.span(start), skipped: [] };
		}

		case T.Const:
			return parseConstDecl(p, start, annotations);

		default:
			return undefined;
	}
}

/**
 * A declaration and an expression statement both begin with an identifier.
 * `a b;` and `a<b> c;` are only ever declarations, so try that reading first.
 */
function parseLocalVariable(p: ParserState, start: number, annotations: readonly ast.Annotation[]): ast.VarDecl | undefined {
	const declaration = p.speculate(() => {
		const type = tryParseType(p);
		if (!type) {
			return undefined;
		}
		if (!NAME_TOKENS.has(p.peek().kind)) {
			return undefined;
		}
		const name = parseName(p);
		if (name.missing) {
			return undefined;
		}
		// Must be followed by `;` or `=` to be a variable declaration.
		if (!p.at(T.Semicolon) && !p.at(T.Assign)) {
			return undefined;
		}
		return { type, name };
	});

	if (declaration) {
		const init = p.eat(T.Assign) ? parseInitializer(p) : undefined;
		p.expectSemicolon();
		return {
			kind: 'VarDecl',
			span: p.span(start),
			annotations,
			type: declaration.type,
			name: declaration.name,
			...(init ? { init } : {})
		};
	}
	return undefined;
}

/**
 * Assignments and calls. `x.apply(...)` may be a table apply or the grammar's
 * `directApplication` of a control type; both parse as a call and the binder
 * decides, since only it knows whether `x` names a type.
 */
function parseExpressionStatement(p: ParserState, start: number): ast.Stmt {
	if (!EXPRESSION_START.has(p.peek().kind)) {
		p.error(`Expected a statement, found \`${p.describe(p.peek())}\`.`);
		return p.errorNode(start, STOP_AT_SEMI);
	}

	const expr = parseExpression(p);

	if (ASSIGN_OPERATORS.has(p.peek().kind)) {
		p.advance();
		const value = parseInitializer(p);
		p.expectSemicolon();
		return { kind: 'AssignStmt', span: p.span(start), target: expr, value };
	}

	p.expectSemicolon();
	return { kind: 'CallStmt', span: p.span(start), call: expr };
}

function parseForStatement(p: ParserState, start: number, annotations: readonly ast.Annotation[]): ast.ForStmt | ast.ForInStmt {
	p.expect(T.For);
	p.expect(T.LParen, 'to open the loop header');
	const iterator = p.speculate(() => {
		const type = tryParseType(p);
		const name = type && NAME_TOKENS.has(p.peek().kind) ? parseName(p) : undefined;
		return type && name && p.at(T.In) ? { type, name } : undefined;
	});
	if (iterator) {
		p.advance();
		const collection = parseExpression(p);
		const rangeEnd = p.eat(T.DotDot) ? parseExpression(p) : undefined;
		p.expect(T.RParen, 'to close the loop header');
		const body = parseLoopBody(p, start);
		return { kind: 'ForInStmt', span: p.span(start), annotations, ...iterator, collection, ...(rangeEnd ? { rangeEnd } : {}), body };
	}
	const init = parseForClauses(p, T.Semicolon);
	p.expect(T.Semicolon, 'after the loop initialisation');
	const condition = p.at(T.Semicolon) ? undefined : parseExpression(p);
	p.expect(T.Semicolon, 'after the loop condition');
	const update = parseForClauses(p, T.RParen);
	p.expect(T.RParen, 'to close the loop header');
	const body = parseLoopBody(p, start);
	return { kind: 'ForStmt', span: p.span(start), annotations, init, ...(condition ? { condition } : {}), update, body };
}

function parseLoopBody(p: ParserState, start: number): ast.Stmt {
	return parseStatementOrDeclaration(p) ?? { kind: 'EmptyStmt', span: p.span(start) };
}

/** Comma-separated declarations, assignments or calls, without semicolons. */
function parseForClauses(p: ParserState, end: T): ast.Stmt[] {
	const clauses: ast.Stmt[] = [];
	while (!p.at(end) && !p.at(T.EOF)) {
		const start = p.here();
		const declaration = p.speculate(() => {
			const type = tryParseType(p);
			const name = type && NAME_TOKENS.has(p.peek().kind) ? parseName(p) : undefined;
			return type && name && !name.missing && p.at(T.Assign) ? { type, name } : undefined;
		});
		if (declaration) {
			p.advance();
			const init = parseExpression(p);
			clauses.push({ kind: 'VarDecl', span: p.span(start), annotations: [], ...declaration, init });
		} else {
			const target = parseExpression(p);
			if (ASSIGN_OPERATORS.has(p.peek().kind)) {
				p.advance();
				const value = parseExpression(p);
				clauses.push({ kind: 'AssignStmt', span: p.span(start), target, value });
			} else {
				clauses.push({ kind: 'CallStmt', span: p.span(start), call: target });
			}
		}
		if (!p.eat(T.Comma)) {
			break;
		}
	}
	return clauses;
}

function parseIfStatement(p: ParserState, start: number): ast.IfStmt {
	p.expect(T.If);
	p.expect(T.LParen, 'to open the condition');
	const condition = parseExpression(p);
	p.expect(T.RParen, 'to close the condition');

	const then = parseStatementOrDeclaration(p) ?? p.errorNode(p.here(), STOP_AT_SEMI);
	const otherwise = p.eat(T.Else) ? (parseStatementOrDeclaration(p) ?? p.errorNode(p.here(), STOP_AT_SEMI)) : undefined;

	return {
		kind: 'IfStmt',
		span: p.span(start),
		condition,
		then,
		...(otherwise ? { otherwise } : {})
	};
}

function parseSwitchStatement(p: ParserState, start: number): ast.SwitchStmt {
	p.expect(T.Switch);
	p.expect(T.LParen, 'to open the switch subject');
	const subject = parseExpression(p);
	p.expect(T.RParen, 'to close the switch subject');
	const cases: ast.SwitchCase[] = [];
	if (!p.expect(T.LBrace, 'to open the switch body')) {
		return { kind: 'SwitchStmt', span: p.span(start), subject, cases };
	}

	while (!p.at(T.RBrace) && !p.atEnd()) {
		const before = p.pos;
		const caseStart = p.here();

		// `default:` has no label expression.
		const label = p.eat(T.Default) ? undefined : parseExpression(p);

		p.expect(T.Colon, 'after a switch label');
		const body = p.at(T.LBrace) ? parseBlockStatement(p, []) : undefined;

		cases.push({
			kind: 'SwitchCase',
			span: p.span(caseStart),
			...(label ? { label } : {}),
			...(body ? { body } : {})
		});
		if (p.pos === before) {
			p.advance();
		}
	}

	p.expect(T.RBrace, 'to close the switch body');
	return { kind: 'SwitchStmt', span: p.span(start), subject, cases };
}
