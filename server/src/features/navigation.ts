import {
	DocumentHighlightKind,
	SymbolKind,
	type DocumentHighlight,
	type DocumentSymbol,
	type FoldingRange,
	type Location,
	type Range,
	type SymbolInformation,
	type TextEdit,
	type WorkspaceEdit
} from 'vscode-languageserver';
import type { Span, Token } from '../lexer/token.js';
import type * as ast from '../parser/ast.js';
import type { Analysis, Analyzer } from '../analysis/analyzer.js';
import { computeLineStarts, offsetToPosition } from '../analysis/analyzer.js';
import { includeAt, referenceAt } from '../analysis/locate.js';
import { scopeAt, visibleSymbols, type Sym } from '../analysis/model.js';
import { IncludeGraph } from '../preproc/includeGraph.js';

export interface NavigationDeps {
	readonly analyzer: Analyzer;
	readonly includes: IncludeGraph;
}

function rangeOf(lineStarts: readonly number[], span: Span): Range {
	return {
		start: offsetToPosition(lineStarts, span.start),
		end: offsetToPosition(lineStarts, span.end)
	};
}

/**
 * Line starts for a file that may not be the one being edited.
 *
 * Go-to-definition regularly lands in `core.p4` or `v1model.p4`, which the
 * editor has never opened, so their offsets have to be converted here.
 */
function lineStartsFor(deps: NavigationDeps, uri: string, analysis: Analysis): readonly number[] {
	if (uri === analysis.uri) return analysis.lineStarts;
	const cached = deps.analyzer.getCached(uri);
	if (cached) return cached.lineStarts;
	const text = deps.includes.getText(uri);
	return text === undefined ? [0] : computeLineStarts(text);
}

function locationOf(deps: NavigationDeps, analysis: Analysis, uri: string, span: Span): Location {
	return { uri, range: rangeOf(lineStartsFor(deps, uri, analysis), span) };
}

// --------------------------------------------------------------- definition

export function computeDefinition(
	deps: NavigationDeps,
	analysis: Analysis,
	offset: number,
	tokens: readonly Token[]
): Location[] {
	// `#include <core.p4>` jumps to the file itself.
	const include = includeAt(analysis, offset);
	if (include?.uri) {
		return [{ uri: include.uri, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } } }];
	}

	const reference = referenceAt(analysis, offset);
	if (reference?.symbol) {
		return [locationOf(deps, analysis, reference.symbol.uri, reference.symbol.nameSpan)];
	}

	// A macro use jumps to its `#define`.
	const token = tokens.find((t) => offset >= t.span.start && offset <= t.span.end);
	if (token?.expandedFrom) {
		return [locationOf(deps, analysis, analysis.uri, token.expandedFrom.definedAt)];
	}

	return [];
}

// --------------------------------------------------------------- references

export function computeReferences(
	deps: NavigationDeps,
	analysis: Analysis,
	offset: number,
	includeDeclaration: boolean
): Location[] {
	const target = referenceAt(analysis, offset)?.symbol;
	if (!target) return [];

	return analysis.bound.references
		.filter((reference) => reference.symbol === target)
		.filter((reference) => includeDeclaration || reference.role !== 'declaration')
		.map((reference) => locationOf(deps, analysis, analysis.uri, reference.span));
}

export function computeDocumentHighlights(
	analysis: Analysis,
	offset: number
): DocumentHighlight[] {
	const target = referenceAt(analysis, offset)?.symbol;
	if (!target) return [];

	return analysis.bound.references
		.filter((reference) => reference.symbol === target)
		.map((reference) => ({
			range: rangeOf(analysis.lineStarts, reference.span),
			kind:
				reference.role === 'declaration'
					? DocumentHighlightKind.Write
					: reference.role === 'write'
						? DocumentHighlightKind.Write
						: DocumentHighlightKind.Read
		}));
}

// ------------------------------------------------------------------- rename

export interface RenameRefusal {
	readonly reason: string;
}

export function prepareRename(
	analysis: Analysis,
	offset: number
): { range: Range; placeholder: string } | RenameRefusal | undefined {
	const reference = referenceAt(analysis, offset);
	const symbol = reference?.symbol;
	if (!reference || !symbol) return undefined;

	if (symbol.isStdlib) {
		return {
			reason:
				`\`${symbol.name}\` is declared in the bundled standard library and cannot be renamed.`
		};
	}
	if (symbol.uri !== analysis.uri) {
		return { reason: `\`${symbol.name}\` is declared in another file, which this rename cannot edit.` };
	}

	return { range: rangeOf(analysis.lineStarts, reference.span), placeholder: symbol.name };
}

export function computeRename(
	analysis: Analysis,
	offset: number,
	newName: string
): WorkspaceEdit | RenameRefusal | undefined {
	const prepared = prepareRename(analysis, offset);
	if (!prepared) return undefined;
	if ('reason' in prepared) return prepared;

	if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(newName)) {
		return { reason: `\`${newName}\` is not a valid P4 identifier.` };
	}

	const symbol = referenceAt(analysis, offset)!.symbol!;

	// Renaming into a name that already exists in the same scope would silently
	// merge two declarations, so refuse rather than produce broken code.
	const conflict = findConflict(analysis, symbol, newName);
	if (conflict) {
		return {
			reason:
				`\`${newName}\` is already declared in this scope` +
				(conflict.kind ? ` as a ${conflict.kind}` : '') + '.'
		};
	}

	const edits: TextEdit[] = analysis.bound.references
		.filter((reference) => reference.symbol === symbol)
		.map((reference) => ({
			range: rangeOf(analysis.lineStarts, reference.span),
			newText: newName
		}));

	return { changes: { [analysis.uri]: edits } };
}

function findConflict(analysis: Analysis, symbol: Sym, newName: string): Sym | undefined {
	// Look in the scope the declaration lives in, approximated by the scope
	// containing its name.
	const declarationOffset = symbol.nameSpan.start;
	const scope = scopeAt(analysis.bound.fileScope, declarationOffset);
	const visible = visibleSymbols(scope);
	const existing = visible.get(newName);
	return existing && existing !== symbol ? existing : undefined;
}

// ---------------------------------------------------------- document symbols

/**
 * The outline: parsers with their states, controls with their actions and
 * tables, headers and structs with their fields.
 */
export function computeDocumentSymbols(analysis: Analysis): DocumentSymbol[] {
	const symbols: DocumentSymbol[] = [];

	for (const decl of analysis.program.declarations) {
		const symbol = declarationSymbol(analysis, decl);
		if (symbol) symbols.push(symbol);
	}

	return symbols;
}

/**
 * A nested outline entry, or nothing when the name has not been typed yet.
 *
 * Where a name is missing the parser synthesizes a zero-width one, and VS Code
 * rejects the entire response if any symbol carries an empty name -- so a
 * half-written field or state is left out rather than taking the whole outline
 * down with it.
 */
function childSymbol(
	analysis: Analysis,
	name: ast.Name,
	kind: SymbolKind,
	span: Span,
	detail = ''
): DocumentSymbol | undefined {
	if (name.missing || name.text === '') return undefined;
	return {
		name: name.text,
		kind,
		detail,
		range: rangeOf(analysis.lineStarts, span),
		selectionRange: rangeOf(analysis.lineStarts, name.span)
	};
}

function isSymbol(symbol: DocumentSymbol | undefined): symbol is DocumentSymbol {
	return symbol !== undefined;
}

function declarationSymbol(analysis: Analysis, decl: ast.Decl): DocumentSymbol | undefined {
	const make = (
		name: string,
		kind: SymbolKind,
		nameSpan: Span,
		detail?: string,
		children?: DocumentSymbol[]
	): DocumentSymbol => ({
		name: name || '<anonymous>',
		kind,
		detail: detail ?? '',
		range: rangeOf(analysis.lineStarts, decl.span),
		selectionRange: rangeOf(analysis.lineStarts, nameSpan.end > nameSpan.start ? nameSpan : decl.span),
		...(children && children.length > 0 ? { children } : {})
	});

	switch (decl.kind) {
		case 'StructLikeDecl': {
			const children = decl.fields
				.map((field) =>
					childSymbol(analysis, field.name, SymbolKind.Field, field.span, typeNodeLabel(field.type)))
				.filter(isSymbol);
			const kind =
				decl.keyword === 'header' ? SymbolKind.Struct
					: decl.keyword === 'header_union' ? SymbolKind.Interface
						: SymbolKind.Struct;
			return make(decl.name.text, kind, decl.name.span, decl.keyword, children);
		}

		case 'EnumDecl': {
			const children = decl.members
				.map((member) => childSymbol(analysis, member.name, SymbolKind.EnumMember, member.span))
				.filter(isSymbol);
			return make(decl.name.text, SymbolKind.Enum, decl.name.span, 'enum', children);
		}

		case 'ParserDecl': {
			const children = decl.states
				.map((state) =>
					childSymbol(analysis, state.name, SymbolKind.Event, state.span, transitionLabel(state)))
				.filter(isSymbol);
			const locals = decl.locals
				.map((local) => declarationSymbol(analysis, local))
				.filter(isSymbol);
			return make(decl.name.text, SymbolKind.Class, decl.name.span, 'parser', [...locals, ...children]);
		}

		case 'ControlDecl': {
			const children = decl.locals
				.map((local) => declarationSymbol(analysis, local))
				.filter(isSymbol);
			return make(decl.name.text, SymbolKind.Class, decl.name.span, 'control', children);
		}

		case 'ExternObjectDecl': {
			const children = decl.methods
				.map((method) => childSymbol(analysis, method.name, SymbolKind.Method, method.span))
				.filter(isSymbol);
			return make(decl.name.text, SymbolKind.Interface, decl.name.span, 'extern', children);
		}

		case 'TableDecl':
			return make(decl.name.text, SymbolKind.Struct, decl.name.span, 'table');

		case 'ActionDecl':
			return make(decl.name.text, SymbolKind.Function, decl.name.span, 'action');

		case 'ConstDecl':
			return make(decl.name.text, SymbolKind.Constant, decl.name.span, typeNodeLabel(decl.type));

		case 'VarDecl':
			return make(decl.name.text, SymbolKind.Variable, decl.name.span, typeNodeLabel(decl.type));

		case 'TypedefDecl':
			return make(decl.name.text, SymbolKind.TypeParameter, decl.name.span, decl.keyword);

		case 'InstantiationDecl':
			return make(decl.name.text, SymbolKind.Object, decl.name.span, typeNodeLabel(decl.type));

		case 'PackageDecl':
			return make(decl.name.text, SymbolKind.Package, decl.name.span, 'package');

		case 'FunctionDecl':
			return make(decl.name.text, SymbolKind.Function, decl.name.span, decl.isExtern ? 'extern' : '');

		case 'ValueSetDecl':
			return make(decl.name.text, SymbolKind.Object, decl.name.span, 'value_set');

		case 'ParserTypeDecl':
			return make(decl.name.text, SymbolKind.Interface, decl.name.span, 'parser type');

		case 'ControlTypeDecl':
			return make(decl.name.text, SymbolKind.Interface, decl.name.span, 'control type');

		case 'ErrorDecl':
		case 'MatchKindDecl':
		case 'EmptyStmt':
		case 'ErrorNode':
			return undefined;

		default:
			return undefined;
	}
}

function transitionLabel(state: ast.ParserState): string {
	const transition = state.transition;
	if (!transition) return 'no transition';
	if (transition.target) return `→ ${transition.target.text}`;
	const targets = (transition.select?.cases ?? []).map((c) => c.target.text).filter(Boolean);
	return targets.length > 0 ? `→ ${[...new Set(targets)].join(', ')}` : 'select';
}

function typeNodeLabel(node: ast.TypeNode): string {
	switch (node.kind) {
		case 'BaseType': return node.size ? `${node.name}<…>` : node.name;
		case 'TypeName': return node.name.text;
		case 'SpecializedType': return `${typeNodeLabel(node.base)}<…>`;
		case 'HeaderStackType': return `${typeNodeLabel(node.element)}[…]`;
		case 'TupleType': return 'tuple';
		case 'ListType': return 'list';
		default: return '';
	}
}

// --------------------------------------------------------- workspace symbols

export function computeWorkspaceSymbols(
	analyses: readonly Analysis[],
	query: string
): SymbolInformation[] {
	const needle = query.toLowerCase();
	const results: SymbolInformation[] = [];

	for (const analysis of analyses) {
		for (const symbol of analysis.bound.allSymbols) {
			if (symbol.isStdlib) continue;
			if (!WORKSPACE_SYMBOL_KINDS.has(symbol.kind)) continue;
			if (needle && !symbol.name.toLowerCase().includes(needle)) continue;

			results.push({
				name: symbol.name,
				kind: workspaceSymbolKind(symbol),
				containerName: symbol.owner?.name ?? '',
				location: {
					uri: symbol.uri,
					range: rangeOf(analysis.lineStarts, symbol.nameSpan)
				}
			});
		}
	}

	return results.slice(0, 512);
}

const WORKSPACE_SYMBOL_KINDS: ReadonlySet<Sym['kind']> = new Set<Sym['kind']>([
	'header', 'headerUnion', 'struct', 'enum', 'typedef', 'newtype', 'extern',
	'parser', 'control', 'package', 'action', 'table', 'state', 'constant', 'instance'
]);

function workspaceSymbolKind(symbol: Sym): SymbolKind {
	switch (symbol.kind) {
		case 'header':
		case 'headerUnion':
		case 'struct':
		case 'table': return SymbolKind.Struct;
		case 'enum': return SymbolKind.Enum;
		case 'typedef':
		case 'newtype': return SymbolKind.TypeParameter;
		case 'extern': return SymbolKind.Interface;
		case 'parser':
		case 'control': return SymbolKind.Class;
		case 'package': return SymbolKind.Package;
		case 'action': return SymbolKind.Function;
		case 'state': return SymbolKind.Event;
		case 'constant': return SymbolKind.Constant;
		default: return SymbolKind.Variable;
	}
}

// ------------------------------------------------------------ folding ranges

export function computeFoldingRanges(analysis: Analysis, tokens: readonly Token[]): FoldingRange[] {
	const ranges: FoldingRange[] = [];
	const add = (span: Span, kind?: 'comment' | 'region'): void => {
		const start = offsetToPosition(analysis.lineStarts, span.start);
		const end = offsetToPosition(analysis.lineStarts, span.end);
		if (end.line <= start.line) return;
		ranges.push({
			startLine: start.line,
			endLine: end.line,
			...(kind ? { kind } : {})
		});
	};

	// Declaration bodies, from the tree.
	const visit = (node: ast.AnyNode): void => {
		switch (node.kind) {
			case 'StructLikeDecl':
			case 'EnumDecl':
			case 'ExternObjectDecl':
			case 'ActionDecl':
			case 'ParserDecl':
			case 'ControlDecl':
			case 'ParserState':
			case 'TableDecl':
			case 'BlockStmt':
			case 'SelectExpr':
			case 'KeyProperty':
			case 'ActionsProperty':
			case 'EntriesProperty':
				add(node.span);
				break;
			default:
				break;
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
	visit(analysis.program);

	// Block comments and runs of line comments, from the trivia.
	let run: { start: number; end: number } | undefined;
	for (const token of tokens) {
		for (const trivia of token.leading) {
			if (trivia.kind === 'block-comment' || trivia.kind === 'doc-comment') {
				if (trivia.text.includes('\n')) add(trivia.span, 'comment');
				continue;
			}
			if (trivia.kind === 'line-comment') {
				if (run && isNextLine(analysis.lineStarts, run.end, trivia.span.start)) {
					run.end = trivia.span.end;
				} else {
					if (run) add(run, 'comment');
					run = { start: trivia.span.start, end: trivia.span.end };
				}
			}
		}
	}
	if (run) add(run, 'comment');

	// `#if` blocks.
	for (const span of analysis.inactiveRanges) add(span, 'region');

	return ranges;
}

function isNextLine(lineStarts: readonly number[], previousEnd: number, nextStart: number): boolean {
	const previousLine = offsetToPosition(lineStarts, previousEnd).line;
	const nextLine = offsetToPosition(lineStarts, nextStart).line;
	return nextLine === previousLine + 1;
}

function isNode(value: unknown): value is ast.AnyNode {
	return (
		typeof value === 'object' &&
		value !== null &&
		typeof (value as { kind?: unknown }).kind === 'string' &&
		typeof (value as { span?: unknown }).span === 'object'
	);
}
