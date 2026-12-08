import type { Span } from '../lexer/token.js';
import type * as ast from './ast/index.js';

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
 * Calls `visit` on each direct child node, found by looking at the node's
 * fields. A generic walk cannot fall out of date as node shapes are added.
 */
function forEachChild(node: ast.AnyNode, visit: (child: ast.AnyNode) => void): void {
	for (const value of Object.values(node)) {
		const candidates: unknown[] = Array.isArray(value) ? value : [value];
		for (const candidate of candidates) {
			if (isNode(candidate)) {
				visit(candidate);
			}
		}
	}
}

/** Visits `node` and every node below it, parents first. */
export function walk(node: ast.AnyNode, visit: (node: ast.AnyNode) => void): void {
	visit(node);
	forEachChild(node, (child) => walk(child, visit));
}

/** The chain of nodes containing `offset`, outermost first; the last is the innermost. */
export function nodePathAt(root: ast.AnyNode, offset: number): ast.AnyNode[] {
	const path: ast.AnyNode[] = [];
	let node: ast.AnyNode | undefined = contains(root.span, offset) ? root : undefined;
	while (node) {
		path.push(node);
		let next: ast.AnyNode | undefined;
		forEachChild(node, (child) => {
			if (!next && contains(child.span, offset)) {
				next = child;
			}
		});
		node = next;
	}
	return path;
}

/** The direct sub-expressions of an expression (call arguments, operands, …). */
export function childExpressions(expr: ast.Expr): ast.Expr[] {
	switch (expr.kind) {
		case 'CallExpr':
			return [expr.callee, ...expr.args.map((a) => a.value)];
		case 'MemberExpr':
			return [expr.object];
		case 'IndexExpr':
			return [expr.array, expr.index];
		case 'SliceExpr':
			return [expr.value, expr.hi, expr.lo];
		case 'ParenExpr':
			return [expr.inner];
		case 'CastExpr':
		case 'UnaryExpr':
			return [expr.operand];
		case 'BinaryExpr':
			return [expr.left, expr.right];
		case 'TernaryExpr':
			return [expr.condition, expr.whenTrue, expr.whenFalse];
		case 'ListExpr':
			return [...expr.elements];
		case 'StructExpr':
			return expr.fields.map((f) => f.value);
		default:
			return [];
	}
}

/** Renders a member chain such as `hdr.inner.ipv4` back to its dotted path. */
export function exprPath(expr: ast.Expr): string | undefined {
	switch (expr.kind) {
		case 'NameExpr':
			return expr.name.text;
		case 'MemberExpr': {
			const base = exprPath(expr.object);
			return base === undefined ? undefined : `${base}.${expr.member.text}`;
		}
		case 'IndexExpr': {
			const base = exprPath(expr.array);
			return base === undefined ? undefined : `${base}[]`;
		}
		default:
			return undefined;
	}
}

/** `a && b` or `a || b`, whose right side only runs depending on the left. */
export function isShortCircuit(expr: ast.Expr): expr is ast.BinaryExpr & { readonly operator: '&&' | '||' } {
	return expr.kind === 'BinaryExpr' && (expr.operator === '&&' || expr.operator === '||');
}

/** A call of a method named `method`, such as `packet.extract(…)` for `'extract'`. */
export function isMethodCall(node: ast.AnyNode, method: string): node is ast.CallExpr & { readonly callee: ast.MemberExpr } {
	return node.kind === 'CallExpr' && node.callee.kind === 'MemberExpr' && node.callee.member.text === method;
}
