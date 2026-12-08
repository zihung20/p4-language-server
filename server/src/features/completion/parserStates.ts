import {
	CompletionItemKind,
	MarkupKind,
	type CompletionItem,
	type MarkupContent,
	type TextEdit
} from 'vscode-languageserver';
import {
	type Analysis,
	type ast,
	buildParserGraph,
	isIdentPart,
	type ParserGraph,
	resolveAlias,
	type Scope,
	type Sym,
	type Type,
	typeToString,
	visibleSymbols,
	widthOf
} from '../../frontend/index.js';
import { rangeOf } from '../locations.js';
import { COMPLETION_KIND, SORT, constantValueText, documentationFor, snippet, typeWithWidth } from './items.js';

/** States offered after `transition `; those nothing points at yet come first, being the likely target. */
export function transitionTargetItems(analysis: Analysis, parser: ast.ParserDecl, offset: number): CompletionItem[] {
	return [
		...stateItems(buildParserGraph(parser), (node) => (node.reachable ? SORT.normal : SORT.best)),
		builtinState('accept', 'built-in — finish parsing successfully', SORT.good),
		builtinState('reject', 'built-in — finish parsing with an error', SORT.good),
		{
			...snippet(
				'select',
				'branch on a header field',
				'select(${1:hdr.ethernet.etherType}) {\n\t${2:0x0800}: ${3:parse_ipv4};\n\tdefault: accept;\n}',
				SORT.snippet
			),
			...(danglingSemicolon(analysis, offset) ?? {})
		}
	];
}

type StateNode = ParserGraph['statesInOrder'][number];

function stateItems(graph: ParserGraph, rank: (node: StateNode) => string): CompletionItem[] {
	return graph.statesInOrder.map((node) => ({
		label: node.name,
		kind: COMPLETION_KIND.state,
		detail: node.reachable ? 'state' : 'state — not yet reachable from start',
		sortText: rank(node) + node.name,
		documentation: stateDocumentation(graph, node.name)
	}));
}

function builtinState(name: 'accept' | 'reject', detail: string, sortPrefix: string): CompletionItem {
	return { label: name, kind: CompletionItemKind.Constant, detail, sortText: sortPrefix + name };
}

/**
 * Removes the `;` the `state` snippet leaves after `select` (`};` is rejected by p4c).
 * Only the `;`, so the edit never overlaps the word the client replaces.
 */
function danglingSemicolon(
	analysis: Analysis,
	offset: number
): Pick<CompletionItem, 'additionalTextEdits'> | undefined {
	const text = analysis.unit.text;
	let at = offset;
	while (at < text.length && isIdentPart(text.charCodeAt(at))) {
		at++;
	}
	while (at < text.length && (text[at] === ' ' || text[at] === '\t')) {
		at++;
	}
	if (text[at] !== ';') {
		return undefined;
	}
	const edit: TextEdit = {
		range: rangeOf(analysis, { start: at, end: at + 1 }),
		newText: ''
	};
	return { additionalTextEdits: [edit] };
}

/**
 * A state this select does not target yet is the likely intent, and an
 * unreachable one most of all: the user is probably wiring it up now.
 */
function armTargetRank(node: StateNode, alreadyTargeted: ReadonlySet<string>): string {
	if (alreadyTargeted.has(node.name)) {
		return SORT.far;
	}
	if (node.reachable) {
		return SORT.good;
	}
	return SORT.best;
}

export function selectCaseTargets(parser: ast.ParserDecl, select: ast.SelectExpr): CompletionItem[] {
	const alreadyTargeted = new Set(select.cases.map((c) => c.target.text));
	return [
		...stateItems(buildParserGraph(parser), (node) => armTargetRank(node, alreadyTargeted)),
		builtinState('accept', 'built-in', SORT.normal),
		builtinState('reject', 'built-in', SORT.normal)
	];
}

/** Select labels whose type fits the select key, so `etherType` gets only its `bit<16>` constants. */
export function selectCaseValues(
	analysis: Analysis,
	scope: Scope,
	select: ast.SelectExpr,
	existing: readonly ast.SelectCase[]
): CompletionItem[] {
	const keyType = selectKeyType(analysis, select);
	const keyWidth = keyType ? widthOf(keyType) : undefined;
	const usedLabels = namedLabelsOf(existing);

	const items: CompletionItem[] = [];

	for (const [name, symbol] of visibleSymbols(scope)) {
		if (usedLabels.has(name)) {
			continue;
		}
		if (symbol.kind !== 'constant' && symbol.kind !== 'enumMember') {
			continue;
		}

		const width = symbol.type ? widthOf(symbol.type) : undefined;
		// Offer constants whose width matches the key, plus any whose width is not
		// statically known, rather than hiding a candidate on a guess.
		const fitsKey = keyWidth === undefined || width === undefined || width === keyWidth;
		if (!fitsKey) {
			continue;
		}

		items.push({
			label: name,
			kind: COMPLETION_KIND[symbol.kind],
			detail: `${typeToString(symbol.type)}${constantValueText(symbol)}`,
			sortText: SORT.best + name,
			documentation: documentationFor(analysis, symbol)
		});
	}

	if (!existing.some((c) => c.isDefault)) {
		items.push(...DEFAULT_LABELS);
	}
	items.push(...KEYSET_SNIPPETS);
	return items;
}

/** The labels already written as a plain name, such as `TYPE_IPV4` in `TYPE_IPV4: parse_ipv4;`. */
function namedLabelsOf(cases: readonly ast.SelectCase[]): Set<string> {
	const names = new Set<string>();
	for (const label of cases.flatMap((selectCase) => selectCase.keyset)) {
		if (label.kind === 'NameExpr') {
			names.add(label.name.text);
		}
	}
	return names;
}

const DEFAULT_LABELS: CompletionItem[] = [
	{
		label: 'default',
		kind: CompletionItemKind.Keyword,
		detail: 'match anything not matched above',
		sortText: SORT.good + 'default'
	},
	{
		label: '_',
		kind: CompletionItemKind.Keyword,
		detail: "don't care — same as `default`",
		sortText: SORT.keyword + '_'
	}
];

const KEYSET_SNIPPETS: CompletionItem[] = [
	snippet('mask', 'value &&& mask — match selected bits', '${1:0x0f00} &&& ${2:0x0f00}', SORT.snippet),
	snippet('range', 'lo .. hi — match a range', '${1:1} .. ${2:10}', SORT.snippet)
];

/** The type of the (single) select key, when it can be determined. */
function selectKeyType(analysis: Analysis, select: ast.SelectExpr): Type | undefined {
	if (select.keys.length !== 1) {
		return undefined;
	}
	const key = select.keys[0]!;
	// The last name in `hdr.eth.type` is the field itself, which carries the type.
	const inKey = analysis.names.references.filter(
		(r) => r.symbol && r.span.start >= key.span.start && r.span.end <= key.span.end
	);
	return inKey.at(-1)?.symbol?.type;
}

/**
 * Headers offered inside `packet.extract(`.
 *
 * Ranked so the headers not yet extracted anywhere in this parser come first,
 * since extracting the same header twice overwrites it.
 */
export function extractArguments(analysis: Analysis, scope: Scope, parser: ast.ParserDecl): CompletionItem[] {
	const graph = buildParserGraph(parser);
	const alreadyExtracted = new Set(graph.statesInOrder.flatMap((node) => node.extracts.map((site) => site.path)));

	const items: CompletionItem[] = [];

	for (const [name, symbol] of visibleSymbols(scope)) {
		for (const field of extractableFieldsOf(symbol)) {
			const label = `${name}.${field.name}`;
			const extracted = alreadyExtracted.has(label);

			items.push({
				label,
				kind: COMPLETION_KIND.field,
				detail: typeWithWidth(field) + (extracted ? ' (already extracted)' : ''),
				sortText: (extracted ? SORT.far : SORT.best) + label,
				documentation: documentationFor(analysis, field)
			});
		}
	}

	items.push(
		snippet('lookahead', 'read ahead without advancing the cursor', 'packet.lookahead<${1:bit<8>}>()', SORT.snippet)
	);

	return items;
}

/** The header fields of a parameter such as `out headers hdr`; none for any other symbol. */
function extractableFieldsOf(symbol: Sym): Sym[] {
	if (symbol.kind !== 'parameter') {
		return [];
	}
	const resolved = resolveAlias(symbol.type ?? { kind: 'unknown' });
	if (resolved.kind !== 'named' || resolved.symbol.kind !== 'struct') {
		return [];
	}
	const fields = resolved.symbol.memberOrder ?? [];
	return fields.filter((field) => isExtractable(resolveAlias(field.type ?? { kind: 'unknown' })));
}

function stateDocumentation(graph: ParserGraph, name: string): MarkupContent | undefined {
	const node = graph.states.get(name);
	if (!node) {
		return undefined;
	}

	const lines: string[] = [];
	if (node.extracts.length > 0) {
		lines.push(`Extracts ${node.extracts.map((e) => `\`${e.path}\``).join(', ')}.`);
	}
	if (node.successors.size > 0) {
		lines.push(`Transitions to ${[...node.successors].map((s) => `\`${s}\``).join(', ')}.`);
	}
	if (!node.reachable) {
		lines.push('_No transition currently targets this state._');
	}
	if (lines.length === 0) {
		return undefined;
	}
	return { kind: MarkupKind.Markdown, value: lines.join('\n\n') };
}

/** What `packet.extract` takes: a header, a header union, or a header stack. */
function isExtractable(type: Type): boolean {
	if (type.kind === 'stack') {
		return true;
	}
	return type.kind === 'named' && (type.symbol.kind === 'header' || type.symbol.kind === 'headerUnion');
}
