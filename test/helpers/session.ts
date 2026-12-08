import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Session } from '../../server/src/lsp/session/session.js';
import type { Cursor } from '../../server/src/features/cursor.js';
import { DEFAULT_SETTINGS, type Settings } from '../../server/src/lsp/session/settings.js';
import { PACKS } from './packs.js';
import { positionOf } from './position.js';

export const FIXTURES = path.resolve('test/fixtures');
/** The programs the docs tell users to try; tests use them so the docs stay true. */
export const EXAMPLES = path.resolve('examples');

export function fixtureUri(...parts: string[]): string {
	return pathToFileURL(path.join(FIXTURES, ...parts)).toString();
}

export function exampleUri(...parts: string[]): string {
	return pathToFileURL(path.join(EXAMPLES, ...parts)).toString();
}

/** A session over one fixture folder, as the server would build it. */
export function sessionFor(
	folder: string,
	settings: Partial<Settings> = {},
	log: string[] = [],
	trusted = false
): Session {
	return sessionAt(path.join(FIXTURES, folder), settings, log, trusted);
}

/** A session over one folder of `examples/`. */
export function exampleSessionFor(
	folder: string,
	settings: Partial<Settings> = {},
	log: string[] = [],
	trusted = false
): Session {
	return sessionAt(path.join(EXAMPLES, folder), settings, log, trusted);
}

/** A session over the folder `root`. */
export function sessionAt(
	root: string,
	settings: Partial<Settings> = {},
	log: string[] = [],
	trusted = false
): Session {
	const session = new Session({
		roots: [root],
		packFolders: [PACKS],
		trusted,
		log: (m) => log.push(m)
	});
	session.configure({ ...DEFAULT_SETTINGS, ...settings });
	return session;
}

/** The cursor `into` characters into the first `needle` in a file of the session. */
export function cursorAt(session: Session, uri: string, needle: string, into = 0): Cursor {
	const located = session.locate(uri, positionOf(session.files.getText(uri) ?? '', needle, into));
	if (!located) {
		throw new Error(`${uri} is not in any unit`);
	}
	return located;
}
