import type * as ast from '../../syntax/ast/ast.js';
import { createScope, lookup, type Scope, type Sym } from './model.js';
import { setNamedType, type Binder } from './binder.js';
import { resolveExpr } from './resolveExpressions.js';

/** A table's key, actions, entries and other properties. */
export function resolveTable(binder: Binder, decl: ast.TableDecl, scope: Scope, symbol: Sym | undefined): void {
	const inner = createScope('table', decl.span, scope, symbol);
	setNamedType(symbol);

	// The `actions` block goes first: `entries` and `default_action` may only name actions it lists.
	const table: TableScope = { binder, decl, scope, inner, listed: resolveListedActions(binder, decl, scope) };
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

/** What resolving a table's properties needs: the table, its scope and the enclosing one, its actions. */
interface TableScope {
	readonly binder: Binder;
	readonly decl: ast.TableDecl;
	readonly scope: Scope;
	readonly inner: Scope;
	readonly listed: ReadonlySet<string>;
}

function resolveListedActions(binder: Binder, decl: ast.TableDecl, scope: Scope): Set<string> {
	const listed = new Set<string>();
	for (const property of decl.properties) {
		if (property.kind !== 'ActionsProperty') {
			continue;
		}
		for (const actionRef of property.actions) {
			listed.add(actionRef.name.text);
			resolveActionRef(binder, actionRef, scope);
		}
	}
	return listed;
}

function resolveTableKey({ binder, scope, inner }: TableScope, property: ast.KeyProperty): void {
	for (const element of property.elements) {
		resolveExpr(binder, element.expr, inner);
		resolveMatchKind(binder, element.matchKind, scope);
	}
}

function resolveTableEntries({ binder, decl, scope, inner, listed }: TableScope, property: ast.EntriesProperty): void {
	for (const entry of property.entries) {
		for (const keyExpr of entry.keyset) {
			resolveExpr(binder, keyExpr, inner);
		}
		resolveActionRef(binder, entry.action, scope);
		checkActionIsListed(binder, entry.action.name, listed, decl);
		if (entry.priority) {
			resolveExpr(binder, entry.priority, inner);
		}
	}
}

function resolveGenericProperty({ binder, decl, inner, listed }: TableScope, property: ast.GenericProperty): void {
	resolveExpr(binder, property.value, inner);
	if (property.name.text !== 'default_action') {
		return;
	}
	const actionName = calleeName(property.value);
	if (actionName) {
		checkActionIsListed(binder, actionName, listed, decl);
	}
}

function checkActionIsListed(binder: Binder, name: ast.Name, listed: ReadonlySet<string>, table: ast.TableDecl): void {
	if (name.missing) {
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
	binder.report(
		name.span,
		`\`${name.text}\` is not in the \`actions\` list of table \`${table.name.text}\`.`,
		'action-not-listed'
	);
}

function calleeName(expr: ast.Expr): ast.Name | undefined {
	if (expr.kind === 'CallExpr') {
		return calleeName(expr.callee);
	}
	if (expr.kind === 'NameExpr') {
		return expr.name;
	}
	if (expr.kind === 'MemberExpr') {
		return expr.member;
	}
	return undefined;
}

function resolveActionRef(binder: Binder, actionRef: ast.ActionRef, scope: Scope): void {
	const symbol = binder.resolveName(scope, actionRef.name, (candidate) => candidate.kind === 'action');
	binder.reference(actionRef.name, symbol, 'call');
	if (!symbol) {
		binder.unresolved(actionRef.name, 'action', 'unknown-action');
	}
	for (const arg of actionRef.args) {
		resolveExpr(binder, arg.value, scope);
	}
}

function resolveMatchKind(binder: Binder, name: ast.Name, scope: Scope): void {
	const symbol = lookup(scope, name.text, (candidate) => candidate.kind === 'matchKind');
	binder.reference(name, symbol, 'read');
	if (!symbol) {
		binder.unresolved(name, 'match kind', 'unknown-match-kind', ' Did you forget `#include <core.p4>`?');
	}
}
