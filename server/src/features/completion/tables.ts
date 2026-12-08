import { CompletionItemKind, InsertTextFormat, MarkupKind, type CompletionItem } from 'vscode-languageserver';
import { type Analysis, lookup, type Scope, signatureOf, visibleSymbols } from '../../frontend/index.js';
import { COMPLETION_KIND, SORT, documentationFor } from './items.js';

export function matchKinds(analysis: Analysis, scope: Scope): CompletionItem[] {
	const items: CompletionItem[] = [];
	for (const [name, symbol] of visibleSymbols(scope)) {
		if (symbol.kind !== 'matchKind') {
			continue;
		}
		items.push({
			label: name,
			kind: COMPLETION_KIND.matchKind,
			detail: 'match_kind',
			sortText: SORT.best + matchKindRank(name) + name,
			documentation: documentationFor(analysis, symbol)
		});
	}
	return items;
}

/** Most-used first, rather than declaration order in core.p4. */
const MATCH_KIND_ORDER = ['exact', 'lpm', 'ternary', 'range', 'optional', 'selector'];

/** Kinds not in the list (from a pack or the program) come after it. */
function matchKindRank(name: string): string {
	const index = MATCH_KIND_ORDER.indexOf(name);
	return String(index === -1 ? MATCH_KIND_ORDER.length : index).padStart(2, '0');
}

export function actionList(analysis: Analysis, scope: Scope, existing: readonly string[]): CompletionItem[] {
	const already = new Set(existing);
	const items: CompletionItem[] = [];

	for (const [name, symbol] of visibleSymbols(scope)) {
		if (symbol.kind !== 'action' || already.has(name)) {
			continue;
		}
		items.push({
			label: name,
			kind: COMPLETION_KIND.action,
			detail: signatureOf(symbol),
			sortText: SORT.best + name,
			documentation: documentationFor(analysis, symbol)
		});
	}

	const isOffered = items.some((item) => item.label === 'NoAction');
	if (!isOffered && !already.has('NoAction')) {
		items.push({
			label: 'NoAction',
			kind: COMPLETION_KIND.action,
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
export function defaultActions(analysis: Analysis, scope: Scope, listed: readonly string[]): CompletionItem[] {
	const items: CompletionItem[] = [];

	for (const name of listed) {
		const symbol = lookup(scope, name, (s) => s.kind === 'action');
		const params = symbol?.params ?? [];
		const placeholders = params.map((param, index) => `\${${index + 1}:${param.name.text}}`).join(', ');

		items.push({
			label: name,
			kind: COMPLETION_KIND.action,
			detail: symbol ? signatureOf(symbol) : `action ${name}`,
			insertText: `${name}(${placeholders})`,
			insertTextFormat: InsertTextFormat.Snippet,
			sortText: SORT.best + name,
			documentation: symbol ? documentationFor(analysis, symbol) : undefined
		});
	}

	return items;
}

export function tableProperties(present: readonly string[]): CompletionItem[] {
	const already = new Set(present);

	const properties: Array<[string, string, string]> = [
		[
			'key',
			'the fields to match on',
			'key = {\n\t${1:hdr.ipv4.dstAddr}: ${2|exact,lpm,ternary,range,optional|};\n}'
		],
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
