import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { Diagnostic } from 'vscode-languageserver';
import { uriToPath } from '../../files/index.js';
import { parseCompilerOutput, type PathMapping } from './parseOutput.js';

/** The part of a pack's `compiler` the runner uses; lsp/ passes the pack's in as it is. */
interface CompilerCommand {
	readonly command: readonly string[];
	readonly errorFormats: readonly string[];
}

/** The part of a target's `compiler` in `p4project.json` the runner uses, such as a Docker wrapper. */
interface CompilerWrapper {
	readonly wrapper?: readonly string[];
	readonly pathMap?: Readonly<Record<string, string>>;
}

export interface CompileRequest {
	readonly key: string;
	readonly entryUri: string;
	readonly spec: CompilerCommand;
	readonly includePaths: readonly string[];
	readonly defines: Readonly<Record<string, string>>;
	readonly override?: CompilerWrapper;
}

export type CompileResult =
	| { readonly kind: 'done'; readonly diagnostics: Map<string, Diagnostic[]> }
	| { readonly kind: 'cancelled' }
	| { readonly kind: 'timedOut'; readonly seconds: number }
	| { readonly kind: 'missing'; readonly command: string };

const DEFAULT_TIMEOUT_MS = 120_000;
const MS_PER_SECOND = 1000;
/** More output than this stops the compiler; a real error list is far shorter. */
const MAX_OUTPUT_BYTES = 8_388_608;

/** Runs a pack's compiler on an entry; a newer run for the same key kills the older one. */
export class CompilerRunner {
	private readonly running = new Map<string, AbortController>();

	constructor(private readonly timeoutMs = DEFAULT_TIMEOUT_MS) {}

	async run(request: CompileRequest): Promise<CompileResult> {
		const entryPath = uriToPath(request.entryUri);
		if (!entryPath) {
			return { kind: 'cancelled' };
		}
		const controller = this.replaceRunning(request.key);
		const entryDirectory = path.dirname(entryPath);
		const tempDir = mkdtempSync(path.join(os.tmpdir(), 'p4-ls-'));
		const mapping = pathMapping(request.override?.pathMap ?? {});
		const argv = [...(request.override?.wrapper ?? []), ...expandCommand(request, entryPath, tempDir, mapping)];
		try {
			const outcome = await exec(argv, {
				cwd: entryDirectory,
				signal: controller.signal,
				timeout: this.timeoutMs
			});
			switch (outcome.kind) {
				case 'missing':
					return { kind: 'missing', command: argv[0]! };
				case 'timedOut':
					return { kind: 'timedOut', seconds: this.timeoutMs / MS_PER_SECOND };
				case 'cancelled':
					return outcome;
			}
			const source = path.basename(request.spec.command[0] ?? 'compiler');
			const formats = request.spec.errorFormats;
			const diagnostics = parseCompilerOutput(outcome.output, formats, entryDirectory, mapping, source);
			return { kind: 'done', diagnostics };
		} finally {
			this.forget(request.key, controller);
			rmSync(tempDir, { recursive: true, force: true });
		}
	}

	/** Cancels the run already going for `key`, if any, and registers a new one. */
	private replaceRunning(key: string): AbortController {
		this.running.get(key)?.abort();
		const controller = new AbortController();
		this.running.set(key, controller);
		return controller;
	}

	/** Unregisters a finished run, unless a newer run for `key` has taken its place. */
	private forget(key: string, controller: AbortController): void {
		if (this.running.get(key) === controller) {
			this.running.delete(key);
		}
	}
}

function expandCommand(request: CompileRequest, entryPath: string, tempDir: string, mapping: PathMapping): string[] {
	return request.spec.command.flatMap((arg) => {
		if (arg === '${includePaths}') {
			return request.includePaths.flatMap((dir) => ['-I', mapping.toCompiler(dir)]);
		}
		if (arg === '${defines}') {
			return Object.entries(request.defines).map(([name, value]) => `-D${name}=${value}`);
		}
		return [arg.replace('${entry}', mapping.toCompiler(entryPath)).replace('${tmp}', tempDir)];
	});
}

type PrefixRewrite = readonly [from: string, to: string];

/** `map` takes each host path prefix to the prefix the compiler sees it under. */
export function pathMapping(map: Readonly<Record<string, string>>): PathMapping {
	const hostToCompiler: readonly PrefixRewrite[] = Object.entries(map);
	const compilerToHost = hostToCompiler.map(([host, compiler]): PrefixRewrite => [compiler, host]);
	return {
		toCompiler: (hostPath) => rewritePrefix(hostPath, hostToCompiler),
		toHost: (compilerPath) => rewritePrefix(compilerPath, compilerToHost)
	};
}

/** The first rewrite whose prefix matches wins. */
function rewritePrefix(filePath: string, rewrites: readonly PrefixRewrite[]): string {
	for (const [from, to] of rewrites) {
		if (filePath.startsWith(from)) {
			return to + filePath.slice(from.length);
		}
	}
	return filePath;
}

type ExecOutcome =
	{ kind: 'done'; output: string } | { kind: 'cancelled' } | { kind: 'timedOut' } | { kind: 'missing' };

interface ExecOptions {
	readonly cwd: string;
	readonly signal: AbortSignal;
	readonly timeout: number;
}

function exec(argv: readonly string[], options: ExecOptions): Promise<ExecOutcome> {
	return new Promise((resolve) => {
		execFile(argv[0]!, argv.slice(1), { ...options, maxBuffer: MAX_OUTPUT_BYTES }, (failure, stdout, stderr) => {
			if (failure?.code === 'ENOENT') {
				resolve({ kind: 'missing' });
			} else if (failure?.code === 'ABORT_ERR') {
				resolve({ kind: 'cancelled' });
			} else if (failure?.killed) {
				// Killed by `timeout`: the output is cut short, so it must not replace the last real run.
				resolve({ kind: 'timedOut' });
			} else {
				resolve({ kind: 'done', output: `${stdout}\n${stderr}` });
			}
		});
	});
}
