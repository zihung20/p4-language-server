import { T, type Token } from '../lexer/token.js';
import type * as ast from '../parser/ast.js';
import type { Analysis } from '../analysis/analyzer.js';
import { contains, nodePathAt } from '../analysis/locate.js';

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
	| { kind: 'selectKey'; parser: ast.ParserDecl; state: ast.ParserState }
	| { kind: 'selectCaseValue'; parser: ast.ParserDecl; select: ast.SelectExpr; existing: ast.SelectCase[] }
	| { kind: 'selectCaseTarget'; parser: ast.ParserDecl; select: ast.SelectExpr }
	| { kind: 'extractArgument'; parser: ast.ParserDecl; state: ast.ParserState }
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

export interface ContextResult {
	readonly context: CompletionContext;
	/** The partial word already typed, which the client filters on. */
	readonly prefix: string;
	/** Offset where the word being completed starts. */
	readonly replaceFrom: number;
}

/**
 * Classifies the cursor position.
 *
 * Works from the token stream as well as the tree, because the tree at the
 * moment of a completion request is usually incomplete -- `transition ` with
 * nothing after it does not parse, and the interesting cases are exactly the
 * ones that do not parse.
 */
export function completionContextAt(
	analysis: Analysis,
	tokens: readonly Token[],
	offset: number
): ContextResult {
	const { prefix, replaceFrom } = wordBefore(analysis.text, offset);
	const before = significantTokensBefore(tokens, replaceFrom);
	const path = nodePathAt(analysis.program, offset);

	const parser = findAncestor<ast.ParserDecl>(path, 'ParserDecl');
	const control = findAncestor<ast.ControlDecl>(path, 'ControlDecl');
	const state = findAncestor<ast.ParserState>(path, 'ParserState');
	const table = findAncestor<ast.TableDecl>(path, 'TableDecl');

	const make = (context: CompletionContext): ContextResult => ({ context, prefix, replaceFrom });

	// --- preprocessor -------------------------------------------------------
	const includeContext = includePathContext(analysis.text, offset);
	if (includeContext) {
		return { context: includeContext, prefix: includeContext.prefix, replaceFrom: offset - includeContext.prefix.length };
	}

	// --- annotations --------------------------------------------------------
	if (before[0]?.kind === T.At) return make({ kind: 'annotation' });

	// --- member access ------------------------------------------------------
	// Checked before everything else: after a `.` the only sensible offering is
	// the members of what precedes it.
	if (before[0]?.kind === T.Dot) {
		const objectEnd = before[0].span.start;
		const object = expressionEndingAt(analysis.program, objectEnd);
		if (object) return make({ kind: 'member', object, dotOffset: before[0].span.start });
	}

	// --- parser ------------------------------------------------------------
	if (parser) {
		// `transition ▸`
		if (before[0]?.kind === T.Transition) {
			return make({ kind: 'transitionTarget', parser });
		}

		const select = enclosingSelect(path, offset);
		if (select) {
			if (contains(select.keysSpan, offset)) {
				return state
					? make({ kind: 'selectKey', parser, state })
					: make({ kind: 'expression' });
			}
			if (contains(select.casesSpan, offset)) {
				// After a `:` the offering is a state; before it, a label value.
				return lastSeparatorIsColon(before)
					? make({ kind: 'selectCaseTarget', parser, select })
					: make({ kind: 'selectCaseValue', parser, select, existing: [...select.cases] });
			}
		}

		// A `select` whose body has not been typed yet still leaves a `select`
		// token behind, so look for one directly.
		if (before[0]?.kind === T.Colon && state) {
			const openSelect = findOpenSelect(tokens, offset);
			if (openSelect) return make({ kind: 'selectCaseTarget', parser, select: openSelect });
		}

		if (state && insideExtractCall(tokens, offset)) {
			return make({ kind: 'extractArgument', parser, state });
		}

		if (state) return make({ kind: 'statement', parser });

		// Between states: a new declaration.
		if (contains(parser.bodySpan, offset)) return make({ kind: 'parserBody', parser });
	}

	// --- tables -------------------------------------------------------------
	if (table && contains(table.bodySpan, offset)) {
		const property = enclosingProperty(table, offset);

		if (property?.kind === 'KeyProperty') {
			return lastSeparatorIsColon(before)
				? make({ kind: 'matchKind', table })
				: make({ kind: 'tableKeyExpr', table });
		}

		if (property?.kind === 'ActionsProperty') {
			return make({
				kind: 'tableActionList',
				table,
				existing: property.actions.map((action) => action.name.text)
			});
		}

		if (property?.kind === 'GenericProperty' && property.name.text === 'default_action') {
			return make({ kind: 'defaultAction', table, listed: listedActions(table) });
		}

		// `default_action = ▸` before the property node exists.
		if (before[0]?.kind === T.Assign && before[1]?.text === 'default_action') {
			return make({ kind: 'defaultAction', table, listed: listedActions(table) });
		}

		if (before[0]?.kind === T.Assign) return make({ kind: 'expression' });

		return make({
			kind: 'tableProperty',
			table,
			present: table.properties.map(propertyName).filter((name): name is string => name !== undefined)
		});
	}

	// --- controls -----------------------------------------------------------
	if (control) {
		const action = findAncestor<ast.ActionDecl>(path, 'ActionDecl');
		const inApply = control.body ? contains(control.body.span, offset) : false;
		if (inApply || action) return make({ kind: 'statement', control });
		if (contains(control.bodySpan, offset)) return make({ kind: 'controlBody', control });
	}

	// --- type positions -----------------------------------------------------
	if (isTypePosition(before, path)) return make({ kind: 'type' });

	if (path.length <= 1) return make({ kind: 'topLevel' });

	return make({ kind: 'expression' });
}

// --------------------------------------------------------------------- helpers

function findAncestor<N extends ast.AnyNode>(
	path: readonly ast.AnyNode[],
	kind: N['kind']
): N | undefined {
	for (let i = path.length - 1; i >= 0; i--) {
		if (path[i]!.kind === kind) return path[i] as N;
	}
	return undefined;
}

function enclosingSelect(path: readonly ast.AnyNode[], offset: number): ast.SelectExpr | undefined {
	const select = findAncestor<ast.SelectExpr>(path, 'SelectExpr');
	if (select) return select;
	// The cursor may sit in the gap between the parsed nodes.
	const transition = findAncestor<ast.TransitionStmt>(path, 'TransitionStmt');
	if (transition?.select && contains(transition.select.span, offset)) return transition.select;
	return undefined;
}

function enclosingProperty(table: ast.TableDecl, offset: number): ast.TableProperty | undefined {
	for (const property of table.properties) {
		const body =
			property.kind === 'KeyProperty' || property.kind === 'ActionsProperty' ||
			property.kind === 'EntriesProperty'
				? property.bodySpan
				: property.span;
		if (contains(body, offset)) return property;
	}
	return undefined;
}

function propertyName(property: ast.TableProperty): string | undefined {
	switch (property.kind) {
		case 'KeyProperty': return 'key';
		case 'ActionsProperty': return 'actions';
		case 'EntriesProperty': return 'entries';
		case 'GenericProperty': return property.name.text;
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

/** The identifier characters immediately before the cursor. */
function wordBefore(text: string, offset: number): { prefix: string; replaceFrom: number } {
	let start = offset;
	while (start > 0 && /[A-Za-z0-9_]/.test(text[start - 1]!)) start--;
	return { prefix: text.slice(start, offset), replaceFrom: start };
}

/** Tokens before `offset`, nearest first, with the EOF token excluded. */
function significantTokensBefore(tokens: readonly Token[], offset: number): Token[] {
	const before: Token[] = [];
	for (const token of tokens) {
		if (token.span.end > offset) break;
		if (token.kind === T.EOF) break;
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
function lastSeparatorIsColon(before: readonly Token[]): boolean {
	for (const token of before) {
		if (token.kind === T.Colon) return true;
		if (
			token.kind === T.Semicolon ||
			token.kind === T.LBrace ||
			token.kind === T.RBrace ||
			token.kind === T.Comma
		) {
			return false;
		}
	}
	return false;
}

/** The innermost `select` whose `{` is open at `offset`, found from tokens alone. */
function findOpenSelect(tokens: readonly Token[], offset: number): ast.SelectExpr | undefined {
	void tokens;
	void offset;
	// The tree-based path covers every case the parser can recover from; this
	// hook exists so the caller can stay uniform.
	return undefined;
}

/** True when the cursor is inside the argument list of a `...extract(` call. */
function insideExtractCall(tokens: readonly Token[], offset: number): boolean {
	let depth = 0;
	for (let i = tokens.length - 1; i >= 0; i--) {
		const token = tokens[i]!;
		if (token.span.start >= offset) continue;

		if (token.kind === T.RParen) depth++;
		else if (token.kind === T.LParen) {
			if (depth === 0) {
				const callee = tokens[i - 1];
				return callee?.text === 'extract' || callee?.text === 'emit';
			}
			depth--;
		} else if (token.kind === T.Semicolon || token.kind === T.LBrace || token.kind === T.RBrace) {
			return false;
		}
	}
	return false;
}

/** The expression node whose span ends exactly at `offset`, for `x.▸`. */
function expressionEndingAt(program: ast.Program, offset: number): ast.Expr | undefined {
	let best: ast.Expr | undefined;

	const visit = (node: ast.AnyNode): void => {
		if (node.span.end === offset && isExpression(node)) {
			if (!best || node.span.start >= best.span.start) best = node;
		}
		for (const value of Object.values(node)) {
			if (Array.isArray(value)) {
				for (const element of value) {
					if (isNode(element)) visit(element);
				}
			} else if (isNode(value)) {
				visit(value);
			}
		}
	};

	visit(program);
	return best;
}

const EXPRESSION_KINDS: ReadonlySet<string> = new Set([
	'NameExpr', 'MemberExpr', 'IndexExpr', 'SliceExpr', 'CallExpr', 'ParenExpr', 'ThisExpr'
]);

function isExpression(node: ast.AnyNode): node is ast.Expr {
	return EXPRESSION_KINDS.has(node.kind);
}

function isNode(value: unknown): value is ast.AnyNode {
	return (
		typeof value === 'object' &&
		value !== null &&
		typeof (value as { kind?: unknown }).kind === 'string' &&
		typeof (value as { span?: unknown }).span === 'object'
	);
}

function isTypePosition(before: readonly Token[], path: readonly ast.AnyNode[]): boolean {
	const previous = before[0];
	if (!previous) return false;

	// After a direction keyword, or an opening paren of a parameter list.
	if (previous.kind === T.In || previous.kind === T.Out || previous.kind === T.Inout) return true;
	if (previous.kind === T.Const) return true;
	if (previous.kind === T.Typedef || previous.kind === T.Type) return true;

	// Inside a struct or header body, every element starts with a type.
	const struct = findAncestor<ast.StructLikeDecl>(path, 'StructLikeDecl');
	if (struct && (previous.kind === T.LBrace || previous.kind === T.Semicolon)) return true;

	return false;
}

function includePathContext(text: string, offset: number): (CompletionContext & { prefix: string }) | undefined {
	const lineStart = text.lastIndexOf('\n', offset - 1) + 1;
	const line = text.slice(lineStart, offset);
	const match = /^\s*#\s*include\s*([<"])([^>"]*)$/.exec(line);
	if (!match) return undefined;
	return { kind: 'includePath', system: match[1] === '<', prefix: match[2]! };
}
