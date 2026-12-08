import { T, type Token } from '../../lexer/token.js';
import { isIdentPart } from '../../lexer/chars.js';
import type * as ast from '../../parser/ast/index.js';
import type { Analysis } from '../../analysis/analyzer.js';
import { contains, nodePathAt, walk } from '../../parser/astWalk.js';

/**
 * What the cursor is positioned to complete.
 *
 * Completion is driven by syntactic position rather than by prefix matching:
 * the offered set after `transition ` is not the same as the set after
 * `default_action = `, and offering the union of everything would bury the two
 * or three candidates that are actually meant.
 */
export type CompletionContext =
	| { kind: 'transitionTarget'; parser: ast.ParserDecl }
	| { kind: 'selectKey' }
	| { kind: 'selectCaseValue'; parser: ast.ParserDecl; select: ast.SelectExpr; existing: ast.SelectCase[] }
	| { kind: 'selectCaseTarget'; parser: ast.ParserDecl; select: ast.SelectExpr }
	| { kind: 'extractArgument'; parser: ast.ParserDecl }
	| { kind: 'member'; object: ast.Expr; dotOffset: number }
	| { kind: 'tableKeyExpr'; table: ast.TableDecl }
	| { kind: 'matchKind'; table: ast.TableDecl }
	| { kind: 'tableActionList'; table: ast.TableDecl; existing: string[] }
	| { kind: 'defaultAction'; table: ast.TableDecl; listed: string[] }
	| { kind: 'tableProperty'; table: ast.TableDecl; present: string[] }
	| { kind: 'annotation' }
	| { kind: 'includePath'; system: boolean; prefix: string }
	| { kind: 'type' }
	| { kind: 'parserBody'; parser: ast.ParserDecl }
	| { kind: 'controlBody'; control: ast.ControlDecl }
	| { kind: 'statement'; control?: ast.ControlDecl; parser?: ast.ParserDecl }
	| { kind: 'topLevel' }
	| { kind: 'expression' };

/** Where completion was asked: the tokens before it and the nodes around it. */
interface CompletionSite {
	readonly analysis: Analysis;
	readonly tokens: readonly Token[];
	readonly offset: number;
	/** Significant tokens before the word being typed, nearest first. */
	readonly before: readonly Token[];
	/** The nodes containing the cursor, outermost first. */
	readonly path: readonly ast.AnyNode[];
}

/**
 * Classifies the cursor position from the tokens as well as the tree, because
 * the tree is usually incomplete while typing: `transition ` with nothing after
 * it does not parse, and those are exactly the interesting cases.
 */
export function completionContextAt(analysis: Analysis, tokens: readonly Token[], offset: number): CompletionContext {
	const include = includePathContext(analysis.unit.text, offset);
	if (include) {
		return include;
	}
	const at: CompletionSite = {
		analysis,
		tokens,
		offset,
		before: significantTokensBefore(tokens, wordStart(analysis.unit.text, offset)),
		path: nodePathAt(analysis.program, offset)
	};
	return syntaxContext(at) ?? parserContext(at) ?? tableContext(at) ?? controlContext(at) ?? fallbackContext(at);
}

/** After `@`, an annotation; after `.`, the members of what precedes it. */
function syntaxContext({ before, analysis }: CompletionSite): CompletionContext | undefined {
	const previous = before[0];
	if (previous?.kind === T.At) {
		return { kind: 'annotation' };
	}
	if (previous?.kind !== T.Dot) {
		return undefined;
	}
	const object = expressionEndingAt(analysis.program, previous.span.start);
	return object ? { kind: 'member', object, dotOffset: previous.span.start } : undefined;
}

function parserContext(at: CompletionSite): CompletionContext | undefined {
	const { before, path, offset, tokens } = at;
	const parser = findAncestor<ast.ParserDecl>(path, 'ParserDecl');
	if (!parser) {
		return undefined;
	}
	const state = findAncestor<ast.ParserState>(path, 'ParserState');
	if (before[0]?.kind === T.Transition) {
		return { kind: 'transitionTarget', parser };
	}

	const select = enclosingSelect(path, offset);
	if (select && contains(select.keysSpan, offset)) {
		return state ? { kind: 'selectKey' } : { kind: 'expression' };
	}
	if (select && contains(select.casesSpan, offset)) {
		// After a `:` the offering is a state; before it, a label value.
		return lastSeparatorIsColon(before)
			? { kind: 'selectCaseTarget', parser, select }
			: { kind: 'selectCaseValue', parser, select, existing: [...select.cases] };
	}
	if (state) {
		return insideExtractCall(tokens, offset) ? { kind: 'extractArgument', parser } : { kind: 'statement', parser };
	}
	return contains(parser.bodySpan, offset) ? { kind: 'parserBody', parser } : undefined;
}

function tableContext({ before, path, offset }: CompletionSite): CompletionContext | undefined {
	const table = findAncestor<ast.TableDecl>(path, 'TableDecl');
	if (!table || !contains(table.bodySpan, offset)) {
		return undefined;
	}
	const property = enclosingProperty(table, offset);

	if (property?.kind === 'KeyProperty') {
		return lastSeparatorIsColon(before) ? { kind: 'matchKind', table } : { kind: 'tableKeyExpr', table };
	}
	if (property?.kind === 'ActionsProperty') {
		return { kind: 'tableActionList', table, existing: property.actions.map((a) => a.name.text) };
	}
	const isDefaultAction =
		(property?.kind === 'GenericProperty' && property.name.text === 'default_action') ||
		// `default_action = ▸` before the property node exists.
		(before[0]?.kind === T.Assign && before[1]?.text === 'default_action');
	if (isDefaultAction) {
		return { kind: 'defaultAction', table, listed: listedActions(table) };
	}
	if (before[0]?.kind === T.Assign) {
		return { kind: 'expression' };
	}
	return { kind: 'tableProperty', table, present: table.properties.map(propertyName).filter((name): name is string => name !== undefined) };
}

function controlContext({ path, offset }: CompletionSite): CompletionContext | undefined {
	const control = findAncestor<ast.ControlDecl>(path, 'ControlDecl');
	if (!control) {
		return undefined;
	}
	const inApply = control.body ? contains(control.body.span, offset) : false;
	if (inApply || findAncestor<ast.ActionDecl>(path, 'ActionDecl')) {
		return { kind: 'statement', control };
	}
	return contains(control.bodySpan, offset) ? { kind: 'controlBody', control } : undefined;
}

function fallbackContext({ before, path }: CompletionSite): CompletionContext {
	if (isTypePosition(before, path)) {
		return { kind: 'type' };
	}
	return path.length <= 1 ? { kind: 'topLevel' } : { kind: 'expression' };
}

// --------------------------------------------------------------------- helpers

function findAncestor<N extends ast.AnyNode>(path: readonly ast.AnyNode[], kind: N['kind']): N | undefined {
	for (let i = path.length - 1; i >= 0; i--) {
		if (path[i]!.kind === kind) {
			return path[i] as N;
		}
	}
	return undefined;
}

function enclosingSelect(path: readonly ast.AnyNode[], offset: number): ast.SelectExpr | undefined {
	const select = findAncestor<ast.SelectExpr>(path, 'SelectExpr');
	if (select) {
		return select;
	}
	// The cursor may sit in the gap between the parsed nodes.
	const transition = findAncestor<ast.TransitionStmt>(path, 'TransitionStmt');
	if (transition?.select && contains(transition.select.span, offset)) {
		return transition.select;
	}
	return undefined;
}

function enclosingProperty(table: ast.TableDecl, offset: number): ast.TableProperty | undefined {
	for (const property of table.properties) {
		const body =
			property.kind === 'KeyProperty' || property.kind === 'ActionsProperty' || property.kind === 'EntriesProperty'
				? property.bodySpan
				: property.span;
		if (contains(body, offset)) {
			return property;
		}
	}
	return undefined;
}

function propertyName(property: ast.TableProperty): string | undefined {
	switch (property.kind) {
		case 'KeyProperty':
			return 'key';
		case 'ActionsProperty':
			return 'actions';
		case 'EntriesProperty':
			return 'entries';
		case 'GenericProperty':
			return property.name.text;
	}
}

function listedActions(table: ast.TableDecl): string[] {
	for (const property of table.properties) {
		if (property.kind === 'ActionsProperty') {
			return property.actions.map((action) => action.name.text);
		}
	}
	return [];
}

/** Where the identifier being typed starts; the client filters on what is typed so far. */
function wordStart(text: string, offset: number): number {
	let start = offset;
	while (start > 0 && isIdentPart(text.charCodeAt(start - 1))) {
		start--;
	}
	return start;
}

/** Tokens before `offset`, nearest first, with the EOF token excluded. */
function significantTokensBefore(tokens: readonly Token[], offset: number): Token[] {
	const before: Token[] = [];
	for (const token of tokens) {
		if (token.span.end > offset) {
			break;
		}
		if (token.kind === T.EOF) {
			break;
		}
		before.push(token);
	}
	return before.reverse();
}

/**
 * True when the nearest structural separator before the cursor is a `:`.
 *
 * Distinguishes the two halves of `label: target` in a select arm and of
 * `expr: matchKind` in a key list, which is the whole difference between
 * offering values and offering state names.
 */
const STATEMENT_BOUNDARIES: ReadonlySet<T> = new Set([T.Semicolon, T.LBrace, T.RBrace]);
const LIST_SEPARATORS: ReadonlySet<T> = new Set([...STATEMENT_BOUNDARIES, T.Comma]);

function lastSeparatorIsColon(before: readonly Token[]): boolean {
	for (const token of before) {
		if (token.kind === T.Colon) {
			return true;
		}
		if (LIST_SEPARATORS.has(token.kind)) {
			return false;
		}
	}
	return false;
}

/** True when the cursor is inside the argument list of a `...extract(` call. */
function insideExtractCall(tokens: readonly Token[], offset: number): boolean {
	let depth = 0;
	for (let i = tokens.length - 1; i >= 0; i--) {
		const token = tokens[i]!;
		if (token.span.start >= offset) {
			continue;
		}

		if (token.kind === T.RParen) {
			depth++;
		} else if (token.kind === T.LParen) {
			if (depth === 0) {
				const callee = tokens[i - 1];
				return callee?.text === 'extract' || callee?.text === 'emit';
			}
			depth--;
		} else if (STATEMENT_BOUNDARIES.has(token.kind)) {
			return false;
		}
	}
	return false;
}

/** The expression node whose span ends exactly at `offset`, for `x.▸`. */
function expressionEndingAt(program: ast.Program, offset: number): ast.Expr | undefined {
	let best: ast.Expr | undefined;

	walk(program, (node) => {
		if (node.span.end !== offset || !isExpression(node)) {
			return;
		}
		// Of the expressions ending here, the innermost starts last: `x` rather than `a + x`.
		const isInnermostSoFar = !best || node.span.start >= best.span.start;
		if (isInnermostSoFar) {
			best = node;
		}
	});
	return best;
}

const EXPRESSION_KINDS: ReadonlySet<string> = new Set([
	'NameExpr',
	'MemberExpr',
	'IndexExpr',
	'SliceExpr',
	'CallExpr',
	'ParenExpr',
	'ThisExpr'
]);

function isExpression(node: ast.AnyNode): node is ast.Expr {
	return EXPRESSION_KINDS.has(node.kind);
}

function isTypePosition(before: readonly Token[], path: readonly ast.AnyNode[]): boolean {
	const previous = before[0];
	if (!previous) {
		return false;
	}

	// After a direction keyword: the parameter's type comes next.
	if (previous.kind === T.In || previous.kind === T.Out || previous.kind === T.Inout) {
		return true;
	}
	if (previous.kind === T.Const) {
		return true;
	}
	if (previous.kind === T.Typedef || previous.kind === T.Type) {
		return true;
	}

	// Inside a struct or header body, every element starts with a type.
	const struct = findAncestor<ast.StructLikeDecl>(path, 'StructLikeDecl');
	if (struct && (previous.kind === T.LBrace || previous.kind === T.Semicolon)) {
		return true;
	}

	return false;
}

function includePathContext(text: string, offset: number): CompletionContext | undefined {
	const lineStart = text.lastIndexOf('\n', offset - 1) + 1;
	const line = text.slice(lineStart, offset);
	const match = /^\s*#\s*include\s*([<"])([^>"]*)$/.exec(line);
	if (!match) {
		return undefined;
	}
	return { kind: 'includePath', system: match[1] === '<', prefix: match[2]! };
}
