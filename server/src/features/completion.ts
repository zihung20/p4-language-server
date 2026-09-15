import {
	CompletionItemKind,
	InsertTextFormat,
	MarkupKind,
	type CompletionItem,
	type TextEdit
} from 'vscode-languageserver';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Token } from '../lexer/token.js';
import type * as ast from '../parser/ast.js';
import { offsetToPosition, type Analysis } from '../analysis/analyzer.js';
import { buildParserGraph, type ParserGraph } from '../analysis/parserGraph.js';
import {
	lookup,
	resolveAlias,
	scopeAt,
	typeToString,
	visibleSymbols,
	widthOf,
	type Scope,
	type Sym,
	type Type
} from '../analysis/model.js';
import { completionContextAt, type CompletionContext } from './completionContext.js';
import { signatureOf } from './hover.js';
import { BUILTIN_METHOD_DOCS, curatedDoc } from '../docs/v1model.js';

export interface CompletionOptions {
	/** Directories `#include` resolves against, for include-path completion. */
	readonly includePaths: readonly string[];
}

/**
 * Sort keys. The client sorts lexicographically on `sortText`, so a numeric
 * prefix is how a candidate is pushed to the top of the list.
 */
const SORT = {
	best: '0',
	good: '1',
	normal: '2',
	snippet: '3',
	keyword: '4',
	far: '5'
} as const;

export function computeCompletion(
	analysis: Analysis,
	tokens: readonly Token[],
	offset: number,
	options: CompletionOptions
): CompletionItem[] {
	const { context } = completionContextAt(analysis, tokens, offset);
	const scope = scopeAt(analysis.bound.fileScope, offset);

	switch (context.kind) {
		case 'transitionTarget': return transitionTargets(analysis, context.parser, offset);
		case 'selectCaseTarget': return selectCaseTargets(context.parser, context.select);
		case 'selectCaseValue': return selectCaseValues(analysis, scope, context.select, context.existing);
		case 'selectKey': return selectKeys(scope, context.state);
		case 'extractArgument': return extractArguments(scope, context.parser, context.state);
		case 'member': return memberCompletions(analysis, scope, context.object);
		case 'matchKind': return matchKinds(scope);
		case 'tableKeyExpr': return valueCompletions(scope, { headersFirst: true });
		case 'tableActionList': return actionList(scope, context.existing);
		case 'defaultAction': return defaultActions(scope, context.listed);
		case 'tableProperty': return tableProperties(context.present);
		case 'annotation': return annotations();
		case 'includePath': return includePaths(context.system, context.prefix, options.includePaths);
		case 'type': return typeCompletions(scope);
		case 'parserBody': return parserBodyCompletions();
		case 'controlBody': return controlBodyCompletions();
		case 'statement': return statementCompletions(scope, context.control);
		case 'topLevel': return topLevelCompletions();
		default: return valueCompletions(scope, {});
	}
}

// ------------------------------------------------------------ parser states

/**
 * States offered after `transition `.
 *
 * States not currently reachable from `start` are listed first: if the user is
 * typing a transition, the state they mean is far more likely to be one nothing
 * points at yet than one already wired in.
 */
function transitionTargets(analysis: Analysis, parser: ast.ParserDecl, offset: number): CompletionItem[] {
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
			label: 'select',
			kind: CompletionItemKind.Snippet,
			detail: 'branch on a header field',
			insertText: 'select(${1:hdr.ethernet.etherType}) {\n\t${2:0x0800}: ${3:parse_ipv4};\n\tdefault: accept;\n}',
			insertTextFormat: InsertTextFormat.Snippet,
			sortText: SORT.snippet + 'select',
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
	const text = analysis.text;
	let at = offset;
	while (at < text.length && /[A-Za-z0-9_]/.test(text[at]!)) at++;
	while (at < text.length && (text[at] === ' ' || text[at] === '\t')) at++;
	if (text[at] !== ';') return undefined;
	const edit: TextEdit = {
		range: {
			start: offsetToPosition(analysis.lineStarts, at),
			end: offsetToPosition(analysis.lineStarts, at + 1)
		},
		newText: ''
	};
	return { additionalTextEdits: [edit] };
}

function selectCaseTargets(parser: ast.ParserDecl, select: ast.SelectExpr): CompletionItem[] {
	const graph = buildParserGraph(parser);
	const alreadyTargeted = new Set(select.cases.map((c) => c.target.text));
	const items: CompletionItem[] = [];

	for (const node of graph.order) {
		// A state this select does not yet transition to is the likely intent.
		const fresh = !alreadyTargeted.has(node.name);
		items.push({
			label: node.name,
			kind: CompletionItemKind.Event,
			detail: node.reachable ? 'state' : 'state — not yet reachable from start',
			sortText: (fresh ? (node.reachable ? SORT.good : SORT.best) : SORT.far) + node.name,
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
function selectCaseValues(
	analysis: Analysis,
	scope: Scope,
	select: ast.SelectExpr,
	existing: readonly ast.SelectCase[]
): CompletionItem[] {
	const keyType = selectKeyType(analysis, scope, select);
	const keyWidth = keyType ? widthOf(keyType) : undefined;
	const used = new Set(
		existing
			.flatMap((c) => c.keyset)
			.map((expr) => (expr.kind === 'NameExpr' ? expr.name.text : undefined))
			.filter((name): name is string => name !== undefined)
	);

	const items: CompletionItem[] = [];

	for (const [name, symbol] of visibleSymbols(scope)) {
		if (used.has(name)) continue;
		if (symbol.kind !== 'constant' && symbol.kind !== 'enumMember') continue;

		const width = symbol.type ? widthOf(symbol.type) : undefined;
		// Offer constants whose width matches the key, plus any whose width is not
		// statically known, rather than hiding a candidate on a guess.
		const matches = keyWidth === undefined || width === undefined || width === keyWidth;
		if (!matches) continue;

		items.push({
			label: name,
			kind: symbol.kind === 'enumMember' ? CompletionItemKind.EnumMember : CompletionItemKind.Constant,
			detail: `${typeToString(symbol.type)}${constantValueText(symbol)}`,
			sortText: SORT.best + name,
			documentation: documentationFor(symbol)
		});
	}

	const hasDefault = existing.some((c) => c.isDefault);
	if (!hasDefault) {
		items.push({
			label: 'default',
			kind: CompletionItemKind.Keyword,
			detail: 'match anything not matched above',
			sortText: SORT.good + 'default'
		});
		items.push({
			label: '_',
			kind: CompletionItemKind.Keyword,
			detail: "don't care — same as `default`",
			sortText: SORT.keyword + '_'
		});
	}

	items.push(
		{
			label: 'mask',
			kind: CompletionItemKind.Snippet,
			detail: 'value &&& mask — match selected bits',
			insertText: '${1:0x0f00} &&& ${2:0x0f00}',
			insertTextFormat: InsertTextFormat.Snippet,
			sortText: SORT.snippet + 'mask'
		},
		{
			label: 'range',
			kind: CompletionItemKind.Snippet,
			detail: 'lo .. hi — match a range',
			insertText: '${1:1} .. ${2:10}',
			insertTextFormat: InsertTextFormat.Snippet,
			sortText: SORT.snippet + 'range'
		}
	);

	return items;
}

/** The type of the (single) select key, when it can be determined. */
function selectKeyType(analysis: Analysis, scope: Scope, select: ast.SelectExpr): Type | undefined {
	if (select.keys.length !== 1) return undefined;
	const key = select.keys[0]!;
	const reference = analysis.bound.references.find(
		(r) => r.span.start >= key.span.start && r.span.end <= key.span.end && r.symbol
	);
	// The reference recorded for the final member of the chain carries its type.
	const last = analysis.bound.references
		.filter((r) => r.span.start >= key.span.start && r.span.end <= key.span.end && r.symbol)
		.pop();
	void scope;
	return (last ?? reference)?.symbol?.type;
}

function selectKeys(scope: Scope, state: ast.ParserState): CompletionItem[] {
	void state;
	return valueCompletions(scope, { headersFirst: true });
}

/**
 * Headers offered inside `packet.extract(`.
 *
 * Ranked so the headers not yet extracted anywhere in this parser come first,
 * since extracting the same header twice overwrites it.
 */
function extractArguments(
	scope: Scope,
	parser: ast.ParserDecl,
	state: ast.ParserState
): CompletionItem[] {
	void state;
	const graph = buildParserGraph(parser);
	const alreadyExtracted = new Set(
		graph.order.flatMap((node) => node.extracts.map((site) => site.path))
	);

	const items: CompletionItem[] = [];

	for (const [name, symbol] of visibleSymbols(scope)) {
		if (symbol.kind !== 'parameter') continue;
		const resolved = resolveAlias(symbol.type ?? { kind: 'unknown' });
		if (resolved.kind !== 'named') continue;
		const struct = resolved.symbol;
		if (struct.kind !== 'struct') continue;

		for (const field of struct.memberOrder ?? []) {
			const fieldType = resolveAlias(field.type ?? { kind: 'unknown' });
			const isHeader =
				(fieldType.kind === 'named' &&
					(fieldType.symbol.kind === 'header' || fieldType.symbol.kind === 'headerUnion')) ||
				fieldType.kind === 'stack';
			if (!isHeader) continue;

			const label = `${name}.${field.name}`;
			const extracted = alreadyExtracted.has(label);
			const bits = field.type ? widthOf(field.type) : undefined;

			items.push({
				label,
				kind: CompletionItemKind.Field,
				detail:
					`${typeToString(field.type)}${bits !== undefined ? ` — ${bits} bits` : ''}` +
					(extracted ? ' (already extracted)' : ''),
				sortText: (extracted ? SORT.far : SORT.best) + label,
				documentation: documentationFor(field)
			});
		}
	}

	items.push({
		label: 'lookahead',
		kind: CompletionItemKind.Snippet,
		detail: 'read ahead without advancing the cursor',
		insertText: 'packet.lookahead<${1:bit<8>}>()',
		insertTextFormat: InsertTextFormat.Snippet,
		sortText: SORT.snippet + 'lookahead'
	});

	return items;
}

function stateDocumentation(graph: ParserGraph, name: string) {
	const node = graph.states.get(name);
	if (!node) return undefined;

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
	if (lines.length === 0) return undefined;
	return { kind: MarkupKind.Markdown, value: lines.join('\n\n') };
}

// ----------------------------------------------------------------- members

function memberCompletions(analysis: Analysis, scope: Scope, object: ast.Expr): CompletionItem[] {
	const type = typeOfExpression(analysis, object);
	const resolved = resolveAlias(type ?? { kind: 'unknown' });
	const items: CompletionItem[] = [];

	if (resolved.kind === 'stack') {
		for (const [name, detail] of [
			['next', 'the next unfilled entry — parser only'],
			['last', 'the most recently filled entry'],
			['lastIndex', 'index of the most recently filled entry'],
			['size', 'number of entries']
		] as const) {
			items.push({
				label: name,
				kind: CompletionItemKind.Property,
				detail,
				sortText: SORT.good + name,
				documentation: builtinDocumentation(name)
			});
		}
	}

	const symbol = resolved.kind === 'named' ? resolved.symbol : undefined;

	if (symbol) {
		for (const member of symbol.memberOrder ?? symbol.members?.values() ?? []) {
			const bits = member.type ? widthOf(member.type) : undefined;
			items.push({
				label: member.name,
				kind: memberKind(member),
				detail:
					member.kind === 'method'
						? signatureOf(member)
						: `${typeToString(member.type)}${bits !== undefined ? ` — ${bits} bits` : ''}`,
				sortText: SORT.best + String(items.length).padStart(3, '0'),
				documentation: documentationFor(member),
				...(member.kind === 'method'
					? {
						insertText: `${member.name}($0)`,
						insertTextFormat: InsertTextFormat.Snippet
					}
					: {})
			});
		}

		// Built-in methods, for headers, unions and tables.
		const builtins =
			symbol.kind === 'header' || symbol.kind === 'headerUnion'
				? ['isValid', 'setValid', 'setInvalid', 'minSizeInBits', 'minSizeInBytes']
				: symbol.kind === 'table'
					? ['apply', 'hit', 'miss', 'action_run']
					: symbol.kind === 'control' || symbol.kind === 'parser'
						? ['apply']
						: [];

		for (const name of builtins) {
			if (symbol.members?.has(name)) continue;
			items.push({
				label: name,
				kind: name === 'hit' || name === 'miss' || name === 'action_run'
					? CompletionItemKind.Property
					: CompletionItemKind.Method,
				detail: 'built-in',
				sortText: SORT.good + name,
				documentation: builtinDocumentation(name),
				...(name === 'hit' || name === 'miss' || name === 'action_run'
					? {}
					: { insertText: `${name}($0)`, insertTextFormat: InsertTextFormat.Snippet })
			});
		}
	}

	void scope;
	return items;
}

function typeOfExpression(analysis: Analysis, expr: ast.Expr): Type | undefined {
	// The binder recorded a reference for each name in the chain; the one ending
	// at this expression carries the resolved type.
	const candidates = analysis.bound.references.filter(
		(r) => r.symbol && r.span.end === expr.span.end
	);
	return candidates[candidates.length - 1]?.symbol?.type;
}

function memberKind(symbol: Sym): CompletionItemKind {
	switch (symbol.kind) {
		case 'method': return CompletionItemKind.Method;
		case 'enumMember': return CompletionItemKind.EnumMember;
		case 'state': return CompletionItemKind.Event;
		case 'table': return CompletionItemKind.Struct;
		case 'action': return CompletionItemKind.Function;
		default: return CompletionItemKind.Field;
	}
}

// ------------------------------------------------------------------ tables

function matchKinds(scope: Scope): CompletionItem[] {
	const items: CompletionItem[] = [];
	for (const [name, symbol] of visibleSymbols(scope)) {
		if (symbol.kind !== 'matchKind') continue;
		items.push({
			label: name,
			kind: CompletionItemKind.EnumMember,
			detail: 'match_kind',
			sortText: SORT.best + MATCH_KIND_ORDER.indexOf(name).toString().padStart(2, '0') + name,
			documentation: documentationFor(symbol)
		});
	}
	return items;
}

/** Most-used first, rather than declaration order in core.p4. */
const MATCH_KIND_ORDER = ['exact', 'lpm', 'ternary', 'range', 'optional', 'selector'];

function actionList(scope: Scope, existing: readonly string[]): CompletionItem[] {
	const already = new Set(existing);
	const items: CompletionItem[] = [];

	for (const [name, symbol] of visibleSymbols(scope)) {
		if (symbol.kind !== 'action' || already.has(name)) continue;
		items.push({
			label: name,
			kind: CompletionItemKind.Function,
			detail: signatureOf(symbol),
			sortText: SORT.best + name,
			documentation: documentationFor(symbol)
		});
	}

	if (!already.has('NoAction')) {
		items.push({
			label: 'NoAction',
			kind: CompletionItemKind.Function,
			detail: 'action NoAction()',
			documentation: {
				kind: MarkupKind.Markdown,
				value: 'The built-in do-nothing action from `core.p4`. List it so the control plane can ' +
					'install entries that match but take no action.'
			},
			sortText: SORT.good + 'NoAction'
		});
	}

	return items;
}

/** Only actions this table lists may be its default action. */
function defaultActions(scope: Scope, listed: readonly string[]): CompletionItem[] {
	const items: CompletionItem[] = [];

	for (const name of listed) {
		const symbol = lookup(scope, name, (s) => s.kind === 'action');
		const params = symbol?.params ?? [];
		const placeholders = params
			.map((param, index) => `\${${index + 1}:${param.name.text}}`)
			.join(', ');

		items.push({
			label: name,
			kind: CompletionItemKind.Function,
			detail: symbol ? signatureOf(symbol) : `action ${name}`,
			insertText: `${name}(${placeholders})`,
			insertTextFormat: InsertTextFormat.Snippet,
			sortText: SORT.best + name,
			documentation: symbol ? documentationFor(symbol) : undefined
		});
	}

	return items;
}

function tableProperties(present: readonly string[]): CompletionItem[] {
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

// ------------------------------------------------------------- values, types

interface ValueOptions {
	/** Rank header and metadata fields above everything else. */
	readonly headersFirst?: boolean;
}

function valueCompletions(scope: Scope, options: ValueOptions): CompletionItem[] {
	const items: CompletionItem[] = [];

	for (const [name, symbol] of visibleSymbols(scope)) {
		if (!VALUE_KINDS.has(symbol.kind)) continue;

		const isHeadersParam =
			options.headersFirst && symbol.kind === 'parameter' && hasHeaderFields(symbol);

		items.push({
			label: name,
			kind: valueKind(symbol),
			detail: detailFor(symbol),
			sortText: (isHeadersParam ? SORT.best : SORT.normal) + name,
			documentation: documentationFor(symbol)
		});
	}

	return items;
}

const VALUE_KINDS: ReadonlySet<Sym['kind']> = new Set<Sym['kind']>([
	'constant', 'variable', 'parameter', 'instance', 'action', 'table', 'enumMember', 'error', 'valueSet'
]);

function hasHeaderFields(symbol: Sym): boolean {
	const resolved = resolveAlias(symbol.type ?? { kind: 'unknown' });
	if (resolved.kind !== 'named' || resolved.symbol.kind !== 'struct') return false;
	return (resolved.symbol.memberOrder ?? []).some((field) => {
		const fieldType = resolveAlias(field.type ?? { kind: 'unknown' });
		return fieldType.kind === 'named' && fieldType.symbol.kind === 'header';
	});
}

function typeCompletions(scope: Scope): CompletionItem[] {
	const items: CompletionItem[] = [];

	for (const [name, symbol] of visibleSymbols(scope)) {
		if (!TYPE_KINDS.has(symbol.kind)) continue;
		items.push({
			label: name,
			kind: CompletionItemKind.Class,
			detail: symbol.kind,
			sortText: SORT.normal + name,
			documentation: documentationFor(symbol)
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
	'header', 'headerUnion', 'struct', 'enum', 'typedef', 'newtype', 'extern', 'typeParam'
]);

// ------------------------------------------------------------ declarations

function parserBodyCompletions(): CompletionItem[] {
	return [
		snippet('state', 'a parser state', 'state ${1:parse_name} {\n\tpacket.extract(hdr.${2:header});\n\ttransition ${3:accept};\n}', SORT.best),
		snippet('value_set', 'a parser value set', 'value_set<${1:bit<16>}>(${2:4}) ${3:name};', SORT.normal)
	];
}

function controlBodyCompletions(): CompletionItem[] {
	return [
		snippet('table', 'a match-action table',
			'table ${1:name} {\n\tkey = {\n\t\t${2:hdr.ipv4.dstAddr}: ${3|exact,lpm,ternary,range,optional|};\n\t}\n\tactions = {\n\t\t${4:forward};\n\t\tNoAction;\n\t}\n\tsize = ${5:1024};\n\tdefault_action = NoAction();\n}',
			SORT.best),
		snippet('action', 'an action', 'action ${1:name}(${2:bit<9> port}) {\n\t$0\n}', SORT.best),
		snippet('apply', 'the control body', 'apply {\n\t$0\n}', SORT.good),
		snippet('register', 'data-plane state', 'register<${1:bit<32>}>(${2:1024}) ${3:name};', SORT.normal)
	];
}

function statementCompletions(scope: Scope, control: ast.ControlDecl | undefined): CompletionItem[] {
	const items = valueCompletions(scope, { headersFirst: true });

	// Tables of the enclosing control, offered ready to apply.
	if (control) {
		for (const local of control.locals) {
			if (local.kind !== 'TableDecl') continue;
			items.push({
				label: `${local.name.text}.apply()`,
				kind: CompletionItemKind.Struct,
				detail: 'run this table',
				insertText: `${local.name.text}.apply();`,
				sortText: SORT.best + local.name.text
			});
		}
	}

	items.push(
		snippet('if', 'conditional', 'if (${1:condition}) {\n\t$0\n}', SORT.keyword),
		snippet('switch', 'branch on the action a table ran',
			'switch (${1:table_name}.apply().action_run) {\n\t${2:action_name}: {\n\t\t$0\n\t}\n\tdefault: {}\n}',
			SORT.keyword)
	);

	return items;
}

function topLevelCompletions(): CompletionItem[] {
	return [
		snippet('header', 'a header type', 'header ${1:name}_t {\n\tbit<${2:16}> ${3:field};\n}', SORT.best),
		snippet('struct', 'a struct type', 'struct ${1:name} {\n\t$0\n}', SORT.best),
		snippet('typedef', 'a type alias', 'typedef ${1:bit<48>} ${2:name}_t;', SORT.normal),
		snippet('const', 'a compile-time constant', 'const ${1:bit<16>} ${2:NAME} = ${3:0};', SORT.normal),
		snippet('parser', 'a parser block',
			'parser ${1:MyParser}(packet_in packet,\n                out headers hdr,\n                inout metadata meta,\n                inout standard_metadata_t standard_metadata) {\n\tstate start {\n\t\ttransition ${2:accept};\n\t}\n}',
			SORT.normal),
		snippet('control', 'a control block',
			'control ${1:MyControl}(inout headers hdr,\n                  inout metadata meta,\n                  inout standard_metadata_t standard_metadata) {\n\tapply {\n\t\t$0\n\t}\n}',
			SORT.normal),
		snippet('action', 'a top-level action', 'action ${1:name}() {\n\t$0\n}', SORT.normal)
	];
}

function annotations(): CompletionItem[] {
	const known: Array<[string, string, string?]> = [
		['name', 'override the control-plane name', 'name("${1:control_plane_name}")'],
		['hidden', 'hide from the control plane'],
		['tableonly', 'action may only be a table entry, never the default action'],
		['defaultonly', 'action may only be the default action'],
		['optional', 'parameter may be omitted'],
		['deprecated', 'mark as deprecated', 'deprecated("${1:use X instead}")'],
		['noWarn', 'suppress a compiler warning', 'noWarn("${1:unused}")'],
		['pure', 'extern function has no side effects'],
		['noSideEffects', 'extern function does not modify state'],
		['atomic', 'execute the block atomically'],
		['match', 'override the match kind of a key', 'match(${1:ternary})'],
		['priority', 'set an entry priority', 'priority(${1:1})']
	];

	return known.map(([label, detail, insertText], index) => ({
		label,
		kind: CompletionItemKind.Property,
		detail,
		...(insertText ? { insertText, insertTextFormat: InsertTextFormat.Snippet } : {}),
		sortText: SORT.normal + index.toString().padStart(2, '0')
	}));
}

function includePaths(
	system: boolean,
	prefix: string,
	searchPaths: readonly string[]
): CompletionItem[] {
	const items = new Map<string, CompletionItem>();
	const directory = prefix.includes('/') ? prefix.slice(0, prefix.lastIndexOf('/') + 1) : '';

	for (const searchPath of searchPaths) {
		let entries: fs.Dirent[];
		try {
			entries = fs.readdirSync(path.join(searchPath, directory), { withFileTypes: true });
		} catch {
			continue;
		}

		for (const entry of entries) {
			if (entry.isDirectory()) {
				const label = `${directory}${entry.name}/`;
				if (!items.has(label)) {
					items.set(label, {
						label,
						kind: CompletionItemKind.Folder,
						sortText: SORT.normal + label
					});
				}
				continue;
			}
			if (!entry.name.endsWith('.p4')) continue;
			const label = `${directory}${entry.name}`;
			if (!items.has(label)) {
				items.set(label, {
					label,
					kind: CompletionItemKind.File,
					detail: searchPath,
					sortText: SORT.best + label
				});
			}
		}
	}

	void system;
	return [...items.values()];
}

// --------------------------------------------------------------------- helpers

function snippet(label: string, detail: string, insertText: string, sortPrefix: string): CompletionItem {
	return {
		label,
		kind: CompletionItemKind.Snippet,
		detail,
		insertText,
		insertTextFormat: InsertTextFormat.Snippet,
		sortText: sortPrefix + label
	};
}

function valueKind(symbol: Sym): CompletionItemKind {
	switch (symbol.kind) {
		case 'constant': return CompletionItemKind.Constant;
		case 'variable': return CompletionItemKind.Variable;
		case 'parameter': return CompletionItemKind.Variable;
		case 'action': return CompletionItemKind.Function;
		case 'table': return CompletionItemKind.Struct;
		case 'instance': return CompletionItemKind.Module;
		case 'enumMember': return CompletionItemKind.EnumMember;
		case 'error': return CompletionItemKind.EnumMember;
		default: return CompletionItemKind.Value;
	}
}

function detailFor(symbol: Sym): string {
	if (symbol.kind === 'action' || symbol.kind === 'method') return signatureOf(symbol);
	if (symbol.kind === 'table') return 'table';
	const rendered = typeToString(symbol.type);
	return rendered === '?' ? symbol.kind : rendered;
}

function constantValueText(symbol: Sym): string {
	const node = symbol.node;
	if (node.kind === 'ConstDecl' && node.value?.kind === 'IntLiteral') {
		return ` = ${node.value.text}`;
	}
	if (node.kind === 'EnumMember' && node.value?.kind === 'IntLiteral') {
		return ` = ${node.value.text}`;
	}
	return '';
}

function documentationFor(symbol: Sym) {
	const parts: string[] = [];
	if (symbol.doc) parts.push(symbol.doc);

	const curated = curatedDoc(symbol.name, symbol.owner?.name);
	if (curated) {
		parts.push(curated.summary);
		if (curated.note) parts.push(curated.note);
	}

	if (parts.length === 0) return undefined;
	return { kind: MarkupKind.Markdown, value: parts.join('\n\n') };
}

function builtinDocumentation(name: string) {
	const doc = BUILTIN_METHOD_DOCS[name];
	if (!doc) return undefined;
	return {
		kind: MarkupKind.Markdown,
		value: doc.note ? `${doc.summary}\n\n${doc.note}` : doc.summary
	};
}

export type { CompletionContext };
