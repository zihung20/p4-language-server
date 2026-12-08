import {
	DiagnosticSeverity,
	DiagnosticTag,
	type Diagnostic,
	type DiagnosticRelatedInformation
} from 'vscode-languageserver';
import type { Analysis, Problem, Severity } from '../frontend/index.js';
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
export function toDiagnostics(analysis: Analysis, uri: string, max: number): Diagnostic[] {
	return analysis.problems
		.filter((problem) => inFile(analysis, uri, problem.span))
		.slice(0, max)
		.map((problem) => toDiagnostic(analysis, uri, problem));
}

function toDiagnostic(analysis: Analysis, uri: string, problem: Problem): Diagnostic {
	// An empty span would be invisible; widen it to one character.
	const visibleSpan = { start: problem.span.start, end: Math.max(problem.span.end, problem.span.start + 1) };
	const range = rangeOf(analysis, visibleSpan);
	const related = problem.related;
	const relatedInformation: DiagnosticRelatedInformation[] | undefined = related && [
		{ location: locationOf(analysis, related.span) ?? { uri, range }, message: related.message }
	];
	return {
		range,
		message: problem.message,
		severity: SEVERITY[problem.severity],
		source: problem.source ?? 'p4',
		code: problem.code,
		...(problem.unnecessary ? { tags: [DiagnosticTag.Unnecessary] } : {}),
		...(relatedInformation ? { relatedInformation } : {})
	};
}
