import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Diagnostic } from 'vscode-languageserver';
import { DiagnosticsCollector } from '../../server/src/workspace/diagnosticsCollector.js';
import { Session } from '../../server/src/workspace/session.js';
import { DEFAULT_SETTINGS, type Settings } from '../../server/src/workspace/settings.js';
import { BUNDLED, PACKS } from './packs.js';

export const FIXTURES = path.resolve('test/fixtures');

export function fixtureUri(...parts: string[]): string {
	return pathToFileURL(path.join(FIXTURES, ...parts)).toString();
}

/** A session over one fixture folder, as the server would build it. */
export function sessionFor(folder: string, settings: Partial<Settings> = {}, log: string[] = [], trusted = false): Session {
	const session = new Session({
		roots: [path.join(FIXTURES, folder)],
		bundledIncludePath: BUNDLED,
		packFolders: [PACKS],
		trusted,
		log: (m) => log.push(m)
	});
	session.configure({ ...DEFAULT_SETTINGS, ...settings });
	return session;
}

/** Position of the first `needle` in a file's text, optionally offset into it. */
export function positionOf(session: Session, uri: string, needle: string, into = 0): { line: number; character: number } {
	const text = session.files.getText(uri) ?? '';
	const index = text.indexOf(needle);
	if (index < 0) {
		throw new Error(`${needle} not found in ${uri}`);
	}
	const before = text.slice(0, index + into);
	const line = before.split('\n').length - 1;
	return { line, character: before.length - before.lastIndexOf('\n') - 1 };
}

/** The server's own diagnostics for `uri`, as the scheduler would publish them (without the compiler's). */
export function diagnosticsFor(session: Session, uri: string): Diagnostic[] {
	return new DiagnosticsCollector(session, () => undefined).diagnosticsFor(uri);
}
