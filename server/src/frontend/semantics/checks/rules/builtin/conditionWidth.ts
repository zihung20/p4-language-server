import type { Rule } from '../rule.js';

/**
 * Tofino matches an `if` in a gateway with limited condition bits, nested `if`s included.
 * 44 is the commonly quoted Tofino-1 limit, a parameter since bf-p4c states no constant.
 */
export const conditionWidth: Rule = {
	id: 'tna/condition-width',
	description: 'An if (with the ifs it is nested in) compares more bits than a Tofino gateway matches.',
	defaultSeverity: 'warning',
	params: { limitBits: 44, countEnclosing: true },
	check(program, report, params) {
		const limit = Number(params['limitBits']);
		const countEnclosing = params['countEnclosing'] !== false;
		for (const ifView of program.ifs()) {
			const bits = countEnclosing ? ifView.totalBits : ifView.ownBits;
			const outerBits = countEnclosing ? bits - ifView.ownBits : 0;
			// Reported once, at the enclosing if that first crosses the limit, not again at every if inside it.
			const alreadyReported = outerBits > limit;
			if (bits <= limit || alreadyReported || !program.isUserCode(ifView.stmt.span)) {
				continue;
			}
			const withEnclosing = outerBits > 0 ? ' with its enclosing ifs' : '';
			report(
				ifView.stmt.condition.span,
				`This condition compares ${bits} bits${withEnclosing}; a Tofino gateway matches at most ${limit}.`
			);
		}
	}
};
