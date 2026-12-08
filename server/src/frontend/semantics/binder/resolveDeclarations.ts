import type * as ast from '../../syntax/ast/ast.js';
import { UNKNOWN, createScope, lookup, widthOf, type Scope, type Sym, type Type } from './model.js';
import { addMember, setNamedType, setType, type Binder } from './binder.js';
import { declareName } from './declareNames.js';
import { resolveExpr } from './resolveExpressions.js';
import { resolveBlock, resolveStmt } from './resolveStatements.js';
import { resolveTable } from './resolveTable.js';
import { resolveType } from './resolveTypes.js';

export function resolveDecl(binder: Binder, decl: ast.Decl, scope: Scope): void {
	const symbol = binder.declaredSymbols.get(decl);
	switch (decl.kind) {
		case 'StructLikeDecl':
			return resolveStructLike(binder, decl, scope, symbol);
		case 'EnumDecl':
			return resolveEnum(binder, decl, scope, symbol);
		case 'TypedefDecl':
			return setType(symbol, resolveType(binder, decl.type, scope));
		case 'ExternObjectDecl':
			return resolveExtern(binder, decl, scope, symbol);
		case 'ParserDecl':
			return resolveParser(binder, decl, scope, symbol);
		case 'ControlDecl':
			return resolveControl(binder, decl, scope, symbol);
		case 'ParserTypeDecl':
		case 'ControlTypeDecl':
		case 'PackageDecl':
			return resolveSignature(binder, decl, scope, symbol);
		case 'ActionDecl':
			return resolveAction(binder, decl, scope, symbol);
		case 'TableDecl':
			return resolveTable(binder, decl, scope, symbol);
		case 'ConstDecl':
		case 'VarDecl':
			return resolveVariable(binder, decl, scope, symbol);
		case 'InstantiationDecl':
			return resolveInstantiation(binder, decl, scope, symbol);
		case 'ValueSetDecl':
			return resolveValueSet(binder, decl, scope, symbol);
		case 'FunctionDecl':
			return resolveFunction(binder, decl, scope, symbol);
		case 'ErrorDecl':
		case 'MatchKindDecl':
			return typeErrorOrMatchKindMembers(decl, scope);
		default:
			return undefined;
	}
}

/** Parser types, control types and packages: only type parameters and parameters. */
function resolveSignature(
	binder: Binder,
	decl: ast.ParserTypeDecl | ast.ControlTypeDecl | ast.PackageDecl,
	scope: Scope,
	symbol: Sym | undefined
): void {
	const inner = createScope('function', decl.span, scope, symbol);
	declareTypeParams(binder, decl.typeParams, inner);
	for (const param of decl.params) {
		resolveParameter(binder, param, inner);
	}
}

function resolveVariable(
	binder: Binder,
	decl: ast.ConstDecl | ast.VarDecl,
	scope: Scope,
	symbol: Sym | undefined
): void {
	setType(symbol, resolveType(binder, decl.type, scope));
	const value = decl.kind === 'ConstDecl' ? decl.value : decl.init;
	if (value) {
		resolveExpr(binder, value, scope);
	}
}

function resolveInstantiation(
	binder: Binder,
	decl: ast.InstantiationDecl,
	scope: Scope,
	symbol: Sym | undefined
): void {
	setType(symbol, resolveType(binder, decl.type, scope));
	for (const arg of decl.args) {
		resolveExpr(binder, arg.value, scope);
	}
	for (const member of decl.body ?? []) {
		resolveDecl(binder, member, scope);
	}
}

function resolveValueSet(binder: Binder, decl: ast.ValueSetDecl, scope: Scope, symbol: Sym | undefined): void {
	const element = resolveType(binder, decl.elementType, scope);
	setType(symbol, { kind: 'set', element });
	resolveExpr(binder, decl.size, scope);
}

/** `error` and `match_kind` members were declared in pass one; give them their type. */
function typeErrorOrMatchKindMembers(decl: ast.ErrorDecl | ast.MatchKindDecl, scope: Scope): void {
	const type: Type = { kind: decl.kind === 'ErrorDecl' ? 'error' : 'matchKind' };
	for (const member of decl.members) {
		setType(scope.symbols.get(member.name.text), type);
	}
}

function declareTypeParams(binder: Binder, params: readonly ast.Name[], scope: Scope): void {
	for (const param of params) {
		binder.declare(scope, param, 'typeParam', param);
	}
}

function resolveStructLike(binder: Binder, decl: ast.StructLikeDecl, scope: Scope, symbol: Sym | undefined): void {
	const inner = createScope('struct', decl.span, scope, symbol);
	declareTypeParams(binder, decl.typeParams, inner);
	setNamedType(symbol);

	let bitOffset = 0;
	let offsetKnown = decl.keyword === 'header';

	for (const field of decl.fields) {
		const type = resolveType(binder, field.type, inner);
		const fieldSymbol = binder.declare(inner, field.name, 'field', field, {
			type,
			...(symbol ? { owner: symbol } : {})
		});
		if (!fieldSymbol) {
			continue;
		}

		if (offsetKnown) {
			fieldSymbol.bitOffset = bitOffset;
			const width = widthOf(type);
			if (width === undefined) {
				offsetKnown = false;
			} else {
				bitOffset += width;
			}
		}

		addMember(symbol, fieldSymbol);
	}
}

function resolveEnum(binder: Binder, decl: ast.EnumDecl, scope: Scope, symbol: Sym | undefined): void {
	const underlying = decl.underlying ? resolveType(binder, decl.underlying, scope) : undefined;
	if (underlying) {
		setType(symbol, underlying);
	} else {
		setNamedType(symbol);
	}

	const inner = createScope('enum', decl.span, scope, symbol);
	for (const member of decl.members) {
		const memberSymbol = binder.declare(inner, member.name, 'enumMember', member, {
			type: symbol ? { kind: 'named', symbol } : UNKNOWN,
			...(symbol ? { owner: symbol } : {})
		});
		if (member.value) {
			resolveExpr(binder, member.value, scope);
		}
		if (memberSymbol) {
			addMember(symbol, memberSymbol);
		}
	}
}

function resolveExtern(binder: Binder, decl: ast.ExternObjectDecl, scope: Scope, symbol: Sym | undefined): void {
	const inner = createScope('extern', decl.span, scope, symbol);
	declareTypeParams(binder, decl.typeParams, inner);
	setNamedType(symbol);

	for (const method of decl.methods) {
		const methodScope = createScope('function', method.span, inner);
		declareTypeParams(binder, method.typeParams, methodScope);
		const returnType = method.returnType ? resolveType(binder, method.returnType, methodScope) : undefined;
		for (const param of method.params) {
			resolveParameter(binder, param, methodScope);
		}

		binder.declareMember(symbol, method.name, 'method', method, {
			params: method.params,
			...(returnType ? { type: returnType } : {})
		});
	}
}

function resolveFunction(binder: Binder, decl: ast.FunctionDecl, scope: Scope, symbol: Sym | undefined): void {
	const inner = createScope('function', decl.span, scope, symbol);
	declareTypeParams(binder, decl.typeParams, inner);
	if (symbol && decl.returnType) {
		symbol.type = resolveType(binder, decl.returnType, inner);
	}
	for (const param of decl.params) {
		resolveParameter(binder, param, inner);
	}
	if (decl.body) {
		resolveBlock(binder, decl.body, inner);
	}
}

function resolveParameter(binder: Binder, param: ast.Parameter, scope: Scope): Sym | undefined {
	const type = resolveType(binder, param.type, scope);
	const symbol = binder.declare(scope, param.name, 'parameter', param, {
		type,
		direction: param.direction
	});
	if (param.defaultValue) {
		resolveExpr(binder, param.defaultValue, scope);
	}
	return symbol;
}

/** A parser's or control's own scope, with its type parameters and both parameter lists declared. */
function openBlockScope(
	binder: Binder,
	decl: ast.ParserDecl | ast.ControlDecl,
	scope: Scope,
	symbol: Sym | undefined
): Scope {
	const inner = createScope(decl.kind === 'ParserDecl' ? 'parser' : 'control', decl.span, scope, symbol);
	declareTypeParams(binder, decl.typeParams, inner);
	setNamedType(symbol);
	for (const param of [...decl.constructorParams, ...decl.params]) {
		resolveParameter(binder, param, inner);
	}
	return inner;
}

/** Declared up front so tooling sees every local from anywhere; declaration order is checked per reference. */
function declareLocals(binder: Binder, locals: readonly ast.Decl[], scope: Scope): void {
	for (const local of locals) {
		declareName(binder, local, scope);
	}
}

function resolveParser(binder: Binder, decl: ast.ParserDecl, scope: Scope, symbol: Sym | undefined): void {
	const inner = openBlockScope(binder, decl, scope, symbol);
	// States are mutually recursive, so declare them all before resolving any.
	const stateSymbols = declareStates(binder, decl.states, inner, symbol);
	declareLocals(binder, decl.locals, inner);
	for (const local of decl.locals) {
		resolveDecl(binder, local, inner);
	}
	for (const state of decl.states) {
		const stateScope = createScope('parserState', state.span, inner, stateSymbols.get(state.name.text));
		for (const stmt of state.statements) {
			resolveStmt(binder, stmt, stateScope);
		}
		if (state.transition) {
			resolveTransition(binder, state.transition, stateScope, inner);
		}
	}
}

/** Declares each state in the parser's scope and as a member of the parser; returns them by name. */
function declareStates(
	binder: Binder,
	states: readonly ast.ParserState[],
	parserScope: Scope,
	parser: Sym | undefined
): Map<string, Sym> {
	const stateSymbols = new Map<string, Sym>();
	for (const state of states) {
		const stateSymbol = binder.declare(parserScope, state.name, 'state', state, {
			...(parser ? { owner: parser } : {})
		});
		if (stateSymbol) {
			stateSymbols.set(state.name.text, stateSymbol);
			addMember(parser, stateSymbol);
		}
	}
	return stateSymbols;
}

function resolveTransition(binder: Binder, transition: ast.TransitionStmt, scope: Scope, parserScope: Scope): void {
	if (transition.target) {
		resolveStateName(binder, transition.target, parserScope);
	}
	if (transition.select) {
		for (const key of transition.select.keys) {
			resolveExpr(binder, key, scope);
		}
		for (const selectCase of transition.select.cases) {
			const caseScope = createScope('select', selectCase.span, scope);
			for (const keyExpr of selectCase.keyset) {
				resolveExpr(binder, keyExpr, caseScope);
			}
			resolveStateName(binder, selectCase.target, parserScope);
		}
	}
}

/** `accept` and `reject` are built in and have no declaration to point at. */
function resolveStateName(binder: Binder, name: ast.Name, parserScope: Scope): void {
	if (name.missing) {
		return;
	}
	if (name.text === 'accept' || name.text === 'reject') {
		binder.reference(name, undefined, 'state');
		return;
	}
	const symbol = lookup(parserScope, name.text, (candidate) => candidate.kind === 'state');
	binder.reference(name, symbol, 'state');
	if (!symbol) {
		binder.report(name.span, `Cannot find parser state \`${name.text}\`.`, 'unknown-state');
	}
}

function resolveControl(binder: Binder, decl: ast.ControlDecl, scope: Scope, symbol: Sym | undefined): void {
	const inner = openBlockScope(binder, decl, scope, symbol);
	declareLocals(binder, decl.locals, inner);
	addActionsAndTablesAsMembers(binder, decl.locals, symbol);
	for (const local of decl.locals) {
		resolveDecl(binder, local, inner);
	}
	if (decl.body) {
		resolveBlock(binder, decl.body, inner);
	}
}

/** A switch on a table finds its actions here. Of two same-named locals, the first is the member, as in the scope. */
function addActionsAndTablesAsMembers(binder: Binder, locals: readonly ast.Decl[], control: Sym | undefined): void {
	for (const local of locals) {
		const localSymbol = binder.declaredSymbols.get(local);
		const isMember = localSymbol?.kind === 'action' || localSymbol?.kind === 'table';
		if (localSymbol && isMember && !control?.members?.has(localSymbol.name)) {
			addMember(control, localSymbol);
		}
	}
}

function resolveAction(binder: Binder, decl: ast.ActionDecl, scope: Scope, symbol: Sym | undefined): void {
	const inner = createScope('action', decl.span, scope, symbol);
	for (const param of decl.params) {
		resolveParameter(binder, param, inner);
	}
	if (decl.body) {
		resolveBlock(binder, decl.body, inner);
	}
}
