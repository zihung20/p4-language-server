import type { Connection } from 'vscode-languageserver';
import {
	FileStatusRequest,
	FlattenedUnitRequest,
	IncludeChainRequest,
	SelectTargetRequest,
	SymbolAtCursorRequest,
	TargetsRequest
} from '../../../shared/protocol.js';
import { referenceAt } from '../analysis/locate.js';
import { linkSymbol } from '../crossUnit/index.js';
import { fileLabel } from '../files/index.js';
import type { Session } from '../workspace/session.js';

/** The P4-specific requests behind the status bar and the P4 commands (see shared/protocol.ts). */
export function registerCustomRequests(connection: Connection, session: Session, onTargetChange: () => void): void {
	const label = (uri: string): string => fileLabel(uri, session.roots);

	// Params are optional: a client may ask without naming a file.
	connection.onRequest(TargetsRequest, (params) => {
		const uri = params?.uri;
		const active = uri ? session.activeTargetFor(uri) : session.activeTarget;
		return {
			...(active ? { active } : {}),
			targets: ((uri && session.projects.of(uri)) || session.projects).targets.map((t) => ({
				name: t.name,
				...(t.pack ? { pack: t.pack.id } : {}),
				entries: t.entries.map(label)
			}))
		};
	});

	connection.onRequest(SelectTargetRequest, ({ name }) => {
		const ok = session.selectTarget(name);
		if (ok) {
			onTargetChange();
		}
		return ok;
	});

	connection.onRequest(FileStatusRequest, ({ uri }) => {
		const context = session.contextOf(uri);
		if (context.kind === 'standalone') {
			return { label: 'standalone' };
		}
		const selected = session.activeTargetFor(uri);
		return context.notInActiveTarget && selected ? { label: context.target.name, selected } : { label: context.target.name };
	});

	connection.onRequest(IncludeChainRequest, ({ uri }) => {
		const context = session.contextOf(uri);
		if (context.kind === 'standalone') {
			return [label(uri)];
		}
		return (session.projects.of(uri)?.graph.chain(context.entry, uri) ?? [uri]).map(label);
	});

	connection.onRequest(FlattenedUnitRequest, ({ uri }) => {
		const { map, unit } = session.analysisFor(uri);
		return map.files
			.map((f) => `// ===== ${label(f.uri)} (unit line ${f.firstLine + 1})\n${unit.text.slice(f.base, f.base + f.length)}`)
			.join('\n');
	});

	connection.onRequest(SymbolAtCursorRequest, ({ uri, position }) => describeSymbolAt(session, uri, position, label));
}

function describeSymbolAt(
	session: Session,
	uri: string,
	position: { line: number; character: number },
	label: (uri: string) => string
): string {
	const located = session.locate(uri, position);
	if (!located) {
		return 'No unit for this position.';
	}
	const symbol = referenceAt(located.analysis, located.offset)?.symbol;
	if (!symbol) {
		return 'No symbol at the cursor.';
	}
	const linked = linkSymbol(session.allUnits(located.analysis), located.analysis, located.offset);
	const declarations = (linked?.declarations ?? []).map(({ analysis, symbol: s }) => {
		const where = analysis.map.toLocation(s.nameSpan);
		return `  ${label(where?.uri ?? '?')}:${(where?.range.start.line ?? 0) + 1} (entry ${label(analysis.entryUri)})`;
	});
	return [`${symbol.kind} ${symbol.name}`, `unit: ${label(located.analysis.entryUri)}`, 'declarations:', ...new Set(declarations)].join(
		'\n'
	);
}
