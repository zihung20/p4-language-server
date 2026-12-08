import type { AnnotatedTextEdit, Range, TextDocumentEdit, TextEdit, WorkspaceEdit } from 'vscode-languageserver';
import type { Analysis } from '../analysis/analyzer.js';
import { referenceAt } from '../analysis/locate.js';
import { scopeAt, visibleSymbols, type Sym } from '../analysis/model.js';
import { annotationName, controlPlaneName } from '../analysis/controlPlane.js';
import { linkSymbol, type Declaration, type LinkedSymbol } from '../crossUnit/index.js';
import { locationOf, rangeOf } from './locations.js';
import type { Cursor } from './cursor.js';

export interface RenameRefusal {
	readonly reason: string;
}

const CONTROL_PLANE_ANNOTATION = 'controlPlane';

function libraryRefusal(symbol: Sym): RenameRefusal {
	return { reason: `\`${symbol.name}\` is declared in a library or pack file and cannot be renamed.` };
}

export function prepareRename({
	analysis,
	offset
}: Pick<Cursor, 'analysis' | 'offset'>): { range: Range; placeholder: string } | RenameRefusal | undefined {
	const reference = referenceAt(analysis, offset);
	const symbol = reference?.symbol;
	if (!reference || !symbol) {
		return undefined;
	}
	if (symbol.isLibrary) {
		return libraryRefusal(symbol);
	}
	return { range: rangeOf(analysis, reference.span), placeholder: symbol.name };
}

/** Renames across every unit given; refuses when any linked declaration is in a library. */
export function computeRename(units: readonly Analysis[], at: Cursor, newName: string): WorkspaceEdit | RenameRefusal | undefined {
	const { analysis: origin, offset } = at;
	const prepared = prepareRename(at);
	if (!prepared || 'reason' in prepared) {
		return prepared;
	}
	if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(newName)) {
		return { reason: `\`${newName}\` is not a valid P4 identifier.` };
	}

	const linked = linkSymbol(units, origin, offset);
	if (!linked) {
		return undefined;
	}
	const refusal = checkDeclarations(linked.declarations, newName);
	if (refusal) {
		return refusal;
	}

	const renamedControlPlane = linked.declarations.filter((d) => changesControlPlaneName(d.symbol));
	return buildEdit(linked, newName, renamedControlPlane.length > 0 ? controlPlaneLabel(renamedControlPlane, newName) : undefined);
}

function checkDeclarations(declarations: readonly Declaration[], newName: string): RenameRefusal | undefined {
	for (const { analysis, symbol } of declarations) {
		if (symbol.isLibrary) {
			return libraryRefusal(symbol);
		}
		const existing = visibleSymbols(scopeAt(analysis.bound.unitScope, symbol.nameSpan.start)).get(newName);
		if (existing && existing !== symbol) {
			return { reason: `\`${newName}\` is already declared in this scope as a ${existing.kind}.` };
		}
	}
	return undefined;
}

/**
 * Plain `changes`, unless the rename also changes a control-plane name: then
 * every edit carries an annotation, so VS Code shows the warning and asks first.
 */
function buildEdit(linked: LinkedSymbol, newName: string, warning: string | undefined): WorkspaceEdit {
	const byUri = new Map<string, TextEdit[]>();
	for (const { analysis, reference } of linked.occurrences) {
		const location = locationOf(analysis, reference.span);
		if (location) {
			byUri.set(location.uri, [...(byUri.get(location.uri) ?? []), { range: location.range, newText: newName }]);
		}
	}
	if (!warning) {
		return { changes: Object.fromEntries(byUri) };
	}
	const documentChanges: TextDocumentEdit[] = [...byUri].map(([uri, edits]) => ({
		textDocument: { uri, version: null },
		edits: edits.map((edit): AnnotatedTextEdit => ({ ...edit, annotationId: CONTROL_PLANE_ANNOTATION }))
	}));
	return { documentChanges, changeAnnotations: { [CONTROL_PLANE_ANNOTATION]: { label: warning, needsConfirmation: true } } };
}

/** Tables and actions without `@name` take their P4Info name from the declaration. */
function changesControlPlaneName(symbol: Sym): boolean {
	return controlPlaneName(symbol) !== undefined && annotationName(symbol) === undefined;
}

function controlPlaneLabel(declarations: readonly Declaration[], newName: string): string {
	const oldName = controlPlaneName(declarations[0]!.symbol)!;
	const renamed = oldName.replace(/[^.]+$/, newName);
	return `Changes the control-plane name ${oldName} → ${renamed}; P4Info and controller code must follow. Add @name(".${oldName}") to keep it.`;
}
