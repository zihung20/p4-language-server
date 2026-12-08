import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Frontend, type Analysis } from '../../server/src/frontend/index.js';
import { CODES } from '../../server/src/frontend/semantics/problems/codes.js';
import { FileStore } from '../../server/src/files/index.js';
import type { PackInfo } from '../../server/src/frontend/syntax/unit/index.js';
import { CORE } from './packs.js';

export interface SourceOptions {
	/** Inside the repository by default, so relative includes resolve. */
	readonly uri?: string;
	readonly pack?: PackInfo | undefined;
	/** Other files the program includes, by URI, as if open in the editor. */
	readonly files?: Readonly<Record<string, string>>;
	readonly includePaths?: readonly string[];
}

export const VIRTUAL = pathToFileURL(path.resolve('__test__.p4')).toString();

/** Analyses `text` as a standalone file open in the editor, with the core headers on the library path. */
export function analyzeSource(
	text: string,
	{ uri = VIRTUAL, pack, files = {}, includePaths = [] }: SourceOptions = {}
): Analysis {
	const store = new FileStore({ libraryPaths: [CORE] });
	for (const [other, otherText] of Object.entries({ ...files, [uri]: text })) {
		store.setOverlay(other, otherText);
	}
	const spec = { entryUri: uri, defines: {}, includePaths, ...(pack ? { pack } : {}) };
	return new Frontend(store, () => undefined).analyze({ spec, rules: [], ruleSettings: {} });
}

/** The messages of the preprocessor's, parser's and binder's errors, without the checks' and rules'. */
export function errorsOf({ unit, parseErrors, names }: Analysis): string[] {
	const preprocessor = unit.problems.filter(({ severity }) => severity === 'error');
	const unresolved = names.problems.filter(({ code }) => CODES[code].severity === 'error');
	return [...preprocessor, ...parseErrors, ...unresolved].map(({ message }) => message);
}
