import type * as ast from '../../parser/ast/index.js';
import { createScope, lookup, type Scope, type ScopeKind, type Sym } from '../model.js';
import type { BindState } from './state.js';
import { resolveExpr } from './resolveExpressions.js';
import { resolveType } from './resolveTypes.js';

/** Pass two over statements: scopes, placement rules, switch labels. */

export function resolveBlock(b: BindState, block: ast.BlockStmt, parent: Scope): void {
	const scope = createScope('block', block.span, parent);
	for (const stmt of block.statements) {
		resolveStmt(b, stmt, scope);
	}
}

/**
 * The kind of body a statement sits in: a parser state, a control's apply
 * block, an action, or a function. Nested blocks are looked through.
 */
function enclosingBody(scope: Scope): ScopeKind | undefined {
	for (let s: Scope | undefined = scope; s; s = s.parent) {
		switch (s.kind) {
			case 'parserState':
			case 'parser':
			case 'control':
			case 'action':
			case 'function':
				return s.kind;
			default:
				break;
		}
	}
	return undefined;
}

/**
 * Spec section 12: `return` is not allowed in parsers, `exit` is not allowed
 * in parsers or functions, and `switch` is only allowed in control blocks
 * (p4c also rejects it inside actions). A `return` carrying a value is only
 * meaningful in a function.
 */
function checkStatementPlacement(b: BindState, stmt: ast.Stmt, scope: Scope): void {
	const message = placementProblem(stmt, enclosingBody(scope));
	if (message) {
		b.report(stmt.span, message, 'statement-placement');
	}
}

function placementProblem(stmt: ast.Stmt, body: ScopeKind | undefined): string | undefined {
	const inParser = body === 'parser' || body === 'parserState';
	switch (stmt.kind) {
		case 'ReturnStmt':
			if (inParser) {
				return '`return` statements are not allowed in parsers.';
			}
			if (stmt.value && body !== 'function') {
				return 'Only a function can `return` a value.';
			}
			return undefined;
		case 'ExitStmt':
			if (inParser) {
				return '`exit` statements are not allowed in parsers.';
			}
			if (body === 'function') {
				return '`exit` statements are not allowed in functions.';
			}
			return undefined;
		case 'SwitchStmt':
			if (inParser) {
				return '`switch` statements are not allowed in parsers.';
			}
			if (body === 'action') {
				return '`switch` statements are not allowed in actions.';
			}
			return undefined;
		default:
			return undefined;
	}
}

export function resolveStmt(b: BindState, stmt: ast.Stmt, scope: Scope): void {
	checkStatementPlacement(b, stmt, scope);
	switch (stmt.kind) {
		case 'BlockStmt':
			resolveBlock(b, stmt, scope);
			break;
		case 'VarDecl':
		case 'ConstDecl':
			resolveLocal(b, stmt, scope);
			break;
		case 'AssignStmt':
			resolveExpr(b, stmt.target, scope, 'write');
			resolveExpr(b, stmt.value, scope);
			break;
		case 'CallStmt':
			resolveExpr(b, stmt.call, scope);
			break;
		case 'IfStmt':
			resolveExpr(b, stmt.condition, scope);
			resolveStmt(b, stmt.then, scope);
			if (stmt.otherwise) {
				resolveStmt(b, stmt.otherwise, scope);
			}
			break;
		case 'SwitchStmt':
			resolveSwitch(b, stmt, scope);
			break;
		case 'ReturnStmt':
			if (stmt.value) {
				resolveExpr(b, stmt.value, scope);
			}
			break;
		case 'ForStmt':
			resolveFor(b, stmt, scope);
			break;
		case 'ForInStmt':
			resolveForIn(b, stmt, scope);
			break;
		default:
			break;
	}
}

/** Declared in place: a local is not visible before its declaration. */
function resolveLocal(b: BindState, stmt: ast.VarDecl | ast.ConstDecl, scope: Scope): void {
	const type = resolveType(b, stmt.type, scope);
	const value = stmt.kind === 'ConstDecl' ? stmt.value : stmt.init;
	if (value) {
		resolveExpr(b, value, scope);
	}
	b.declare(scope, stmt.name, stmt.kind === 'ConstDecl' ? 'constant' : 'variable', stmt, { type });
}

function resolveSwitch(b: BindState, stmt: ast.SwitchStmt, scope: Scope): void {
	resolveExpr(b, stmt.subject, scope);
	// A `switch` on `t.apply().action_run` labels its cases with action
	// names belonging to `t`, not with names from the lexical scope.
	const table = switchTable(stmt.subject, scope);
	for (const switchCase of stmt.cases) {
		if (switchCase.label) {
			resolveSwitchLabel(b, switchCase.label, scope, table);
		}
		if (switchCase.body) {
			resolveBlock(b, switchCase.body, scope);
		}
	}
}

function resolveFor(b: BindState, stmt: ast.ForStmt, scope: Scope): void {
	const loop = createScope('block', stmt.span, scope);
	for (const clause of stmt.init) {
		resolveStmt(b, clause, loop);
	}
	if (stmt.condition) {
		resolveExpr(b, stmt.condition, loop);
	}
	for (const clause of stmt.update) {
		resolveStmt(b, clause, loop);
	}
	resolveStmt(b, stmt.body, loop);
}

function resolveForIn(b: BindState, stmt: ast.ForInStmt, scope: Scope): void {
	const loop = createScope('block', stmt.span, scope);
	resolveExpr(b, stmt.collection, scope);
	if (stmt.rangeEnd) {
		resolveExpr(b, stmt.rangeEnd, scope);
	}
	b.declare(loop, stmt.name, 'variable', stmt, { type: resolveType(b, stmt.type, scope) });
	resolveStmt(b, stmt.body, loop);
}

/** Recognises `t.apply().action_run` and returns `t`'s symbol. */
function switchTable(subject: ast.Expr, scope: Scope): Sym | undefined {
	if (subject.kind !== 'MemberExpr' || subject.member.text !== 'action_run') {
		return undefined;
	}
	const call = subject.object;
	if (call.kind !== 'CallExpr') {
		return undefined;
	}
	const applyMember = call.callee;
	if (applyMember.kind !== 'MemberExpr' || applyMember.member.text !== 'apply') {
		return undefined;
	}
	const target = applyMember.object;
	if (target.kind !== 'NameExpr') {
		return undefined;
	}
	return lookup(scope, target.name.text, (s) => s.kind === 'table');
}

function resolveSwitchLabel(b: BindState, label: ast.Expr, scope: Scope, table: Sym | undefined): void {
	if (table && label.kind === 'NameExpr') {
		const control = table.owner;
		const action = control?.members?.get(label.name.text) ?? lookup(scope, label.name.text, (s) => s.kind === 'action');
		b.reference(label.name, action, 'call');
		if (!action) {
			b.report(label.name.span, `\`${label.name.text}\` is not an action of table \`${table.name}\`.`, 'unknown-action');
		}
		return;
	}
	resolveExpr(b, label, scope);
}
