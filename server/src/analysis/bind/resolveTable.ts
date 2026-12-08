import type * as ast from '../../parser/ast/index.js';
import { createScope, lookup, type Scope, type Sym } from '../model.js';
import type { BindState } from './state.js';
import { resolveExpr } from './resolveExpressions.js';

/** A table's key, actions, entries and other properties. */
export function resolveTable(b: BindState, decl: ast.TableDecl, scope: Scope, symbol: Sym | undefined): void {
	const inner = createScope('table', decl.span, scope, symbol);
	if (symbol) {
		symbol.type = { kind: 'named', symbol };
	}

	// The `actions` block goes first: `entries` and `default_action` may only name actions it lists.
	const table: TableScope = { b, decl, scope, inner, listed: resolveListedActions(b, decl, scope) };
	for (const property of decl.properties) {
		switch (property.kind) {
			case 'KeyProperty':
				resolveTableKey(table, property);
				break;
			case 'ActionsProperty':
				break;
			case 'EntriesProperty':
				resolveTableEntries(table, property);
				break;
			case 'GenericProperty':
				resolveGenericProperty(table, property);
				break;
		}
	}
}

/** What resolving one table's properties needs: the table, the enclosing scope, the table's own scope, its listed actions. */
interface TableScope {
	readonly b: BindState;
	readonly decl: ast.TableDecl;
	readonly scope: Scope;
	readonly inner: Scope;
	readonly listed: ReadonlySet<string>;
}

function resolveListedActions(b: BindState, decl: ast.TableDecl, scope: Scope): Set<string> {
	const listed = new Set<string>();
	for (const property of decl.properties) {
		if (property.kind !== 'ActionsProperty') {
			continue;
		}
		for (const actionRef of property.actions) {
			listed.add(actionRef.name.text);
			resolveActionRef(b, actionRef, scope);
		}
	}
	return listed;
}

function resolveTableKey({ b, scope, inner }: TableScope, property: ast.KeyProperty): void {
	for (const element of property.elements) {
		resolveExpr(b, element.expr, inner);
		resolveMatchKind(b, element.matchKind, scope);
	}
}

function resolveTableEntries({ b, decl, scope, inner, listed }: TableScope, property: ast.EntriesProperty): void {
	for (const entry of property.entries) {
		for (const keyExpr of entry.keyset) {
			resolveExpr(b, keyExpr, inner);
		}
		resolveActionRef(b, entry.action, scope);
		checkActionIsListed(b, entry.action.name, listed, decl);
		if (entry.priority) {
			resolveExpr(b, entry.priority, inner);
		}
	}
}

function resolveGenericProperty({ b, decl, inner, listed }: TableScope, property: ast.GenericProperty): void {
	resolveExpr(b, property.value, inner);
	if (property.name.text !== 'default_action') {
		return;
	}
	const actionName = calleeName(b, property.value);
	if (actionName) {
		checkActionIsListed(b, actionName, listed, decl);
	}
}

function checkActionIsListed(b: BindState, name: ast.Name, listed: ReadonlySet<string>, table: ast.TableDecl): void {
	if (name.missing || name.text === '') {
		return;
	}
	if (listed.has(name.text)) {
		return;
	}
	// A table with no `actions` block at all is already an error elsewhere;
	// do not pile on.
	if (listed.size === 0) {
		return;
	}
	b.report(name.span, `\`${name.text}\` is not in the \`actions\` list of table \`${table.name.text}\`.`, 'action-not-listed');
}

function calleeName(b: BindState, expr: ast.Expr): ast.Name | undefined {
	if (expr.kind === 'CallExpr') {
		return calleeName(b, expr.callee);
	}
	if (expr.kind === 'NameExpr') {
		return expr.name;
	}
	if (expr.kind === 'MemberExpr') {
		return expr.member;
	}
	return undefined;
}

function resolveActionRef(b: BindState, actionRef: ast.ActionRef, scope: Scope): void {
	const symbol = b.resolveName(scope, actionRef.name, (s) => s.kind === 'action');
	b.reference(actionRef.name, symbol, 'call');
	if (!symbol && !actionRef.name.missing && actionRef.name.text !== '') {
		b.report(actionRef.name.span, `Cannot find action \`${actionRef.name.text}\`.`, 'unknown-action');
	}
	for (const arg of actionRef.args) {
		resolveExpr(b, arg.value, scope);
	}
}

function resolveMatchKind(b: BindState, name: ast.Name, scope: Scope): void {
	const symbol = lookup(scope, name.text, (s) => s.kind === 'matchKind');
	b.reference(name, symbol, 'read');
	if (!symbol && !name.missing && name.text !== '') {
		b.report(name.span, `Cannot find match kind \`${name.text}\`. Did you forget \`#include <core.p4>\`?`, 'unknown-match-kind');
	}
}
