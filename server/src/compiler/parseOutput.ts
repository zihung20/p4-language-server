import * as path from 'node:path';
import { DiagnosticSeverity, type Diagnostic } from 'vscode-languageserver';
import { pathToUri } from '../files/index.js';

export interface PathMapping {
	/** Rewrites a path as the compiler printed it back to a host path. */
	toHost(compilerPath: string): string;
}

/** Compiler output → diagnostics grouped by file URI. */
export function parseCompilerOutput(
	output: string,
	formats: readonly string[],
	cwd: string,
	mapping: PathMapping,
	source: string
): Map<string, Diagnostic[]> {
	const patterns = formats.map((f) => new RegExp(f));
	const byUri = new Map<string, Diagnostic[]>();
	const seen = new Set<string>();
	for (const line of output.split('\n')) {
		const groups = patterns.map((p) => p.exec(line.trim())?.groups).find((g) => g !== undefined);
		if (!groups?.['file'] || !groups['line'] || !groups['message']?.trim()) {
			continue;
		}
		const key = `${groups['file']}:${groups['line']}:${groups['message']}`;
		if (seen.has(key)) {
			continue;
		}
		seen.add(key);
		const uri = pathToUri(path.resolve(cwd, mapping.toHost(groups['file'])));
		const lineNo = Math.max(0, Number(groups['line']) - 1);
		const col = Math.max(0, Number(groups['col'] ?? 1) - 1);
		byUri.set(uri, [
			...(byUri.get(uri) ?? []),
			{
				range: { start: { line: lineNo, character: col }, end: { line: lineNo, character: col + 1 } },
				message: groups['message'].trim(),
				severity: /error/i.test(groups['severity'] ?? '') ? DiagnosticSeverity.Error : DiagnosticSeverity.Warning,
				source
			}
		]);
	}
	return byUri;
}
