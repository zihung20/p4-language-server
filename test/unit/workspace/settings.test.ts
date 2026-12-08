import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_SETTINGS, needsReload, readSettings } from '../../../server/src/workspace/settings.js';
import { diagnosticsFor, fixtureUri, sessionFor } from '../../helpers/session.js';

describe('settings', () => {
	it('fills missing keys with defaults and moves the top-level maxNumberOfProblems into diagnostics', () => {
		const settings = readSettings({ maxNumberOfProblems: 5, diagnostics: { headerValidity: false } });
		assert.equal(settings.diagnostics.maxNumberOfProblems, 5);
		assert.equal(settings.diagnostics.headerValidity, false);
		assert.equal(settings.diagnostics.parserStates, true);
		assert.deepEqual(settings.exclude, DEFAULT_SETTINGS.exclude);
	});

	it('reloads for settings that change what is read, not for checks, rules or the target', () => {
		const base = DEFAULT_SETTINGS;
		assert.equal(needsReload(base, { ...base, target: 'tofino' }), false);
		assert.equal(needsReload(base, { ...base, rules: { 'tna/condition-width': 'off' } }), false);
		assert.equal(needsReload(base, { ...base, diagnostics: { ...base.diagnostics, headerValidity: false } }), false);
		assert.equal(needsReload(base, { ...base, defines: { DEBUG: '1' } }), true);
		assert.equal(needsReload(base, { ...base, includePaths: ['include'] }), true);
	});
});

describe('diagnostics across targets', () => {
	const check = fixtureUri('two-targets', 'shared', 'check.p4');

	it('shows only the active target by default', () => {
		assert.deepEqual(diagnosticsFor(sessionFor('two-targets'), check), []);
	});

	it('adds the other targets, prefixed with their name, with allTargets', () => {
		const session = sessionFor('two-targets', { diagnostics: { ...DEFAULT_SETTINGS.diagnostics, allTargets: true } });
		const messages = diagnosticsFor(session, check).map((d) => d.message);
		assert.equal(messages.length, 1);
		assert.match(String(messages[0]), /^\[tofino\] /);
	});
});
