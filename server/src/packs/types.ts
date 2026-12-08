import type { Rule } from '../rules/index.js';
import type { PackInfo } from '../unit/index.js';

export type { Rule } from '../rules/index.js';
export type { AnnotationDoc, CuratedDoc } from '../unit/index.js';

export interface CompilerSpec {
	/** argv with `${entry}`, `${includePaths}`, `${defines}` and `${tmp}` placeholders. */
	readonly command: readonly string[];
	/** Regexes with named groups file, line, col?, severity, message. */
	readonly errorFormats: readonly string[];
	/** Run on save without a `compiler` entry in `p4project.json`. Default true; TNA opts out (bf-p4c is slow). */
	readonly enabledByDefault?: boolean;
}

export interface PackDefinition {
	readonly rules: readonly Rule[];
}

/** A pack after loading: everything the server knows about one architecture. */
export interface Pack extends PackInfo {
	readonly root: string;
	/** Architecture file names that identify the pack, e.g. `tna.p4`. */
	readonly detect: readonly string[];
	/** Name for an auto-detected target, e.g. `bmv2` for v1model. */
	readonly targetName: string;
	readonly compiler?: CompilerSpec;
	readonly rules: readonly Rule[];
}
