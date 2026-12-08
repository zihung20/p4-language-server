import * as path from 'node:path';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PackRegistry } from '../../../../server/src/targets/packs/index.js';
import { CORE, PACKS } from '../../../helpers/packs.js';
import { fixtureUri, sessionFor } from '../../../helpers/session.js';

const registry = new PackRegistry([PACKS], { allowCode: false });

describe('bundled packs', () => {
	it('are named <architecture>-<target>, or one word when they have no target', () => {
		for (const pack of registry.all()) {
			const expected =
				pack.architecture && pack.target
					? `${pack.architecture}-${pack.target}`
					: (pack.architecture ?? pack.id);
			assert.equal(pack.id, expected);
			assert.equal(path.basename(pack.root), pack.id);
		}
	});
});

describe('pack detection', () => {
	it('picks the pack for the architecture and target the include names', () => {
		assert.equal(registry.detect(['core.p4', 'bmv2/psa.p4'])?.id, 'psa-bmv2');
		assert.equal(registry.detect(['dpdk/psa.p4'])?.id, 'psa-dpdk');
		assert.equal(registry.detect(['v1model.p4'])?.id, 'v1model-bmv2');
	});

	it('prefers the target-specific pack over the generic one', () => {
		assert.equal(registry.detect(['pna.p4'])?.id, 'pna');
		assert.equal(registry.detect(['dpdk/pna.p4'])?.id, 'pna-dpdk');
	});

	it('never detects the always-on core pack, but puts it on every include path', () => {
		assert.equal(registry.detect(['core.p4']), undefined);
		assert.deepEqual(registry.alwaysOnIncludePaths(), [CORE]);
	});
});

describe('a program for an architecture other than v1model or tna', () => {
	it('is a target, so a file it includes keeps its context', () => {
		const session = sessionFor('pna-program');
		const types = fixtureUri('pna-program', 'types.p4');
		assert.equal(session.projects.activeTargetFor(types), 'dpdk');
		assert.deepEqual(
			session.diagnosticsFor(types).map((d) => d.message),
			[]
		);
	});
});
