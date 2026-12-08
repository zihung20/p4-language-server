import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CURSOR, hoverText, program } from '../../../helpers/featureFixture.js';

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

	// #region docs-example
	it('shows a field width and its bit offset within the header', () => {
		const source = program(`
control C(inout headers hdr) { apply { hdr.ethernet.ether${CURSOR}Type = 0; } }`);
		const text = hoverText(source);
		assert.match(text, /16 bits/);
		assert.match(text, /bit offset 96/);
		assert.match(text, /ethernet_t/);
	});
	// #endregion docs-example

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

	it('shows what a macro expands to in a file with includes', () => {
		const source = program(`
#define WIDTH 48
header h { bit<WID${CURSOR}TH> a; }`);
		assert.match(hoverText(source), /Expands to `48`/);
	});

	it('shows where an unresolved include was searched for', () => {
		const source = `#include <nope${CURSOR}.p4>`;
		const text = hoverText(source);
		assert.match(text, /Not found/);
		assert.match(text, /packs\/core/);
	});
});
