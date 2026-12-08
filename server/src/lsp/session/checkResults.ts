import type { Diagnostic } from 'vscode-languageserver';
import type { Frontend, UnitToAnalyze } from '../../frontend/index.js';
import { toDiagnostics } from '../../features/diagnostics.js';
import type { Projects } from '../../targets/index.js';
import type { Settings } from './settings.js';

/** Each file's problems as diagnostics, from the active target and, if the user asks for it, the others. */
export class CheckResults {
	constructor(
		private readonly projects: Projects,
		private readonly frontend: Frontend
	) {}

	/** `uri`'s problems; none in a pack's header. */
	diagnosticsFor(uri: string, settings: Settings): Diagnostic[] {
		// Opened on its own, a vendor header misses what its top-level header includes first.
		if (this.projects.isLibraryFile(uri)) {
			return [];
		}
		const activeUnit = this.projects.contextOf(uri);
		const own = this.unitDiagnostics(activeUnit, uri, settings);
		if (!settings.diagnostics.allTargets) {
			return own;
		}
		return [...own, ...this.otherTargetsOnly(uri, own, settings)];
	}

	/** What the other targets report in `uri` beyond `own`, each message prefixed with the target name. */
	private otherTargetsOnly(uri: string, own: readonly Diagnostic[], settings: Settings): Diagnostic[] {
		const activeTarget = this.projects.activeTargetFor(uri);
		const otherUnits = this.projects.unitsReading(uri).filter(({ target }) => target.name !== activeTarget);
		const ownKeys = new Set(own.map(diagnosticKey));
		return otherUnits.flatMap((unit) => {
			const notOwn = this.unitDiagnostics(unit, uri, settings).filter(
				(diagnostic) => !ownKeys.has(diagnosticKey(diagnostic))
			);
			return notOwn.map((diagnostic) => withTargetPrefix(diagnostic, unit.target.name));
		});
	}

	private unitDiagnostics(unit: UnitToAnalyze, uri: string, settings: Settings): Diagnostic[] {
		const analysis = this.frontend.analyze(unit);
		return toDiagnostics(analysis, uri, settings.maxNumberOfProblems);
	}
}

function withTargetPrefix(diagnostic: Diagnostic, target: string): Diagnostic {
	return { ...diagnostic, message: `[${target}] ${diagnostic.message}` };
}

/** Two targets that report the same problem at the same place give the same key. */
function diagnosticKey(diagnostic: Diagnostic): string {
	const { line, character } = diagnostic.range.start;
	return `${line}:${character}:${String(diagnostic.code)}:${diagnostic.message}`;
}
