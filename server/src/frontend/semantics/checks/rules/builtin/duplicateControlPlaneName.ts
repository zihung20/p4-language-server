import type { Rule } from '../rule.js';
import { controlPlaneName } from '../../../queries/controlPlane.js';

/** P4Info rejects two tables, or two actions, with the same control-plane name. */
export const duplicateControlPlaneName: Rule = {
	id: 'core/duplicate-control-plane-name',
	description: 'Two tables or two actions share one control-plane name.',
	defaultSeverity: 'error',
	check(program, report) {
		const seen = new Map<string, string>();
		for (const symbol of program.bound.names.allSymbols) {
			if (symbol.kind !== 'table' && symbol.kind !== 'action') {
				continue;
			}
			const name = controlPlaneName(symbol);
			if (!name || !program.isUserCode(symbol.nameSpan)) {
				continue;
			}
			const key = `${symbol.kind}:${name}`;
			const declaredAt = symbol.uri + symbol.nameSpan.start;
			const firstDeclaredAt = seen.get(key);
			if (firstDeclaredAt !== undefined && firstDeclaredAt !== declaredAt) {
				report(symbol.nameSpan, `Another ${symbol.kind} already has the control-plane name \`${name}\`.`);
			}
			seen.set(key, firstDeclaredAt ?? declaredAt);
		}
	}
};
