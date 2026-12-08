import type { Span } from '../lexer/token.js';
import type { ProgramView } from './programView.js';

export type Severity = 'error' | 'warning' | 'info';

export interface Rule {
	readonly id: string;
	readonly description: string;
	readonly defaultSeverity: Severity | 'off';
	readonly params?: Readonly<Record<string, number | boolean | string>>;
	check(program: ProgramView, report: (span: Span, message: string) => void, params: Readonly<Record<string, unknown>>): void;
}
