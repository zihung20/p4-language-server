import type * as ast from '../../syntax/ast/ast.js';
import { createScope, lookup, type Scope, type ScopeKind, type Sym } from './model.js';
import type { Binder } from './binder.js';
import { resolveExpr } from './resolveExpressions.js';
import { resolveType } from './resolveTypes.js';

export function resolveBlock(binder: Binder, block: ast.BlockStmt, parent: Scope): void {
	const scope = createScope('block', block.span, parent);
	for (const stmt of block.statements) {
		resolveStmt(binder, stmt, scope);
	}
}

/**
 * The kind of body a statement sits in: a parser state, a control's apply
 * block, an action, or a function. Nested blocks are looked through.
 */
function enclosingBody(scope: Scope): ScopeKind | undefined {
	for (let current: Scope | undefined = scope; current; current = current.parent) {
		switch (current.kind) {
			case 'parserState':
			case 'parser':
			case 'control':
			case 'action':
			case 'function':
				return current.kind;
			default:
				break;
		}
	}
	return undefined;
}

/**
 * P4 spec section 12: `return` is not allowed in parsers, `exit` is not allowed
 * in parsers or functions, and `switch` is only allowed in control blocks
 * (p4c also rejects it inside actions). A `return` carrying a value is only
 * meaningful in a function.
 */
function checkStatementPlacement(binder: Binder, stmt: ast.Stmt, scope: Scope): void {
	const message = placementProblem(stmt, scope);
	if (message) {
		binder.report(stmt.span, message, 'statement-placement');
	}
}

/** A program may declare its own `verify`, which can go anywhere. */
function callsCoreVerify(call: ast.Expr, scope: Scope): boolean {
	const isVerify = call.kind === 'CallExpr' && call.callee.kind === 'NameExpr' && call.callee.name.text === 'verify';
	return isVerify && lookup(scope, 'verify')?.isLibrary === true;
}

function placementProblem(stmt: ast.Stmt, scope: Scope): string | undefined {
	const body = enclosingBody(scope);
	const inControl = body === 'control' || body === 'action';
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
		case 'CallStmt':
			return inControl && callsCoreVerify(stmt.call, scope)
				? '`verify` can only be called in parsers.'
				: undefined;
		default:
			return undefined;
	}
}

export function resolveStmt(binder: Binder, stmt: ast.Stmt, scope: Scope): void {
	checkStatementPlacement(binder, stmt, scope);
	switch (stmt.kind) {
		case 'BlockStmt':
			resolveBlock(binder, stmt, scope);
			break;
		case 'VarDecl':
		case 'ConstDecl':
			resolveLocal(binder, stmt, scope);
			break;
		case 'AssignStmt':
			resolveExpr(binder, stmt.target, scope, 'write');
			resolveExpr(binder, stmt.value, scope);
			break;
		case 'CallStmt':
			resolveExpr(binder, stmt.call, scope);
			break;
		case 'IfStmt':
			resolveExpr(binder, stmt.condition, scope);
			resolveStmt(binder, stmt.then, scope);
			if (stmt.otherwise) {
				resolveStmt(binder, stmt.otherwise, scope);
			}
			break;
		case 'SwitchStmt':
			resolveSwitch(binder, stmt, scope);
			break;
		case 'ReturnStmt':
			if (stmt.value) {
				resolveExpr(binder, stmt.value, scope);
			}
			break;
		case 'ForStmt':
			resolveFor(binder, stmt, scope);
			break;
		case 'ForInStmt':
			resolveForIn(binder, stmt, scope);
			break;
		default:
			break;
	}
}

/** Declared in place: a local is not visible before its declaration. */
function resolveLocal(binder: Binder, stmt: ast.VarDecl | ast.ConstDecl, scope: Scope): void {
	const type = resolveType(binder, stmt.type, scope);
	const value = stmt.kind === 'ConstDecl' ? stmt.value : stmt.init;
	if (value) {
		resolveExpr(binder, value, scope);
	}
	const kind = stmt.kind === 'ConstDecl' ? 'constant' : 'variable';
	binder.declare(scope, stmt.name, kind, stmt, { type });
}

function resolveSwitch(binder: Binder, stmt: ast.SwitchStmt, scope: Scope): void {
	resolveExpr(binder, stmt.subject, scope);
	// A `switch` on `t.apply().action_run` labels its cases with action
	// names belonging to `t`, not with names from the lexical scope.
	const table = switchTable(stmt.subject, scope);
	for (const switchCase of stmt.cases) {
		if (switchCase.label) {
			resolveSwitchLabel(binder, switchCase.label, scope, table);
		}
		if (switchCase.body) {
			resolveBlock(binder, switchCase.body, scope);
		}
	}
}

function resolveFor(binder: Binder, stmt: ast.ForStmt, scope: Scope): void {
	const loop = createScope('block', stmt.span, scope);
	for (const clause of stmt.init) {
		resolveStmt(binder, clause, loop);
	}
	if (stmt.condition) {
		resolveExpr(binder, stmt.condition, loop);
	}
	for (const clause of stmt.update) {
		resolveStmt(binder, clause, loop);
	}
	resolveStmt(binder, stmt.body, loop);
}

function resolveForIn(binder: Binder, stmt: ast.ForInStmt, scope: Scope): void {
	const loop = createScope('block', stmt.span, scope);
	resolveExpr(binder, stmt.collection, scope);
	if (stmt.rangeEnd) {
		resolveExpr(binder, stmt.rangeEnd, scope);
	}
	const type = resolveType(binder, stmt.type, scope);
	binder.declare(loop, stmt.name, 'variable', stmt, { type });
	resolveStmt(binder, stmt.body, loop);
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
	return lookup(scope, target.name.text, (symbol) => symbol.kind === 'table');
}

function resolveSwitchLabel(binder: Binder, label: ast.Expr, scope: Scope, table: Sym | undefined): void {
	if (table && label.kind === 'NameExpr') {
		const control = table.owner;
		const ownAction = control?.members?.get(label.name.text);
		const action = ownAction ?? lookup(scope, label.name.text, (symbol) => symbol.kind === 'action');
		binder.reference(label.name, action, 'call');
		if (!action) {
			binder.report(
				label.name.span,
				`\`${label.name.text}\` is not an action of table \`${table.name}\`.`,
				'unknown-action'
			);
		}
		return;
	}
	resolveExpr(binder, label, scope);
}
