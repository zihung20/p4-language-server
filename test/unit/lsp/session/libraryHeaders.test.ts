import assert from 'node:assert/strict';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, it } from 'node:test';
import { CORE, PACKS } from '../../../helpers/packs.js';
import { exampleSessionFor } from '../../../helpers/session.js';

describe('library headers', () => {
	// tofino1_base.p4 uses PortId_t from tofino1_specs.p4, which only tna.p4 includes first.
	const tofinoBase = pathToFileURL(path.join(PACKS, 'tna-tofino', 'p4include', 'tofino1_base.p4')).toString();

	it('reports nothing in a pack header opened on its own', () => {
		const session = exampleSessionFor('two-targets');
		assert.deepEqual(session.diagnosticsFor(tofinoBase), []);
	});

	it('reports nothing in a bundled p4c header', () => {
		const core = pathToFileURL(path.join(CORE, 'core.p4')).toString();
		const session = exampleSessionFor('two-targets');
		assert.deepEqual(session.diagnosticsFor(core), []);
	});

	it('still analyses the header, so hover and definition work', () => {
		const session = exampleSessionFor('two-targets');
		assert.ok(session.analysisFor(tofinoBase).names.unitScope.symbols.has('ingress_intrinsic_metadata_t'));
	});
});
