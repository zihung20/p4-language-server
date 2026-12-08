import { T } from '../unit/lexer/token.js';
import type * as ast from '../ast/ast.js';
import { NAME_TOKENS, ASSIGN_OPERATORS, STOP_AT_SEMI, EXPRESSION_START } from './constants.js';
import type { TokenCursor } from './tokenCursor.js';
import { parseConstDecl } from './parseDeclarations.js';
import { parseExpression } from './parseExpressions.js';
import { parseTransitionStatement } from './parseParserBlock.js';
import { parseAnnotations, parseName } from './parseNames.js';
import { tryParseType } from './parseTypes.js';

export function parseBlockStatement(p: TokenCursor, annotations: readonly ast.Annotation[]): ast.BlockStmt {
	const start = p.here();
	if (!p.expect(T.LBrace, 'to open a block')) {
		return { kind: 'BlockStmt', span: p.span(start), annotations, statements: [] };
	}
	const statements = p.listUntil(T.RBrace, () => parseStatementOrDeclaration(p));
	p.expect(T.RBrace, 'to close a block');
	return { kind: 'BlockStmt', span: p.span(start), annotations, statements };
}

export function parseStatementOrDeclaration(p: TokenCursor): ast.Stmt | undefined {
	const start = p.here();
	const annotations = parseAnnotations(p);
	return (
		parseKeywordStatement(p, start, annotations) ??
		parseLocalVariable(p, start, annotations) ??
		parseExpressionStatement(p, start)
	);
}

/** Statements that start with a keyword or punctuation; `undefined` otherwise. */
function parseKeywordStatement(
	p: TokenCursor,
	start: number,
	annotations: readonly ast.Annotation[]
): ast.Stmt | undefined {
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
function parseLocalVariable(
	p: TokenCursor,
	start: number,
	annotations: readonly ast.Annotation[]
): ast.VarDecl | undefined {
	const declaration = p.speculate(() => {
		const typeAndName = parseTypeAndName(p);
		const endsDeclaration = p.at(T.Semicolon) || p.at(T.Assign);
		return endsDeclaration ? typeAndName : undefined;
	});
	if (!declaration) {
		return undefined;
	}
	const init = p.eat(T.Assign) ? parseExpression(p) : undefined;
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

interface TypeAndName {
	readonly type: ast.TypeNode;
	readonly name: ast.Name;
}

/** `Type name`, as a declaration starts; `undefined` when the tokens are not that. */
function parseTypeAndName(p: TokenCursor): TypeAndName | undefined {
	const type = tryParseType(p);
	if (!type || !NAME_TOKENS.has(p.peek().kind)) {
		return undefined;
	}
	const name = parseName(p);
	return { type, name };
}

/**
 * Assignments and calls. `x.apply(...)` may be a table apply or the grammar's
 * `directApplication` of a control type; both parse as a call and the binder
 * decides, since only it knows whether `x` names a type.
 */
function parseExpressionStatement(p: TokenCursor, start: number): ast.Stmt {
	if (!EXPRESSION_START.has(p.peek().kind)) {
		p.error(`Expected a statement, found \`${p.describe(p.peek())}\`.`);
		return p.skipAsErrorNode(start, STOP_AT_SEMI);
	}

	const expr = parseExpression(p);

	if (ASSIGN_OPERATORS.has(p.peek().kind)) {
		p.advance();
		const value = parseExpression(p);
		p.expectSemicolon();
		return { kind: 'AssignStmt', span: p.span(start), target: expr, value };
	}

	p.expectSemicolon();
	return { kind: 'CallStmt', span: p.span(start), call: expr };
}

function parseForStatement(
	p: TokenCursor,
	start: number,
	annotations: readonly ast.Annotation[]
): ast.ForStmt | ast.ForInStmt {
	p.expect(T.For);
	p.expect(T.LParen, 'to open the loop header');
	const iterator = p.speculate(() => {
		const typeAndName = parseTypeAndName(p);
		return p.at(T.In) ? typeAndName : undefined;
	});
	if (iterator) {
		return parseForInRest(p, start, annotations, iterator);
	}
	const init = parseForClauses(p, T.Semicolon);
	p.expect(T.Semicolon, 'after the loop initialisation');
	const condition = p.at(T.Semicolon) ? undefined : parseExpression(p);
	p.expect(T.Semicolon, 'after the loop condition');
	const update = parseForClauses(p, T.RParen);
	p.expect(T.RParen, 'to close the loop header');
	const body = parseLoopBody(p, start);
	return {
		kind: 'ForStmt',
		span: p.span(start),
		annotations,
		init,
		...(condition ? { condition } : {}),
		update,
		body
	};
}

/** After `for (T x`, with the `in` next: `in collection)` or `in lo .. hi)`, then the body. */
function parseForInRest(
	p: TokenCursor,
	start: number,
	annotations: readonly ast.Annotation[],
	iterator: TypeAndName
): ast.ForInStmt {
	p.expect(T.In);
	const collection = parseExpression(p);
	const rangeEnd = p.eat(T.DotDot) ? parseExpression(p) : undefined;
	p.expect(T.RParen, 'to close the loop header');
	const body = parseLoopBody(p, start);
	return {
		kind: 'ForInStmt',
		span: p.span(start),
		annotations,
		...iterator,
		collection,
		...(rangeEnd ? { rangeEnd } : {}),
		body
	};
}

function parseLoopBody(p: TokenCursor, start: number): ast.Stmt {
	return parseStatementOrDeclaration(p) ?? { kind: 'EmptyStmt', span: p.span(start) };
}

/** Comma-separated declarations, assignments or calls, without semicolons. */
function parseForClauses(p: TokenCursor, end: T): ast.Stmt[] {
	return p.commaList(end, () => parseForClause(p));
}

function parseForClause(p: TokenCursor): ast.Stmt {
	const start = p.here();
	const declaration = p.speculate(() => {
		const typeAndName = parseTypeAndName(p);
		return p.at(T.Assign) ? typeAndName : undefined;
	});
	if (declaration) {
		p.eat(T.Assign);
		const init = parseExpression(p);
		return { kind: 'VarDecl', span: p.span(start), annotations: [], ...declaration, init };
	}
	const target = parseExpression(p);
	if (!ASSIGN_OPERATORS.has(p.peek().kind)) {
		return { kind: 'CallStmt', span: p.span(start), call: target };
	}
	p.advance();
	const value = parseExpression(p);
	return { kind: 'AssignStmt', span: p.span(start), target, value };
}

function parseIfStatement(p: TokenCursor, start: number): ast.IfStmt {
	p.expect(T.If);
	p.expect(T.LParen, 'to open the condition');
	const condition = parseExpression(p);
	p.expect(T.RParen, 'to close the condition');

	const then = parseBranch(p);
	const otherwise = p.eat(T.Else) ? parseBranch(p) : undefined;

	return {
		kind: 'IfStmt',
		span: p.span(start),
		condition,
		then,
		...(otherwise ? { otherwise } : {})
	};
}

/** The statement after `if (...)` or `else`, which must be there. */
function parseBranch(p: TokenCursor): ast.Stmt {
	return parseStatementOrDeclaration(p) ?? p.skipAsErrorNode(p.here(), STOP_AT_SEMI);
}

function parseSwitchStatement(p: TokenCursor, start: number): ast.SwitchStmt {
	p.expect(T.Switch);
	p.expect(T.LParen, 'to open the switch subject');
	const subject = parseExpression(p);
	p.expect(T.RParen, 'to close the switch subject');
	if (!p.expect(T.LBrace, 'to open the switch body')) {
		return { kind: 'SwitchStmt', span: p.span(start), subject, cases: [] };
	}
	const cases = p.listUntil(T.RBrace, () => parseSwitchCase(p));
	p.expect(T.RBrace, 'to close the switch body');
	return { kind: 'SwitchStmt', span: p.span(start), subject, cases };
}

function parseSwitchCase(p: TokenCursor): ast.SwitchCase {
	const start = p.here();
	// `default:` has no label expression.
	const label = p.eat(T.Default) ? undefined : parseExpression(p);
	p.expect(T.Colon, 'after a switch label');
	const body = p.at(T.LBrace) ? parseBlockStatement(p, []) : undefined;
	return { kind: 'SwitchCase', span: p.span(start), ...(label ? { label } : {}), ...(body ? { body } : {}) };
}
