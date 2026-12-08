import type { Connection, Diagnostic } from 'vscode-languageserver';
import { CompilingNotification } from '../../../shared/protocol.js';
import { CompilerRunner } from '../compiler/index.js';
import type { Target } from '../project/index.js';
import type { DiagnosticsCollector } from '../workspace/diagnosticsCollector.js';
import type { Session } from '../workspace/session.js';

const TYPING_DEBOUNCE_MS = 150;
const SAVE_DEBOUNCE_MS = 500;

/**
 * Publishes diagnostics: the server's own shortly after typing stops, and the
 * compiler's after a save. An edit can change diagnostics in every file that
 * includes the edited one, so every open file is republished.
 */
export class DiagnosticsScheduler {
	private typingTimer: NodeJS.Timeout | undefined;
	private readonly saveTimers = new Map<string, NodeJS.Timeout>();
	private readonly compiler = new CompilerRunner();
	/** Compiler diagnostics per unit (`unitKey`), then per file. */
	private readonly compiled = new Map<string, { target: string; byFile: Map<string, Diagnostic[]> }>();
	/** Packs whose compiler is not installed; not retried until restart. */
	private readonly missing = new Set<string>();

	constructor(
		private readonly connection: Connection,
		private readonly session: Session,
		private readonly collector: DiagnosticsCollector,
		private readonly openUris: () => readonly string[]
	) {}

	changed(): void {
		clearTimeout(this.typingTimer);
		this.typingTimer = setTimeout(() => this.publishAll(), TYPING_DEBOUNCE_MS);
	}

	saved(uri: string): void {
		clearTimeout(this.saveTimers.get(uri));
		this.saveTimers.set(
			uri,
			setTimeout(() => void this.compile(uri), SAVE_DEBOUNCE_MS)
		);
	}

	closed(uri: string): void {
		this.connection.sendDiagnostics({ uri, diagnostics: [] });
	}

	publishAll(): void {
		for (const uri of this.openUris()) {
			this.publish(uri);
		}
	}

	private publish(uri: string): void {
		const started = Date.now();
		try {
			const diagnostics = [...this.collector.diagnosticsFor(uri), ...this.compiledFor(uri)];
			this.connection.sendDiagnostics({ uri, diagnostics });
		} catch (error) {
			this.connection.console.error(`diagnostics for ${uri} failed: ${String(error)}`);
		}
		if (this.session.settings.logTimings) {
			this.connection.console.log(`diagnostics ${uri}: ${Date.now() - started} ms`);
		}
	}

	private compiledFor(uri: string): Diagnostic[] {
		const { allTargets } = this.session.settings.compiler;
		return [...this.compiled.values()]
			.filter(({ target }) => allTargets || target === this.session.activeTargetFor(uri))
			.flatMap(({ byFile }) => byFile.get(uri) ?? []);
	}

	private async compile(uri: string): Promise<void> {
		this.saveTimers.delete(uri);
		const units = this.session.unitsToCompile(uri);
		await Promise.all(units.map(({ target, entry }) => this.compileEntry(target, entry)));
		this.publishAll();
	}

	private async compileEntry(target: Target, entry: string): Promise<void> {
		const pack = target.pack;
		if (!pack?.compiler || this.missing.has(pack.id)) {
			return;
		}
		if (pack.compiler.enabledByDefault === false && !target.compiler) {
			return;
		}
		void this.connection.sendNotification(CompilingNotification, { target: target.name, running: true });
		const result = await this.compiler.run({
			key: unitKey(target, entry),
			entryUri: entry,
			spec: pack.compiler,
			includePaths: this.session.libraryPaths(pack),
			defines: { ...pack.defines, ...target.defines },
			...(target.compiler ? { override: target.compiler } : {})
		});
		void this.connection.sendNotification(CompilingNotification, { target: target.name, running: false });
		if (result.kind === 'missing') {
			this.missing.add(pack.id);
			this.connection.console.log(`Compiler \`${result.command}\` not found; compile-on-save is off for the ${pack.id} pack.`);
		} else if (result.kind === 'done') {
			this.compiled.set(unitKey(target, entry), { target: target.name, byFile: result.diagnostics });
		}
	}
}

/** One compile job: a target's entry. */
function unitKey(target: Target, entry: string): string {
	return `${target.name}\0${entry}`;
}
