import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_SETTINGS, readSettings } from '../../../../server/src/lsp/session/settings.js';
import { declaredDefaults } from '../../../helpers/manifest.js';

/** `{ a: { b: 1 } }` as `{ 'p4.a.b': 1 }`. */
function flatten(value: object, prefix = 'p4'): Record<string, unknown> {
	return Object.fromEntries(
		Object.entries(value).flatMap(([key, inner]) =>
			typeof inner === 'object' && inner !== null
				? Object.entries(flatten(inner, `${prefix}.${key}`))
				: [[`${prefix}.${key}`, inner]]
		)
	);
}

describe('settings', () => {
	it('fills missing keys with defaults', () => {
		const settings = readSettings({ maxNumberOfProblems: 5 });
		assert.equal(settings.maxNumberOfProblems, 5);
		assert.deepEqual(settings.diagnostics, DEFAULT_SETTINGS.diagnostics);
		assert.equal(settings.logTimings, false);
	});

	it('defaults every setting to what package.json declares', () => {
		const declared = declaredDefaults();
		for (const [key, value] of Object.entries(flatten(DEFAULT_SETTINGS))) {
			assert.deepEqual(value, declared[key], key);
		}
	});
});
