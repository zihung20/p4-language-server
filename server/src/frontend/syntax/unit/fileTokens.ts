import type { FileStore } from '../../../files/index.js';
import { lex, shiftTokens } from './lexer/lexer.js';
import type { Token } from './lexer/token.js';
import type { SourceMap } from './sourceMap.js';

/** A file's tokens, kept until its text or its place in the unit changes. */
interface LexedFile {
	readonly text: string;
	readonly base: number;
	readonly tokens: readonly Token[];
}

/**
 * Each file's tokens as written. The unit's own are preprocessed (inactive `#if`
 * code dropped, macros expanded), and features need what the user sees.
 */
export class FileTokens {
	private readonly cache = new Map<string, LexedFile>();

	constructor(private readonly files: FileStore) {}

	/** `uri`'s tokens, at the offsets `map` gives the file in its unit. */
	get(uri: string, map: SourceMap): readonly Token[] {
		const text = this.files.getText(uri) ?? '';
		const base = map.file(uri)?.base ?? 0;
		const cached = this.cache.get(uri);
		const unchanged = cached?.text === text && cached.base === base;
		if (cached && unchanged) {
			return cached.tokens;
		}
		const tokens = shiftTokens(lex(text).tokens, base);
		this.cache.set(uri, { text, base, tokens });
		return tokens;
	}

	clear(): void {
		this.cache.clear();
	}
}
