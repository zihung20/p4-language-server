import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	CURSOR,
	complete,
	diagnosticCodes,
	labels,
	markdownOf,
	ranked,
	program
} from '../../../helpers/featureFixture.js';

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
		const items = complete(src);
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
		const select = complete(parser(`        transition ${CURSOR}`)).find((item) => item.label === 'select')!;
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
		const offered = labels(withSelect(`            TYPE_IPV4: parse_ipv4;\n            ${CURSOR}`));
		assert.ok(!offered.includes('TYPE_IPV4'), 'an already-matched label should not be offered again');
		assert.ok(offered.includes('TYPE_MYTUNNEL'));
	});

	it('stops offering `default` once an arm already has one', () => {
		const offered = labels(withSelect(`            default: accept;\n            ${CURSOR}`));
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
		const order = ranked(withSelect(`            TYPE_IPV4: parse_ipv4;\n            TYPE_MYTUNNEL: ${CURSOR}`));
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

describe('pack documentation in completion', () => {
	it("shows the pack's docs.json text for an extern offered as a type", () => {
		const counter = complete(program(`const ${CURSOR}`)).find((item) => item.label === 'counter');
		assert.match(markdownOf(counter), /control plane reads/);
	});
});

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

	it('ranks a match kind the program declares after the common ones', () => {
		const source = program(`
match_kind { my_kind }
control C(inout headers hdr) {
    table t { key = { hdr.ipv4.dstAddr: ${CURSOR} } }
    apply { }
}`);
		const order = ranked(source);
		assert.ok(order.indexOf('exact') < order.indexOf('my_kind'));
	});

	it('offers actions not already listed, plus NoAction', () => {
		const offered = labels(control(`        actions = { drop; ${CURSOR} }`));
		assert.ok(offered.includes('ipv4_forward'));
		assert.equal(offered.filter((label) => label === 'NoAction').length, 1);
		assert.ok(!offered.includes('drop'), 'an action already listed should not be offered again');
	});

	it('offers only listed actions for default_action', () => {
		const offered = labels(control(`        actions = { drop; }\n        default_action = ${CURSOR}`));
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

describe('new names', () => {
	const control = (body: string) =>
		program(`
control MyIngress(inout headers hdr, inout metadata meta,
                  inout standard_metadata_t standard_metadata) {
${body}
    apply { }
}`);

	it('offers nothing after a keyword that declares a name', () => {
		// After `table ` the user types a name no one has used yet; templates here would insert `table table ...`.
		assert.deepEqual(labels(control(`    table ${CURSOR}`)), []);
		assert.deepEqual(labels(control(`    action ${CURSOR}`)), []);
		assert.deepEqual(labels(program(`header ${CURSOR}`)), []);
		assert.deepEqual(labels(program(`struct ${CURSOR}`)), []);
	});

	it('still offers the declaration templates at the start of a declaration', () => {
		assert.ok(labels(control(`    ${CURSOR}`)).includes('table'));
		assert.ok(labels(program(`${CURSOR}`)).includes('header'));
	});
});

describe('templates', () => {
	it('offers switch in a control but not in a parser state', () => {
		// A switch statement is allowed only in a control.
		const state = program(`
parser P(packet_in packet, out headers hdr, inout metadata meta, inout standard_metadata_t sm) {
    state start {
        ${CURSOR}
        transition accept;
    }
}`);
		assert.ok(!labels(state).includes('switch'));
		const apply = program(`
control C(inout headers hdr, inout metadata meta, inout standard_metadata_t sm) {
    apply { ${CURSOR} }
}`);
		assert.ok(labels(apply).includes('switch'));
	});

	it('offers an empty v1model program in an empty file that has no problems', () => {
		const template = complete(CURSOR).find((item) => item.label === 'v1model');
		assert.ok(template, 'a v1model template at the top level');
		assert.deepEqual(diagnosticCodes(String(template.insertText)), []);
	});
});
