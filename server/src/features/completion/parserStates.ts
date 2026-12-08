import { CompletionItemKind, MarkupKind, type CompletionItem, type TextEdit } from 'vscode-languageserver';
import type * as ast from '../../parser/ast/index.js';
import type { Analysis } from '../../analysis/analyzer.js';
import { rangeOf } from '../locations.js';
import { buildParserGraph, type ParserGraph } from '../../analysis/parserGraph.js';
import { resolveAlias, typeToString, visibleSymbols, widthOf, type Scope, type Type } from '../../analysis/model.js';
import { valueCompletions } from './values.js';
import { SORT, constantValueText, documentationFor, snippet, typeWithWidth } from './items.js';
import { isIdentPart } from '../../lexer/chars.js';

/**
 * States offered after `transition `.
 *
 * States not currently reachable from `start` are listed first: if the user is
 * typing a transition, the state they mean is far more likely to be one nothing
 * points at yet than one already wired in.
 */
export function transitionTargets(analysis: Analysis, parser: ast.ParserDecl, offset: number): CompletionItem[] {
	const graph = buildParserGraph(parser);
	const items: CompletionItem[] = [];

	for (const node of graph.order) {
		const unreached = !node.reachable;
		items.push({
			label: node.name,
			kind: CompletionItemKind.Event,
			detail: unreached ? 'state — not yet reachable from start' : 'state',
			sortText: (unreached ? SORT.best : SORT.normal) + node.name,
			documentation: stateDocumentation(graph, node.name)
		});
	}

	items.push(
		{
			label: 'accept',
			kind: CompletionItemKind.Constant,
			detail: 'built-in — finish parsing successfully',
			sortText: SORT.good + 'accept'
		},
		{
			label: 'reject',
			kind: CompletionItemKind.Constant,
			detail: 'built-in — finish parsing with an error',
			sortText: SORT.good + 'reject'
		},
		{
			...snippet(
				'select',
				'branch on a header field',
				'select(${1:hdr.ethernet.etherType}) {\n\t${2:0x0800}: ${3:parse_ipv4};\n\tdefault: accept;\n}',
				SORT.snippet
			),
			...(danglingSemicolon(analysis, offset) ?? {})
		}
	);

	return items;
}

/**
 * The edit that removes a `;` left after a `select` block.
 *
 * The `state` snippet ends in `transition accept;` with `accept` as its last
 * tabstop, so picking `select` there would otherwise leave `};`, which p4c
 * rejects. Only the `;` itself is removed, so the edit cannot overlap the
 * word the client replaces whether it is in insert or replace mode.
 */
function danglingSemicolon(analysis: Analysis, offset: number): Pick<CompletionItem, 'additionalTextEdits'> | undefined {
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
function armTargetRank(node: { name: string; reachable: boolean }, alreadyTargeted: ReadonlySet<string>): string {
	if (alreadyTargeted.has(node.name)) {
		return SORT.far;
	}
	if (node.reachable) {
		return SORT.good;
	}
	return SORT.best;
}

export function selectCaseTargets(parser: ast.ParserDecl, select: ast.SelectExpr): CompletionItem[] {
	const graph = buildParserGraph(parser);
	const alreadyTargeted = new Set(select.cases.map((c) => c.target.text));
	const items: CompletionItem[] = [];

	for (const node of graph.order) {
		items.push({
			label: node.name,
			kind: CompletionItemKind.Event,
			detail: node.reachable ? 'state' : 'state — not yet reachable from start',
			sortText: armTargetRank(node, alreadyTargeted) + node.name,
			documentation: stateDocumentation(graph, node.name)
		});
	}

	items.push(
		{ label: 'accept', kind: CompletionItemKind.Constant, detail: 'built-in', sortText: SORT.normal + 'accept' },
		{ label: 'reject', kind: CompletionItemKind.Constant, detail: 'built-in', sortText: SORT.normal + 'reject' }
	);

	return items;
}

/**
 * Values offered as a select label.
 *
 * Filtered by the type of the select key: after `select(hdr.ethernet.etherType)`
 * only `bit<16>`-compatible constants are offered, which is the difference
 * between two candidates and every constant in the file.
 */
export function selectCaseValues(
	analysis: Analysis,
	scope: Scope,
	select: ast.SelectExpr,
	existing: readonly ast.SelectCase[]
): CompletionItem[] {
	const keyType = selectKeyType(analysis, select);
	const keyWidth = keyType ? widthOf(keyType) : undefined;
	const used = new Set(
		existing
			.flatMap((c) => c.keyset)
			.map((expr) => (expr.kind === 'NameExpr' ? expr.name.text : undefined))
			.filter((name): name is string => name !== undefined)
	);

	const items: CompletionItem[] = [];

	for (const [name, symbol] of visibleSymbols(scope)) {
		if (used.has(name)) {
			continue;
		}
		if (symbol.kind !== 'constant' && symbol.kind !== 'enumMember') {
			continue;
		}

		const width = symbol.type ? widthOf(symbol.type) : undefined;
		// Offer constants whose width matches the key, plus any whose width is not
		// statically known, rather than hiding a candidate on a guess.
		const matches = keyWidth === undefined || width === undefined || width === keyWidth;
		if (!matches) {
			continue;
		}

		items.push({
			label: name,
			kind: symbol.kind === 'enumMember' ? CompletionItemKind.EnumMember : CompletionItemKind.Constant,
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

const DEFAULT_LABELS: CompletionItem[] = [
	{ label: 'default', kind: CompletionItemKind.Keyword, detail: 'match anything not matched above', sortText: SORT.good + 'default' },
	{ label: '_', kind: CompletionItemKind.Keyword, detail: "don't care — same as `default`", sortText: SORT.keyword + '_' }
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
	const inKey = analysis.bound.references.filter((r) => r.symbol && r.span.start >= key.span.start && r.span.end <= key.span.end);
	return inKey.at(-1)?.symbol?.type;
}

export function selectKeys(scope: Scope): CompletionItem[] {
	return valueCompletions(scope, { headersFirst: true });
}

/**
 * Headers offered inside `packet.extract(`.
 *
 * Ranked so the headers not yet extracted anywhere in this parser come first,
 * since extracting the same header twice overwrites it.
 */
export function extractArguments(scope: Scope, parser: ast.ParserDecl): CompletionItem[] {
	const graph = buildParserGraph(parser);
	const alreadyExtracted = new Set(graph.order.flatMap((node) => node.extracts.map((site) => site.path)));

	const items: CompletionItem[] = [];

	for (const [name, symbol] of visibleSymbols(scope)) {
		if (symbol.kind !== 'parameter') {
			continue;
		}
		const resolved = resolveAlias(symbol.type ?? { kind: 'unknown' });
		if (resolved.kind !== 'named') {
			continue;
		}
		const struct = resolved.symbol;
		if (struct.kind !== 'struct') {
			continue;
		}

		for (const field of struct.memberOrder ?? []) {
			if (!isExtractable(resolveAlias(field.type ?? { kind: 'unknown' }))) {
				continue;
			}

			const label = `${name}.${field.name}`;
			const extracted = alreadyExtracted.has(label);

			items.push({
				label,
				kind: CompletionItemKind.Field,
				detail: typeWithWidth(field) + (extracted ? ' (already extracted)' : ''),
				sortText: (extracted ? SORT.far : SORT.best) + label,
				documentation: documentationFor(undefined, field)
			});
		}
	}

	items.push(snippet('lookahead', 'read ahead without advancing the cursor', 'packet.lookahead<${1:bit<8>}>()', SORT.snippet));

	return items;
}

function stateDocumentation(graph: ParserGraph, name: string) {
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
