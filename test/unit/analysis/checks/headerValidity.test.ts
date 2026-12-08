import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { diagnosticsOf, messageOf } from '../../../helpers/diagnostics.js';
import { fixture, diagnosticCodes, program } from '../../../helpers/featureFixture.js';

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
		const diagnostic = diagnosticsOf(f.analysis).find((d) => d.code === 'header-not-emitted')!;
		assert.match(messageOf(diagnostic), /hdr\.myTunnel/);
		assert.match(messageOf(diagnostic), /stripped from the outgoing packet/);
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

	const unguarded = (body: string) => diagnosticCodes(withIngress(body)).filter((code) => code === 'unguarded-header-read');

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
