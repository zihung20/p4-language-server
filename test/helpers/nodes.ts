import assert from 'node:assert/strict';
import type * as ast from '../../server/src/frontend/syntax/ast/ast.js';

type NodeOfKind<K extends ast.AnyNode['kind']> = Extract<ast.AnyNode, { kind: K }>;

function isKind<K extends ast.AnyNode['kind']>(node: ast.AnyNode | undefined, kind: K): node is NodeOfKind<K> {
	return node?.kind === kind;
}

/** `node`, after asserting it is a `kind` node, so a wrong node fails here with its kind. */
export function expectKind<K extends ast.AnyNode['kind']>(node: ast.AnyNode | undefined, kind: K): NodeOfKind<K> {
	assert.ok(isKind(node, kind), `expected ${kind}, got ${node?.kind}`);
	return node;
}
