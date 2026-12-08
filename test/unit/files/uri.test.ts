import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { pathToUri, fileLabel, isInside } from '../../../server/src/files/index.js';

describe('paths', () => {
	it('does not take a sibling folder that shares a prefix to be inside', () => {
		assert.equal(isInside('/work/proj', '/work/proj2/main.p4'), false);
		assert.equal(isInside('/work/proj', '/work/proj/main.p4'), true);
	});

	it('labels a file by the root that holds it, not by one that only shares a prefix', () => {
		assert.equal(fileLabel(pathToUri('/work/proj2/main.p4'), ['/work/proj', '/work/proj2']), 'main.p4');
	});
});
