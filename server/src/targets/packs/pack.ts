import type { PackInfo, Rule } from '../../frontend/index.js';

export type { Rule } from '../../frontend/index.js';
export type { AnnotationDoc, CuratedDoc } from '../../frontend/index.js';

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

/** A pack after loading: everything the server knows about one architecture on one target. */
export interface Pack extends PackInfo {
	readonly root: string;
	/** The architecture, e.g. `psa`; unset for an always-on library such as `core`. */
	readonly architecture?: string;
	/** The device that runs it, e.g. `dpdk`; unset when the headers fit any device. */
	readonly target?: string;
	/** Headers on every program's include path, without being detected (`core.p4`). */
	readonly alwaysOn: boolean;
	/** Include paths as written that identify the pack, e.g. `tna.p4` or `dpdk/psa.p4`. */
	readonly detect: readonly string[];
	readonly compiler?: CompilerSpec;
	readonly rules: readonly Rule[];
}
