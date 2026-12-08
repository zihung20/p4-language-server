import type { Span } from '../../../syntax/unit/lexer/token.js';
import type { Problem } from '../../problems/problem.js';
import type { BoundProgram } from '../../binder/bind.js';
import { CODES, type P4Problem } from '../../problems/codes.js';
import type { Rule, Severity } from './rule.js';
import { ProgramView } from './programView.js';

/** A severity, or an object with an optional severity plus rule parameters. */
type RuleSetting = Severity | 'off' | ({ readonly severity?: Severity | 'off' } & Readonly<Record<string, unknown>>);

/** The project's `rules` setting: each problem's severity, by code or rule id. */
export type RuleSettings = Readonly<Record<string, RuleSetting>>;

export interface RuleRunOptions {
	readonly settings: RuleSettings;
	/** Called when a rule throws; the other rules still run. */
	readonly onError: (ruleId: string, error: unknown) => void;
}

export function runRules(bound: BoundProgram, rules: readonly Rule[], options: RuleRunOptions): Problem[] {
	const program = new ProgramView(bound);
	const findings: Problem[] = [];
	for (const rule of rules) {
		const { severity, params } = resolveSetting(rule, options.settings[rule.id]);
		if (severity === 'off') {
			continue;
		}
		// A rule id is `<source>/<name>`, e.g. `tna/condition-width`; an id without a source is a core rule.
		const slash = rule.id.indexOf('/');
		const source = slash >= 0 ? rule.id.slice(0, slash) : 'core';
		const report = (span: Span, message: string): void => {
			findings.push({ span, message, severity, code: rule.id, source });
		};
		try {
			rule.check(program, report, params);
		} catch (error) {
			options.onError(rule.id, error);
		}
	}
	return findings;
}

interface ResolvedSetting {
	readonly severity: Severity | 'off';
	readonly params: Readonly<Record<string, unknown>>;
}

function resolveSetting(rule: Rule, setting: RuleSetting | undefined): ResolvedSetting {
	if (typeof setting !== 'object') {
		return { severity: setting ?? rule.defaultSeverity, params: rule.params ?? {} };
	}
	const { severity, ...overrides } = setting;
	return { severity: severity ?? rule.defaultSeverity, params: { ...rule.params, ...overrides } };
}

/** The server's own problems at the severity `rules` sets for their code, or its default; `off` drops them. */
export function applySeverities(problems: readonly P4Problem[], settings: RuleSettings): Problem[] {
	return problems.flatMap((problem) => {
		const setting = settings[problem.code];
		const chosen = typeof setting === 'object' ? setting.severity : setting;
		const severity = chosen ?? CODES[problem.code].severity;
		return severity === 'off' ? [] : [{ ...problem, severity }];
	});
}
