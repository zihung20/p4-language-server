import type { Span } from '../../../syntax/unit/lexer/token.js';
import type { Severity as ProblemSeverity } from '../../problems/problem.js';
import type { ProgramView } from './programView.js';

/** The severities a rule may report; rules never report hints. */
export type Severity = Exclude<ProblemSeverity, 'hint'>;

export interface Rule {
	readonly id: string;
	readonly description: string;
	readonly defaultSeverity: Severity | 'off';
	readonly params?: Readonly<Record<string, number | boolean | string>>;
	check(
		program: ProgramView,
		report: (span: Span, message: string) => void,
		params: Readonly<Record<string, unknown>>
	): void;
}
