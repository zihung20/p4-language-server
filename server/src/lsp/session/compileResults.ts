import type { Diagnostic } from 'vscode-languageserver';
import { CompilerRunner, type CompileRequest, type CompileResult } from '../../features/compiler/index.js';
import type { Pack, Projects, Target, TargetEntry } from '../../targets/index.js';
import { CompilePolicy } from './compilePolicy.js';

export interface CompileOptions {
	/** An untrusted workspace runs no compiler. */
	readonly trusted: boolean;
	readonly log: (message: string) => void;
	/** Called when a target starts or stops compiling, for the client's spinner. */
	readonly compiling?: (target: string, running: boolean) => void;
}

interface LastCompile {
	readonly target: string;
	readonly diagnosticsByFile: Map<string, Diagnostic[]>;
}

/** Runs the pack's compiler on the units a save compiles, and keeps each unit's last errors. */
export class CompileResults {
	private readonly compiler = new CompilerRunner();
	private readonly lastCompiles = new Map<string, LastCompile>();
	/** Packs whose compiler is not installed; not retried until restart. */
	private readonly packsWithoutCompiler = new Set<string>();
	/** Compiles in flight per target name; a save can start one before the last one ends. */
	private readonly runningCompiles = new Map<string, number>();

	private readonly policy: CompilePolicy;

	constructor(
		private readonly projects: Projects,
		private readonly options: CompileOptions
	) {
		this.policy = new CompilePolicy(projects, options.trusted);
	}

	async compileUnitsReading(uri: string): Promise<void> {
		const units = this.policy.unitsToCompile(uri);
		const compiles = units.map((unit) => this.compileEntry(unit));
		await Promise.all(compiles);
	}

	/** The last compile's errors in `uri`, of the targets it shows errors for. */
	diagnosticsFor(uri: string): Diagnostic[] {
		this.dropStale();
		const shown = [...this.lastCompiles.values()].filter(({ target }) => this.policy.showsTarget(uri, target));
		return shown.flatMap(({ diagnosticsByFile }) => diagnosticsByFile.get(uri) ?? []);
	}

	/** A unit no longer compiled (compiler turned off, target gone) must not keep its old errors. */
	private dropStale(): void {
		if (this.lastCompiles.size === 0) {
			return;
		}
		const liveKeys = this.policy.unitsCompiledOnSave().map(({ target, entry }) => unitKey(target, entry));
		const live = new Set(liveKeys);
		for (const key of this.lastCompiles.keys()) {
			if (!live.has(key)) {
				this.lastCompiles.delete(key);
			}
		}
	}

	private async compileEntry({ target, entry, spec }: TargetEntry): Promise<void> {
		const pack = target.pack;
		const compiler = pack?.compiler;
		const knownMissing = pack !== undefined && this.packsWithoutCompiler.has(pack.id);
		if (!pack || !compiler || knownMissing) {
			return;
		}
		this.countRunning(target.name, +1);
		try {
			const request: CompileRequest = {
				key: unitKey(target, entry),
				entryUri: entry,
				spec: compiler,
				includePaths: this.projects.libraryPaths(spec),
				defines: { ...pack.defines, ...target.defines },
				...(target.compiler ? { override: target.compiler } : {})
			};
			const result = await this.compiler.run(request);
			this.record(result, target, pack, entry);
		} catch (error) {
			this.options.log(`compiling ${entry} failed: ${String(error)}`);
		} finally {
			this.countRunning(target.name, -1);
		}
	}

	private record(result: CompileResult, target: Target, pack: Pack, entry: string): void {
		switch (result.kind) {
			case 'done':
				this.lastCompiles.set(unitKey(target, entry), {
					target: target.name,
					diagnosticsByFile: result.diagnostics
				});
				return;
			case 'missing':
				this.packsWithoutCompiler.add(pack.id);
				this.options.log(
					`Compiler \`${result.command}\` not found; compile-on-save is off for the ${pack.id} pack.`
				);
				return;
			case 'timedOut':
				this.options.log(`The compiler ran longer than ${result.seconds} s on ${entry} and was stopped.`);
				return;
			case 'cancelled':
				return;
		}
	}

	/** Reports only when a target starts or stops compiling, however many runs overlap. */
	private countRunning(target: string, change: 1 | -1): void {
		const count = (this.runningCompiles.get(target) ?? 0) + change;
		if (count === 0) {
			this.runningCompiles.delete(target);
		} else {
			this.runningCompiles.set(target, count);
		}
		const firstStarted = count === 1 && change === 1;
		const lastStopped = count === 0;
		if (firstStarted || lastStopped) {
			this.options.compiling?.(target, count > 0);
		}
	}
}

function unitKey(target: Target, entry: string): string {
	return `${target.name}\0${entry}`;
}
