import type { Span } from '../lexer/token.js';
import type * as ast from '../parser/ast.js';
import type { Analysis } from './analyzer.js';
import type { Reference } from './model.js';

/** True when `offset` falls inside `span`, inclusive of both ends. */
export function contains(span: Span, offset: number): boolean {
	return offset >= span.start && offset <= span.end;
}

function isNode(value: unknown): value is ast.AnyNode {
	return (
		typeof value === 'object' &&
		value !== null &&
		typeof (value as { kind?: unknown }).kind === 'string' &&
		typeof (value as { span?: unknown }).span === 'object'
	);
}

/**
 * Walks the tree structurally rather than through a hand-written visitor.
 *
 * The AST has around sixty node shapes and gains more as the language grows; a
 * generic walk cannot fall out of date with them, and the tree is small enough
 * that the reflection costs nothing measurable.
 */
export function forEachChild(node: ast.AnyNode, visit: (child: ast.AnyNode) => void): void {
	for (const value of Object.values(node)) {
		if (isNode(value)) {
			visit(value);
		} else if (Array.isArray(value)) {
			for (const element of value) {
				if (isNode(element)) visit(element);
			}
		}
	}
}

export function walk(node: ast.AnyNode, visit: (node: ast.AnyNode) => void): void {
	visit(node);
	forEachChild(node, (child) => walk(child, visit));
}

/**
 * The chain of nodes containing `offset`, outermost first.
 *
 * The last element is the innermost node under the cursor, which is what hover
 * and completion key off.
 */
export function nodePathAt(root: ast.AnyNode, offset: number): ast.AnyNode[] {
	const path: ast.AnyNode[] = [];

	const descend = (node: ast.AnyNode): void => {
		path.push(node);
		let next: ast.AnyNode | undefined;
		forEachChild(node, (child) => {
			if (next) return;
			if (contains(child.span, offset)) next = child;
		});
		if (next) descend(next);
	};

	if (!contains(root.span, offset)) return [];
	descend(root);
	return path;
}

/** The innermost node of one of the given kinds that contains `offset`. */
export function enclosing<K extends ast.AnyNode['kind']>(
	root: ast.AnyNode,
	offset: number,
	...kinds: K[]
): Extract<ast.AnyNode, { kind: K }> | undefined {
	const path = nodePathAt(root, offset);
	for (let i = path.length - 1; i >= 0; i--) {
		if ((kinds as string[]).includes(path[i]!.kind)) {
			return path[i] as Extract<ast.AnyNode, { kind: K }>;
		}
	}
	return undefined;
}

/**
 * The name reference under the cursor.
 *
 * References are recorded by the binder in source order per declaration, but
 * not globally sorted, so this scans for the tightest span rather than binary
 * searching. Files are small enough that it does not matter.
 */
export function referenceAt(analysis: Analysis, offset: number): Reference | undefined {
	let best: Reference | undefined;
	for (const reference of analysis.bound.references) {
		if (!contains(reference.span, offset)) continue;
		// A zero-width synthetic name still counts, but a real one wins.
		if (!best || spanLength(reference.span) < spanLength(best.span)) best = reference;
	}
	return best;
}

function spanLength(span: Span): number {
	return span.end - span.start;
}

/** Every reference to `target`, across the analysed file. */
export function referencesTo(analysis: Analysis, target: Reference['symbol']): Reference[] {
	if (!target) return [];
	return analysis.bound.references.filter((reference) => reference.symbol === target);
}

/** The `#include` directive whose target text contains `offset`. */
export function includeAt(analysis: Analysis, offset: number) {
	return analysis.includes.find((directive) => contains(directive.targetSpan, offset));
}
