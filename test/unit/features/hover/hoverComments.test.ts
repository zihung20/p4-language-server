import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CURSOR, hoverText } from '../../../helpers/featureFixture.js';

// Like clangd, hover shows the comment written directly above a declaration, whatever its style.
const withComment = (comment: string): string => `
header arp_t { bit<16> op; }
struct headers {
${comment}
    arp_t arp;
}
control C(inout headers hdr) { apply { hdr.a${CURSOR}rp.op = 1; } }`;

describe('hover shows the comment above a declaration', () => {
	it('a plain // comment above a struct field', () => {
		assert.match(hoverText(withComment('    // the ARP request being answered')), /the ARP request being answered/);
	});

	it('several // lines, joined in order', () => {
		const text = hoverText(withComment('    // first line\n    // second line'));
		assert.match(text, /first line\nsecond line/);
	});

	it('a /* */ block comment', () => {
		assert.match(hoverText(withComment('    /* the ARP request */')), /the ARP request/);
	});

	it('a /// doc comment, as before', () => {
		assert.match(hoverText(withComment('    /// the ARP request')), /the ARP request/);
	});

	it('not a comment separated from the declaration by a blank line', () => {
		assert.doesNotMatch(hoverText(withComment('    // section heading\n')), /section heading/);
	});

	it('not a comment that ends a line of code above', () => {
		const source = `
header arp_t { bit<16> op; }
struct headers {
    bit<8> pad; // the padding
    arp_t arp;
}
control C(inout headers hdr) { apply { hdr.a${CURSOR}rp.op = 1; } }`;
		assert.doesNotMatch(hoverText(source), /the padding/);
	});

	it('not the continuation of a comment that ends a line of code above', () => {
		const source = `
header arp_t { bit<16> op; }
struct headers {
    bit<8> pad;      // the padding,
                     // kept for alignment
    arp_t arp;
}
control C(inout headers hdr) { apply { hdr.a${CURSOR}rp.op = 1; } }`;
		assert.doesNotMatch(hoverText(source), /alignment/);
	});

	it('right under the declaration, before facts such as the width', () => {
		const text = hoverText(withComment('    // the ARP request'));
		assert.ok(text.indexOf('the ARP request') < text.indexOf('bits'), text);
	});

	it('without banner lines made of dashes', () => {
		const text = hoverText(withComment('    // ------\n    // ARP\n    // ------'));
		assert.match(text, /ARP/);
		assert.doesNotMatch(text, /---/);
	});
});
