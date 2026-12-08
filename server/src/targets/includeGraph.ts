import * as path from 'node:path';
import { uriBasename, type FileStore } from '../files/index.js';

/**
 * `#include` lines matched without evaluating `#if`, so a file behind
 * `#ifdef TOFINO2` still belongs to the project. Also matches `#include MACRO`
 * as unresolvable, which is harmless.
 */
const INCLUDE_LINE = /^[ \t]*#[ \t]*include[ \t]*([<"])([^>"\n]+)[>"]/gm;

export interface IncludeEdge {
	readonly target: string;
	readonly isAngled: boolean;
	readonly uri?: string;
}

/** Which workspace file includes which, built from a text scan of every file. */
export class IncludeGraph {
	private readonly edges = new Map<string, IncludeEdge[]>();
	private readonly reachCache = new Map<string, Map<string, string | undefined>>();

	/** `includePaths` are the project's, searched as `-I` folders. */
	constructor(
		private readonly store: FileStore,
		private readonly includePaths: readonly string[] = []
	) {}

	get files(): string[] {
		return [...this.edges.keys()];
	}

	/** Scans `uris` from scratch. Includes resolve against the disk, so the order does not matter. */
	rebuild(uris: readonly string[]): void {
		this.edges.clear();
		this.reachCache.clear();
		for (const uri of uris) {
			this.rescan(uri);
		}
	}

	/**
	 * (Re)scans one file; call on open, change and file-system events. Returns
	 * whether the graph changed, so callers skip work on ordinary edits. A file
	 * that appears or vanishes also changes what other files' includes resolve to.
	 */
	update(uri: string): boolean {
		const existed = this.edges.has(uri);
		if (!this.rescan(uri)) {
			return false;
		}
		if (existed !== this.edges.has(uri)) {
			this.rescanIncludersOf(uri);
		}
		return true;
	}

	private rescan(uri: string): boolean {
		const text = this.store.getText(uri);
		const found = text === undefined ? undefined : this.scanIncludes(uri, text);
		const before = this.edges.get(uri);
		if (sameEdges(before, found)) {
			return false;
		}
		this.reachCache.clear();
		if (found) {
			this.edges.set(uri, found);
		} else {
			this.edges.delete(uri);
		}
		return true;
	}

	/** Rescans files whose includes resolve to `uri`, or failed to resolve but name a file like it. */
	private rescanIncludersOf(uri: string): void {
		const name = uriBasename(uri);
		const mayInclude = (edge: IncludeEdge): boolean =>
			edge.uri === uri || (edge.uri === undefined && path.posix.basename(normalized(edge.target)) === name);
		for (const [file, edges] of this.edges) {
			if (file !== uri && edges.some(mayInclude)) {
				this.rescan(file);
			}
		}
	}

	private scanIncludes(uri: string, text: string): IncludeEdge[] {
		return [...text.matchAll(INCLUDE_LINE)].map(([, open, written = '']) => {
			const isAngled = open === '<';
			const target = written.trim();
			const resolved = this.store.resolve(target, isAngled, uri, this.includePaths);
			return { target, isAngled, ...(resolved.uri ? { uri: resolved.uri } : {}) };
		});
	}

	includesOf(uri: string): readonly IncludeEdge[] {
		return this.edges.get(uri) ?? [];
	}

	/** Workspace files that no other workspace file includes. */
	roots(): string[] {
		const included = new Set<string>();
		for (const edges of this.edges.values()) {
			for (const edge of edges) {
				if (edge.uri) {
					included.add(edge.uri);
				}
			}
		}
		return this.files.filter((uri) => !included.has(uri));
	}

	/** Breadth-first from `entry`: every reachable file with the file that first included it. */
	reach(entry: string): ReadonlyMap<string, string | undefined> {
		const cached = this.reachCache.get(entry);
		if (cached) {
			return cached;
		}
		const parent = new Map<string, string | undefined>([[entry, undefined]]);
		const queue = [entry];
		for (let uri = queue.shift(); uri !== undefined; uri = queue.shift()) {
			for (const edge of this.includesOf(uri)) {
				if (!edge.uri || parent.has(edge.uri)) {
					continue;
				}
				parent.set(edge.uri, uri);
				if (this.edges.has(edge.uri)) {
					queue.push(edge.uri);
				}
			}
		}
		this.reachCache.set(entry, parent);
		return parent;
	}

	/** Every include target reachable from `entry` as written (with `/` separators), resolved or not. */
	reachableIncludeNames(entry: string): Set<string> {
		const names = new Set<string>();
		for (const uri of this.reach(entry).keys()) {
			for (const edge of this.includesOf(uri)) {
				names.add(normalized(edge.target));
			}
		}
		return names;
	}

	/** Entry first, then each includer down to `uri`. */
	chain(entry: string, uri: string): string[] | undefined {
		const parent = this.reach(entry);
		if (!parent.has(uri)) {
			return undefined;
		}
		const chainFromEntry: string[] = [];
		for (let at: string | undefined = uri; at; at = parent.get(at)) {
			chainFromEntry.unshift(at);
		}
		return chainFromEntry;
	}
}

function normalized(includeTarget: string): string {
	return includeTarget.split('\\').join('/');
}

function sameEdges(a: readonly IncludeEdge[] | undefined, b: readonly IncludeEdge[] | undefined): boolean {
	if (a === undefined || b === undefined) {
		return a === b;
	}
	return (
		a.length === b.length &&
		a.every((edge, i) => {
			const other = b[i];
			return other !== undefined && sameEdge(edge, other);
		})
	);
}

function sameEdge(a: IncludeEdge, b: IncludeEdge): boolean {
	return a.target === b.target && a.isAngled === b.isAngled && a.uri === b.uri;
}
