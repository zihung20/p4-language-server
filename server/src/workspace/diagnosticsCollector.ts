import type { Diagnostic } from 'vscode-languageserver';
import type { Problem } from '../common/problem.js';
import type { Analysis } from '../analysis/analyzer.js';
import { runChecks } from '../analysis/checks/index.js';
import { toDiagnostics } from '../features/diagnostics.js';
import { CORE_RULES, runRules } from '../rules/index.js';
import type { Session } from './session.js';

/**
 * The server's own diagnostics for a file (not the compiler's). A unit's
 * problems are its own (preprocessor, syntax, names), then the always-on checks,
 * then the pack's rules. With `p4.diagnostics.allTargets` the ones only other
 * targets produce are added, prefixed with the target name.
 */
export class DiagnosticsCollector {
	/** Problems per analysis, with the settings they were computed under; an analysis is replaced when its files change. */
	private readonly cache = new WeakMap<Analysis, { settings: object; problems: Problem[] }>();

	constructor(
		private readonly session: Session,
		private readonly log: (message: string) => void
	) {}

	diagnosticsFor(uri: string): Diagnostic[] {
		// Opened on its own, a vendor header misses what its top-level header includes first.
		if (this.session.isLibraryFile(uri)) {
			return [];
		}
		const own = this.unitDiagnostics(this.session.analysisFor(uri), uri);
		if (!this.session.settings.diagnostics.allTargets) {
			return own;
		}
		const seen = new Set(own.map(diagnosticKey));
		const others = this.session
			.unitsReading(uri)
			.filter(({ target }) => target.name !== this.session.activeTargetFor(uri))
			.flatMap(({ target, analysis }) =>
				this.unitDiagnostics(analysis, uri)
					.filter((d) => !seen.has(diagnosticKey(d)))
					.map((d) => ({ ...d, message: `[${target.name}] ${d.message}` }))
			);
		return [...own, ...others];
	}

	private unitDiagnostics(analysis: Analysis, uri: string): Diagnostic[] {
		return toDiagnostics(analysis, this.problemsOf(analysis), uri, this.session.settings.diagnostics.maxNumberOfProblems);
	}

	private problemsOf(analysis: Analysis): Problem[] {
		const settings = this.session.settings;
		const cached = this.cache.get(analysis);
		if (cached?.settings === settings) {
			return cached.problems;
		}
		const packId = analysis.unit.spec.pack?.id;
		const packRules = packId ? (this.session.packs.get(packId)?.rules ?? []) : [];
		const ruleFindings = runRules(analysis, [...CORE_RULES, ...packRules], {
			settings: settings.rules,
			onError: (id, error) => this.log(`rule ${id} failed: ${String(error)}`)
		});
		const problems = [...analysis.problems, ...runChecks(analysis, settings.diagnostics), ...ruleFindings];
		this.cache.set(analysis, { settings, problems });
		return problems;
	}
}

function diagnosticKey(d: Diagnostic): string {
	return `${d.range.start.line}:${d.range.start.character}:${String(d.code)}:${d.message}`;
}
