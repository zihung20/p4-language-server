import type { Location } from 'vscode-languageserver';
import type { Span } from './lexer/token.js';

/** One file's place in a unit's text: a contiguous run of whole lines. */
export interface UnitFile {
	readonly uri: string;
	readonly base: number;
	readonly length: number;
	readonly firstLine: number;
	readonly isLibrary: boolean;
}

export interface Position {
	readonly line: number;
	readonly character: number;
}

export interface FilePosition {
	readonly uri: string;
	readonly position: Position;
}

/**
 * Maps between a unit's offsets and (file, position).
 *
 * Every file starts on a fresh line of the unit text, so a file-local position
 * differs from the unit position only by the file's first line.
 */
export class SourceMap {
	private readonly byUri = new Map<string, UnitFile>();

	constructor(
		readonly files: readonly UnitFile[],
		readonly lineStarts: readonly number[]
	) {
		for (const file of files) {
			this.byUri.set(file.uri, file);
		}
	}

	file(uri: string): UnitFile | undefined {
		return this.byUri.get(uri);
	}

	fileAt(offset: number): UnitFile | undefined {
		let low = 0;
		let high = this.files.length - 1;
		while (low <= high) {
			const mid = (low + high) >> 1;
			const file = this.files[mid]!;
			if (offset < file.base) {
				high = mid - 1;
			} else if (offset > file.base + file.length) {
				low = mid + 1;
			} else {
				return file;
			}
		}
		return undefined;
	}

	contains(uri: string, offset: number): boolean {
		return this.fileAt(offset)?.uri === uri;
	}

	toOffset(uri: string, position: Position): number | undefined {
		const file = this.byUri.get(uri);
		if (!file) {
			return undefined;
		}
		const lineStart = this.lineStarts[file.firstLine + position.line];
		if (lineStart === undefined) {
			return undefined;
		}
		return Math.min(lineStart + position.character, file.base + file.length);
	}

	/** The unit position of an offset, before mapping to a file. */
	unitPosition(offset: number): Position {
		let low = 0;
		let high = this.lineStarts.length - 1;
		while (low < high) {
			const mid = Math.ceil((low + high) / 2);
			if (this.lineStarts[mid]! <= offset) {
				low = mid;
			} else {
				high = mid - 1;
			}
		}
		return { line: low, character: offset - this.lineStarts[low]! };
	}

	toPosition(offset: number): FilePosition | undefined {
		const file = this.fileAt(offset);
		if (!file) {
			return undefined;
		}
		const inUnit = this.unitPosition(offset);
		return { uri: file.uri, position: { line: inUnit.line - file.firstLine, character: inUnit.character } };
	}

	/** A span that ends in another file is cut to an empty range at its start. */
	toLocation(span: Span): Location | undefined {
		const start = this.toPosition(span.start);
		if (!start) {
			return undefined;
		}
		const end = this.toPosition(Math.max(span.end, span.start));
		const endPosition = end?.uri === start.uri ? end.position : start.position;
		return { uri: start.uri, range: { start: start.position, end: endPosition } };
	}
}
