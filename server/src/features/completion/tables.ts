import { CompletionItemKind, InsertTextFormat, MarkupKind, type CompletionItem } from 'vscode-languageserver';
import { lookup, visibleSymbols, type Scope } from '../../analysis/model.js';
import { signatureOf } from '../../analysis/render.js';
import { SORT, documentationFor } from './items.js';

export function matchKinds(scope: Scope): CompletionItem[] {
	const items: CompletionItem[] = [];
	for (const [name, symbol] of visibleSymbols(scope)) {
		if (symbol.kind !== 'matchKind') {
			continue;
		}
		items.push({
			label: name,
			kind: CompletionItemKind.EnumMember,
			detail: 'match_kind',
			sortText: SORT.best + MATCH_KIND_ORDER.indexOf(name).toString().padStart(2, '0') + name,
			documentation: documentationFor(undefined, symbol)
		});
	}
	return items;
}

/** Most-used first, rather than declaration order in core.p4. */
const MATCH_KIND_ORDER = ['exact', 'lpm', 'ternary', 'range', 'optional', 'selector'];

export function actionList(scope: Scope, existing: readonly string[]): CompletionItem[] {
	const already = new Set(existing);
	const items: CompletionItem[] = [];

	for (const [name, symbol] of visibleSymbols(scope)) {
		if (symbol.kind !== 'action' || already.has(name)) {
			continue;
		}
		items.push({
			label: name,
			kind: CompletionItemKind.Function,
			detail: signatureOf(symbol),
			sortText: SORT.best + name,
			documentation: documentationFor(undefined, symbol)
		});
	}

	if (!already.has('NoAction')) {
		items.push({
			label: 'NoAction',
			kind: CompletionItemKind.Function,
			detail: 'action NoAction()',
			documentation: {
				kind: MarkupKind.Markdown,
				value:
					'The built-in do-nothing action from `core.p4`. List it so the control plane can ' +
					'install entries that match but take no action.'
			},
			sortText: SORT.good + 'NoAction'
		});
	}

	return items;
}

/** Only actions this table lists may be its default action. */
export function defaultActions(scope: Scope, listed: readonly string[]): CompletionItem[] {
	const items: CompletionItem[] = [];

	for (const name of listed) {
		const symbol = lookup(scope, name, (s) => s.kind === 'action');
		const params = symbol?.params ?? [];
		const placeholders = params.map((param, index) => `\${${index + 1}:${param.name.text}}`).join(', ');

		items.push({
			label: name,
			kind: CompletionItemKind.Function,
			detail: symbol ? signatureOf(symbol) : `action ${name}`,
			insertText: `${name}(${placeholders})`,
			insertTextFormat: InsertTextFormat.Snippet,
			sortText: SORT.best + name,
			documentation: symbol ? documentationFor(undefined, symbol) : undefined
		});
	}

	return items;
}

export function tableProperties(present: readonly string[]): CompletionItem[] {
	const already = new Set(present);

	const properties: Array<[string, string, string]> = [
		['key', 'the fields to match on', 'key = {\n\t${1:hdr.ipv4.dstAddr}: ${2|exact,lpm,ternary,range,optional|};\n}'],
		['actions', 'the actions this table may run', 'actions = {\n\t${1:forward};\n\tNoAction;\n}'],
		['default_action', 'what to run when nothing matches', 'default_action = ${1:NoAction}();'],
		['size', 'how many entries the table holds', 'size = ${1:1024};'],
		['const entries', 'entries fixed at compile time', 'const entries = {\n\t$0\n}'],
		['implementation', 'an action profile or selector', 'implementation = ${1:profile};'],
		['counters', 'a direct counter to attach', 'counters = ${1:my_counter};'],
		['meters', 'a direct meter to attach', 'meters = ${1:my_meter};'],
		['support_timeout', 'enable entry ageing', 'support_timeout = ${1:true};']
	];

	return properties
		.filter(([name]) => !already.has(name.replace('const ', '')))
		.map(([name, detail, insertText], index) => ({
			label: name,
			kind: CompletionItemKind.Property,
			detail,
			insertText,
			insertTextFormat: InsertTextFormat.Snippet,
			sortText: SORT.best + index.toString().padStart(2, '0')
		}));
}
