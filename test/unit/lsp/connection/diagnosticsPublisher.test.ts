import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Diagnostic, PublishDiagnosticsParams } from 'vscode-languageserver';
import {
	DiagnosticsPublisher,
	type DiagnosticsChannel
} from '../../../../server/src/lsp/connection/diagnosticsPublisher.js';
import type { Session } from '../../../../server/src/lsp/session/session.js';
import { fixtureUri, sessionFor } from '../../../helpers/session.js';

const A = fixtureUri('compile-on-save', 'a.p4');
const SHARED = fixtureUri('compile-on-save', 'shared.p4');

/** The parts of the LSP connection the publisher uses, recording what it sends. */
function recordingConnection() {
	const published = new Map<string, Diagnostic[]>();
	const errors: string[] = [];
	const connection = {
		sendDiagnostics: ({ uri, diagnostics }: PublishDiagnosticsParams) => {
			published.set(uri, diagnostics);
			return Promise.resolve();
		},
		sendNotification: () => Promise.resolve(),
		console: { log: () => undefined, error: (message: string) => void errors.push(message) }
	} satisfies DiagnosticsChannel;
	return { connection, published, errors };
}

async function until(condition: () => boolean): Promise<void> {
	const deadline = Date.now() + 10_000;
	while (!condition()) {
		assert.ok(Date.now() < deadline, 'timed out waiting for the compile');
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
}

/** As VS Code does when the file is opened: its text becomes an overlay. */
function openInEditor(session: Session, uri: string): void {
	const text = session.files.getText(uri) ?? '';
	session.fileEdited(uri, text);
}

describe('diagnostics publisher', () => {
	it('publishes every open file once a save has compiled', async () => {
		const session = sessionFor('compile-on-save', {}, [], true);
		const { connection, published } = recordingConnection();
		openInEditor(session, A);
		new DiagnosticsPublisher(connection, session).compileSoon(SHARED);
		await until(() => (published.get(A) ?? []).some((d) => String(d.message).startsWith('fake ')));
	});

	it('republishes the other open files when one closes, since unsaved edits to it are gone', async () => {
		const session = sessionFor('compile-on-save');
		const { connection, published } = recordingConnection();
		openInEditor(session, A);
		new DiagnosticsPublisher(connection, session).clear(SHARED);
		await until(() => published.has(A));
	});

	it('logs a compile that fails instead of stopping the server', async () => {
		const session = sessionFor('compile-on-save', {}, [], true);
		session.compile = () => Promise.reject(new Error('no units'));
		const { connection, errors } = recordingConnection();
		new DiagnosticsPublisher(connection, session).compileSoon(SHARED);
		await until(() => errors.length > 0);
		assert.match(String(errors[0]), /no units/);
	});
});
