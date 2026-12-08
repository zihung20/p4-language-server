import { CompletionItemKind, InsertTextFormat, type CompletionItem } from 'vscode-languageserver';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type * as ast from '../../parser/ast/index.js';
import type { Analysis } from '../../analysis/analyzer.js';
import { type Scope } from '../../analysis/model.js';
import { valueCompletions } from './values.js';
import { SORT, snippet } from './items.js';

export function parserBodyCompletions(): CompletionItem[] {
	return [
		snippet(
			'state',
			'a parser state',
			'state ${1:parse_name} {\n\tpacket.extract(hdr.${2:header});\n\ttransition ${3:accept};\n}',
			SORT.best
		),
		snippet('value_set', 'a parser value set', 'value_set<${1:bit<16>}>(${2:4}) ${3:name};', SORT.normal)
	];
}

export function controlBodyCompletions(): CompletionItem[] {
	return [
		snippet(
			'table',
			'a match-action table',
			'table ${1:name} {\n\tkey = {\n\t\t${2:hdr.ipv4.dstAddr}: ${3|exact,lpm,ternary,range,optional|};\n\t}\n\tactions = {\n\t\t${4:forward};\n\t\tNoAction;\n\t}\n\tsize = ${5:1024};\n\tdefault_action = NoAction();\n}',
			SORT.best
		),
		snippet('action', 'an action', 'action ${1:name}(${2:bit<9> port}) {\n\t$0\n}', SORT.best),
		snippet('apply', 'the control body', 'apply {\n\t$0\n}', SORT.good),
		snippet('register', 'data-plane state', 'register<${1:bit<32>}>(${2:1024}) ${3:name};', SORT.normal)
	];
}

export function statementCompletions(scope: Scope, control: ast.ControlDecl | undefined): CompletionItem[] {
	const items = valueCompletions(scope, { headersFirst: true });

	// Tables of the enclosing control, offered ready to apply.
	if (control) {
		for (const local of control.locals) {
			if (local.kind !== 'TableDecl') {
				continue;
			}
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
		snippet(
			'switch',
			'branch on the action a table ran',
			'switch (${1:table_name}.apply().action_run) {\n\t${2:action_name}: {\n\t\t$0\n\t}\n\tdefault: {}\n}',
			SORT.keyword
		)
	);

	return items;
}

export function topLevelCompletions(): CompletionItem[] {
	return [
		snippet('header', 'a header type', 'header ${1:name}_t {\n\tbit<${2:16}> ${3:field};\n}', SORT.best),
		snippet('struct', 'a struct type', 'struct ${1:name} {\n\t$0\n}', SORT.best),
		snippet('typedef', 'a type alias', 'typedef ${1:bit<48>} ${2:name}_t;', SORT.normal),
		snippet('const', 'a compile-time constant', 'const ${1:bit<16>} ${2:NAME} = ${3:0};', SORT.normal),
		snippet(
			'parser',
			'a parser block',
			'parser ${1:MyParser}(packet_in packet,\n                out headers hdr,\n                inout metadata meta,\n                inout standard_metadata_t standard_metadata) {\n\tstate start {\n\t\ttransition ${2:accept};\n\t}\n}',
			SORT.normal
		),
		snippet(
			'control',
			'a control block',
			'control ${1:MyControl}(inout headers hdr,\n                  inout metadata meta,\n                  inout standard_metadata_t standard_metadata) {\n\tapply {\n\t\t$0\n\t}\n}',
			SORT.normal
		),
		snippet('action', 'a top-level action', 'action ${1:name}() {\n\t$0\n}', SORT.normal)
	];
}

export function annotations(analysis: Analysis): CompletionItem[] {
	const packAnnotations = (analysis.unit.spec.pack?.annotations ?? []).map((a): [string, string, string?] => [
		a.name,
		a.description,
		a.snippet
	]);
	const known: Array<[string, string, string?]> = [
		...packAnnotations,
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

/** Files and folders under `prefix` in each search path, after `#include <` or `#include "`. */
export function includeFileCompletions(prefix: string, searchPaths: readonly string[]): CompletionItem[] {
	const directory = prefix.includes('/') ? prefix.slice(0, prefix.lastIndexOf('/') + 1) : '';
	const items = new Map<string, CompletionItem>();
	for (const searchPath of searchPaths) {
		for (const entry of readDirectory(path.join(searchPath, directory))) {
			const item = includeItem(entry, directory, searchPath);
			// The first search path wins, as it does for the compiler.
			if (item && !items.has(item.label)) {
				items.set(item.label, item);
			}
		}
	}
	return [...items.values()];
}

function readDirectory(directory: string): fs.Dirent[] {
	try {
		return fs.readdirSync(directory, { withFileTypes: true });
	} catch {
		return [];
	}
}

function includeItem(entry: fs.Dirent, directory: string, searchPath: string): CompletionItem | undefined {
	if (entry.isDirectory()) {
		const label = `${directory}${entry.name}/`;
		return { label, kind: CompletionItemKind.Folder, sortText: SORT.normal + label };
	}
	if (!entry.name.endsWith('.p4')) {
		return undefined;
	}
	const label = `${directory}${entry.name}`;
	return { label, kind: CompletionItemKind.File, detail: searchPath, sortText: SORT.best + label };
}
