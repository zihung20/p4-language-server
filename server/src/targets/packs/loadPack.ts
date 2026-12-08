import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as path from 'node:path';
import { parse as parseJsonc } from 'jsonc-parser';
import { BUILTIN_PACK_RULES } from '../../frontend/index.js';
import type { AnnotationDoc, CompilerSpec, CuratedDoc, Pack, PackDefinition, Rule } from './pack.js';

interface PackJson {
	readonly id?: string;
	readonly architecture?: string;
	readonly target?: string;
	readonly alwaysOn?: boolean;
	readonly detect?: { readonly includes?: readonly string[] };
	readonly includePaths?: readonly string[];
	readonly defines?: Readonly<Record<string, string>>;
	readonly compiler?: Omit<CompilerSpec, 'errorFormats'> & Partial<Pick<CompilerSpec, 'errorFormats'>>;
	readonly rules?: string;
}

/** p4c's two message styles, `file(line): error: …` and `file:line:col: error: …`; used when a pack names none. */
const P4C_ERROR_FORMATS: readonly string[] = [
	'^(?<file>.+?)\\((?<line>\\d+)\\):\\s*(?:\\[[^\\]]*\\]\\s*)?(?<severity>error|warning)\\s*:?\\s*(?<message>.*)$',
	'^(?<file>[^:\\s][^:]*):(?<line>\\d+):(?<col>\\d+):\\s*(?<severity>error|warning):\\s*(?<message>.*)$'
];

export interface LoadOptions {
	/** Whether a pack's own `rules.js` may run; false in an untrusted workspace. */
	readonly allowCode: boolean;
}

/** Loads one pack folder, or returns an error message. */
export function loadPack(root: string, options: LoadOptions): Pack | string {
	const packJson = readJson<PackJson>(path.join(root, 'pack.json'));
	if (!packJson?.id) {
		return `${root}: pack.json is missing or has no "id".`;
	}
	const ownRules = loadRules(root, packJson.rules, options.allowCode);
	if (typeof ownRules === 'string') {
		return ownRules;
	}
	const builtinRules = BUILTIN_PACK_RULES[packJson.id] ?? [];
	const includePaths = (packJson.includePaths ?? ['p4include']).map((dir) => path.resolve(root, dir));
	const compiler = packJson.compiler
		? { ...packJson.compiler, errorFormats: packJson.compiler.errorFormats ?? P4C_ERROR_FORMATS }
		: undefined;
	return {
		id: packJson.id,
		root,
		...(packJson.architecture ? { architecture: packJson.architecture } : {}),
		...(packJson.target ? { target: packJson.target } : {}),
		alwaysOn: packJson.alwaysOn ?? false,
		detect: packJson.detect?.includes ?? [],
		includePaths,
		defines: packJson.defines ?? {},
		docs: readJson<Record<string, CuratedDoc>>(path.join(root, 'docs.json')) ?? {},
		annotations: readJson<AnnotationDoc[]>(path.join(root, 'annotations.json')) ?? [],
		...(compiler ? { compiler } : {}),
		rules: [...builtinRules, ...ownRules]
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
	const rulesPath = path.resolve(root, file);
	const firstOutcome = loadedRules.get(rulesPath) ?? requireRules(rulesPath, `${root}: ${file}`);
	loadedRules.set(rulesPath, firstOutcome);
	return firstOutcome;
}

/** A rules file as CommonJS (the definition itself) or an ES module (under `default`). */
interface LoadedModule extends PackDefinition {
	readonly default?: PackDefinition;
}

function requireRules(rulesPath: string, label: string): readonly Rule[] | string {
	try {
		// require() loads both CommonJS and ES modules (Node 22.12+), and synchronously.
		const loaded: LoadedModule = createRequire(import.meta.url)(rulesPath);
		const definition = loaded.default ?? loaded;
		return definition.rules ?? [];
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		return `${label} failed to load: ${reason}`;
	}
}

function readJson<T>(file: string): T | undefined {
	try {
		const parsed: T = parseJsonc(readFileSync(file, 'utf8'));
		return parsed;
	} catch {
		return undefined;
	}
}
