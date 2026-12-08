import type { Span } from '../lexer/token.js';

export type Severity = 'error' | 'warning' | 'info' | 'hint';

/**
 * A diagnostic before it becomes an LSP `Diagnostic`, in unit offsets. The
 * preprocessor, parser, binder, checks and rules report these, and
 * `features/diagnostics.ts` converts them. The compiler reports per file, not
 * per unit, so `compiler/` makes LSP diagnostics directly.
 */
export interface Problem {
	/** In unit offsets. */
	readonly span: Span;
	readonly message: string;
	readonly severity: Severity;
	/** Stable id, e.g. `unknown-name` or `tna/condition-width`. */
	readonly code: string;
	/** Who reported it: `p4` or a pack id. Defaults to `p4`. */
	readonly source?: string;
	/** Draws the range greyed out, as VS Code does for unused code. */
	readonly unnecessary?: boolean;
	/** A second location worth showing, e.g. where a header is parsed. */
	readonly related?: { readonly span: Span; readonly message: string };
}
