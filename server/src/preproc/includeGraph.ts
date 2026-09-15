import * as fs from 'node:fs';
import * as path from 'node:path';
import { URI } from 'vscode-uri';
import { preprocess, type MacroDef, type PreprocessResult } from './preprocessor.js';

export interface IncludeResolution {
	/** The `#include` target as written. */
	readonly target: string;
	/** Resolved file URI, or `undefined` when the file could not be found. */
	readonly uri?: string;
	readonly searched: readonly string[];
}

export interface ResolverOptions {
	/** Extra directories from the `p4.includePaths` setting. */
	readonly userPaths: readonly string[];
	/** The extension's bundled `p4include/`. */
	readonly bundledPath?: string;
}

/**
 * Resolves `#include` targets to files and caches their preprocessed contents.
 *
 * Included files are kept as separate documents rather than spliced into the
 * includer, which is what allows go-to-definition to land in `core.p4` itself.
 * Caching is keyed by mtime so an edited header invalidates only what depends
 * on it.
 */
export class IncludeGraph {
	private readonly cache = new Map<string, { mtimeMs: number; text: string; result: PreprocessResult }>();
	/** Set by the document manager for files open in the editor. */
	private readonly overlays = new Map<string, string>();

	constructor(private options: ResolverOptions) {}

	setOptions(options: ResolverOptions): void {
		this.options = options;
		this.cache.clear();
	}

	/** Registers in-editor content, which takes precedence over what is on disk. */
	setOverlay(uri: string, text: string | undefined): void {
		if (text === undefined) this.overlays.delete(uri);
		else this.overlays.set(uri, text);
		this.cache.delete(uri);
	}

	resolve(target: string, system: boolean, fromUri: string): IncludeResolution {
		const searched: string[] = [];
		const fromPath = uriToPath(fromUri);

		const candidates: string[] = [];
		// A quoted include looks beside the including file first; an angle include
		// does not, matching the C rule that p4c follows.
		if (!system && fromPath) candidates.push(path.dirname(fromPath));
		for (const dir of this.options.userPaths) candidates.push(dir);
		if (this.options.bundledPath) candidates.push(this.options.bundledPath);
		// A system include still falls back to the local directory, because P4
		// programs in the wild routinely write `#include <local_header.p4>`.
		if (system && fromPath) candidates.push(path.dirname(fromPath));

		for (const dir of candidates) {
			const candidate = path.resolve(dir, target);
			searched.push(candidate);
			if (this.exists(candidate)) {
				return { target, uri: URI.file(candidate).toString(), searched };
			}
		}

		return { target, searched };
	}

	/** Preprocesses a file, reusing the cached result when it is still current. */
	getPreprocessed(uri: string, predefined?: ReadonlyMap<string, MacroDef>): PreprocessResult | undefined {
		const overlay = this.overlays.get(uri);
		if (overlay !== undefined) {
			const cached = this.cache.get(uri);
			if (cached && cached.text === overlay) return cached.result;
			const result = preprocess(overlay, predefined ? { predefined } : {});
			this.cache.set(uri, { mtimeMs: -1, text: overlay, result });
			return result;
		}

		const filePath = uriToPath(uri);
		if (!filePath) return undefined;

		let stat: fs.Stats;
		try {
			stat = fs.statSync(filePath);
		} catch {
			return undefined;
		}

		const cached = this.cache.get(uri);
		if (cached && cached.mtimeMs === stat.mtimeMs) return cached.result;

		let text: string;
		try {
			text = fs.readFileSync(filePath, 'utf8');
		} catch {
			return undefined;
		}

		const result = preprocess(text, predefined ? { predefined } : {});
		this.cache.set(uri, { mtimeMs: stat.mtimeMs, text, result });
		return result;
	}

	getText(uri: string): string | undefined {
		const overlay = this.overlays.get(uri);
		if (overlay !== undefined) return overlay;
		const filePath = uriToPath(uri);
		if (!filePath) return undefined;
		try {
			return fs.readFileSync(filePath, 'utf8');
		} catch {
			return undefined;
		}
	}

	/** True when the file is one of the bundled standard library headers. */
	isStdlib(uri: string): boolean {
		if (!this.options.bundledPath) return false;
		const filePath = uriToPath(uri);
		if (!filePath) return false;
		const relative = path.relative(this.options.bundledPath, filePath);
		return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
	}

	invalidate(uri: string): void {
		this.cache.delete(uri);
	}

	private exists(filePath: string): boolean {
		if (this.overlays.has(URI.file(filePath).toString())) return true;
		try {
			return fs.statSync(filePath).isFile();
		} catch {
			return false;
		}
	}
}

export function uriToPath(uri: string): string | undefined {
	try {
		const parsed = URI.parse(uri);
		return parsed.scheme === 'file' ? parsed.fsPath : undefined;
	} catch {
		return undefined;
	}
}
