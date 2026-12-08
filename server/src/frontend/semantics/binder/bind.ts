import type { P4Problem } from '../problems/codes.js';
import type * as ast from '../../syntax/ast/ast.js';
import type { Syntax } from '../../syntax/index.js';
import type { Reference, Scope, Sym } from './model.js';
import { declareName } from './declareNames.js';
import { resolveDecl } from './resolveDeclarations.js';
import { Binder } from './binder.js';

export { collectDocComments } from './docComments.js';

/** What the names in one unit refer to: its root scope, every name reference, and what went wrong. */
export interface BoundNames {
	readonly unitScope: Scope;
	readonly references: Reference[];
	readonly problems: P4Problem[];
	/** Every symbol declared anywhere in the unit (every file it includes), for workspace search. */
	readonly allSymbols: Sym[];
}

/** A unit's syntax with its names resolved: what the checks read. */
export interface BoundProgram extends Syntax {
	readonly names: BoundNames;
}

/** The file a unit offset belongs to, and whether it is a library file. */
export interface SymbolOrigin {
	readonly uri: string;
	readonly isLibrary: boolean;
}

export interface BindOptions {
	readonly program: ast.Program;
	/** Doc comments from token trivia, keyed by the offset of the token they precede. */
	readonly docComments: ReadonlyMap<number, string>;
	readonly originOf: (offset: number) => SymbolOrigin;
	/** Position in the token stream; offset order differs from include order. */
	readonly orderOf: (offset: number) => number | undefined;
}

/**
 * Builds the scope tree and resolves every name in a unit, in two passes:
 * declare every top-level name, then resolve. See docs/architecture/server/frontend/semantics.md.
 */
export function bind(options: BindOptions): BoundNames {
	const binder = new Binder(options);
	for (const decl of options.program.declarations) {
		declareName(binder, decl, binder.unitScope);
	}
	for (const decl of options.program.declarations) {
		resolveDecl(binder, decl, binder.unitScope);
	}
	const { unitScope, references, problems, allSymbols } = binder;
	return { unitScope, references, problems, allSymbols };
}
