import assert from 'node:assert/strict';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import type { Diagnostic } from 'vscode-languageserver';
import { Session } from '../../../../server/src/lsp/session/session.js';
import { DEFAULT_CONFIG } from '../../../../server/src/targets/projectConfig.js';
import { PACKS } from '../../../helpers/packs.js';
import { FIXTURES, fixtureUri } from '../../../helpers/session.js';

// Two entries of one target read shared.p4, so compiling it runs the fake compiler twice at once.
const A = fixtureUri('compile-on-save', 'a.p4');
const SHARED = fixtureUri('compile-on-save', 'shared.p4');

/** What the fake compiler prints, as opposed to the server's own diagnostics. */
const compilerMessages = (diagnostics: readonly Diagnostic[]): string[] =>
	diagnostics.map((d) => String(d.message)).filter((message) => message.startsWith('fake '));

/** A session over the compile-on-save fixture, trusted unless told otherwise, recording what it reports. */
function compilingSession(trusted = true) {
	const compiling: unknown[] = [];
	const session = new Session({
		roots: [path.join(FIXTURES, 'compile-on-save')],
		packFolders: [PACKS],
		trusted,
		log: () => undefined,
		compiling: (target, running) => void compiling.push({ target, running })
	});
	return { session, compiling };
}

describe('compile results', () => {
	it('adds the compiler errors to the file diagnostics', async () => {
		const { session } = compilingSession();
		await session.compile(SHARED);
		assert.ok(compilerMessages(session.diagnosticsFor(A)).length > 0);
	});

	it('reports a target compiling once while several of its entries compile', async () => {
		const { session, compiling } = compilingSession();
		await session.compile(SHARED);
		assert.deepEqual(compiling, [
			{ target: 'bmv2', running: true },
			{ target: 'bmv2', running: false }
		]);
	});

	it('compiles nothing in an untrusted workspace', async () => {
		const { session, compiling } = compilingSession(false);
		await session.compile(SHARED);
		assert.deepEqual(compiling, []);
		assert.deepEqual(compilerMessages(session.diagnosticsFor(A)), []);
	});

	it('drops compiler errors once the project turns the compiler off', async () => {
		const { session } = compilingSession();
		await session.compile(SHARED);
		// As after `"compiler": { "enabled": false }` is saved in p4project.json.
		session.projects.configFor = () => ({ ...DEFAULT_CONFIG, compiler: { enabled: false, allTargets: false } });
		assert.deepEqual(compilerMessages(session.diagnosticsFor(A)), []);
	});
});
