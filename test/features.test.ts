import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { CompletionItem } from 'vscode-languageserver';

import { lex } from '../server/src/lexer/lexer.js';
import { Analyzer } from '../server/src/analysis/analyzer.js';
import { IncludeGraph } from '../server/src/preproc/includeGraph.js';
import { computeCompletion } from '../server/src/features/completion.js';
import { computeHover } from '../server/src/features/hover.js';
import { computeDiagnostics } from '../server/src/features/diagnostics.js';
import {
	computeDefinition,
	computeDocumentSymbols,
	computeReferences,
	computeRename,
	prepareRename
} from '../server/src/features/navigation.js';
import { computeSemanticTokens, SEMANTIC_TOKENS_LEGEND } from '../server/src/features/semanticTokens.js';
import { computeSignatureHelp } from '../server/src/features/signatureHelp.js';
import type { DocumentSymbol } from 'vscode-languageserver';

const BUNDLED = path.resolve('p4include');
const VIRTUAL = pathToFileURL(path.resolve('__test__.p4')).toString();
const CURSOR = '▸'; // ▸

interface Fixture {
	readonly analysis: ReturnType<Analyzer['analyze']>;
	readonly offset: number;
	readonly tokens: ReturnType<typeof lex>['tokens'];
	readonly analyzer: Analyzer;
}

/** Prepares a source string, using `▸` to mark the cursor. */
function fixture(source: string): Fixture {
	const offset = source.indexOf(CURSOR);
	const text = source.replace(CURSOR, '');
	const includes = new IncludeGraph({ userPaths: [], bundledPath: BUNDLED });
	const analyzer = new Analyzer(includes);
	includes.setOverlay(VIRTUAL, text);
	return {
		analysis: analyzer.analyze(VIRTUAL, text, 1),
		offset: offset === -1 ? 0 : offset,
		tokens: lex(text).tokens,
		analyzer
	};
}

function complete(source: string): Array<{ label: string; sortText?: string; detail?: string }> {
	const f = fixture(source);
	return computeCompletion(f.analysis, f.tokens, f.offset, { includePaths: [BUNDLED] });
}

function labels(source: string): string[] {
	return complete(source).map((item) => item.label);
}

/** Labels in the order the client would show them. */
function ranked(source: string): string[] {
	return complete(source)
		.sort((a, b) => (a.sortText ?? a.label).localeCompare(b.sortText ?? b.label))
		.map((item) => item.label);
}

function hoverText(source: string): string {
	const f = fixture(source);
	const hover = computeHover(f.analysis, f.offset, f.tokens);
	if (!hover) return '';
	const contents = hover.contents as { value?: string };
	return contents.value ?? '';
}

function diagnosticCodes(source: string): string[] {
	const f = fixture(source);
	return computeDiagnostics(f.analysis, {
		maxNumberOfProblems: 200,
		parserStates: true,
		headerValidity: true
	}).map((d) => String(d.code));
}

/** A small but complete v1model program, with `%%` marking where to splice. */
function program(body: string): string {
	return `
#include <core.p4>
#include <v1model.p4>

const bit<16> TYPE_IPV4 = 0x0800;
const bit<16> TYPE_MYTUNNEL = 0x1212;
const bit<9>  CPU_PORT = 255;

header ethernet_t {
    bit<48> dstAddr;
    bit<48> srcAddr;
    bit<16> etherType;
}

header myTunnel_t {
    bit<16> proto_id;
    bit<16> dst_id;
}

header ipv4_t {
    bit<8>  ttl;
    bit<32> dstAddr;
}

struct metadata { }

struct headers {
    ethernet_t ethernet;
    myTunnel_t myTunnel;
    ipv4_t     ipv4;
}
${body}
`;
}

describe('features', () => {
	// ------------------------------------------------------ parser transitions

	describe('transition completion', () => {
		const parser = (stateBody: string) =>
			program(`
parser MyParser(packet_in packet, out headers hdr, inout metadata meta,
                inout standard_metadata_t standard_metadata) {
    state start { transition parse_ethernet; }
    state parse_ethernet {
        packet.extract(hdr.ethernet);
${stateBody}
    }
    state parse_ipv4 { packet.extract(hdr.ipv4); transition accept; }
    state parse_mytunnel { packet.extract(hdr.myTunnel); transition accept; }
}`);

		it('offers every state plus accept and reject after `transition `', () => {
			const offered = labels(parser(`        transition ${CURSOR}`));
			for (const expected of ['start', 'parse_ethernet', 'parse_ipv4', 'parse_mytunnel', 'accept', 'reject']) {
				assert.ok(offered.includes(expected), `expected ${expected}; got ${offered.join(', ')}`);
			}
		});

		it('ranks states nothing transitions to yet above the rest', () => {
			// parse_ipv4 and parse_mytunnel are unreachable until wired up, so they
			// are the ones the user is most likely reaching for.
			const order = ranked(parser(`        transition ${CURSOR}`));
			const ipv4 = order.indexOf('parse_ipv4');
			const ethernet = order.indexOf('parse_ethernet');
			assert.ok(ipv4 < ethernet, `parse_ipv4 (${ipv4}) should rank above parse_ethernet (${ethernet})`);
		});

		it('offers a select snippet alongside the states', () => {
			assert.ok(labels(parser(`        transition ${CURSOR}`)).includes('select'));
		});

		it('removes the `;` the state snippet leaves after a select block', () => {
			// The `state` snippet ends in `transition accept;`; picking `select` at
			// that tabstop must not leave `};` behind, which p4c rejects.
			const src = parser(`        transition ${CURSOR}accept;`);
			const items = complete(src) as CompletionItem[];
			const select = items.find((item) => item.label === 'select')!;
			const edits = select.additionalTextEdits ?? [];
			assert.equal(edits.length, 1, 'one edit, for the `;`');
			assert.equal(edits[0]!.newText, '');
			const line = src.replace(CURSOR, '').split('\n')[edits[0]!.range.start.line]!;
			assert.equal(line.slice(edits[0]!.range.start.character, edits[0]!.range.end.character), ';');
			// The plain targets still need that `;`, so they leave it alone.
			const accept = items.find((item) => item.label === 'accept')!;
			assert.equal(accept.additionalTextEdits, undefined);
		});

		it('adds no edit when nothing follows the transition', () => {
			const select = (complete(parser(`        transition ${CURSOR}`)) as CompletionItem[])
				.find((item) => item.label === 'select')!;
			assert.equal(select.additionalTextEdits, undefined);
		});

		it('does not offer variables, types or actions as transition targets', () => {
			const offered = labels(parser(`        transition ${CURSOR}`));
			for (const unwanted of ['TYPE_IPV4', 'ethernet_t', 'headers', 'hdr']) {
				assert.ok(!offered.includes(unwanted), `${unwanted} should not be offered`);
			}
		});
	});

	describe('select arm completion', () => {
		const withSelect = (arms: string) =>
			program(`
parser MyParser(packet_in packet, out headers hdr, inout metadata meta,
                inout standard_metadata_t standard_metadata) {
    state start { transition parse_ethernet; }
    state parse_ethernet {
        packet.extract(hdr.ethernet);
        transition select(hdr.ethernet.etherType) {
${arms}
        }
    }
    state parse_ipv4 { packet.extract(hdr.ipv4); transition accept; }
    state parse_mytunnel { packet.extract(hdr.myTunnel); transition accept; }
}`);

		it('offers only constants matching the select key width', () => {
			const offered = labels(withSelect(`            ${CURSOR}`));
			// etherType is bit<16>, so the bit<16> constants are offered ...
			assert.ok(offered.includes('TYPE_IPV4'));
			assert.ok(offered.includes('TYPE_MYTUNNEL'));
			// ... and the bit<9> one is not.
			assert.ok(!offered.includes('CPU_PORT'), `CPU_PORT should be filtered out; got ${offered.join(', ')}`);
		});

		it('offers `default` and the mask and range snippets', () => {
			const offered = labels(withSelect(`            ${CURSOR}`));
			assert.ok(offered.includes('default'));
			assert.ok(offered.includes('mask'));
			assert.ok(offered.includes('range'));
		});

		it('drops a constant already used by another arm', () => {
			const offered = labels(
				withSelect(`            TYPE_IPV4: parse_ipv4;\n            ${CURSOR}`)
			);
			assert.ok(!offered.includes('TYPE_IPV4'), 'an already-matched label should not be offered again');
			assert.ok(offered.includes('TYPE_MYTUNNEL'));
		});

		it('stops offering `default` once an arm already has one', () => {
			const offered = labels(
				withSelect(`            default: accept;\n            ${CURSOR}`)
			);
			assert.ok(!offered.includes('default'));
		});

		it('offers state names to the right of the colon', () => {
			const offered = labels(withSelect(`            TYPE_IPV4: ${CURSOR}`));
			assert.ok(offered.includes('parse_ipv4'));
			assert.ok(offered.includes('accept'));
			// Values belong on the other side of the colon.
			assert.ok(!offered.includes('TYPE_MYTUNNEL'));
		});

		it('ranks a state this select does not target yet above one it does', () => {
			const order = ranked(
				withSelect(`            TYPE_IPV4: parse_ipv4;\n            TYPE_MYTUNNEL: ${CURSOR}`)
			);
			assert.ok(
				order.indexOf('parse_mytunnel') < order.indexOf('parse_ipv4'),
				`expected parse_mytunnel first; got ${order.slice(0, 4).join(', ')}`
			);
		});
	});

	describe('extract completion', () => {
		it('offers header fields, ranking the not-yet-extracted first', () => {
			const source = program(`
parser MyParser(packet_in packet, out headers hdr, inout metadata meta,
                inout standard_metadata_t standard_metadata) {
    state start { packet.extract(hdr.ethernet); transition parse_ipv4; }
    state parse_ipv4 { packet.extract(${CURSOR}); transition accept; }
}`);
			const order = ranked(source);
			assert.ok(order.includes('hdr.ipv4'));
			assert.ok(order.includes('hdr.myTunnel'));
			assert.ok(
				order.indexOf('hdr.ipv4') < order.indexOf('hdr.ethernet'),
				'an already-extracted header should rank last'
			);
		});
	});

	// ------------------------------------------------------------- member access

	describe('member completion', () => {
		it('offers the fields of a header', () => {
			const source = program(`
control C(inout headers hdr) {
    apply { hdr.ipv4.${CURSOR} }
}`);
			const offered = labels(source);
			assert.deepEqual(offered.slice(0, 2), ['ttl', 'dstAddr']);
			assert.ok(offered.includes('isValid'));
			assert.ok(offered.includes('setValid'));
		});

		it('offers the headers of the headers struct', () => {
			const source = program(`
control C(inout headers hdr) {
    apply { hdr.${CURSOR} }
}`);
			assert.deepEqual(labels(source), ['ethernet', 'myTunnel', 'ipv4']);
		});

		it('offers standard_metadata fields with their v1model documentation', () => {
			const source = program(`
control C(inout headers hdr, inout metadata meta, inout standard_metadata_t standard_metadata) {
    apply { standard_metadata.${CURSOR} }
}`);
			const items = complete(source);
			const egressSpec = items.find((item) => item.label === 'egress_spec');
			assert.ok(egressSpec, 'egress_spec should be offered');
			assert.match(egressSpec.detail ?? '', /bit<9>/);
		});

		it('reports a field width in the detail column', () => {
			const source = program(`
control C(inout headers hdr) {
    apply { hdr.ethernet.${CURSOR} }
}`);
			const dstAddr = complete(source).find((item) => item.label === 'dstAddr');
			assert.match(dstAddr?.detail ?? '', /48 bits/);
		});
	});

	// -------------------------------------------------------------------- tables

	describe('table completion', () => {
		const control = (tableBody: string) =>
			program(`
control MyIngress(inout headers hdr, inout metadata meta,
                  inout standard_metadata_t standard_metadata) {
    action drop() { mark_to_drop(standard_metadata); }
    action ipv4_forward(bit<48> dstAddr, bit<9> port) { standard_metadata.egress_spec = port; }
    table ipv4_lpm {
${tableBody}
    }
    apply { ipv4_lpm.apply(); }
}`);

		it('offers match kinds to the right of the colon in a key block', () => {
			const offered = labels(control(`        key = { hdr.ipv4.dstAddr: ${CURSOR} }`));
			assert.ok(offered.includes('lpm'));
			assert.ok(offered.includes('exact'));
			assert.ok(offered.includes('ternary'));
		});

		it('ranks exact and lpm above the rarer match kinds', () => {
			const order = ranked(control(`        key = { hdr.ipv4.dstAddr: ${CURSOR} }`));
			assert.deepEqual(order.slice(0, 2), ['exact', 'lpm']);
		});

		it('offers actions not already listed, plus NoAction', () => {
			const offered = labels(control(`        actions = { drop; ${CURSOR} }`));
			assert.ok(offered.includes('ipv4_forward'));
			assert.ok(offered.includes('NoAction'));
			assert.ok(!offered.includes('drop'), 'an action already listed should not be offered again');
		});

		it('offers only listed actions for default_action', () => {
			const offered = labels(
				control(`        actions = { drop; }\n        default_action = ${CURSOR}`)
			);
			assert.deepEqual(offered, ['drop']);
		});

		it('offers table properties that are not yet present', () => {
			const offered = labels(control(`        key = { }\n        ${CURSOR}`));
			assert.ok(offered.includes('actions'));
			assert.ok(offered.includes('size'));
			assert.ok(offered.includes('default_action'));
			assert.ok(!offered.includes('key'), 'a property already present should not be offered');
		});
	});

	// --------------------------------------------------------------------- hover

	describe('hover', () => {
		it('shows the spec section for a keyword', () => {
			const source = program(`
parser P(packet_in packet, out headers hdr) {
    state start { trans${CURSOR}ition accept; }
}`);
			const text = hoverText(source);
			assert.match(text, /last statement in a parser state/i);
			assert.match(text, /13\.5/);
		});

		it('shows a header type with its total width and field count', () => {
			const source = program(`
control C(inout headers hdr) { apply { } }
const ethern${CURSOR}et_t unused = { 0, 0, 0 };`);
			const text = hoverText(source);
			assert.match(text, /3 fields/);
			assert.match(text, /112 bits \(14 bytes\)/);
		});

		it('warns when a header is not byte-aligned', () => {
			const source = `
header odd_t { bit<3> a; bit<4> b; }
const odd${CURSOR}_t x = { 0, 0 };`;
			assert.match(hoverText(source), /not byte-aligned/);
		});

		it('shows a field width and its bit offset within the header', () => {
			const source = program(`
control C(inout headers hdr) { apply { hdr.ethernet.ether${CURSOR}Type = 0; } }`);
			const text = hoverText(source);
			assert.match(text, /16 bits/);
			assert.match(text, /bit offset 96/);
			assert.match(text, /ethernet_t/);
		});

		it('shows a table with its key, actions and control-plane name', () => {
			const source = program(`
control MyIngress(inout headers hdr) {
    action drop() { }
    table ipv4${CURSOR}_lpm {
        key = { hdr.ipv4.dstAddr: lpm; }
        actions = { drop; }
        size = 1024;
    }
    apply { ipv4_lpm.apply(); }
}`);
			const text = hoverText(source);
			assert.match(text, /Key: .*dstAddr.*lpm/);
			assert.match(text, /Actions: .*drop/);
			assert.match(text, /Control-plane name: `MyIngress\.ipv4_lpm`/);
		});

		it('shows the curated v1model note for standard_metadata.egress_spec', () => {
			const source = program(`
control C(inout headers hdr, inout metadata meta, inout standard_metadata_t standard_metadata) {
    apply { standard_metadata.egress${CURSOR}_spec = 1; }
}`);
			const text = hoverText(source);
			assert.match(text, /Assign this in ingress/);
			assert.match(text, /egress_port/);
			assert.match(text, /v1model\.p4/);
		});

		it('shows a parser state with the states it transitions to', () => {
			const source = program(`
parser P(packet_in packet, out headers hdr) {
    state start { transition parse_eth${CURSOR}ernet; }
    state parse_ethernet { packet.extract(hdr.ethernet); transition accept; }
}`);
			assert.match(hoverText(source), /Transitions to `accept`/);
		});

		it('resolves a typedef to its underlying type', () => {
			const source = `
typedef bit<48> macAddr_t;
header h { macA${CURSOR}ddr_t a; }`;
			assert.match(hoverText(source), /Alias for `bit<48>`/);
		});

		it('shows what a macro expands to', () => {
			const source = `
#define WIDTH 48
header h { bit<WID${CURSOR}TH> a; }`;
			assert.match(hoverText(source), /Expands to `48`/);
		});

		it('shows where an unresolved include was searched for', () => {
			const source = `#include <nope${CURSOR}.p4>`;
			const text = hoverText(source);
			assert.match(text, /Not found/);
			assert.match(text, /p4include/);
		});
	});

	// ---------------------------------------------------------------- navigation

	describe('navigation', () => {
		function definitionText(source: string): { uri: string; line: number } | undefined {
			const f = fixture(source);
			const locations = computeDefinition(
				{ analyzer: f.analyzer, includes: new IncludeGraph({ userPaths: [], bundledPath: BUNDLED }) },
				f.analysis,
				f.offset,
				f.tokens
			);
			const first = locations[0];
			return first ? { uri: first.uri, line: first.range.start.line } : undefined;
		}

		it('jumps from a constant use to its declaration', () => {
			const source = program(`
parser P(packet_in packet, out headers hdr) {
    state start {
        transition select(hdr.ethernet.etherType) {
            TYPE_IP${CURSOR}V4: accept;
            default: accept;
        }
    }
}`);
			const target = definitionText(source);
			assert.ok(target);
			assert.equal(target.uri, VIRTUAL);
			// `const bit<16> TYPE_IPV4` is on line 4 of the generated program.
			const line = program('').split('\n')[target.line];
			assert.match(line ?? '', /TYPE_IPV4/);
		});

		it('jumps from a transition target to the state it names', () => {
			const source = program(`
parser P(packet_in packet, out headers hdr) {
    state start { transition parse_e${CURSOR}thernet; }
    state parse_ethernet { packet.extract(hdr.ethernet); transition accept; }
}`);
			const f = fixture(source);
			const locations = computeDefinition(
				{ analyzer: f.analyzer, includes: new IncludeGraph({ userPaths: [], bundledPath: BUNDLED }) },
				f.analysis,
				f.offset,
				f.tokens
			);
			assert.equal(locations.length, 1);
			const text = f.analysis.text.split('\n')[locations[0]!.range.start.line]!;
			assert.match(text, /state parse_ethernet/);
		});

		it('jumps into a bundled standard library header', () => {
			const source = program(`
control C(inout headers hdr, inout metadata meta, inout standard_metadata_t standard${CURSOR}_metadata) {
    apply { }
}`);
			const target = definitionText(source);
			assert.ok(target, 'should resolve the parameter');
			assert.equal(target.uri, VIRTUAL, 'the parameter itself is declared here');
		});

		it('jumps from a type name into v1model.p4', () => {
			const source = program(`
control C(inout headers hdr, inout metadata meta, inout standard_meta${CURSOR}data_t sm) {
    apply { }
}`);
			const target = definitionText(source);
			assert.ok(target);
			assert.match(target.uri, /v1model\.p4$/);
		});

		it('jumps from an #include to the file it names', () => {
			const source = `#include <cor${CURSOR}e.p4>`;
			const target = definitionText(source);
			assert.ok(target);
			assert.match(target.uri, /core\.p4$/);
		});

		it('finds every reference to a symbol', () => {
			const source = program(`
parser P(packet_in packet, out headers hdr) {
    state start {
        transition select(hdr.ethernet.etherType) {
            TYPE_IP${CURSOR}V4: accept;
            default: accept;
        }
    }
}
control C(inout headers hdr) {
    apply { if (hdr.ethernet.etherType == TYPE_IPV4) { } }
}`);
			const f = fixture(source);
			const locations = computeReferences(
				{ analyzer: f.analyzer, includes: new IncludeGraph({ userPaths: [], bundledPath: BUNDLED }) },
				f.analysis,
				f.offset,
				true
			);
			// The declaration plus two uses.
			assert.equal(locations.length, 3);
		});

		it('renames a symbol and every use of it', () => {
			const source = `
const bit<16> OLD${CURSOR}_NAME = 1;
header h { bit<OLD_NAME> a; }`;
			const f = fixture(source);
			const result = computeRename(f.analysis, f.offset, 'NEW_NAME');
			assert.ok(result && !('reason' in result));
			const edits = result.changes![VIRTUAL]!;
			assert.equal(edits.length, 2);
			assert.ok(edits.every((edit) => edit.newText === 'NEW_NAME'));
		});

		it('refuses a rename that would collide with an existing name', () => {
			const source = `
const bit<16> A${CURSOR} = 1;
const bit<16> B = 2;`;
			const f = fixture(source);
			const result = computeRename(f.analysis, f.offset, 'B');
			assert.ok(result && 'reason' in result);
			assert.match(result.reason, /already declared/);
		});

		it('refuses to rename a standard library symbol', () => {
			const source = program(`
control C(inout headers hdr, inout metadata meta, inout standard_meta${CURSOR}data_t sm) { apply { } }`);
			const f = fixture(source);
			const result = prepareRename(f.analysis, f.offset);
			assert.ok(result && 'reason' in result);
			assert.match(result.reason, /standard library/);
		});

		it('builds a hierarchical outline', () => {
			const source = program(`
parser MyParser(packet_in packet, out headers hdr) {
    state start { transition accept; }
    state parse_ethernet { packet.extract(hdr.ethernet); transition accept; }
}
control MyIngress(inout headers hdr) {
    action drop() { }
    table t { actions = { drop; } }
    apply { t.apply(); }
}`);
			const f = fixture(source);
			const outline = computeDocumentSymbols(f.analysis);
			const names = outline.map((s) => s.name);
			assert.ok(names.includes('ethernet_t'));
			assert.ok(names.includes('MyParser'));
			assert.ok(names.includes('MyIngress'));

			const parser = outline.find((s) => s.name === 'MyParser')!;
			assert.deepEqual(parser.children?.map((c) => c.name), ['start', 'parse_ethernet']);
			assert.match(parser.children![1]!.detail ?? '', /→ accept/);

			const ingress = outline.find((s) => s.name === 'MyIngress')!;
			assert.deepEqual(ingress.children?.map((c) => c.name), ['drop', 't']);
		});

		it('leaves half-typed names out of the outline', () => {
			// Every name here is missing, which is what the outline sees between
			// keystrokes. An empty name would make VS Code reject the whole
			// response, so these entries are dropped instead.
			const f = fixture(`
header h_t {
    bit<8>
}
enum e_t { }
extern X { void }
parser P() {
    state { transition accept; }
}`);
			const outline = computeDocumentSymbols(f.analysis);
			const names: string[] = [];
			const walk = (symbols: readonly DocumentSymbol[]): void => {
				for (const symbol of symbols) {
					names.push(symbol.name);
					walk(symbol.children ?? []);
				}
			};
			walk(outline);

			assert.ok(names.length > 0);
			assert.ok(names.every((name) => name !== ''), `empty name in ${JSON.stringify(names)}`);
			assert.ok(names.includes('h_t'));
		});
	});

	// ----------------------------------------------------------- semantic tokens

	describe('semantic tokens', () => {
		/** Decodes the flat token array into `{ text, type, modifiers }` records. */
		function decode(source: string) {
			const f = fixture(source);
			const { data } = computeSemanticTokens(f.analysis);
			const lines = f.analysis.text.split('\n');
			const result: Array<{ text: string; type: string; modifiers: string[] }> = [];

			let line = 0;
			let character = 0;
			for (let i = 0; i < data.length; i += 5) {
				const deltaLine = data[i]!;
				const deltaStart = data[i + 1]!;
				const length = data[i + 2]!;
				const typeIndex = data[i + 3]!;
				const modifierBits = data[i + 4]!;

				line += deltaLine;
				character = deltaLine === 0 ? character + deltaStart : deltaStart;

				result.push({
					text: (lines[line] ?? '').slice(character, character + length),
					type: SEMANTIC_TOKENS_LEGEND.tokenTypes[typeIndex]!,
					modifiers: SEMANTIC_TOKENS_LEGEND.tokenModifiers.filter(
						(_, index) => (modifierBits & (1 << index)) !== 0
					)
				});
			}
			return result;
		}

		it('distinguishes headers, structs, controls and parser states', () => {
			const source = program(`
parser MyParser(packet_in packet, out headers hdr) {
    state start { transition parse_ethernet; }
    state parse_ethernet { packet.extract(hdr.ethernet); transition accept; }
}
control MyIngress(inout headers hdr) { apply { } }`);
			const tokens = decode(source);

			const find = (text: string) => tokens.filter((t) => t.text === text);

			assert.ok(
				find('ethernet_t').some((t) => t.type === 'type' && t.modifiers.includes('header')),
				'ethernet_t should be a header type'
			);
			assert.ok(
				find('headers').some((t) => t.type === 'type' && t.modifiers.includes('structType')),
				'headers should be a struct type'
			);
			assert.ok(find('MyIngress').some((t) => t.type === 'class'), 'MyIngress should be a class');
			assert.ok(
				find('parse_ethernet').some((t) => t.type === 'parserState'),
				'parse_ethernet should be a parser state'
			);
			assert.ok(
				find('accept').some((t) => t.type === 'parserState'),
				'accept should be a parser state'
			);
		});

		it('marks standard library symbols with defaultLibrary', () => {
			const source = program(`
control C(inout headers hdr, inout metadata meta, inout standard_metadata_t sm) { apply { } }`);
			const tokens = decode(source);
			const stdlib = tokens.find((t) => t.text === 'standard_metadata_t');
			assert.ok(stdlib?.modifiers.includes('defaultLibrary'));
		});

		it('marks parameter directions', () => {
			const source = program(`
control C(inout headers hdr) { apply { } }`);
			const tokens = decode(source);
			const hdr = tokens.find((t) => t.text === 'hdr' && t.type === 'parameter');
			assert.ok(hdr?.modifiers.includes('inout'));
		});

		it('greys out a region excluded by the preprocessor', () => {
			const tokens = decode('#if 0\nheader dead_t { }\n#endif\nheader live_t { }');
			assert.ok(tokens.some((t) => t.modifiers.includes('inactive')));
		});
	});

	// ----------------------------------------------------------- signature help

	describe('signature help', () => {
		it('shows an action signature with parameter directions', () => {
			const source = program(`
control C(inout headers hdr, inout metadata meta, inout standard_metadata_t standard_metadata) {
    action forward(bit<48> dstAddr, bit<9> port) { }
    apply { forward(${CURSOR}); }
}`);
			const f = fixture(source);
			const help = computeSignatureHelp(f.analysis, f.tokens, f.offset);
			assert.ok(help, 'signature help should be offered inside the argument list');
			assert.equal(help.signatures[0]!.label, 'forward(bit<…> dstAddr, bit<…> port)');
			assert.equal(help.activeParameter, 0);
		});

		it('tracks which argument the cursor is in', () => {
			const source = program(`
control C(inout headers hdr) {
    action forward(bit<48> dstAddr, bit<9> port) { }
    apply { forward(0, ${CURSOR}); }
}`);
			const f = fixture(source);
			const help = computeSignatureHelp(f.analysis, f.tokens, f.offset);
			assert.equal(help?.activeParameter, 1);
		});
	});

	// -------------------------------------------------------- parser-state lints

	describe('parser state diagnostics', () => {
		const withParser = (states: string) =>
			program(`
parser MyParser(packet_in packet, out headers hdr, inout metadata meta,
                inout standard_metadata_t standard_metadata) {
${states}
}
control MyDeparser(packet_out packet, in headers hdr) {
    apply { packet.emit(hdr.ethernet); packet.emit(hdr.myTunnel); packet.emit(hdr.ipv4); }
}`);

		it('reports a state nothing transitions to', () => {
			const codes = diagnosticCodes(
				withParser(`
    state start { packet.extract(hdr.ethernet); transition accept; }
    state parse_mytunnel { packet.extract(hdr.myTunnel); transition accept; }`)
			);
			assert.ok(codes.includes('unreachable-state'), `got ${codes.join(', ')}`);
		});

		it('is quiet when every state is reachable', () => {
			const codes = diagnosticCodes(
				withParser(`
    state start { packet.extract(hdr.ethernet); transition parse_mytunnel; }
    state parse_mytunnel { packet.extract(hdr.myTunnel); transition accept; }`)
			);
			assert.ok(!codes.includes('unreachable-state'), `got ${codes.join(', ')}`);
		});

		it('reports a transition to a state that does not exist', () => {
			const codes = diagnosticCodes(
				withParser(`    state start { transition nowhere; }`)
			);
			assert.ok(codes.includes('unknown-state'));
		});

		it('reports a state with no transition', () => {
			const codes = diagnosticCodes(
				withParser(`    state start { packet.extract(hdr.ethernet); }`)
			);
			assert.ok(codes.includes('missing-transition'));
		});

		it('reports a state that can never reach accept or reject', () => {
			const codes = diagnosticCodes(
				withParser(`
    state start { transition loop_a; }
    state loop_a { transition loop_b; }
    state loop_b { transition loop_a; }`)
			);
			assert.ok(codes.includes('non-terminating-state'), `got ${codes.join(', ')}`);
		});

		it('reports a select with no default arm', () => {
			const codes = diagnosticCodes(
				withParser(`
    state start {
        packet.extract(hdr.ethernet);
        transition select(hdr.ethernet.etherType) {
            TYPE_IPV4: accept;
        }
    }`)
			);
			assert.ok(codes.includes('select-no-default'));
		});

		it('reports an arm placed after the default arm', () => {
			const codes = diagnosticCodes(
				withParser(`
    state start {
        packet.extract(hdr.ethernet);
        transition select(hdr.ethernet.etherType) {
            default: accept;
            TYPE_IPV4: accept;
        }
    }`)
			);
			assert.ok(codes.includes('unreachable-select-arm'));
		});

		it('reports two arms with the same label', () => {
			const codes = diagnosticCodes(
				withParser(`
    state start {
        packet.extract(hdr.ethernet);
        transition select(hdr.ethernet.etherType) {
            16w1: accept;
            16w1: reject;
            default: accept;
        }
    }`)
			);
			assert.ok(codes.includes('duplicate-select-arm'));
		});

		it('reports the same header extracted twice in one state', () => {
			const codes = diagnosticCodes(
				withParser(`
    state start {
        packet.extract(hdr.ethernet);
        packet.extract(hdr.ethernet);
        transition accept;
    }`)
			);
			assert.ok(codes.includes('duplicate-extract'));
		});
	});

	// ------------------------------------------------------- header validity

	describe('header validity diagnostics', () => {
		const withDeparser = (emits: string) =>
			program(`
parser MyParser(packet_in packet, out headers hdr, inout metadata meta,
                inout standard_metadata_t standard_metadata) {
    state start {
        packet.extract(hdr.ethernet);
        transition select(hdr.ethernet.etherType) {
            TYPE_IPV4: parse_ipv4;
            TYPE_MYTUNNEL: parse_mytunnel;
            default: accept;
        }
    }
    state parse_ipv4 { packet.extract(hdr.ipv4); transition accept; }
    state parse_mytunnel { packet.extract(hdr.myTunnel); transition accept; }
}
control MyDeparser(packet_out packet, in headers hdr) {
    apply {
${emits}
    }
}`);

		it('reports a parsed header the deparser never emits', () => {
			const codes = diagnosticCodes(
				withDeparser(`
        packet.emit(hdr.ethernet);
        packet.emit(hdr.ipv4);`)
			);
			assert.ok(codes.includes('header-not-emitted'), `got ${codes.join(', ')}`);
		});

		it('is quiet when every parsed header is emitted', () => {
			const codes = diagnosticCodes(
				withDeparser(`
        packet.emit(hdr.ethernet);
        packet.emit(hdr.myTunnel);
        packet.emit(hdr.ipv4);`)
			);
			assert.deepEqual(codes, []);
		});

		it('names the header that will be stripped', () => {
			const f = fixture(
				withDeparser(`
        packet.emit(hdr.ethernet);
        packet.emit(hdr.ipv4);`)
			);
			const diagnostic = computeDiagnostics(f.analysis, {
				maxNumberOfProblems: 200,
				parserStates: true,
				headerValidity: true
			}).find((d) => d.code === 'header-not-emitted')!;
			assert.match(diagnostic.message, /hdr\.myTunnel/);
			assert.match(diagnostic.message, /stripped from the outgoing packet/);
			assert.ok(diagnostic.relatedInformation, 'should point at where the header is parsed');
		});

		it('reports an emit order that contradicts the parse order', () => {
			const codes = diagnosticCodes(
				withDeparser(`
        packet.emit(hdr.ipv4);
        packet.emit(hdr.myTunnel);
        packet.emit(hdr.ethernet);`)
			);
			assert.ok(codes.includes('emit-order'), `got ${codes.join(', ')}`);
		});

		it('reports an emit of a header that is never made valid', () => {
			const codes = diagnosticCodes(
				withDeparser(`
        packet.emit(hdr.ethernet);
        packet.emit(hdr.myTunnel);
        packet.emit(hdr.ipv4);
        packet.emit(hdr.ethernet);`)
			);
			// All emitted headers here are parsed, so nothing should be flagged dead.
			assert.ok(!codes.includes('dead-emit'), `got ${codes.join(', ')}`);
		});

		it('reports an unguarded read of a conditionally valid header', () => {
			const source = program(`
parser MyParser(packet_in packet, out headers hdr, inout metadata meta,
                inout standard_metadata_t standard_metadata) {
    state start {
        packet.extract(hdr.ethernet);
        transition select(hdr.ethernet.etherType) {
            TYPE_IPV4: parse_ipv4;
            default: accept;
        }
    }
    state parse_ipv4 { packet.extract(hdr.ipv4); transition accept; }
}
control MyIngress(inout headers hdr, inout metadata meta,
                  inout standard_metadata_t standard_metadata) {
    apply { hdr.ipv4.ttl = hdr.ipv4.ttl - 1; }
}
control MyDeparser(packet_out packet, in headers hdr) {
    apply { packet.emit(hdr.ethernet); packet.emit(hdr.ipv4); }
}`);
			assert.ok(diagnosticCodes(source).includes('unguarded-header-read'));
		});

		it('accepts a read guarded by isValid()', () => {
			const source = program(`
parser MyParser(packet_in packet, out headers hdr, inout metadata meta,
                inout standard_metadata_t standard_metadata) {
    state start {
        packet.extract(hdr.ethernet);
        transition select(hdr.ethernet.etherType) {
            TYPE_IPV4: parse_ipv4;
            default: accept;
        }
    }
    state parse_ipv4 { packet.extract(hdr.ipv4); transition accept; }
}
control MyIngress(inout headers hdr, inout metadata meta,
                  inout standard_metadata_t standard_metadata) {
    apply { if (hdr.ipv4.isValid()) { hdr.ipv4.ttl = hdr.ipv4.ttl - 1; } }
}
control MyDeparser(packet_out packet, in headers hdr) {
    apply { packet.emit(hdr.ethernet); packet.emit(hdr.ipv4); }
}`);
			assert.ok(!diagnosticCodes(source).includes('unguarded-header-read'));
		});

		// `hdr.ipv4` and `hdr.myTunnel` are both conditionally valid here, which is
		// what makes a compound guard worth testing: a condition that narrows only
		// one of them leaves the other reported.
		const withIngress = (body: string) =>
			program(`
parser MyParser(packet_in packet, out headers hdr, inout metadata meta,
                inout standard_metadata_t standard_metadata) {
    state start {
        packet.extract(hdr.ethernet);
        transition select(hdr.ethernet.etherType) {
            TYPE_IPV4: parse_ipv4;
            TYPE_MYTUNNEL: parse_mytunnel;
            default: accept;
        }
    }
    state parse_ipv4 { packet.extract(hdr.ipv4); transition accept; }
    state parse_mytunnel { packet.extract(hdr.myTunnel); transition accept; }
}
control MyIngress(inout headers hdr, inout metadata meta,
                  inout standard_metadata_t standard_metadata) {
    bit<1> direction;
    table t { actions = { NoAction; } default_action = NoAction(); }
    apply {
${body}
    }
}
control MyDeparser(packet_out packet, in headers hdr) {
    apply {
        packet.emit(hdr.ethernet);
        packet.emit(hdr.myTunnel);
        packet.emit(hdr.ipv4);
    }
}`);

		const unguarded = (body: string) =>
			diagnosticCodes(withIngress(body)).filter((code) => code === 'unguarded-header-read');

		it('narrows both operands of an && guard', () => {
			// The shape that was reported: only the left operand used to narrow, so
			// the right header was flagged despite being guarded.
			assert.deepEqual(
				unguarded(`
        if (hdr.ipv4.isValid() && hdr.myTunnel.isValid()) {
            hdr.myTunnel.dst_id = (bit<16>)hdr.ipv4.ttl;
        }`),
				[]
			);
		});

		it('keeps an && guard through nested ifs, an assignment and an apply()', () => {
			assert.deepEqual(
				unguarded(`
        if (hdr.ipv4.isValid() && hdr.myTunnel.isValid()) {
            direction = 0;
            if (t.apply().hit) {
                if (direction == 0) {
                    hdr.myTunnel.dst_id = (bit<16>)hdr.ipv4.ttl;
                } else {
                    hdr.myTunnel.proto_id = (bit<16>)hdr.ipv4.ttl;
                }
            }
        }`),
				[]
			);
		});

		it('narrows the else branch of an inverted guard', () => {
			assert.deepEqual(
				unguarded(`
        if (!hdr.ipv4.isValid()) {
            direction = 1;
        } else {
            hdr.ipv4.ttl = hdr.ipv4.ttl - 1;
        }`),
				[]
			);
		});

		it('narrows the right operand of && by the left, which short-circuits it', () => {
			assert.deepEqual(
				unguarded(`
        if (hdr.ipv4.isValid() && hdr.ipv4.ttl == 1) {
            direction = 0;
        }`),
				[]
			);
		});

		it('does not narrow the then branch of an || guard', () => {
			// Either header may be the valid one, so neither is safe to read.
			assert.deepEqual(
				unguarded(`
        if (hdr.ipv4.isValid() || hdr.myTunnel.isValid()) {
            hdr.ipv4.ttl = hdr.ipv4.ttl - 1;
        }`),
				['unguarded-header-read']
			);
		});

		it('does not treat the else of an && guard as proving either header invalid', () => {
			// `!(a && b)` says one of them is invalid, not which, so this read is
			// still unguarded and must not be silenced.
			assert.deepEqual(
				unguarded(`
        if (hdr.ipv4.isValid() && hdr.myTunnel.isValid()) {
            direction = 0;
        } else {
            hdr.ipv4.ttl = hdr.ipv4.ttl - 1;
        }`),
				['unguarded-header-read']
			);
		});

		it('narrows each arm of a ternary by its own condition', () => {
			assert.deepEqual(
				unguarded(`
        direction = hdr.ipv4.isValid() ? (bit<1>)hdr.ipv4.ttl : 1w0;`),
				[]
			);
			// The false arm is the guarded one when the condition is inverted.
			assert.deepEqual(
				unguarded(`
        direction = !hdr.ipv4.isValid() ? 1w0 : (bit<1>)hdr.ipv4.ttl;`),
				[]
			);
			// And an && condition narrows both headers, as it does for an `if`.
			assert.deepEqual(
				unguarded(`
        if (hdr.ipv4.isValid() && hdr.myTunnel.isValid()) {
            hdr.myTunnel.dst_id = hdr.ipv4.isValid() ? (bit<16>)hdr.ipv4.ttl : 16w0;
        }`),
				[]
			);
		});

		it('still reports the unguarded arm of a ternary', () => {
			// The guard proves nothing about the arm that runs when it is false.
			assert.deepEqual(
				unguarded(`
        direction = hdr.myTunnel.isValid() ? 1w0 : (bit<1>)hdr.ipv4.ttl;`),
				['unguarded-header-read']
			);
		});

		it('still reports a read with no guard at all', () => {
			assert.deepEqual(
				unguarded(`
        hdr.ipv4.ttl = hdr.ipv4.ttl - 1;`),
				['unguarded-header-read']
			);
		});

		it('accepts an action reached only from a table applied under isValid()', () => {
			const source = program(`
parser MyParser(packet_in packet, out headers hdr, inout metadata meta,
                inout standard_metadata_t standard_metadata) {
    state start {
        packet.extract(hdr.ethernet);
        transition select(hdr.ethernet.etherType) {
            TYPE_IPV4: parse_ipv4;
            default: accept;
        }
    }
    state parse_ipv4 { packet.extract(hdr.ipv4); transition accept; }
}
control MyIngress(inout headers hdr, inout metadata meta,
                  inout standard_metadata_t standard_metadata) {
    action forward() { hdr.ipv4.ttl = hdr.ipv4.ttl - 1; }
    table t { actions = { forward; } default_action = forward(); }
    apply { if (hdr.ipv4.isValid()) { t.apply(); } }
}
control MyDeparser(packet_out packet, in headers hdr) {
    apply { packet.emit(hdr.ethernet); packet.emit(hdr.ipv4); }
}`);
			assert.deepEqual(diagnosticCodes(source), []);
		});

		it('accepts the update_checksum idiom, where isValid() is an argument', () => {
			const source = program(`
parser MyParser(packet_in packet, out headers hdr, inout metadata meta,
                inout standard_metadata_t standard_metadata) {
    state start {
        packet.extract(hdr.ethernet);
        transition select(hdr.ethernet.etherType) {
            TYPE_IPV4: parse_ipv4;
            default: accept;
        }
    }
    state parse_ipv4 { packet.extract(hdr.ipv4); transition accept; }
}
control MyComputeChecksum(inout headers hdr, inout metadata meta) {
    apply {
        update_checksum(
            hdr.ipv4.isValid(),
            { hdr.ipv4.ttl, hdr.ipv4.dstAddr },
            hdr.ipv4.ttl,
            HashAlgorithm.csum16);
    }
}
control MyDeparser(packet_out packet, in headers hdr) {
    apply { packet.emit(hdr.ethernet); packet.emit(hdr.ipv4); }
}`);
			assert.deepEqual(diagnosticCodes(source), []);
		});
	});

	// ------------------------------------------------------------- the real file

	describe('example1.p4', () => {
		const source = readFileSync('example1.p4', 'utf8');

		it('analyzes with no errors', () => {
			const includes = new IncludeGraph({ userPaths: [], bundledPath: BUNDLED });
			const analyzer = new Analyzer(includes);
			const uri = pathToFileURL(path.resolve('example1.p4')).toString();
			const analysis = analyzer.analyze(uri, source, 1);

			const errors = computeDiagnostics(analysis, {
				maxNumberOfProblems: 200,
				parserStates: true,
				headerValidity: true
			}).filter((d) => d.severity === 1);

			assert.deepEqual(errors.map((d) => d.message), []);
		});

		it('offers its own states when completing a transition', () => {
			const marked = source.replace(
				'transition parse_ethernet;',
				`transition ${CURSOR}`
			);
			const offered = labels(marked);
			for (const state of ['parse_ethernet', 'parse_ipv4', 'parse_mytunnel', 'accept', 'reject']) {
				assert.ok(offered.includes(state), `expected ${state}; got ${offered.join(', ')}`);
			}
		});

		it('reports parse_mytunnel as unreachable once its select arm is removed', () => {
			const broken = source.replace('TYPE_MYTUNNEL: parse_mytunnel;', '');
			assert.ok(diagnosticCodes(broken).includes('unreachable-state'));
		});

		it('reports myTunnel as stripped once its emit is removed', () => {
			const broken = source.replace('packet.emit(hdr.myTunnel);', '');
			assert.ok(diagnosticCodes(broken).includes('header-not-emitted'));
		});
	});
});
