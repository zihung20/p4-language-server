import assert from 'node:assert/strict';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { PACKS } from '../../../helpers/packs.js';
import { fixtureUri, sessionFor } from '../../../helpers/session.js';

describe('folders searched for #include completions', () => {
	const V1MODEL_HEADERS = path.join(PACKS, 'v1model-bmv2', 'p4include');

	it('holds every pack until a first #include picks one', () => {
		const session = sessionFor('cycle');
		const uri = fixtureUri('cycle', 'new.p4');
		session.fileEdited(uri, '#include <');
		const folders = session.includeSearchPath(uri, session.analysisFor(uri));
		assert.ok(folders.includes(V1MODEL_HEADERS));
	});
});
