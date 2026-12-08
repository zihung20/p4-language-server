import type { Syntax } from '../../syntax/index.js';
import type { BoundProgram } from '../binder/bind.js';
import type { P4Problem } from '../problems/codes.js';
import type { Problem } from '../problems/problem.js';
import { checkHeaderValidity } from './headerValidity/index.js';
import { checkParserStates } from './parserStates.js';
import { applySeverities, CORE_RULES, runRules, type Rule, type RuleSettings } from './rules/index.js';

/** How to check a unit. */
export interface CheckOptions {
	/** The checks the unit's pack adds. */
	readonly rules: readonly Rule[];
	readonly ruleSettings: RuleSettings;
}

/** Every problem in a program: the server's own at the severity the settings give, then the rules'. */
export function findProblems(
	bound: BoundProgram,
	{ rules: packRules, ruleSettings: settings }: CheckOptions,
	log: (message: string) => void
): Problem[] {
	const found = [...syntaxProblems(bound), ...bound.names.problems, ...runChecks(bound)];
	const ownProblems = applySeverities(found, settings);
	const ruleProblems = runRules(bound, [...CORE_RULES, ...packRules], {
		settings,
		onError: (id, error) => log(`rule ${id} failed: ${String(error)}`)
	});
	return [...ownProblems, ...ruleProblems];
}

const PREPROCESSOR_CODES = { error: 'preprocessor', warning: 'preprocessor-warning' } as const;

/** The preprocessor's and parser's problems, each with its code. */
function syntaxProblems({ unit, parseErrors }: Syntax): P4Problem[] {
	const preprocessor = unit.problems.map(({ span, message, severity, code }) => ({
		span,
		message,
		code: code ?? PREPROCESSOR_CODES[severity]
	}));
	const parser = parseErrors.map((error) => ({ ...error, code: 'syntax' as const }));
	return [...preprocessor, ...parser];
}

/**
 * Checks for mistakes the compiler accepts. They need a sound tree, so they
 * only run when the unit parses without errors.
 */
export function runChecks(bound: BoundProgram): P4Problem[] {
	if (bound.parseErrors.length > 0) {
		return [];
	}
	return [...checkParserStates(bound), ...checkHeaderValidity(bound)];
}
