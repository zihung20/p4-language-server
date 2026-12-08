import type { Analysis } from '../frontend/index.js';
import { linkSymbol } from './crossUnit/index.js';
import type { Cursor } from './cursor.js';

/** A file's path as the user sees it. */
type Label = (uri: string) => string;

/** The unit's text, file by file, each under a header naming the file and its first unit line. */
export function computeFlattenedUnit({ map, unit }: Analysis, label: Label): string {
	const sections = map.files.map((file) => {
		const header = `// ===== ${label(file.uri)} (unit line ${file.firstLine + 1})`;
		const text = unit.text.slice(file.base, file.base + file.length);
		return `${header}\n${text}`;
	});
	return sections.join('\n');
}

/** The symbol at the cursor, its unit, and where every unit declares it. */
export function computeSymbolAtCursor(units: readonly Analysis[], at: Cursor, label: Label): string {
	const symbol = at.analysis.referenceAt(at.offset)?.symbol;
	if (!symbol) {
		return 'No symbol at the cursor.';
	}
	const linked = linkSymbol(units, at.analysis, at.offset);
	const declarations = (linked?.declarations ?? []).map(({ analysis, symbol: declared }) => {
		const where = analysis.map.toLocation(declared.nameSpan);
		const file = label(where?.uri ?? '?');
		const line = (where?.range.start.line ?? 0) + 1;
		return `  ${file}:${line} (entry ${label(analysis.entryUri)})`;
	});
	return [
		`${symbol.kind} ${symbol.name}`,
		`unit: ${label(at.analysis.entryUri)}`,
		'declarations:',
		...new Set(declarations)
	].join('\n');
}
