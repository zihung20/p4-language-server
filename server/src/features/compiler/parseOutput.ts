import * as path from 'node:path';
import { DiagnosticSeverity, type Diagnostic } from 'vscode-languageserver';
import { pathToUri } from '../../files/index.js';

/** Translates paths between the host and where the compiler runs (e.g. a container). */
export interface PathMapping {
	toCompiler(hostPath: string): string;
	/** Rewrites a path as the compiler printed it back to a host path. */
	toHost(compilerPath: string): string;
}

/** One problem as a line of compiler output reports it, before any path mapping. */
interface ReportedProblem {
	readonly file: string;
	readonly line: string;
	readonly column: string | undefined;
	readonly message: string;
	readonly severity: string | undefined;
}

/** Compiler output → diagnostics grouped by file URI. */
export function parseCompilerOutput(
	output: string,
	formats: readonly string[],
	cwd: string,
	mapping: PathMapping,
	source: string
): Map<string, Diagnostic[]> {
	const patterns = formats.map((format) => new RegExp(format));
	const byUri = new Map<string, Diagnostic[]>();
	const seen = new Set<string>();
	for (const outputLine of output.split('\n')) {
		const problem = reportedProblem(outputLine, patterns);
		if (!problem) {
			continue;
		}
		const key = `${problem.file}:${problem.line}:${problem.message}`;
		if (seen.has(key)) {
			continue;
		}
		seen.add(key);
		const uri = pathToUri(path.resolve(cwd, mapping.toHost(problem.file)));
		const diagnostics = byUri.get(uri) ?? [];
		diagnostics.push(toDiagnostic(problem, source));
		byUri.set(uri, diagnostics);
	}
	return byUri;
}

/** The problem on `outputLine`, by the first format that matches it with a file, line and message. */
function reportedProblem(outputLine: string, patterns: readonly RegExp[]): ReportedProblem | undefined {
	const trimmed = outputLine.trim();
	const groups = patterns.map((pattern) => pattern.exec(trimmed)?.groups).find((g) => g !== undefined);
	const file = groups?.['file'];
	const line = groups?.['line'];
	const message = groups?.['message'];
	if (!groups || !file || !line || !message?.trim()) {
		return undefined;
	}
	return { file, line, column: groups['col'], message, severity: groups['severity'] };
}

/** Compilers count lines and columns from 1, LSP from 0. */
function toDiagnostic(problem: ReportedProblem, source: string): Diagnostic {
	const line = Math.max(0, Number(problem.line) - 1);
	const character = Math.max(0, Number(problem.column ?? 1) - 1);
	const isError = /error/i.test(problem.severity ?? '');
	return {
		range: { start: { line, character }, end: { line, character: character + 1 } },
		message: problem.message.trim(),
		severity: isError ? DiagnosticSeverity.Error : DiagnosticSeverity.Warning,
		source
	};
}
