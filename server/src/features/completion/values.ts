import { CompletionItemKind, InsertTextFormat, type CompletionItem } from 'vscode-languageserver';
import { type Analysis, resolveAlias, type Scope, type Sym, visibleSymbols } from '../../frontend/index.js';
import { COMPLETION_KIND, SORT, detailFor, documentationFor } from './items.js';

interface ValueOptions {
	/** Rank header and metadata fields above everything else. */
	readonly headersFirst?: boolean;
}

export function valueCompletions(analysis: Analysis, scope: Scope, options: ValueOptions): CompletionItem[] {
	const items: CompletionItem[] = [];

	for (const [name, symbol] of visibleSymbols(scope)) {
		if (!VALUE_KINDS.has(symbol.kind)) {
			continue;
		}

		const isHeadersParam = options.headersFirst && symbol.kind === 'parameter' && hasHeaderFields(symbol);

		items.push({
			label: name,
			kind: COMPLETION_KIND[symbol.kind],
			detail: detailFor(symbol),
			sortText: (isHeadersParam ? SORT.best : SORT.normal) + name,
			documentation: documentationFor(analysis, symbol)
		});
	}

	return items;
}

const VALUE_KINDS: ReadonlySet<Sym['kind']> = new Set<Sym['kind']>([
	'constant',
	'variable',
	'parameter',
	'instance',
	'action',
	'table',
	'enumMember',
	'error',
	'valueSet'
]);

function hasHeaderFields(symbol: Sym): boolean {
	const resolved = resolveAlias(symbol.type ?? { kind: 'unknown' });
	if (resolved.kind !== 'named' || resolved.symbol.kind !== 'struct') {
		return false;
	}
	return (resolved.symbol.memberOrder ?? []).some((field) => {
		const fieldType = resolveAlias(field.type ?? { kind: 'unknown' });
		return fieldType.kind === 'named' && fieldType.symbol.kind === 'header';
	});
}

export function typeCompletions(analysis: Analysis, scope: Scope): CompletionItem[] {
	const items: CompletionItem[] = [];

	for (const [name, symbol] of visibleSymbols(scope)) {
		if (!TYPE_KINDS.has(symbol.kind)) {
			continue;
		}
		items.push({
			label: name,
			kind: COMPLETION_KIND[symbol.kind],
			detail: symbol.kind,
			sortText: SORT.normal + name,
			documentation: documentationFor(analysis, symbol)
		});
	}

	for (const [label, insertText] of [
		['bit', 'bit<${1:8}>'],
		['int', 'int<${1:8}>'],
		['varbit', 'varbit<${1:320}>']
	] as const) {
		items.push({
			label,
			kind: CompletionItemKind.Keyword,
			insertText,
			insertTextFormat: InsertTextFormat.Snippet,
			sortText: SORT.good + label
		});
	}

	for (const label of ['bool', 'error', 'string', 'void']) {
		items.push({ label, kind: CompletionItemKind.Keyword, sortText: SORT.keyword + label });
	}

	return items;
}

const TYPE_KINDS: ReadonlySet<Sym['kind']> = new Set<Sym['kind']>([
	'header',
	'headerUnion',
	'struct',
	'enum',
	'typedef',
	'newtype',
	'extern',
	'typeParam'
]);
