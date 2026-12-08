import type { Span } from '../../../syntax/unit/lexer/token.js';
import { enumeratePaths, type ParserGraph } from '../../queries/parserGraph.js';

export interface ParsedHeaders {
	/** Counting only paths that reach `accept`. */
	readonly onEveryPath: Set<string>;
	readonly onSomePath: Set<string>;
	/** Where each header is first extracted, for the "related" location. */
	readonly firstExtract: Map<string, Span>;
}

export function collectParsedHeaders(graphs: readonly ParserGraph[]): ParsedHeaders {
	const onEveryPath = new Set<string>();
	const onSomePath = new Set<string>();
	const firstExtract = new Map<string, Span>();

	for (const graph of graphs) {
		for (const site of graph.statesInOrder.flatMap((node) => node.extracts)) {
			if (!firstExtract.has(site.path)) {
				firstExtract.set(site.path, site.span);
			}
		}
		const { paths, truncated } = enumeratePaths(graph);
		if (truncated) {
			addUnwalkable(graph, onEveryPath, onSomePath);
			continue;
		}
		const extractedPerPath = acceptingPaths(paths).map((path) => new Set(extractSequence(graph, path)));
		for (const header of extractedPerPath.flatMap((headers) => [...headers])) {
			onSomePath.add(header);
		}
		for (const header of extractedOnEvery(extractedPerPath)) {
			onEveryPath.add(header);
		}
	}
	return { onEveryPath, onSomePath, firstExtract };
}

/**
 * Too many paths to tell which headers every one extracts: each header a
 * reachable state extracts counts as parsed, and as always parsed, so reads of
 * it are not reported on a guess.
 */
function addUnwalkable(graph: ParserGraph, onEveryPath: Set<string>, onSomePath: Set<string>): void {
	const reachable = graph.statesInOrder.filter((node) => node.reachable);
	for (const site of reachable.flatMap((node) => node.extracts)) {
		onEveryPath.add(site.path);
		onSomePath.add(site.path);
	}
}

export function acceptingPaths(paths: readonly string[][]): string[][] {
	return paths.filter((path) => path[path.length - 1] === 'accept');
}

export function extractSequence(graph: ParserGraph, path: readonly string[]): string[] {
	const extracts = path.flatMap((state) => graph.states.get(state)?.extracts ?? []);
	return extracts.map((site) => site.path);
}

/** The headers in every one of the sets; none when there are no sets. */
export function extractedOnEvery(extractedPerPath: readonly ReadonlySet<string>[]): Set<string> {
	const [first, ...rest] = extractedPerPath;
	const inFirst = [...(first ?? [])];
	return new Set(inFirst.filter((header) => rest.every((headers) => headers.has(header))));
}
