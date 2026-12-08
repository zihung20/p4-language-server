/**
 * The `p4.` VS Code settings: how this editor shows things. What a project is
 * (its flags, paths, packs, checks) lives in its `p4project.json`, so the
 * project reads the same for everyone who opens it.
 */
export interface Settings {
	readonly maxNumberOfProblems: number;
	readonly diagnostics: { readonly allTargets: boolean };
	readonly logTimings: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
	maxNumberOfProblems: 200,
	diagnostics: { allTargets: false },
	logTimings: false
};

/** The `p4` section as VS Code sends it: validated by package.json, but any key may be missing. */
export interface RawSettings {
	readonly maxNumberOfProblems?: number;
	readonly diagnostics?: { readonly allTargets?: boolean };
	readonly logTimings?: boolean;
}

export function readSettings(raw: RawSettings | undefined): Settings {
	const defaults = DEFAULT_SETTINGS;
	return {
		maxNumberOfProblems: raw?.maxNumberOfProblems ?? defaults.maxNumberOfProblems,
		diagnostics: { allTargets: raw?.diagnostics?.allTargets ?? defaults.diagnostics.allTargets },
		logTimings: raw?.logTimings ?? defaults.logTimings
	};
}
