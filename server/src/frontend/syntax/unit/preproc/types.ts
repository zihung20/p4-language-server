import type { Span, Token } from '../lexer/token.js';

export interface MacroDef {
	readonly name: string;
	/** Parameter names, or `undefined` for an object-like macro. */
	readonly params?: readonly string[];
	readonly body: readonly Token[];
	readonly nameSpan: Span;
	/** Span of the whole directive. */
	readonly span: Span;
	/** Raw body text, for hover. */
	readonly bodyText: string;
}

export interface IncludeDirective {
	/** The text between the delimiters, e.g. `core.p4`. */
	readonly target: string;
	readonly isAngled: boolean;
	/** Span of the whole directive. */
	readonly span: Span;
	/** Span of just the target, for go-to-definition and completion. */
	readonly targetSpan: Span;
}

export interface PreprocProblem {
	readonly span: Span;
	readonly message: string;
	readonly severity: 'error' | 'warning';
	/** Set on what the lexer reports, which is a syntax problem, not a preprocessor one. */
	readonly code?: 'syntax';
}

export type ReportProblem = (problem: PreprocProblem) => void;

export interface PreprocessResult {
	/** Active tokens with directives removed and macros expanded. */
	readonly tokens: readonly Token[];
	readonly includes: readonly IncludeDirective[];
	readonly macros: ReadonlyMap<string, MacroDef>;
	/** Regions excluded by `#if`/`#ifdef`, for greying out in the editor. */
	readonly inactiveRanges: readonly Span[];
	readonly problems: readonly PreprocProblem[];
}

export interface PreprocessOptions {
	/** Macros considered already defined, e.g. from the compiler's command line. */
	readonly predefined?: ReadonlyMap<string, MacroDef>;
	/** Shared macro table; mutated so a unit sees macros across `#include`s. */
	readonly macros?: Map<string, MacroDef>;
	/** Added to every span, placing this file inside a unit's offset space. */
	readonly base?: number;
	/** Returns the included file's tokens to splice in at the directive. */
	readonly splice?: (directive: IncludeDirective) => readonly Token[] | undefined;
}
