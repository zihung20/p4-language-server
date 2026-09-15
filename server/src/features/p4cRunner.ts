import { execFile, execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { DiagnosticSeverity, type Diagnostic } from 'vscode-languageserver';
import { uriToPath } from '../preproc/includeGraph.js';

export interface CompilerSettings {
	readonly enable: boolean;
	readonly path: string;
	readonly args: readonly string[];
	readonly runOn: 'save' | 'never';
	readonly includePaths: readonly string[];
}

export type CompilerStatus =
	| { readonly state: 'disabled' }
	| { readonly state: 'missing'; readonly path: string }
	| { readonly state: 'ready'; readonly path: string; readonly version: string };

/**
 * Optionally runs the real `p4c` and merges its errors with our own.
 *
 * The built-in analyzer is the primary source of diagnostics: it runs on every
 * keystroke and needs nothing installed. This adds the errors only a real
 * compiler can find, for people who have one. When `p4c` is absent -- which it
 * is on a machine that compiles inside a VM -- the feature disables itself
 * silently rather than nagging on every save.
 */
export class P4cRunner {
	private status: CompilerStatus = { state: 'disabled' };
	private probedPath: string | undefined;

	/** Checks once whether the configured compiler exists. */
	probe(settings: CompilerSettings): CompilerStatus {
		if (!settings.enable) {
			this.status = { state: 'disabled' };
			return this.status;
		}

		if (this.probedPath === settings.path && this.status.state !== 'disabled') {
			return this.status;
		}
		this.probedPath = settings.path;

		try {
			const output = execFileSync(settings.path, ['--version'], {
				encoding: 'utf8',
				timeout: 5000,
				stdio: ['ignore', 'pipe', 'pipe']
			});
			this.status = {
				state: 'ready',
				path: settings.path,
				version: output.split('\n')[0]?.trim() ?? 'unknown'
			};
		} catch {
			this.status = { state: 'missing', path: settings.path };
		}

		return this.status;
	}

	getStatus(): CompilerStatus {
		return this.status;
	}

	/**
	 * Compiles the document and returns the compiler's diagnostics.
	 *
	 * Output goes to a temporary directory so that running the compiler for
	 * diagnostics never writes into the user's build directory.
	 */
	async run(uri: string, text: string, settings: CompilerSettings): Promise<Diagnostic[]> {
		if (this.probe(settings).state !== 'ready') return [];

		const filePath = uriToPath(uri);
		if (!filePath) return [];

		const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p4-ls-'));
		// The compiler reads the file from disk, so unsaved edits are written to a
		// sibling temporary file to keep relative includes resolving.
		const tempFile = path.join(path.dirname(filePath), `.p4-ls-${path.basename(filePath)}`);

		try {
			fs.writeFileSync(tempFile, text, 'utf8');

			const args = [
				...settings.args,
				...settings.includePaths.flatMap((dir) => ['-I', dir]),
				'-o',
				path.join(outDir, 'out.json'),
				tempFile
			];

			const output = await this.exec(settings.path, args);
			return parseCompilerOutput(output, tempFile, filePath);
		} catch {
			return [];
		} finally {
			try {
				fs.rmSync(tempFile, { force: true });
			} catch { /* the file may already be gone */ }
			try {
				fs.rmSync(outDir, { recursive: true, force: true });
			} catch { /* best effort */ }
		}
	}

	private exec(command: string, args: readonly string[]): Promise<string> {
		return new Promise((resolve) => {
			execFile(
				command,
				[...args],
				{ timeout: 20_000, maxBuffer: 4 * 1024 * 1024 },
				(_error, stdout, stderr) => resolve(`${stdout}\n${stderr}`)
			);
		});
	}
}

/**
 * Parses `p4c`'s `file(line): error: message` output.
 *
 * Diagnostics for the temporary file are remapped onto the real one; anything
 * reported in another file (an include, usually) is dropped, since the editor
 * would otherwise attach it to the wrong document.
 */
export function parseCompilerOutput(
	output: string,
	tempFile: string,
	realFile: string
): Diagnostic[] {
	const diagnostics: Diagnostic[] = [];
	const seen = new Set<string>();

	// p4c writes `file(line): error: text`, and clang-style `file:line:col: error: text`.
	const patterns = [
		/^(.+?)\((\d+)\):\s*(error|warning)\s*:?\s*(.*)$/,
		/^(.+?):(\d+):(\d+):\s*(error|warning):\s*(.*)$/
	];

	for (const line of output.split('\n')) {
		for (const pattern of patterns) {
			const match = pattern.exec(line.trim());
			if (!match) continue;

			const file = match[1]!;
			const isParenForm = pattern === patterns[0];
			const lineNumber = Number(isParenForm ? match[2] : match[2]);
			const column = isParenForm ? 1 : Number(match[3]);
			const severityText = isParenForm ? match[3] : match[4];
			const message = (isParenForm ? match[4] : match[5]) ?? '';

			if (path.resolve(file) !== path.resolve(tempFile) && path.resolve(file) !== path.resolve(realFile)) {
				break;
			}
			if (!message.trim()) break;

			const key = `${lineNumber}:${column}:${message}`;
			if (seen.has(key)) break;
			seen.add(key);

			const zeroBasedLine = Math.max(0, lineNumber - 1);
			const zeroBasedColumn = Math.max(0, column - 1);

			diagnostics.push({
				range: {
					start: { line: zeroBasedLine, character: zeroBasedColumn },
					end: { line: zeroBasedLine, character: zeroBasedColumn + 1 }
				},
				message: message.trim(),
				severity: severityText === 'error' ? DiagnosticSeverity.Error : DiagnosticSeverity.Warning,
				source: 'p4c'
			});
			break;
		}
	}

	return diagnostics;
}
