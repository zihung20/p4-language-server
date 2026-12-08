import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { exampleUri, exampleSessionFor } from '../../../helpers/session.js';

describe('diagnostics across targets', () => {
	const check = exampleUri('two-targets', 'shared', 'check.p4');

	it('shows only the active target by default', () => {
		const session = exampleSessionFor('two-targets');
		assert.deepEqual(session.diagnosticsFor(check), []);
	});

	it('adds the other targets, prefixed with their name, with allTargets', () => {
		const session = exampleSessionFor('two-targets', { diagnostics: { allTargets: true } });
		const messages = session.diagnosticsFor(check).map((d) => d.message);
		assert.equal(messages.length, 1);
		assert.match(String(messages[0]), /^\[tofino\] /);
	});
});
