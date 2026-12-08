import type { Syntax } from '../syntax/index.js';
import { bind, collectDocComments, type BoundNames, type BoundProgram } from './binder/bind.js';
import { findProblems, type CheckOptions } from './checks/index.js';
import type { Problem } from './problems/problem.js';

export type { CheckOptions } from './checks/index.js';

/** What the semantics half makes: what each name refers to, and every mistake. */
export interface Semantics {
	readonly names: BoundNames;
	readonly problems: readonly Problem[];
}

/** The semantics half: from the AST to what it means. */
export function readSemantics(syntax: Syntax, checks: CheckOptions, log: (message: string) => void): Semantics {
	const bound = bindNames(syntax);
	const problems = findProblems(bound, checks, log);
	return { names: bound.names, problems };
}

export function bindNames(syntax: Syntax): BoundProgram {
	const { unit, program } = syntax;
	const names = bind({
		program,
		docComments: collectDocComments(unit.tokens),
		originOf: (offset) => {
			const file = unit.map.fileAt(offset);
			return { uri: file?.uri ?? unit.spec.entryUri, isLibrary: file?.isLibrary ?? false };
		},
		orderOf: unit.orderOf
	});
	return { ...syntax, names };
}
