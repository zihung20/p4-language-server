import { CompletionItemKind, type CompletionItem } from 'vscode-languageserver';
import type { Analysis, ast, Scope } from '../../frontend/index.js';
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

export function statementCompletions(
	analysis: Analysis,
	scope: Scope,
	control: ast.ControlDecl | undefined
): CompletionItem[] {
	const items = valueCompletions(analysis, scope, { headersFirst: true });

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

	items.push(snippet('if', 'conditional', 'if (${1:condition}) {\n\t$0\n}', SORT.keyword));
	if (control) {
		items.push(
			snippet(
				'switch',
				'branch on the action a table ran',
				'switch (${1:table_name}.apply().action_run) {\n\t${2:action_name}: {\n\t\t$0\n\t}\n\tdefault: {}\n}',
				SORT.keyword
			)
		);
	}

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
		snippet('action', 'a top-level action', 'action ${1:name}() {\n\t$0\n}', SORT.normal),
		snippet('v1model', 'an empty V1Switch (bmv2) program', V1MODEL_PROGRAM, SORT.snippet)
	];
}

/** A v1model control, its parameters lined up under the first one. */
function v1modelControl(name: string): string {
	const head = `control ${name}(`;
	const indent = ' '.repeat(head.length);
	return `${head}inout headers hdr,\n${indent}inout metadata meta,\n${indent}inout standard_metadata_t standard_metadata) {\n\tapply { }\n}`;
}

const V1MODEL_PROGRAM = [
	'#include <core.p4>',
	'#include <v1model.p4>',
	'',
	'struct metadata { }',
	'',
	'struct headers { }',
	'',
	'parser MyParser(packet_in packet,',
	'                out headers hdr,',
	'                inout metadata meta,',
	'                inout standard_metadata_t standard_metadata) {',
	'\tstate start {',
	'\t\ttransition accept;',
	'\t}',
	'}',
	'',
	'control MyVerifyChecksum(inout headers hdr, inout metadata meta) {',
	'\tapply { }',
	'}',
	'',
	v1modelControl('MyIngress'),
	'',
	v1modelControl('MyEgress'),
	'',
	'control MyComputeChecksum(inout headers hdr, inout metadata meta) {',
	'\tapply { }',
	'}',
	'',
	'control MyDeparser(packet_out packet, in headers hdr) {',
	'\tapply { }',
	'}',
	'',
	'V1Switch(MyParser(), MyVerifyChecksum(), MyIngress(), MyEgress(), MyComputeChecksum(), MyDeparser()) main;',
	''
].join('\n');
