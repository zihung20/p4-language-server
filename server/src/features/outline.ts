import { SymbolKind, type DocumentSymbol, type SymbolInformation } from 'vscode-languageserver';
import type { Span } from '../lexer/token.js';
import type * as ast from '../parser/ast/index.js';
import type { Analysis } from '../analysis/analyzer.js';
import type { Sym } from '../analysis/model.js';
import { typeLabel } from '../analysis/render.js';
import { inFile, isDefined, rangeOf } from './locations.js';

/**
 * The outline: parsers with their states, controls with their actions and
 * tables, headers and structs with their fields.
 */
export function computeDocumentSymbols(analysis: Analysis, uri: string): DocumentSymbol[] {
	const symbols: DocumentSymbol[] = [];

	for (const decl of analysis.program.declarations) {
		if (!inFile(analysis, uri, decl.span)) {
			continue;
		}
		const symbol = declarationSymbol(analysis, decl);
		if (symbol) {
			symbols.push(symbol);
		}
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
function childSymbol(analysis: Analysis, name: ast.Name, kind: SymbolKind, span: Span, detail = ''): DocumentSymbol | undefined {
	if (name.missing || name.text === '') {
		return undefined;
	}
	return {
		name: name.text,
		kind,
		detail,
		range: rangeOf(analysis, span),
		selectionRange: rangeOf(analysis, name.span)
	};
}

function declarationSymbol(analysis: Analysis, decl: ast.Decl): DocumentSymbol | undefined {
	const entry = entryKind(decl);
	if (!entry || !('name' in decl)) {
		return undefined;
	}
	const [kind, detail] = entry;
	const children = childrenOf(analysis, decl);
	const nameSpan = decl.name.span;
	return {
		name: decl.name.text || '<anonymous>',
		kind,
		detail,
		range: rangeOf(analysis, decl.span),
		selectionRange: rangeOf(analysis, nameSpan.end > nameSpan.start ? nameSpan : decl.span),
		...(children.length > 0 ? { children } : {})
	};
}

/** How a declaration shows in the outline, or nothing for those it leaves out. */
function entryKind(decl: ast.Decl): [SymbolKind, string] | undefined {
	switch (decl.kind) {
		case 'StructLikeDecl':
			return [decl.keyword === 'header_union' ? SymbolKind.Interface : SymbolKind.Struct, decl.keyword];
		case 'EnumDecl':
			return [SymbolKind.Enum, 'enum'];
		case 'ParserDecl':
			return [SymbolKind.Class, 'parser'];
		case 'ControlDecl':
			return [SymbolKind.Class, 'control'];
		case 'ExternObjectDecl':
			return [SymbolKind.Interface, 'extern'];
		case 'TableDecl':
			return [SymbolKind.Struct, 'table'];
		case 'ActionDecl':
			return [SymbolKind.Function, 'action'];
		case 'ConstDecl':
			return [SymbolKind.Constant, typeLabel(decl.type)];
		case 'VarDecl':
			return [SymbolKind.Variable, typeLabel(decl.type)];
		case 'InstantiationDecl':
			return [SymbolKind.Object, typeLabel(decl.type)];
		case 'TypedefDecl':
			return [SymbolKind.TypeParameter, decl.keyword];
		case 'PackageDecl':
			return [SymbolKind.Package, 'package'];
		case 'FunctionDecl':
			return [SymbolKind.Function, decl.isExtern ? 'extern' : ''];
		case 'ValueSetDecl':
			return [SymbolKind.Object, 'value_set'];
		case 'ParserTypeDecl':
			return [SymbolKind.Interface, 'parser type'];
		case 'ControlTypeDecl':
			return [SymbolKind.Interface, 'control type'];
		default:
			return undefined;
	}
}

function childrenOf(analysis: Analysis, decl: ast.Decl): DocumentSymbol[] {
	const locals = (list: readonly ast.Decl[]): DocumentSymbol[] => list.map((local) => declarationSymbol(analysis, local)).filter(isDefined);
	const child = (name: ast.Name, kind: SymbolKind, span: Span, detail?: string): DocumentSymbol | undefined =>
		childSymbol(analysis, name, kind, span, detail);
	switch (decl.kind) {
		case 'StructLikeDecl':
			return decl.fields.map((f) => child(f.name, SymbolKind.Field, f.span, typeLabel(f.type))).filter(isDefined);
		case 'EnumDecl':
			return decl.members.map((m) => child(m.name, SymbolKind.EnumMember, m.span)).filter(isDefined);
		case 'ParserDecl':
			return [
				...locals(decl.locals),
				...decl.states.map((s) => child(s.name, SymbolKind.Event, s.span, transitionLabel(s))).filter(isDefined)
			];
		case 'ControlDecl':
			return locals(decl.locals);
		case 'ExternObjectDecl':
			return decl.methods.map((m) => child(m.name, SymbolKind.Method, m.span)).filter(isDefined);
		default:
			return [];
	}
}

function transitionLabel(state: ast.ParserState): string {
	const transition = state.transition;
	if (!transition) {
		return 'no transition';
	}
	if (transition.target) {
		return `→ ${transition.target.text}`;
	}
	const targets = (transition.select?.cases ?? []).map((c) => c.target.text).filter(Boolean);
	return targets.length > 0 ? `→ ${[...new Set(targets)].join(', ')}` : 'select';
}

export function computeWorkspaceSymbols(analyses: readonly Analysis[], query: string): SymbolInformation[] {
	const needle = query.toLowerCase();
	const results: SymbolInformation[] = [];

	const seen = new Set<string>();
	for (const analysis of analyses) {
		for (const symbol of analysis.bound.allSymbols) {
			const key = `${symbol.uri}#${symbol.name}#${rangeOf(analysis, symbol.nameSpan).start.line}`;
			if (seen.has(key)) {
				continue;
			}
			seen.add(key);
			if (symbol.isLibrary) {
				continue;
			}
			if (!WORKSPACE_SYMBOL_KINDS.has(symbol.kind)) {
				continue;
			}
			if (needle && !symbol.name.toLowerCase().includes(needle)) {
				continue;
			}

			results.push({
				name: symbol.name,
				kind: workspaceSymbolKind(symbol),
				containerName: symbol.owner?.name ?? '',
				location: {
					uri: symbol.uri,
					range: rangeOf(analysis, symbol.nameSpan)
				}
			});
		}
	}

	return results.slice(0, 512);
}

const WORKSPACE_SYMBOL_KINDS: ReadonlySet<Sym['kind']> = new Set<Sym['kind']>([
	'header',
	'headerUnion',
	'struct',
	'enum',
	'typedef',
	'newtype',
	'extern',
	'parser',
	'control',
	'package',
	'action',
	'table',
	'state',
	'constant',
	'instance'
]);

function workspaceSymbolKind(symbol: Sym): SymbolKind {
	switch (symbol.kind) {
		case 'header':
		case 'headerUnion':
		case 'struct':
		case 'table':
			return SymbolKind.Struct;
		case 'enum':
			return SymbolKind.Enum;
		case 'typedef':
		case 'newtype':
			return SymbolKind.TypeParameter;
		case 'extern':
			return SymbolKind.Interface;
		case 'parser':
		case 'control':
			return SymbolKind.Class;
		case 'package':
			return SymbolKind.Package;
		case 'action':
			return SymbolKind.Function;
		case 'state':
			return SymbolKind.Event;
		case 'constant':
			return SymbolKind.Constant;
		default:
			return SymbolKind.Variable;
	}
}
