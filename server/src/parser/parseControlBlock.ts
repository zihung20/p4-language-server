import { T } from '../lexer/token.js';
import type * as ast from './ast/index.js';
import { NAME_TOKENS, STOP_AT_BRACE } from './constants.js';
import type { ParserState } from './state.js';
import { parseConstDecl, parseActionDecl } from './parseDeclarations.js';
import { parseInitializer, parseExpression, parseArgumentList } from './parseExpressions.js';
import { parseKeysetExpression } from './parseParserBlock.js';
import { parseBlockStatement } from './parseStatements.js';
import { parseTypedDeclaration, parseAnnotations, parseName } from './parseTopLevel.js';
import { parseOptTypeParameters, parseParameterList } from './parseTypes.js';

/** Control declarations and table properties. */

export function parseControlDecl(
	p: ParserState,
	start: number,
	annotations: readonly ast.Annotation[]
): ast.ControlDecl | ast.ControlTypeDecl {
	p.expect(T.Control);
	const name = parseName(p);
	const typeParams = parseOptTypeParameters(p);
	const params = parseParameterList(p);

	if (p.eat(T.Semicolon)) {
		return { kind: 'ControlTypeDecl', span: p.span(start), annotations, name, typeParams, params };
	}

	const constructorParams = p.at(T.LParen) ? parseParameterList(p) : [];
	const bodyStart = p.here();
	const locals: ast.Decl[] = [];
	let body: ast.BlockStmt | undefined;

	if (!p.expect(T.LBrace, 'to open the control body')) {
		return {
			kind: 'ControlDecl',
			span: p.span(start),
			annotations,
			name,
			typeParams,
			params,
			constructorParams,
			locals,
			bodySpan: { start: bodyStart, end: p.lastEnd() }
		};
	}

	while (!p.at(T.RBrace) && !p.atEnd()) {
		const before = p.pos;

		if (p.at(T.Apply) && p.at(T.LBrace, 1)) {
			p.advance();
			body = parseBlockStatement(p, []);
			continue;
		}

		const local = parseControlLocal(p);
		if (local) {
			locals.push(local);
		}
		if (p.pos === before) {
			p.advance();
		}
	}

	p.expect(T.RBrace, 'to close the control body');

	return {
		kind: 'ControlDecl',
		span: p.span(start),
		annotations,
		name,
		typeParams,
		params,
		constructorParams,
		locals,
		...(body ? { body } : {}),
		bodySpan: { start: bodyStart, end: p.lastEnd() }
	};
}

function parseControlLocal(p: ParserState): ast.Decl | undefined {
	const start = p.here();
	const annotations = parseAnnotations(p);

	if (p.at(T.Const)) {
		return parseConstDecl(p, start, annotations);
	}
	if (p.at(T.Action)) {
		return parseActionDecl(p, start, annotations);
	}
	if (p.at(T.Table)) {
		return parseTableDecl(p, start, annotations);
	}

	const decl = parseTypedDeclaration(p, start, annotations, { allowVariable: true });
	if (decl) {
		return decl;
	}

	p.error(`Expected a local declaration or \`apply\`, found \`${p.describe(p.peek())}\`.`);
	return p.errorNode(start, new Set([T.Semicolon, T.RBrace, T.Apply, T.Action, T.Table]));
}

export function parseTableDecl(p: ParserState, start: number, annotations: readonly ast.Annotation[]): ast.TableDecl {
	p.expect(T.Table);
	const name = parseName(p);
	const bodyStart = p.here();
	const properties: ast.TableProperty[] = [];

	if (!p.expect(T.LBrace, 'to open the table body')) {
		return {
			kind: 'TableDecl',
			span: p.span(start),
			annotations,
			name,
			properties,
			bodySpan: { start: bodyStart, end: p.lastEnd() }
		};
	}

	while (!p.at(T.RBrace) && !p.atEnd()) {
		const before = p.pos;
		const property = parseTableProperty(p);
		if (property) {
			properties.push(property);
		}
		if (p.pos === before) {
			p.advance();
		}
	}

	p.expect(T.RBrace, 'to close the table body');

	return {
		kind: 'TableDecl',
		span: p.span(start),
		annotations,
		name,
		properties,
		bodySpan: { start: bodyStart, end: p.lastEnd() }
	};
}

function parseTableProperty(p: ParserState): ast.TableProperty | undefined {
	const start = p.here();
	const annotations = parseAnnotations(p);
	const isConst = p.eat(T.Const) !== undefined;

	// `key`, `actions` and `entries` are contextual: they are only property
	// keywords when immediately followed by `= {`.
	const word = p.peek();
	const isPropertyName = NAME_TOKENS.has(word.kind);
	const followedByBlock = p.at(T.Assign, 1) && p.at(T.LBrace, 2);

	if (isPropertyName && followedByBlock && word.text === 'key') {
		p.advance();
		p.advance();
		const bodyStart = p.here();
		const elements = parseKeyElements(p);
		return { kind: 'KeyProperty', span: p.span(start), elements, bodySpan: { start: bodyStart, end: p.lastEnd() } };
	}

	if (isPropertyName && followedByBlock && word.text === 'actions') {
		p.advance();
		p.advance();
		const bodyStart = p.here();
		const actions = parseActionList(p);
		return { kind: 'ActionsProperty', span: p.span(start), actions, bodySpan: { start: bodyStart, end: p.lastEnd() } };
	}

	if (isPropertyName && followedByBlock && word.text === 'entries') {
		p.advance();
		p.advance();
		const bodyStart = p.here();
		const entries = parseEntriesList(p);
		return {
			kind: 'EntriesProperty',
			span: p.span(start),
			isConst,
			entries,
			bodySpan: { start: bodyStart, end: p.lastEnd() }
		};
	}

	if (isPropertyName && p.at(T.Assign, 1)) {
		const name = parseName(p);
		p.advance();
		const value = parseInitializer(p);
		p.expectSemicolon('the property');
		return { kind: 'GenericProperty', span: p.span(start), annotations, isConst, name, value };
	}

	p.error(`Expected a table property, found \`${p.describe(p.peek())}\`.`);
	p.errorNode(start, STOP_AT_BRACE);
	return undefined;
}

function parseKeyElements(p: ParserState): ast.KeyElement[] {
	const elements: ast.KeyElement[] = [];
	if (!p.expect(T.LBrace, 'to open the key list')) {
		return elements;
	}

	while (!p.at(T.RBrace) && !p.atEnd()) {
		const before = p.pos;
		const start = p.here();
		const expr = parseExpression(p);
		p.expect(T.Colon, 'between a key expression and its match kind');
		const matchKind = parseName(p);
		const annotations = parseAnnotations(p);
		p.expectSemicolon('the key element');
		elements.push({ kind: 'KeyElement', span: p.span(start), expr, matchKind, annotations });
		if (p.pos === before) {
			p.advance();
		}
	}

	p.expect(T.RBrace, 'to close the key list');
	return elements;
}

function parseActionList(p: ParserState): ast.ActionRef[] {
	const actions: ast.ActionRef[] = [];
	if (!p.expect(T.LBrace, 'to open the action list')) {
		return actions;
	}

	while (!p.at(T.RBrace) && !p.atEnd()) {
		const before = p.pos;
		actions.push(parseActionRef(p));
		p.expectSemicolon('the action');
		if (p.pos === before) {
			p.advance();
		}
	}

	p.expect(T.RBrace, 'to close the action list');
	return actions;
}

function parseActionRef(p: ParserState): ast.ActionRef {
	const start = p.here();
	const annotations = parseAnnotations(p);
	const name = parseName(p);
	const args = p.at(T.LParen) ? parseArgumentList(p) : [];
	return { kind: 'ActionRef', span: p.span(start), annotations, name, args };
}

function parseEntriesList(p: ParserState): ast.TableEntry[] {
	const entries: ast.TableEntry[] = [];
	if (!p.expect(T.LBrace, 'to open the entries list')) {
		return entries;
	}

	while (!p.at(T.RBrace) && !p.atEnd()) {
		const before = p.pos;
		const start = p.here();
		p.eat(T.Const);

		const priority = parseEntryPriority(p);

		const { keyset } = parseKeysetExpression(p);
		p.expect(T.Colon, 'between an entry keyset and its action');
		const action = parseActionRef(p);
		parseAnnotations(p);
		p.expectSemicolon('the entry');

		entries.push({
			kind: 'TableEntry',
			span: p.span(start),
			keyset,
			action,
			...(priority ? { priority } : {})
		});
		if (p.pos === before) {
			p.advance();
		}
	}

	p.expect(T.RBrace, 'to close the entries list');
	return entries;
}

/** `priority = 10:` before an entry's keyset, if present. */
function parseEntryPriority(p: ParserState): ast.Expr | undefined {
	const isPriority = NAME_TOKENS.has(p.peek().kind) && p.peek().text === 'priority' && p.at(T.Assign, 1);
	if (!isPriority) {
		return undefined;
	}
	p.advance();
	p.advance();
	const priority = parseExpression(p);
	p.expect(T.Colon, 'after an entry priority');
	return priority;
}
