import { DiagnosticSeverity, type Diagnostic } from 'vscode-languageserver';
import type { Analysis } from '../../server/src/frontend/index.js';
import { toDiagnostics } from '../../server/src/features/diagnostics.js';

/** A diagnostic's message as text; LSP 3.18 allows Markdown messages too. */
export function messageOf(diagnostic: Diagnostic): string {
	return typeof diagnostic.message === 'string' ? diagnostic.message : diagnostic.message.value;
}

/** A unit's problems in `uri`, as diagnostics. */
export function diagnosticsOf(analysis: Analysis, uri: string = analysis.entryUri): Diagnostic[] {
	return toDiagnostics(analysis, uri, 1000);
}

/** The messages of the errors among `diagnostics`, as the Problems panel lists them. */
export function errorMessages(diagnostics: readonly Diagnostic[]): string[] {
	return diagnostics.filter((d) => d.severity === DiagnosticSeverity.Error).map(messageOf);
}
