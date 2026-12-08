import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeReferences } from '../../../server/src/features/references.js';
import { CURSOR, fixture, program } from '../../helpers/featureFixture.js';

describe('find references', () => {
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
});
