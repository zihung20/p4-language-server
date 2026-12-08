import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { parse as parseJsonc } from 'jsonc-parser';
import type { RuleSettings } from '../frontend/index.js';

export interface CompilerOverride {
	/** Prefix for the compiler command, e.g. `docker compose exec -T dev`. */
	readonly wrapper?: readonly string[];
	/** Host path prefix → path the compiler sees. */
	readonly pathMap?: Readonly<Record<string, string>>;
}

export interface CompilerSettings {
	readonly enabled: boolean;
	readonly allTargets: boolean;
}

export interface TargetConfig {
	readonly pack?: string;
	readonly entries: readonly string[];
	readonly defines?: Readonly<Record<string, string>>;
	readonly compiler?: CompilerOverride;
}

/** A project's `p4project.json`, with defaults for every key left out. Paths are absolute. */
export interface ProjectConfig {
	readonly default?: string;
	readonly exclude: readonly string[];
	readonly maxAutoEntries: number;
	readonly includePaths: readonly string[];
	readonly defines: Readonly<Record<string, string>>;
	readonly packs: readonly string[];
	readonly compiler: CompilerSettings;
	readonly rules: RuleSettings;
	/** Absent: targets are detected from the includes. */
	readonly targets?: Readonly<Record<string, TargetConfig>>;
}

export const DEFAULT_EXCLUDE = ['**/node_modules/**', '**/.git/**', '**/build/**', '**/testdata/**'];

export const DEFAULT_CONFIG: ProjectConfig = {
	exclude: DEFAULT_EXCLUDE,
	maxAutoEntries: 20,
	includePaths: [],
	defines: {},
	packs: [],
	compiler: { enabled: true, allTargets: false },
	rules: {}
};

export const PROJECT_FILE = 'p4project.json';

/** `p4project.json` as written: any key may be left out, and `compiler` may set one of its keys. */
type WrittenConfig = Partial<Omit<ProjectConfig, 'compiler'>> & { readonly compiler?: Partial<CompilerSettings> };

/** The project's settings: its `p4project.json`, which may be missing or leave keys out. */
export function readProjectConfig(root: string): ProjectConfig {
	const text = readTextFile(path.join(root, PROJECT_FILE)) ?? '{}';
	const written: WrittenConfig = parseJsonc(text) ?? {};
	const absolute = (dirs: readonly string[] | undefined): string[] =>
		(dirs ?? []).map((dir) => path.resolve(root, dir));
	return {
		...(typeof written.default === 'string' ? { default: written.default } : {}),
		exclude: [...DEFAULT_CONFIG.exclude, ...(written.exclude ?? [])],
		maxAutoEntries: written.maxAutoEntries ?? DEFAULT_CONFIG.maxAutoEntries,
		includePaths: absolute(written.includePaths),
		defines: { ...written.defines },
		packs: absolute(written.packs),
		compiler: { ...DEFAULT_CONFIG.compiler, ...written.compiler },
		rules: { ...written.rules },
		...(typeof written.targets === 'object' ? { targets: written.targets } : {})
	};
}

function readTextFile(file: string): string | undefined {
	try {
		return readFileSync(file, 'utf8');
	} catch {
		return undefined;
	}
}
