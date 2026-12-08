import type { Problem } from '../../common/problem.js';
import type * as ast from '../../parser/ast/index.js';
import type { Reference, Scope, Sym } from '../model.js';
import { declareTopLevel } from './declareNames.js';
import { resolveDecl } from './resolveDeclarations.js';
import { BindState } from './state.js';

export { collectDocComments } from './docComments.js';

/** The binder's output for one unit: its root scope, every name reference, and what went wrong. */
export interface BoundUnit {
	readonly program: ast.Program;
	readonly unitScope: Scope;
	readonly references: Reference[];
	readonly diagnostics: Problem[];
	/** Every symbol declared anywhere in the unit (every file it includes), for workspace search. */
	readonly allSymbols: Sym[];
}

export interface BindOptions {
	readonly program: ast.Program;
	/** Doc comments from token trivia, keyed by the offset of the token they precede. */
	readonly docComments: ReadonlyMap<number, string>;
	/** The file a unit offset belongs to, and whether it is a library file. */
	readonly originOf: (offset: number) => { readonly uri: string; readonly isLibrary: boolean };
	/** Position in the token stream; offset order differs from include order. */
	readonly orderOf: (offset: number) => number | undefined;
}

/**
 * Builds the scope tree and resolves every name in a unit, in two passes:
 * declare every top-level name, then resolve. See docs/architecture/server/binder.md.
 */
export function bind(options: BindOptions): BoundUnit {
	const state = new BindState(options);
	for (const decl of options.program.declarations) {
		declareTopLevel(state, decl, state.unitScope);
	}
	for (const decl of options.program.declarations) {
		resolveDecl(state, decl, state.unitScope);
	}
	const { unitScope, references, diagnostics, allSymbols } = state;
	return { program: options.program, unitScope, references, diagnostics, allSymbols };
}
