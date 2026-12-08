import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeDefinition } from '../../../server/src/features/definition.js';
import { VIRTUAL } from '../../helpers/analyze.js';
import { CURSOR, fixture, program } from '../../helpers/featureFixture.js';

describe('go to definition', () => {
	function firstDefinition(source: string): { uri: string; line: number } | undefined {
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
		const target = firstDefinition(source);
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

	it('jumps from a parameter name to its own declaration', () => {
		const source = program(`
control C(inout headers hdr, inout metadata meta, inout standard_metadata_t standard${CURSOR}_metadata) {
    apply { }
}`);
		const target = firstDefinition(source);
		assert.ok(target, 'should resolve the parameter');
		assert.equal(target.uri, VIRTUAL);
	});

	it('jumps from a type name into v1model.p4', () => {
		const source = program(`
control C(inout headers hdr, inout metadata meta, inout standard_meta${CURSOR}data_t sm) {
    apply { }
}`);
		const target = firstDefinition(source);
		assert.ok(target);
		assert.match(target.uri, /v1model\.p4$/);
	});

	it('jumps from a macro use to its #define', () => {
		const source = program(`
#define WIDTH 48
header h { bit<WID${CURSOR}TH> a; }`);
		const target = firstDefinition(source);
		assert.ok(target);
		assert.equal(target.uri, VIRTUAL);
		assert.match(source.split('\n')[target.line] ?? '', /#define WIDTH/);
	});

	it('jumps from an #include to the file it names', () => {
		const source = `#include <cor${CURSOR}e.p4>`;
		const target = firstDefinition(source);
		assert.ok(target);
		assert.match(target.uri, /core\.p4$/);
	});
});
