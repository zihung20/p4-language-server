import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import * as path from 'node:path';
import { parse as parseJsonc } from 'jsonc-parser';
import type { AnnotationDoc, CompilerSpec, CuratedDoc, Pack, PackDefinition, Rule } from './types.js';

interface PackJson {
	readonly id?: string;
	readonly targetName?: string;
	readonly detect?: { readonly includes?: readonly string[] };
	readonly includePaths?: readonly string[];
	readonly defines?: Readonly<Record<string, string>>;
	readonly compiler?: CompilerSpec;
	readonly rules?: string;
}

export interface LoadOptions {
	/** Rules compiled into the server, keyed by pack id. */
	readonly builtinRules?: Readonly<Record<string, readonly Rule[]>>;
	/** Whether a pack's own `rules.js` may run; false in an untrusted workspace. */
	readonly allowCode: boolean;
}

/** Loads one pack folder, or returns an error message. */
export function loadPack(root: string, options: LoadOptions): Pack | string {
	const json = readJson<PackJson>(path.join(root, 'pack.json'));
	if (!json?.id) {
		return `${root}: pack.json is missing or has no "id".`;
	}
	const rules = loadRules(root, json.rules, options.allowCode);
	if (typeof rules === 'string') {
		return rules;
	}
	return {
		id: json.id,
		root,
		detect: json.detect?.includes ?? [],
		targetName: json.targetName ?? json.id,
		includePaths: (json.includePaths ?? ['p4include']).map((p) => path.resolve(root, p)),
		defines: json.defines ?? {},
		docs: readJson<Record<string, CuratedDoc>>(path.join(root, 'docs.json')) ?? {},
		annotations: readJson<AnnotationDoc[]>(path.join(root, 'annotations.json')) ?? [],
		...(json.compiler ? { compiler: json.compiler } : {}),
		rules: [...(options.builtinRules?.[json.id] ?? []), ...rules]
	};
}

/**
 * Node caches a module after the first require, and an ES module that threw cannot be
 * required again, so each file's first outcome is kept, error included.
 */
const loadedRules = new Map<string, readonly Rule[] | string>();

/** The pack's own rules, or an error message: a pack's code may throw while loading. */
function loadRules(root: string, file: string | undefined, allowCode: boolean): readonly Rule[] | string {
	if (!file || !allowCode) {
		return [];
	}
	const full = path.resolve(root, file);
	if (!loadedRules.has(full)) {
		loadedRules.set(full, requireRules(full, `${root}: ${file}`));
	}
	return loadedRules.get(full)!;
}

function requireRules(full: string, name: string): readonly Rule[] | string {
	try {
		// require() loads both CommonJS and ES modules (Node 22.12+), and synchronously.
		const loaded = createRequire(import.meta.url)(full) as { default?: PackDefinition } & PackDefinition;
		return (loaded.default ?? loaded).rules ?? [];
	} catch (error) {
		return `${name} failed to load: ${error instanceof Error ? error.message : String(error)}`;
	}
}

function readJson<T>(file: string): T | undefined {
	try {
		return parseJsonc(fs.readFileSync(file, 'utf8')) as T;
	} catch {
		return undefined;
	}
}
