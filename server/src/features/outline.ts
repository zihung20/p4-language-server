import { SymbolKind, type DocumentSymbol, type SymbolInformation } from 'vscode-languageserver';
import {
	type Analysis,
	type ast,
	buildParserGraph,
	type ParserGraph,
	type Span,
	type Sym,
	typeLabel
} from '../frontend/index.js';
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

/** A nested outline entry, or none for a name not typed yet: VS Code rejects the whole outline on an empty name. */
function childSymbol(
	analysis: Analysis,
	name: ast.Name,
	kind: Sym['kind'],
	span: Span,
	detail = ''
): DocumentSymbol | undefined {
	if (name.missing) {
		return undefined;
	}
	return {
		name: name.text,
		kind: SYMBOL_KIND[kind],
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
	// A missing name is zero-width, which leaves nothing to select.
	const selectionSpan = nameSpan.end > nameSpan.start ? nameSpan : decl.span;
	return {
		name: decl.name.text || '<anonymous>',
		kind: SYMBOL_KIND[kind],
		detail,
		range: rangeOf(analysis, decl.span),
		selectionRange: rangeOf(analysis, selectionSpan),
		...(children.length > 0 ? { children } : {})
	};
}

/** How a declaration shows in the outline, or nothing for those it leaves out. */
function entryKind(decl: ast.Decl): [Sym['kind'], string] | undefined {
	switch (decl.kind) {
		case 'StructLikeDecl':
			return [STRUCT_LIKE_KIND[decl.keyword], decl.keyword];
		case 'EnumDecl':
			return ['enum', 'enum'];
		case 'ParserDecl':
			return ['parser', 'parser'];
		case 'ControlDecl':
			return ['control', 'control'];
		case 'ExternObjectDecl':
			return ['extern', 'extern'];
		case 'TableDecl':
			return ['table', 'table'];
		case 'ActionDecl':
			return ['action', 'action'];
		case 'ConstDecl':
			return ['constant', typeLabel(decl.type)];
		case 'VarDecl':
			return ['variable', typeLabel(decl.type)];
		case 'InstantiationDecl':
			return ['instance', typeLabel(decl.type)];
		case 'TypedefDecl':
			return [decl.keyword === 'type' ? 'newtype' : 'typedef', decl.keyword];
		case 'PackageDecl':
			return ['package', 'package'];
		case 'FunctionDecl':
			return ['function', decl.isExtern ? 'extern' : ''];
		case 'ValueSetDecl':
			return ['valueSet', 'value_set'];
		case 'ParserTypeDecl':
			return ['parserType', 'parser type'];
		case 'ControlTypeDecl':
			return ['controlType', 'control type'];
		default:
			return undefined;
	}
}

const STRUCT_LIKE_KIND: Readonly<Record<ast.StructLikeDecl['keyword'], Sym['kind']>> = {
	header: 'header',
	header_union: 'headerUnion',
	struct: 'struct'
};

function childrenOf(analysis: Analysis, decl: ast.Decl): DocumentSymbol[] {
	const locals = (declarations: readonly ast.Decl[]): DocumentSymbol[] =>
		declarations.map((local) => declarationSymbol(analysis, local)).filter(isDefined);
	const child = (name: ast.Name, kind: Sym['kind'], span: Span, detail?: string): DocumentSymbol | undefined =>
		childSymbol(analysis, name, kind, span, detail);
	switch (decl.kind) {
		case 'StructLikeDecl':
			return decl.fields.map((f) => child(f.name, 'field', f.span, typeLabel(f.type))).filter(isDefined);
		case 'EnumDecl':
			return decl.members.map((m) => child(m.name, 'enumMember', m.span)).filter(isDefined);
		case 'ParserDecl': {
			const graph = buildParserGraph(decl);
			return [
				...locals(decl.locals),
				...decl.states.map((s) => child(s.name, 'state', s.span, transitionLabel(s, graph))).filter(isDefined)
			];
		}
		case 'ControlDecl':
			return locals(decl.locals);
		case 'ExternObjectDecl':
			return decl.methods.map((m) => child(m.name, 'method', m.span)).filter(isDefined);
		default:
			return [];
	}
}

function transitionLabel(state: ast.ParserState, graph: ParserGraph): string {
	if (!state.transition) {
		return 'no transition';
	}
	const successors = [...(graph.states.get(state.name.text)?.successors ?? [])];
	return successors.length > 0 ? `→ ${successors.join(', ')}` : 'select';
}

/** Enough for any search; VS Code shows only the first few anyway. */
const MAX_WORKSPACE_SYMBOLS = 512;

export function computeWorkspaceSymbols(analyses: readonly Analysis[], query: string): SymbolInformation[] {
	const needle = query.toLowerCase();
	const results: SymbolInformation[] = [];

	const seen = new Set<string>();
	for (const analysis of analyses) {
		for (const symbol of analysis.names.allSymbols) {
			const range = rangeOf(analysis, symbol.nameSpan);
			const key = `${symbol.uri}#${symbol.name}#${range.start.line}`;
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
				kind: SYMBOL_KIND[symbol.kind],
				containerName: symbol.owner?.name ?? '',
				location: { uri: symbol.uri, range }
			});
		}
	}

	return results.slice(0, MAX_WORKSPACE_SYMBOLS);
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

/** The icon each kind of declaration gets in the outline and in workspace symbol search. */
const SYMBOL_KIND: Readonly<Record<Sym['kind'], SymbolKind>> = {
	header: SymbolKind.Struct,
	headerUnion: SymbolKind.Struct,
	struct: SymbolKind.Struct,
	enum: SymbolKind.Enum,
	enumMember: SymbolKind.EnumMember,
	error: SymbolKind.EnumMember,
	matchKind: SymbolKind.EnumMember,
	typedef: SymbolKind.TypeParameter,
	newtype: SymbolKind.TypeParameter,
	typeParam: SymbolKind.TypeParameter,
	extern: SymbolKind.Interface,
	parserType: SymbolKind.Interface,
	controlType: SymbolKind.Interface,
	parser: SymbolKind.Class,
	control: SymbolKind.Class,
	package: SymbolKind.Package,
	method: SymbolKind.Method,
	function: SymbolKind.Function,
	action: SymbolKind.Function,
	table: SymbolKind.Struct,
	state: SymbolKind.Event,
	field: SymbolKind.Field,
	parameter: SymbolKind.Variable,
	variable: SymbolKind.Variable,
	instance: SymbolKind.Object,
	constant: SymbolKind.Constant,
	valueSet: SymbolKind.Object
};
