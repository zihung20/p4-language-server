import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeRename, prepareRename } from '../../../server/src/features/rename.js';
import { VIRTUAL } from '../../helpers/analyze.js';
import { CURSOR, fixture, program } from '../../helpers/featureFixture.js';

describe('rename', () => {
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

	for (const newName of ['control', 'apply', '_']) {
		it(`refuses to rename to the reserved word ${newName}`, () => {
			const f = fixture(`const bit<16> A${CURSOR} = 1;`);
			const result = computeRename([f.analysis], f, newName);
			assert.ok(result && 'reason' in result);
			assert.match(result.reason, /not a valid P4 identifier/);
		});
	}

	it('refuses to rename a standard library symbol', () => {
		const source = program(`
control C(inout headers hdr, inout metadata meta, inout standard_meta${CURSOR}data_t sm) { apply { } }`);
		const f = fixture(source);
		const result = prepareRename(f);
		assert.ok(result && 'reason' in result);
		assert.match(result.reason, /library or pack file/);
	});
});
