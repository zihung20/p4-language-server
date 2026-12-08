import * as fs from 'node:fs';
import * as path from 'node:path';
import { URI } from 'vscode-uri';
import { uriToPath } from './uri.js';

export interface IncludeResolution {
	/** The `#include` target as written. */
	readonly target: string;
	/** Resolved file URI, or `undefined` when the file could not be found. */
	readonly uri?: string;
	readonly searched: readonly string[];
}

export interface FileStoreOptions {
	/** Extra directories from the `p4.includePaths` setting. */
	readonly userPaths: readonly string[];
	/** The extension's bundled `stdlib/`. */
	readonly bundledPath?: string;
}

/** File text with open editor buffers taking precedence over disk. */
export class FileStore {
	private readonly overlays = new Map<string, string>();
	private readonly disk = new Map<string, { mtimeMs: number; text: string }>();

	constructor(private options: FileStoreOptions) {}

	get userPaths(): readonly string[] {
		return this.options.userPaths;
	}

	get bundledPath(): string | undefined {
		return this.options.bundledPath;
	}

	setOptions(options: FileStoreOptions): void {
		this.options = options;
	}

	setOverlay(uri: string, text: string | undefined): void {
		if (text === undefined) {
			this.overlays.delete(uri);
		} else {
			this.overlays.set(uri, text);
		}
	}

	hasOverlay(uri: string): boolean {
		return this.overlays.has(uri);
	}

	getText(uri: string): string | undefined {
		const overlay = this.overlays.get(uri);
		if (overlay !== undefined) {
			return overlay;
		}
		const filePath = uriToPath(uri);
		if (!filePath) {
			return undefined;
		}
		try {
			const mtimeMs = fs.statSync(filePath).mtimeMs;
			const cached = this.disk.get(uri);
			if (cached?.mtimeMs === mtimeMs) {
				return cached.text;
			}
			const text = fs.readFileSync(filePath, 'utf8');
			this.disk.set(uri, { mtimeMs, text });
			return text;
		} catch {
			return undefined;
		}
	}

	invalidate(uri: string): void {
		this.disk.delete(uri);
	}

	/**
	 * Search order follows cpp as p4c runs it: the includer's folder (quoted form
	 * only), user paths, pack paths, the bundled library. An angle include still
	 * falls back to the includer's folder, since real programs write
	 * `#include <local.p4>`.
	 */
	resolve(target: string, system: boolean, fromUri: string, packPaths: readonly string[] = []): IncludeResolution {
		const fromPath = uriToPath(fromUri);
		const local = fromPath ? [path.dirname(fromPath)] : [];
		const bundled = this.options.bundledPath ? [this.options.bundledPath] : [];
		const dirs = [...(system ? [] : local), ...this.options.userPaths, ...packPaths, ...bundled, ...(system ? local : [])];
		const searched: string[] = [];
		for (const dir of dirs) {
			const candidate = path.resolve(dir, target);
			searched.push(candidate);
			if (this.exists(candidate)) {
				return { target, uri: URI.file(candidate).toString(), searched };
			}
		}
		return { target, searched };
	}

	/** True for files in the bundled library or a pack's `p4include/`, which must not be edited. */
	isLibrary(uri: string, packPaths: readonly string[] = []): boolean {
		const filePath = uriToPath(uri);
		if (!filePath) {
			return false;
		}
		const roots = [...(this.options.bundledPath ? [this.options.bundledPath] : []), ...packPaths];
		return roots.some((root) => isInside(root, filePath));
	}

	private exists(filePath: string): boolean {
		if (this.overlays.has(URI.file(filePath).toString())) {
			return true;
		}
		try {
			return fs.statSync(filePath).isFile();
		} catch {
			return false;
		}
	}
}

function isInside(root: string, filePath: string): boolean {
	const relative = path.relative(root, filePath);
	return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}
