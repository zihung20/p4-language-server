import { T } from '../unit/lexer/token.js';
import type * as ast from '../ast/ast.js';
import { NAME_TOKENS, STOP_AT_BRACE } from './constants.js';
import type { TokenCursor } from './tokenCursor.js';
import { parseConstDecl, parseActionDecl } from './parseDeclarations.js';
import { parseExpression, parseArgumentList } from './parseExpressions.js';
import { parseKeysetExpression } from './parseParserBlock.js';
import { parseBlockStatement } from './parseStatements.js';
import { parseAnnotations, parseName } from './parseNames.js';
import { parseTypedDeclaration } from './parseTopLevel.js';
import { parseOptionalTypeParameters, parseParameterList } from './parseTypes.js';

export function parseControlDecl(
	p: TokenCursor,
	start: number,
	annotations: readonly ast.Annotation[]
): ast.ControlDecl | ast.ControlTypeDecl {
	p.expect(T.Control);
	const name = parseName(p);
	const typeParams = parseOptionalTypeParameters(p);
	const params = parseParameterList(p);

	if (p.eat(T.Semicolon)) {
		return { kind: 'ControlTypeDecl', span: p.span(start), annotations, name, typeParams, params };
	}

	const constructorParams = p.at(T.LParen) ? parseParameterList(p) : [];
	const bodyStart = p.here();
	const members = p.expect(T.LBrace, 'to open the control body') ? parseControlBody(p) : { locals: [] };
	return {
		kind: 'ControlDecl',
		span: p.span(start),
		annotations,
		name,
		typeParams,
		params,
		constructorParams,
		...members,
		bodySpan: { start: bodyStart, end: p.lastEnd() }
	};
}

type ControlMembers = Pick<ast.ControlDecl, 'locals' | 'body'>;

/** The locals and the `apply` block up to the closing `}`, after the opening one. */
function parseControlBody(p: TokenCursor): ControlMembers {
	let body: ast.BlockStmt | undefined;
	const locals = p.listUntil(T.RBrace, () => {
		if (p.at(T.Apply) && p.at(T.LBrace, 1)) {
			p.advance();
			body = parseBlockStatement(p, []);
			return undefined;
		}
		return parseControlLocal(p);
	});
	p.expect(T.RBrace, 'to close the control body');
	return { locals, ...(body ? { body } : {}) };
}

function parseControlLocal(p: TokenCursor): ast.Decl | undefined {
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

	const decl = parseTypedDeclaration(p, start, annotations);
	if (decl) {
		return decl;
	}

	p.error(`Expected a local declaration or \`apply\`, found \`${p.describe(p.peek())}\`.`);
	return p.skipAsErrorNode(start, new Set([T.Semicolon, T.RBrace, T.Apply, T.Action, T.Table]));
}

export function parseTableDecl(p: TokenCursor, start: number, annotations: readonly ast.Annotation[]): ast.TableDecl {
	p.expect(T.Table);
	const name = parseName(p);
	const bodyStart = p.here();
	const properties = parseTableBody(p);
	return {
		kind: 'TableDecl',
		span: p.span(start),
		annotations,
		name,
		properties,
		bodySpan: { start: bodyStart, end: p.lastEnd() }
	};
}

function parseTableBody(p: TokenCursor): ast.TableProperty[] {
	if (!p.expect(T.LBrace, 'to open the table body')) {
		return [];
	}
	const properties = p.listUntil(T.RBrace, () => parseTableProperty(p));
	p.expect(T.RBrace, 'to close the table body');
	return properties;
}

/** Properties whose value is a `{ ... }` list with its own grammar. */
const LIST_PROPERTY_NAMES: ReadonlySet<string> = new Set(['key', 'actions', 'entries']);

function parseTableProperty(p: TokenCursor): ast.TableProperty | undefined {
	const start = p.here();
	const annotations = parseAnnotations(p);
	const isConst = p.eat(T.Const) !== undefined;

	const name = p.peek();
	const isAssignment = NAME_TOKENS.has(name.kind) && p.at(T.Assign, 1);
	// `key`, `actions` and `entries` are contextual: they are only property
	// keywords when immediately followed by `= {`.
	const isListProperty = isAssignment && p.at(T.LBrace, 2) && LIST_PROPERTY_NAMES.has(name.text);

	if (isListProperty) {
		return parseListProperty(p, start, isConst);
	}
	if (isAssignment) {
		return parseGenericProperty(p, start, annotations, isConst);
	}
	p.error(`Expected a table property, found \`${p.describe(name)}\`.`);
	p.skipAsErrorNode(start, STOP_AT_BRACE);
	return undefined;
}

/** `key = { ... }`, `actions = { ... }` or `entries = { ... }`. */
function parseListProperty(
	p: TokenCursor,
	start: number,
	isConst: boolean
): ast.KeyProperty | ast.ActionsProperty | ast.EntriesProperty {
	const name = p.advance().text;
	p.eat(T.Assign);
	const bodyStart = p.here();
	if (name === 'key') {
		const elements = parseKeyElements(p);
		return { kind: 'KeyProperty', span: p.span(start), elements, bodySpan: { start: bodyStart, end: p.lastEnd() } };
	}
	if (name === 'actions') {
		const actions = parseActionList(p);
		return {
			kind: 'ActionsProperty',
			span: p.span(start),
			actions,
			bodySpan: { start: bodyStart, end: p.lastEnd() }
		};
	}
	const entries = parseEntriesList(p);
	return {
		kind: 'EntriesProperty',
		span: p.span(start),
		isConst,
		entries,
		bodySpan: { start: bodyStart, end: p.lastEnd() }
	};
}

/** `size = 1024;`, `default_action = drop();` and any target-specific property. */
function parseGenericProperty(
	p: TokenCursor,
	start: number,
	annotations: readonly ast.Annotation[],
	isConst: boolean
): ast.GenericProperty {
	const name = parseName(p);
	p.eat(T.Assign);
	const value = parseExpression(p);
	p.expectSemicolon('the property');
	return { kind: 'GenericProperty', span: p.span(start), annotations, isConst, name, value };
}

function parseKeyElements(p: TokenCursor): ast.KeyElement[] {
	if (!p.expect(T.LBrace, 'to open the key list')) {
		return [];
	}
	const elements = p.listUntil(T.RBrace, () => parseKeyElement(p));
	p.expect(T.RBrace, 'to close the key list');
	return elements;
}

function parseKeyElement(p: TokenCursor): ast.KeyElement {
	const start = p.here();
	const expr = parseExpression(p);
	p.expect(T.Colon, 'between a key expression and its match kind');
	const matchKind = parseName(p);
	const annotations = parseAnnotations(p);
	p.expectSemicolon('the key element');
	return { kind: 'KeyElement', span: p.span(start), expr, matchKind, annotations };
}

function parseActionList(p: TokenCursor): ast.ActionRef[] {
	if (!p.expect(T.LBrace, 'to open the action list')) {
		return [];
	}
	const actions = p.listUntil(T.RBrace, () => {
		const action = parseActionRef(p);
		p.expectSemicolon('the action');
		return action;
	});
	p.expect(T.RBrace, 'to close the action list');
	return actions;
}

function parseActionRef(p: TokenCursor): ast.ActionRef {
	const start = p.here();
	const annotations = parseAnnotations(p);
	const name = parseName(p);
	const args = p.at(T.LParen) ? parseArgumentList(p) : [];
	return { kind: 'ActionRef', span: p.span(start), annotations, name, args };
}

function parseEntriesList(p: TokenCursor): ast.TableEntry[] {
	if (!p.expect(T.LBrace, 'to open the entries list')) {
		return [];
	}
	const entries = p.listUntil(T.RBrace, () => parseTableEntry(p));
	p.expect(T.RBrace, 'to close the entries list');
	return entries;
}

function parseTableEntry(p: TokenCursor): ast.TableEntry {
	const start = p.here();
	// A per-entry `const` and trailing annotations are accepted but not kept:
	// nothing downstream reads them.
	p.eat(T.Const);
	const priority = parseEntryPriority(p);
	const { keyset } = parseKeysetExpression(p);
	p.expect(T.Colon, 'between an entry keyset and its action');
	const action = parseActionRef(p);
	parseAnnotations(p);
	p.expectSemicolon('the entry');
	return { kind: 'TableEntry', span: p.span(start), keyset, action, ...(priority ? { priority } : {}) };
}

/** `priority = 10:` before an entry's keyset, if present. */
function parseEntryPriority(p: TokenCursor): ast.Expr | undefined {
	const isPriority = NAME_TOKENS.has(p.peek().kind) && p.peek().text === 'priority' && p.at(T.Assign, 1);
	if (!isPriority) {
		return undefined;
	}
	parseName(p);
	p.eat(T.Assign);
	const priority = parseExpression(p);
	p.expect(T.Colon, 'after an entry priority');
	return priority;
}
