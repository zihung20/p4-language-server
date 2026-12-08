import type { Problem } from '../common/problem.js';
import type { Analysis } from '../analysis/analyzer.js';
import type { Rule, Severity } from './types.js';
import { ProgramView } from './programView.js';

/** A severity, or an object with an optional severity plus rule parameters. */
export type RuleSetting = Severity | 'off' | ({ readonly severity?: Severity | 'off' } & Readonly<Record<string, unknown>>);

export interface RuleRunOptions {
	readonly settings: Readonly<Record<string, RuleSetting>>;
	/** Called when a rule throws; the other rules still run. */
	readonly onError: (ruleId: string, error: unknown) => void;
}

export function runRules(analysis: Analysis, rules: readonly Rule[], options: RuleRunOptions): Problem[] {
	const program = new ProgramView(analysis);
	const findings: Problem[] = [];
	for (const rule of rules) {
		const { severity, params } = resolveSetting(rule, options.settings[rule.id]);
		if (severity === 'off') {
			continue;
		}
		const source = rule.id.includes('/') ? rule.id.slice(0, rule.id.indexOf('/')) : 'core';
		try {
			rule.check(program, (span, message) => findings.push({ span, message, severity, code: rule.id, source }), params);
		} catch (error) {
			options.onError(rule.id, error);
		}
	}
	return findings;
}

function resolveSetting(
	rule: Rule,
	setting: RuleSetting | undefined
): { severity: Severity | 'off'; params: Readonly<Record<string, unknown>> } {
	if (typeof setting !== 'object') {
		return { severity: setting ?? rule.defaultSeverity, params: rule.params ?? {} };
	}
	const { severity, ...overrides } = setting;
	return { severity: severity ?? rule.defaultSeverity, params: { ...rule.params, ...overrides } };
}
