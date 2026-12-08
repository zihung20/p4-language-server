import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeDefinition } from '../../../server/src/features/definition.js';
import { computeDocumentSymbols } from '../../../server/src/features/outline.js';
import { computeReferences } from '../../../server/src/features/references.js';
import { computeRename, prepareRename } from '../../../server/src/features/rename.js';
import type { DocumentSymbol } from 'vscode-languageserver';
import { VIRTUAL, CURSOR, fixture, program } from '../../helpers/featureFixture.js';

describe('navigation', () => {
	function definitionText(source: string): { uri: string; line: number } | undefined {
		const f = fixture(source);
		const locations = computeDefinition(f);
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
		const locations = computeDefinition(f);
		assert.equal(locations.length, 1);
		const text = f.analysis.unit.text.split('\n')[locations[0]!.range.start.line]!;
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
		const locations = computeReferences([f.analysis], f, true);
		// The declaration plus two uses.
		assert.equal(locations.length, 3);
	});

	it('renames a symbol and every use of it', () => {
		const source = `
const bit<16> OLD${CURSOR}_NAME = 1;
header h { bit<OLD_NAME> a; }`;
		const f = fixture(source);
		const result = computeRename([f.analysis], f, 'NEW_NAME');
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
		const result = computeRename([f.analysis], f, 'B');
		assert.ok(result && 'reason' in result);
		assert.match(result.reason, /already declared/);
	});

	it('refuses to rename a standard library symbol', () => {
		const source = program(`
control C(inout headers hdr, inout metadata meta, inout standard_meta${CURSOR}data_t sm) { apply { } }`);
		const f = fixture(source);
		const result = prepareRename(f);
		assert.ok(result && 'reason' in result);
		assert.match(result.reason, /library or pack file/);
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
		const outline = computeDocumentSymbols(f.analysis, VIRTUAL);
		const names = outline.map((s) => s.name);
		assert.ok(names.includes('ethernet_t'));
		assert.ok(names.includes('MyParser'));
		assert.ok(names.includes('MyIngress'));

		const parser = outline.find((s) => s.name === 'MyParser')!;
		assert.deepEqual(
			parser.children?.map((c) => c.name),
			['start', 'parse_ethernet']
		);
		assert.match(parser.children![1]!.detail ?? '', /→ accept/);

		const ingress = outline.find((s) => s.name === 'MyIngress')!;
		assert.deepEqual(
			ingress.children?.map((c) => c.name),
			['drop', 't']
		);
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
		const outline = computeDocumentSymbols(f.analysis, VIRTUAL);
		const names: string[] = [];
		const walk = (symbols: readonly DocumentSymbol[]): void => {
			for (const symbol of symbols) {
				names.push(symbol.name);
				walk(symbol.children ?? []);
			}
		};
		walk(outline);

		assert.ok(names.length > 0);
		assert.ok(
			names.every((name) => name !== ''),
			`empty name in ${JSON.stringify(names)}`
		);
		assert.ok(names.includes('h_t'));
	});
});
