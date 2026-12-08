import type { Pack } from './packs/index.js';
import type { RuleSettings, UnitSpec, UnitToAnalyze } from '../frontend/index.js';
import type { CompilerOverride } from './projectConfig.js';

/** A pack plus the entry files compiled with it, such as `bmv2`. */
export interface Target {
	readonly name: string;
	readonly pack?: Pack;
	readonly entries: readonly string[];
	readonly defines: Readonly<Record<string, string>>;
	/** The project's `includePaths`, absolute. */
	readonly includePaths: readonly string[];
	readonly ruleSettings: RuleSettings;
	readonly compiler?: CompilerOverride;
}

/** One entry of one target: a unit the server analyses and the compiler builds. */
export interface TargetEntry extends UnitToAnalyze {
	readonly target: Target;
	readonly entry: string;
}

/** A file read through an entry of a target. */
interface TargetContext extends TargetEntry {
	readonly kind: 'target';
	/** The active target does not read the file; `target` is another one that does. */
	readonly notInActiveTarget: boolean;
}

/** A file read alone, as its own entry. */
export interface StandaloneContext extends UnitToAnalyze {
	readonly kind: 'standalone';
}

/** How a file is read: through an entry of a target, or alone. Either way it says what to analyse and check. */
export type FileContext = TargetContext | StandaloneContext;

/** Every entry of `target`, each with what the front end reads for it. */
export function targetEntries(target: Target): TargetEntry[] {
	const { pack, ruleSettings } = target;
	const rules = pack?.rules ?? [];
	return target.entries.map((entry) => ({ target, entry, spec: targetSpec(target, entry), rules, ruleSettings }));
}

function targetSpec(target: Target, entry: string): UnitSpec {
	return {
		entryUri: entry,
		defines: target.defines,
		includePaths: target.includePaths,
		...(target.pack ? { pack: target.pack } : {})
	};
}
