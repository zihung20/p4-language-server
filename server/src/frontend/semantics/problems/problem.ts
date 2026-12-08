import type { Span } from '../../syntax/unit/lexer/token.js';

export type Severity = 'error' | 'warning' | 'info' | 'hint';

/** A second location worth showing, e.g. where a header is parsed. */
export interface RelatedLocation {
	readonly span: Span;
	readonly message: string;
}

/**
 * A diagnostic in unit offsets, before `features/diagnostics.ts` makes it an LSP
 * `Diagnostic`. The compiler reports per file, so its errors skip this step.
 */
export interface Problem {
	readonly span: Span;
	readonly message: string;
	readonly severity: Severity;
	/** Stable id, e.g. `unknown-name` or `tna/condition-width`. */
	readonly code: string;
	/** Who reported it: `p4` or a pack id. Defaults to `p4`. */
	readonly source?: string;
	/** Draws the range greyed out, as VS Code does for unused code. */
	readonly unnecessary?: boolean;
	readonly related?: RelatedLocation;
}
