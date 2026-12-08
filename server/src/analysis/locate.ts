import type { Span } from '../lexer/token.js';
import { contains } from '../parser/astWalk.js';
import type { Analysis, ResolvedInclude } from './analyzer.js';
import type { Reference } from './model.js';

/**
 * The name reference under the cursor.
 *
 * References are recorded by the binder in source order per declaration, but
 * not globally sorted, so this scans for the tightest span rather than binary
 * searching. A unit has a few thousand references at most, so a linear scan
 * per request is cheap.
 */
export function referenceAt(analysis: Analysis, offset: number): Reference | undefined {
	let best: Reference | undefined;
	for (const reference of analysis.bound.references) {
		if (!contains(reference.span, offset)) {
			continue;
		}
		// A zero-width synthetic name still counts, but a real one wins.
		if (!best || spanLength(reference.span) < spanLength(best.span)) {
			best = reference;
		}
	}
	return best;
}

function spanLength(span: Span): number {
	return span.end - span.start;
}

/** The `#include` directive whose target text contains `offset`. */
export function includeAt(analysis: Analysis, offset: number): ResolvedInclude | undefined {
	return analysis.unit.includes.find((directive) => contains(directive.targetSpan, offset));
}
