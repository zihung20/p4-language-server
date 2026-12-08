import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeSignatureHelp } from '../../../server/src/features/signatureHelp.js';
import { CURSOR, fixture, program } from '../../helpers/featureFixture.js';

describe('signature help', () => {
	it('shows an action signature with parameter directions', () => {
		const source = program(`
control C(inout headers hdr, inout metadata meta, inout standard_metadata_t standard_metadata) {
    action forward(bit<48> dstAddr, bit<9> port) { }
    apply { forward(${CURSOR}); }
}`);
		const f = fixture(source);
		const help = computeSignatureHelp(f);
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
		const help = computeSignatureHelp(f);
		assert.equal(help?.activeParameter, 1);
	});
});
