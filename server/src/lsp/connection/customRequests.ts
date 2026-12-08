import type { Connection } from 'vscode-languageserver';
import {
	FileStatusRequest,
	FlattenedUnitRequest,
	IncludeChainRequest,
	SymbolAtCursorRequest,
	TargetsRequest,
	type FileStatus,
	type PositionParams,
	type TargetsResult,
	type UriParams
} from '../../../../shared/protocol.js';
import { computeFlattenedUnit, computeSymbolAtCursor } from '../../features/inspect.js';
import { fileLabel } from '../../files/index.js';
import type { Session } from '../session/session.js';

/** The P4-specific requests that read the workspace, behind the status bar and the P4 commands. */
export class CustomRequests {
	constructor(private readonly session: Session) {}

	register(connection: Connection): void {
		// Params are optional: a client may ask without naming a file.
		connection.onRequest(TargetsRequest, (params) => this.targets(params?.uri));
		connection.onRequest(FileStatusRequest, (params) => this.fileStatus(params));
		connection.onRequest(IncludeChainRequest, (params) => this.includeChain(params));
		connection.onRequest(FlattenedUnitRequest, (params) => this.flattenedUnit(params));
		connection.onRequest(SymbolAtCursorRequest, (params) => this.symbolAtCursor(params));
	}

	private readonly label = (uri: string): string => fileLabel(uri, this.session.roots);

	/** The targets of `uri`'s project, or of every project, with the active one. */
	private targets(uri: string | undefined): TargetsResult {
		const { projects } = this.session;
		const active = uri ? projects.activeTargetFor(uri) : projects.activeTarget;
		const targets = projects.targetsFor(uri).map((target) => {
			const architecture = target.pack?.architecture;
			const entries = target.entries.map(this.label);
			return { name: target.name, ...(architecture ? { architecture } : {}), entries };
		});
		return { ...(active ? { active } : {}), targets };
	}

	private fileStatus({ uri }: UriParams): FileStatus {
		const context = this.session.projects.contextOf(uri);
		if (context.kind === 'standalone') {
			return { label: 'standalone' };
		}
		const selected = this.session.projects.activeTargetFor(uri);
		const readOnlyByAnotherTarget = context.notInActiveTarget && selected !== undefined;
		if (readOnlyByAnotherTarget) {
			return { label: context.target.name, notIncludedBy: selected };
		}
		return { label: context.target.name };
	}

	private includeChain({ uri }: UriParams): string[] {
		return this.session.projects.includeChain(uri).map(this.label);
	}

	private flattenedUnit({ uri }: UriParams): string {
		const analysis = this.session.analysisFor(uri);
		return computeFlattenedUnit(analysis, this.label);
	}

	private symbolAtCursor({ uri, position }: PositionParams): string {
		const at = this.session.locate(uri, position);
		if (!at) {
			return 'No unit for this position.';
		}
		const units = this.session.allUnits(at.analysis);
		return computeSymbolAtCursor(units, at, this.label);
	}
}
