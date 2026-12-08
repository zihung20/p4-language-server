import type * as ast from '../../parser/ast/index.js';
import { UNKNOWN, createScope, lookup, widthOf, type Scope, type Sym, type Type } from '../model.js';
import type { BindState } from './state.js';
import { declareTopLevel } from './declareNames.js';
import { resolveExpr } from './resolveExpressions.js';
import { resolveBlock, resolveStmt } from './resolveStatements.js';
import { resolveTable } from './resolveTable.js';
import { resolveType } from './resolveTypes.js';

/** Pass two over declarations: parameters, bodies, members. */

export function resolveDecl(b: BindState, decl: ast.Decl, scope: Scope): void {
	const symbol = 'name' in decl && decl.name ? scope.symbols.get(decl.name.text) : undefined;
	switch (decl.kind) {
		case 'StructLikeDecl':
			return resolveStructLike(b, decl, scope, symbol);
		case 'EnumDecl':
			return resolveEnum(b, decl, scope, symbol);
		case 'TypedefDecl':
			return setType(symbol, resolveType(b, decl.type, scope));
		case 'ExternObjectDecl':
			return resolveExtern(b, decl, scope, symbol);
		case 'ParserDecl':
			return resolveParser(b, decl, scope, symbol);
		case 'ControlDecl':
			return resolveControl(b, decl, scope, symbol);
		case 'ParserTypeDecl':
		case 'ControlTypeDecl':
		case 'PackageDecl':
			return resolveSignature(b, decl, scope, symbol);
		case 'ActionDecl':
			return resolveAction(b, decl, scope, symbol);
		case 'TableDecl':
			return resolveTable(b, decl, scope, symbol);
		case 'ConstDecl':
		case 'VarDecl':
			return resolveVariable(b, decl, scope, symbol);
		case 'InstantiationDecl':
			return resolveInstantiation(b, decl, scope, symbol);
		case 'ValueSetDecl':
			return resolveValueSet(b, decl, scope, symbol);
		case 'FunctionDecl':
			return resolveFunction(b, decl, scope, symbol);
		case 'ErrorDecl':
		case 'MatchKindDecl':
			return typeMembers(decl, scope);
		default:
			return undefined;
	}
}

function setType(symbol: Sym | undefined, type: Type): void {
	if (symbol) {
		symbol.type = type;
	}
}

/** Parser types, control types and packages: only type parameters and parameters. */
function resolveSignature(
	b: BindState,
	decl: ast.ParserTypeDecl | ast.ControlTypeDecl | ast.PackageDecl,
	scope: Scope,
	symbol: Sym | undefined
): void {
	const inner = createScope('function', decl.span, scope, symbol);
	declareTypeParams(b, decl.typeParams, inner);
	for (const param of decl.params) {
		resolveParameter(b, param, inner);
	}
}

function resolveVariable(b: BindState, decl: ast.ConstDecl | ast.VarDecl, scope: Scope, symbol: Sym | undefined): void {
	setType(symbol, resolveType(b, decl.type, scope));
	const value = decl.kind === 'ConstDecl' ? decl.value : decl.init;
	if (value) {
		resolveExpr(b, value, scope);
	}
}

function resolveInstantiation(b: BindState, decl: ast.InstantiationDecl, scope: Scope, symbol: Sym | undefined): void {
	setType(symbol, resolveType(b, decl.type, scope));
	for (const arg of decl.args) {
		resolveExpr(b, arg.value, scope);
	}
	for (const member of decl.body ?? []) {
		resolveDecl(b, member, scope);
	}
}

function resolveValueSet(b: BindState, decl: ast.ValueSetDecl, scope: Scope, symbol: Sym | undefined): void {
	setType(symbol, { kind: 'set', element: resolveType(b, decl.elementType, scope) });
	resolveExpr(b, decl.size, scope);
}

/** `error` and `match_kind` members were declared in pass one; give them their type. */
function typeMembers(decl: ast.ErrorDecl | ast.MatchKindDecl, scope: Scope): void {
	const type: Type = { kind: decl.kind === 'ErrorDecl' ? 'error' : 'matchKind' };
	for (const member of decl.members) {
		setType(scope.symbols.get(member.name.text), type);
	}
}

function declareTypeParams(b: BindState, params: readonly ast.Name[], scope: Scope): void {
	for (const param of params) {
		b.declare(scope, param, 'typeParam', param);
	}
}

function resolveStructLike(b: BindState, decl: ast.StructLikeDecl, scope: Scope, symbol: Sym | undefined): void {
	const inner = createScope('struct', decl.span, scope, symbol);
	declareTypeParams(b, decl.typeParams, inner);
	if (symbol) {
		symbol.type = { kind: 'named', symbol };
	}

	let bitOffset = 0;
	let offsetKnown = decl.keyword === 'header';

	for (const field of decl.fields) {
		const type = resolveType(b, field.type, inner);
		const fieldSymbol = b.declare(inner, field.name, 'field', field, {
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

		symbol?.members?.set(field.name.text, fieldSymbol);
		symbol?.memberOrder?.push(fieldSymbol);
	}
}

function resolveEnum(b: BindState, decl: ast.EnumDecl, scope: Scope, symbol: Sym | undefined): void {
	const underlying = decl.underlying ? resolveType(b, decl.underlying, scope) : undefined;
	if (symbol) {
		symbol.type = underlying ?? { kind: 'named', symbol };
	}

	const inner = createScope('enum', decl.span, scope, symbol);
	for (const member of decl.members) {
		const memberSymbol = b.declare(inner, member.name, 'enumMember', member, {
			type: symbol ? { kind: 'named', symbol } : UNKNOWN,
			...(symbol ? { owner: symbol } : {})
		});
		if (member.value) {
			resolveExpr(b, member.value, scope);
		}
		if (memberSymbol) {
			symbol?.members?.set(member.name.text, memberSymbol);
			symbol?.memberOrder?.push(memberSymbol);
		}
	}
}

function resolveExtern(b: BindState, decl: ast.ExternObjectDecl, scope: Scope, symbol: Sym | undefined): void {
	const inner = createScope('extern', decl.span, scope, symbol);
	declareTypeParams(b, decl.typeParams, inner);
	if (symbol) {
		symbol.type = { kind: 'named', symbol };
	}

	for (const method of decl.methods) {
		const methodScope = createScope('function', method.span, inner);
		declareTypeParams(b, method.typeParams, methodScope);
		const returnType = method.returnType ? resolveType(b, method.returnType, methodScope) : undefined;
		for (const param of method.params) {
			resolveParameter(b, param, methodScope);
		}

		b.declareMember(symbol, method.name, 'method', method, {
			params: method.params,
			...(returnType ? { type: returnType } : {})
		});
	}
}

function resolveFunction(b: BindState, decl: ast.FunctionDecl, scope: Scope, symbol: Sym | undefined): void {
	const inner = createScope('function', decl.span, scope, symbol);
	declareTypeParams(b, decl.typeParams, inner);
	if (symbol && decl.returnType) {
		symbol.type = resolveType(b, decl.returnType, inner);
	}
	for (const param of decl.params) {
		resolveParameter(b, param, inner);
	}
	if (decl.body) {
		resolveBlock(b, decl.body, inner);
	}
}

function resolveParameter(b: BindState, param: ast.Parameter, scope: Scope): Sym | undefined {
	const type = resolveType(b, param.type, scope);
	const symbol = b.declare(scope, param.name, 'parameter', param, {
		type,
		direction: param.direction
	});
	if (param.defaultValue) {
		resolveExpr(b, param.defaultValue, scope);
	}
	return symbol;
}

function resolveParser(b: BindState, decl: ast.ParserDecl, scope: Scope, symbol: Sym | undefined): void {
	const inner = createScope('parser', decl.span, scope, symbol);
	declareTypeParams(b, decl.typeParams, inner);
	if (symbol) {
		symbol.type = { kind: 'named', symbol };
	}

	for (const param of decl.constructorParams) {
		resolveParameter(b, param, inner);
	}
	for (const param of decl.params) {
		resolveParameter(b, param, inner);
	}

	// States are mutually recursive, so declare them all before resolving any.
	const stateSymbols = new Map<string, Sym>();
	for (const state of decl.states) {
		const stateSymbol = b.declare(inner, state.name, 'state', state, {
			...(symbol ? { owner: symbol } : {})
		});
		if (stateSymbol) {
			stateSymbols.set(state.name.text, stateSymbol);
			symbol?.members?.set(state.name.text, stateSymbol);
		}
	}

	for (const local of decl.locals) {
		declareTopLevel(b, local, inner);
	}
	for (const local of decl.locals) {
		resolveDecl(b, local, inner);
	}

	for (const state of decl.states) {
		const stateScope = createScope('parserState', state.span, inner, stateSymbols.get(state.name.text));
		for (const stmt of state.statements) {
			resolveStmt(b, stmt, stateScope);
		}
		if (state.transition) {
			resolveTransition(b, state.transition, stateScope, inner);
		}
	}
}

function resolveTransition(b: BindState, transition: ast.TransitionStmt, scope: Scope, parserScope: Scope): void {
	if (transition.target) {
		resolveStateName(b, transition.target, parserScope);
	}
	if (transition.select) {
		for (const key of transition.select.keys) {
			resolveExpr(b, key, scope);
		}
		for (const selectCase of transition.select.cases) {
			const caseScope = createScope('select', selectCase.span, scope);
			for (const keyExpr of selectCase.keyset) {
				resolveExpr(b, keyExpr, caseScope);
			}
			resolveStateName(b, selectCase.target, parserScope);
		}
	}
}

/** `accept` and `reject` are built in and have no declaration to point at. */
function resolveStateName(b: BindState, name: ast.Name, parserScope: Scope): void {
	if (name.missing) {
		return;
	}
	if (name.text === 'accept' || name.text === 'reject') {
		b.reference(name, undefined, 'state');
		return;
	}
	const symbol = lookup(parserScope, name.text, (s) => s.kind === 'state');
	b.reference(name, symbol, 'state');
	if (!symbol) {
		b.report(name.span, `Cannot find parser state \`${name.text}\`.`, 'unknown-state');
	}
}

function resolveControl(b: BindState, decl: ast.ControlDecl, scope: Scope, symbol: Sym | undefined): void {
	const inner = createScope('control', decl.span, scope, symbol);
	declareTypeParams(b, decl.typeParams, inner);
	if (symbol) {
		symbol.type = { kind: 'named', symbol };
	}

	for (const param of decl.constructorParams) {
		resolveParameter(b, param, inner);
	}
	for (const param of decl.params) {
		resolveParameter(b, param, inner);
	}

	// Declared up front so tooling can see every local from anywhere; the
	// declaration-order rule is enforced when each reference is resolved.
	for (const local of decl.locals) {
		declareTopLevel(b, local, inner);
	}
	for (const local of decl.locals) {
		resolveDecl(b, local, inner);
		if ('name' in local && local.name) {
			const localSymbol = inner.symbols.get(local.name.text);
			if (localSymbol && (localSymbol.kind === 'action' || localSymbol.kind === 'table')) {
				symbol?.members?.set(local.name.text, localSymbol);
			}
		}
	}

	if (decl.body) {
		resolveBlock(b, decl.body, inner);
	}
}

function resolveAction(b: BindState, decl: ast.ActionDecl, scope: Scope, symbol: Sym | undefined): void {
	const inner = createScope('action', decl.span, scope, symbol);
	for (const param of decl.params) {
		resolveParameter(b, param, inner);
	}
	if (decl.body) {
		resolveBlock(b, decl.body, inner);
	}
}
