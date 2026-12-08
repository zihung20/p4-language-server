import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { diagnosticCodes, program } from '../../../../helpers/featureFixture.js';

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
		const codes = diagnosticCodes(withParser(`    state start { transition nowhere; }`));
		assert.ok(codes.includes('unknown-state'));
	});

	it('reports a state with no transition', () => {
		const codes = diagnosticCodes(withParser(`    state start { packet.extract(hdr.ethernet); }`));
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
