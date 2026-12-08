import type { Span, Token } from './lexer/token.js';
import type { IncludeDirective, MacroDef, PreprocProblem } from './preproc/preprocessor.js';
import type { IncludeResolution } from '../../../files/index.js';
import type { PackInfo } from './packInfo.js';
import type { SourceMap } from './sourceMap.js';

/** What to read as one unit: the entry, its defines, include folders and pack. */
export interface UnitSpec {
	readonly entryUri: string;
	readonly defines: Readonly<Record<string, string>>;
	/** Folders searched for `#include` before the pack's, like `-I`. */
	readonly includePaths?: readonly string[];
	readonly pack?: PackInfo;
}

/** An `#include` line and the file it found. */
export type ResolvedInclude = IncludeDirective & IncludeResolution;

/** One entry preprocessed into a single token stream, as the compiler reads it. */
export interface Unit {
	readonly spec: UnitSpec;
	readonly text: string;
	readonly map: SourceMap;
	readonly tokens: readonly Token[];
	readonly includes: readonly ResolvedInclude[];
	readonly macros: ReadonlyMap<string, MacroDef>;
	readonly inactiveRanges: readonly Span[];
	readonly problems: readonly PreprocProblem[];
	/**
	 * A token's position in the unit's token stream, by its start offset;
	 * undefined if no token starts there. Offsets are not stream order: a macro
	 * expansion sits at the use but its tokens come from the definition.
	 */
	readonly orderOf: (offset: number) => number | undefined;
	readonly fileTexts: ReadonlyMap<string, string>;
}
