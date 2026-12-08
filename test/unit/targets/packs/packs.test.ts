import assert from 'node:assert/strict';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { PackRegistry } from '../../../../server/src/targets/packs/index.js';

const FOLDER = path.resolve('test/fixtures/packs');

describe('pack rules.js', () => {
	it('loads an ES module rules.js in a trusted workspace', () => {
		const packs = new PackRegistry([FOLDER], { allowCode: true });
		assert.deepEqual(
			packs.get('custom')?.rules.map((r) => r.id),
			['custom/always']
		);
	});

	it('does not run rules.js in an untrusted workspace', () => {
		const packs = new PackRegistry([FOLDER], { allowCode: false });
		assert.deepEqual(packs.get('custom')?.rules, []);
	});

	it('reports a rules.js that throws instead of failing the whole load', () => {
		const packs = new PackRegistry([FOLDER], { allowCode: true });
		assert.equal(packs.get('broken'), undefined);
		assert.ok(packs.get('custom'));
		assert.match(packs.errors.join('\n'), /broken on purpose/);
	});
});
