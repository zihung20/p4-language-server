import { execFile } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { Diagnostic } from 'vscode-languageserver';
import type { CompilerSpec } from '../packs/index.js';
import { type CompilerOverride } from '../project/index.js';
import { uriToPath } from '../files/index.js';
import { parseCompilerOutput, type PathMapping } from './parseOutput.js';

export interface CompileRequest {
	readonly key: string;
	readonly entryUri: string;
	readonly spec: CompilerSpec;
	readonly includePaths: readonly string[];
	readonly defines: Readonly<Record<string, string>>;
	readonly override?: CompilerOverride;
}

export type CompileResult =
	| { readonly kind: 'done'; readonly diagnostics: Map<string, Diagnostic[]> }
	| { readonly kind: 'cancelled' }
	| { readonly kind: 'missing'; readonly command: string };

const TIMEOUT_MS = 120_000;

/** Runs a pack's compiler on an entry; a newer run for the same key kills the older one. */
export class CompilerRunner {
	private readonly running = new Map<string, AbortController>();

	async run(request: CompileRequest): Promise<CompileResult> {
		this.running.get(request.key)?.abort();
		const controller = new AbortController();
		this.running.set(request.key, controller);
		const entryPath = uriToPath(request.entryUri);
		if (!entryPath) {
			return { kind: 'cancelled' };
		}

		const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p4-ls-'));
		const mapping = pathMapping(request.override?.pathMap ?? {});
		const argv = [...(request.override?.wrapper ?? []), ...expandCommand(request, entryPath, tempDir, mapping)];
		try {
			const outcome = await exec(argv, path.dirname(entryPath), controller.signal);
			if (outcome.kind !== 'done') {
				return outcome.kind === 'missing' ? { kind: 'missing', command: argv[0]! } : outcome;
			}
			const source = path.basename(request.spec.command[0] ?? 'compiler');
			return {
				kind: 'done',
				diagnostics: parseCompilerOutput(outcome.output, request.spec.errorFormats, path.dirname(entryPath), mapping, source)
			};
		} finally {
			if (this.running.get(request.key) === controller) {
				this.running.delete(request.key);
			}
			fs.rmSync(tempDir, { recursive: true, force: true });
		}
	}
}

function expandCommand(
	request: CompileRequest,
	entryPath: string,
	tempDir: string,
	mapping: PathMapping & { toCompiler(p: string): string }
): string[] {
	return request.spec.command.flatMap((arg) => {
		if (arg === '${includePaths}') {
			return request.includePaths.flatMap((dir) => ['-I', mapping.toCompiler(dir)]);
		}
		if (arg === '${defines}') {
			return Object.entries(request.defines).map(([k, v]) => `-D${k}=${v}`);
		}
		return [arg.replace('${entry}', mapping.toCompiler(entryPath)).replace('${tmp}', tempDir)];
	});
}

export function pathMapping(map: Readonly<Record<string, string>>): PathMapping & { toCompiler(p: string): string } {
	const pairs = Object.entries(map);
	const swap = (p: string, from: number, to: number): string => {
		for (const pair of pairs) {
			if (p.startsWith(pair[from]!)) {
				return pair[to] + p.slice(pair[from]!.length);
			}
		}
		return p;
	};
	return { toCompiler: (p) => swap(p, 0, 1), toHost: (p) => swap(p, 1, 0) };
}

type ExecOutcome = { kind: 'done'; output: string } | { kind: 'cancelled' } | { kind: 'missing' };

function exec(argv: readonly string[], cwd: string, signal: AbortSignal): Promise<ExecOutcome> {
	return new Promise((resolve) => {
		execFile(argv[0]!, argv.slice(1), { cwd, signal, timeout: TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
			const code = (error as NodeJS.ErrnoException | null)?.code;
			if (code === 'ENOENT') {
				resolve({ kind: 'missing' });
			} else if (code === 'ABORT_ERR') {
				resolve({ kind: 'cancelled' });
			} else {
				resolve({ kind: 'done', output: `${stdout}\n${stderr}` });
			}
		});
	});
}
