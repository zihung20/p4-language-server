import type { Span } from '../../../lexer/token.js';
import { enumeratePaths, type ParserGraph } from '../../parserGraph.js';

export interface ParsedHeaders {
	/** Extracted on every path that reaches `accept`. */
	readonly always: Set<string>;
	/** Extracted on at least one such path. */
	readonly maybe: Set<string>;
	/** Where each header is first extracted, for the "related" location. */
	readonly firstExtract: Map<string, Span>;
}

export function collectParsedHeaders(graphs: readonly ParserGraph[]): ParsedHeaders {
	const always = new Set<string>();
	const maybe = new Set<string>();
	const firstExtract = new Map<string, Span>();

	for (const graph of graphs) {
		for (const site of graph.order.flatMap((node) => node.extracts)) {
			if (!firstExtract.has(site.path)) {
				firstExtract.set(site.path, site.span);
			}
		}
		const accepting = enumeratePaths(graph)
			.filter((path) => path[path.length - 1] === 'accept')
			.map((path) => extractedOn(graph, path));
		for (const headers of accepting) {
			for (const header of headers) {
				maybe.add(header);
			}
		}
		const [first, ...rest] = accepting;
		for (const header of first ?? []) {
			if (rest.every((headers) => headers.has(header))) {
				always.add(header);
			}
		}
	}
	return { always, maybe, firstExtract };
}

/** The headers extracted along one path through the parser, in order. */
export function extractSequence(graph: ParserGraph, path: readonly string[]): string[] {
	return path.flatMap((state) => graph.states.get(state)?.extracts ?? []).map((site) => site.path);
}

function extractedOn(graph: ParserGraph, path: readonly string[]): Set<string> {
	return new Set(extractSequence(graph, path));
}
