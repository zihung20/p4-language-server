import type { Rule } from '../types.js';

/**
 * Tofino evaluates an `if` in a gateway, which matches a limited number of
 * condition bits. Nested `if`s become one gateway chain, so the bits of every
 * enclosing condition count too. The default of 44 is the commonly quoted
 * Tofino-1 gateway limit; it is a parameter because no bf-p4c source states it
 * as a single constant.
 */
export const conditionWidth: Rule = {
	id: 'tna/condition-width',
	description: 'An if (with the ifs it is nested in) compares more bits than a Tofino gateway matches.',
	defaultSeverity: 'warning',
	params: { limitBits: 44, countEnclosing: true },
	check(program, report, params) {
		const limit = Number(params['limitBits'] ?? 44);
		const countEnclosing = params['countEnclosing'] !== false;
		for (const view of program.ifs()) {
			const bits = countEnclosing ? view.totalBits : view.ownBits;
			const outerBits = countEnclosing ? bits - view.ownBits : 0;
			if (bits <= limit || outerBits > limit || !program.isUserCode(view.stmt.span)) {
				continue;
			}
			report(
				view.stmt.condition.span,
				`This condition compares ${bits} bits${outerBits > 0 ? ` with its enclosing ifs` : ''}; a Tofino gateway matches at most ${limit}.`
			);
		}
	}
};
