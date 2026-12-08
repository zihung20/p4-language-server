import type { CheckSettings } from '../analysis/checks/index.js';
import type { RuleSetting } from '../rules/index.js';
import { DEFAULT_EXCLUDE } from '../project/index.js';

export interface Settings {
	readonly target?: string;
	readonly includePaths: readonly string[];
	readonly defines: Readonly<Record<string, string>>;
	readonly exclude: readonly string[];
	readonly maxAutoEntries: number;
	readonly packs: readonly string[];
	readonly compiler: { readonly enabled: boolean; readonly allTargets: boolean };
	readonly diagnostics: CheckSettings & { readonly maxNumberOfProblems: number; readonly allTargets: boolean };
	readonly rules: Readonly<Record<string, RuleSetting>>;
	readonly logTimings: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
	includePaths: [],
	defines: {},
	exclude: DEFAULT_EXCLUDE,
	maxAutoEntries: 20,
	packs: [],
	compiler: { enabled: true, allTargets: false },
	diagnostics: { maxNumberOfProblems: 200, parserStates: true, headerValidity: true, allTargets: false },
	rules: {},
	logTimings: false
};

type DeepPartial<T> = { readonly [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

/**
 * The `p4` section as VS Code sends it: validated by package.json, but any key
 * may be missing. `p4.maxNumberOfProblems` is top-level, the name the upstream
 * extension shipped, so existing user settings keep working; it is moved into
 * `diagnostics` here.
 */
export type RawSettings = DeepPartial<Omit<Settings, 'diagnostics'>> & {
	readonly maxNumberOfProblems?: number;
	readonly diagnostics?: DeepPartial<Omit<Settings['diagnostics'], 'maxNumberOfProblems'>>;
};

/** The `p4` configuration section, with defaults for anything missing. */
export function readSettings(raw: RawSettings | undefined): Settings {
	const d = DEFAULT_SETTINGS;
	return {
		...(raw?.target ? { target: raw.target } : {}),
		includePaths: (raw?.includePaths as string[] | undefined) ?? d.includePaths,
		defines: (raw?.defines as Record<string, string> | undefined) ?? d.defines,
		exclude: (raw?.exclude as string[] | undefined) ?? d.exclude,
		maxAutoEntries: raw?.maxAutoEntries ?? d.maxAutoEntries,
		packs: (raw?.packs as string[] | undefined) ?? d.packs,
		compiler: { ...d.compiler, ...raw?.compiler },
		diagnostics: {
			...d.diagnostics,
			...raw?.diagnostics,
			maxNumberOfProblems: raw?.maxNumberOfProblems ?? d.diagnostics.maxNumberOfProblems
		},
		rules: (raw?.rules as Settings['rules'] | undefined) ?? d.rules,
		logTimings: raw?.logTimings ?? d.logTimings
	};
}

/**
 * The settings that change which files are read, which packs exist, or how
 * units are preprocessed. The rest (checks, rules, compiler, logging) are read
 * on every use, so changing them needs no reload.
 */
const RELOAD_KEYS = ['includePaths', 'defines', 'exclude', 'maxAutoEntries', 'packs'] as const satisfies readonly (keyof Settings)[];

/** Whether packs and projects must be loaded again, a full workspace rescan. */
export function needsReload(a: Settings, b: Settings): boolean {
	return RELOAD_KEYS.some((key) => JSON.stringify(a[key]) !== JSON.stringify(b[key]));
}
