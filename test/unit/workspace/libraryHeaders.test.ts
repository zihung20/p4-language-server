import assert from 'node:assert/strict';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, it } from 'node:test';
import { BUNDLED, PACKS } from '../../helpers/packs.js';
import { diagnosticsFor, sessionFor } from '../../helpers/session.js';

describe('library headers', () => {
	// tofino1_base.p4 uses PortId_t from tofino1_specs.p4, which only tna.p4 includes first.
	const tofinoBase = pathToFileURL(path.join(PACKS, 'tna', 'p4include', 'tofino1_base.p4')).toString();

	it('reports nothing in a pack header opened on its own', () => {
		assert.deepEqual(diagnosticsFor(sessionFor('two-targets'), tofinoBase), []);
	});

	it('reports nothing in a bundled p4c header', () => {
		const core = pathToFileURL(path.join(BUNDLED, 'core.p4')).toString();
		assert.deepEqual(diagnosticsFor(sessionFor('two-targets'), core), []);
	});

	it('still analyses the header, so hover and definition work', () => {
		const session = sessionFor('two-targets');
		assert.ok(session.analysisFor(tofinoBase).bound.unitScope.symbols.has('ingress_intrinsic_metadata_t'));
	});
});
