import { CompletionItemKind, InsertTextFormat, MarkupKind, type CompletionItem } from 'vscode-languageserver';
import type { Analysis } from '../../analysis/analyzer.js';
import { typeToString, widthOf, type Sym } from '../../analysis/model.js';
import { signatureOf } from '../../analysis/render.js';
import { BUILTIN_METHOD_DOCS, curatedDoc } from '../../knowledge/builtinDocs.js';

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

export function valueKind(symbol: Sym): CompletionItemKind {
	switch (symbol.kind) {
		case 'constant':
			return CompletionItemKind.Constant;
		case 'variable':
			return CompletionItemKind.Variable;
		case 'parameter':
			return CompletionItemKind.Variable;
		case 'action':
			return CompletionItemKind.Function;
		case 'table':
			return CompletionItemKind.Struct;
		case 'instance':
			return CompletionItemKind.Module;
		case 'enumMember':
			return CompletionItemKind.EnumMember;
		case 'error':
			return CompletionItemKind.EnumMember;
		default:
			return CompletionItemKind.Value;
	}
}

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

export function documentationFor(analysis: Analysis | undefined, symbol: Sym) {
	const parts: string[] = [];
	if (symbol.doc) {
		parts.push(symbol.doc);
	}

	const curated = curatedDoc(analysis, symbol.name, symbol.owner?.name);
	if (curated) {
		parts.push(curated.summary);
		if (curated.note) {
			parts.push(curated.note);
		}
	}

	if (parts.length === 0) {
		return undefined;
	}
	return { kind: MarkupKind.Markdown, value: parts.join('\n\n') };
}

export function builtinDocumentation(name: string) {
	const doc = BUILTIN_METHOD_DOCS[name];
	if (!doc) {
		return undefined;
	}
	return {
		kind: MarkupKind.Markdown,
		value: doc.note ? `${doc.summary}\n\n${doc.note}` : doc.summary
	};
}
