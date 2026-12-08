import {
	CompletionItemKind,
	InsertTextFormat,
	MarkupKind,
	type CompletionItem,
	type MarkupContent
} from 'vscode-languageserver';
import { type Analysis, signatureOf, type Sym, type SymbolKind, typeToString, widthOf } from '../../frontend/index.js';
import { BUILTIN_METHOD_DOCS, docParts, symbolDocParts } from '../knowledge/builtinDocs.js';

/**
 * Sort keys. The client sorts lexicographically on `sortText`, so a numeric
 * prefix is how a candidate is pushed to the top of the list.
 */
export const SORT = {
	best: '0',
	good: '1',
	normal: '2',
	snippet: '3',
	keyword: '4',
	far: '5'
} as const;

export function snippet(label: string, detail: string, insertText: string, sortPrefix: string): CompletionItem {
	return {
		label,
		kind: CompletionItemKind.Snippet,
		detail,
		insertText,
		insertTextFormat: InsertTextFormat.Snippet,
		sortText: sortPrefix + label
	};
}

/** The icon each kind of declaration gets in the completion list. */
export const COMPLETION_KIND: Readonly<Record<SymbolKind, CompletionItemKind>> = {
	header: CompletionItemKind.Struct,
	headerUnion: CompletionItemKind.Struct,
	struct: CompletionItemKind.Struct,
	enum: CompletionItemKind.Enum,
	enumMember: CompletionItemKind.EnumMember,
	error: CompletionItemKind.EnumMember,
	matchKind: CompletionItemKind.EnumMember,
	typedef: CompletionItemKind.TypeParameter,
	newtype: CompletionItemKind.TypeParameter,
	typeParam: CompletionItemKind.TypeParameter,
	extern: CompletionItemKind.Interface,
	parserType: CompletionItemKind.Interface,
	controlType: CompletionItemKind.Interface,
	parser: CompletionItemKind.Class,
	control: CompletionItemKind.Class,
	package: CompletionItemKind.Module,
	method: CompletionItemKind.Method,
	function: CompletionItemKind.Function,
	action: CompletionItemKind.Function,
	table: CompletionItemKind.Struct,
	state: CompletionItemKind.Event,
	field: CompletionItemKind.Field,
	parameter: CompletionItemKind.Variable,
	variable: CompletionItemKind.Variable,
	instance: CompletionItemKind.Variable,
	constant: CompletionItemKind.Constant,
	valueSet: CompletionItemKind.Value
};

/** A field's type with its width, as `bit<16> — 16 bits`. */
export function typeWithWidth(symbol: Sym): string {
	const type = typeToString(symbol.type);
	const bits = symbol.type ? widthOf(symbol.type) : undefined;
	return bits === undefined ? type : `${type} — ${bits} bits`;
}

export function detailFor(symbol: Sym): string {
	if (symbol.kind === 'action' || symbol.kind === 'method') {
		return signatureOf(symbol);
	}
	if (symbol.kind === 'table') {
		return 'table';
	}
	const rendered = typeToString(symbol.type);
	return rendered === '?' ? symbol.kind : rendered;
}

export function constantValueText(symbol: Sym): string {
	const node = symbol.node;
	if (node.kind === 'ConstDecl' && node.value?.kind === 'IntLiteral') {
		return ` = ${node.value.text}`;
	}
	if (node.kind === 'EnumMember' && node.value?.kind === 'IntLiteral') {
		return ` = ${node.value.text}`;
	}
	return '';
}

export function documentationFor(analysis: Analysis, symbol: Sym): MarkupContent | undefined {
	return markdown(symbolDocParts(analysis, symbol));
}

export function builtinDocumentation(name: string): MarkupContent | undefined {
	return markdown(docParts(BUILTIN_METHOD_DOCS[name]));
}

function markdown(parts: readonly string[]): MarkupContent | undefined {
	return parts.length > 0 ? { kind: MarkupKind.Markdown, value: parts.join('\n\n') } : undefined;
}
