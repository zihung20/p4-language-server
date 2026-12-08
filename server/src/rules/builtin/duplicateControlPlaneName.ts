import type { Rule } from '../types.js';
import { controlPlaneName } from '../../analysis/controlPlane.js';

/** P4Info rejects two tables, or two actions, with the same control-plane name. */
export const duplicateControlPlaneName: Rule = {
	id: 'core/duplicate-control-plane-name',
	description: 'Two tables or two actions share one control-plane name.',
	defaultSeverity: 'error',
	check(program, report) {
		const seen = new Map<string, string>();
		for (const symbol of program.analysis.bound.allSymbols) {
			if (symbol.kind !== 'table' && symbol.kind !== 'action') {
				continue;
			}
			const name = controlPlaneName(symbol);
			if (!name || !program.isUserCode(symbol.nameSpan)) {
				continue;
			}
			const key = `${symbol.kind}:${name}`;
			const previous = seen.get(key);
			if (previous !== undefined && previous !== symbol.uri + symbol.nameSpan.start) {
				report(symbol.nameSpan, `Another ${symbol.kind} already has the control-plane name \`${name}\`.`);
			}
			seen.set(key, previous ?? symbol.uri + symbol.nameSpan.start);
		}
	}
};
