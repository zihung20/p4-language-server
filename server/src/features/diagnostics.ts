import { DiagnosticSeverity, DiagnosticTag, type Diagnostic } from 'vscode-languageserver';
import type { Problem, Severity } from '../common/problem.js';
import type { Analysis } from '../analysis/analyzer.js';
import { inFile, locationOf, rangeOf } from './locations.js';

const SEVERITY: Record<Severity, DiagnosticSeverity> = {
	error: DiagnosticSeverity.Error,
	warning: DiagnosticSeverity.Warning,
	info: DiagnosticSeverity.Information,
	hint: DiagnosticSeverity.Hint
};

/**
 * Converts a unit's problems to LSP diagnostics for one file: problems in other
 * files of the unit are left out (they show when that file is open), and at
 * most `max` are kept.
 */
export function toDiagnostics(analysis: Analysis, problems: readonly Problem[], uri: string, max: number): Diagnostic[] {
	return problems
		.filter((problem) => inFile(analysis, uri, problem.span))
		.slice(0, max)
		.map((problem) => toDiagnostic(analysis, uri, problem));
}

function toDiagnostic(analysis: Analysis, uri: string, problem: Problem): Diagnostic {
	// An empty span would be invisible; widen it to one character.
	const range = rangeOf(analysis, { start: problem.span.start, end: Math.max(problem.span.end, problem.span.start + 1) });
	const related = problem.related;
	return {
		range,
		message: problem.message,
		severity: SEVERITY[problem.severity],
		source: problem.source ?? 'p4',
		code: problem.code,
		...(problem.unnecessary ? { tags: [DiagnosticTag.Unnecessary] } : {}),
		...(related
			? { relatedInformation: [{ location: locationOf(analysis, related.span) ?? { uri, range }, message: related.message }] }
			: {})
	};
}
