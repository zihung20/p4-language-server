import type { Diagnostic } from 'vscode-languageserver';
import type { Analysis } from '../../server/src/analysis/analyzer.js';
import { runChecks, type CheckSettings } from '../../server/src/analysis/checks/index.js';
import { toDiagnostics } from '../../server/src/features/diagnostics.js';

/** A diagnostic's message as text; LSP 3.18 allows Markdown messages too. */
export function messageOf(diagnostic: Diagnostic): string {
	return typeof diagnostic.message === 'string' ? diagnostic.message : diagnostic.message.value;
}

const ALL_CHECKS: CheckSettings = { parserStates: true, headerValidity: true };

/** A unit's own problems plus the always-on checks, as `uri`'s diagnostics (no pack rules). */
export function diagnosticsOf(analysis: Analysis, uri: string = analysis.entryUri, checks: CheckSettings = ALL_CHECKS): Diagnostic[] {
	return toDiagnostics(analysis, [...analysis.problems, ...runChecks(analysis, checks)], uri, 1000);
}
