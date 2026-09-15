import type { Span, Token } from '../lexer/token.js';
import type * as ast from '../parser/ast.js';
import {
	UNKNOWN,
	createScope,
	lookup,
	namedSymbol,
	resolveAlias,
	widthOf,
	type Reference,
	type Scope,
	type ScopeKind,
	type Sym,
	type SymbolKind,
	type Type
} from './model.js';

export interface BindDiagnostic {
	readonly span: Span;
	readonly message: string;
	readonly severity: 'error' | 'warning' | 'hint';
	readonly code: string;
}

export interface BoundFile {
	readonly uri: string;
	readonly program: ast.Program;
	readonly fileScope: Scope;
	/** Top-level symbols, the set an includer imports. */
	readonly exports: Map<string, Sym>;
	readonly references: Reference[];
	readonly diagnostics: BindDiagnostic[];
	/** Every symbol declared anywhere in the file, for the outline and search. */
	readonly allSymbols: Sym[];
}

export interface BindOptions {
	readonly uri: string;
	readonly program: ast.Program;
	/** File scopes of everything this file `#include`s. */
	readonly importedScopes: readonly Scope[];
	readonly isStdlib?: boolean;
	/** Doc comments harvested from token trivia, keyed by the token offset they precede. */
	readonly docComments?: ReadonlyMap<number, string>;
}

/**
 * Builds the scope tree and resolves every name in a parsed file.
 *
 * Runs in two passes over each scope. The first pass declares every symbol, the
 * second resolves types and references. Declaring everything up front is what
 * lets navigation, hover and completion see a symbol from anywhere -- but P4
 * itself resolves names in declaration order, and p4c rejects a use that
 * precedes its declaration with "declaration not found". The only forward
 * references it accepts are parser state names. `resolveName` enforces that
 * order while still recording the reference, so a use-before-declaration is
 * reported yet still navigates to the declaration it meant.
 */
export function bind(options: BindOptions): BoundFile {
	const { uri, program, importedScopes, isStdlib = false, docComments } = options;

	const references: Reference[] = [];
	const diagnostics: BindDiagnostic[] = [];
	const allSymbols: Sym[] = [];

	const fileScope = createScope('file', program.span);
	fileScope.imports.push(...importedScopes);

	// -------------------------------------------------------------- declaring

	function declare(
		scope: Scope,
		name: ast.Name,
		kind: SymbolKind,
		node: ast.AnyNode,
		extra: Partial<Sym> = {}
	): Sym | undefined {
		if (name.missing || name.text === '') return undefined;

		const symbol: Sym = {
			name: name.text,
			kind,
			nameSpan: name.span,
			fullSpan: node.span,
			uri,
			node,
			isStdlib,
			...(docComments?.get(node.span.start) ? { doc: docComments.get(node.span.start)! } : {}),
			...extra
		};

		const existing = scope.symbols.get(name.text);
		if (existing) {
			diagnostics.push({
				span: name.span,
				message: `\`${name.text}\` is already declared in this scope.`,
				severity: 'error',
				code: 'duplicate-declaration'
			});
		} else {
			scope.symbols.set(name.text, symbol);
		}

		allSymbols.push(symbol);
		references.push({ name, span: name.span, symbol, role: 'declaration' });
		return symbol;
	}

	function reference(name: ast.Name, symbol: Sym | undefined, role: Reference['role']): void {
		if (name.missing) return;
		references.push({ name, span: name.span, symbol, role });
	}

	/**
	 * Whether `symbol` is already declared at the point `name` is used. Symbols
	 * from other files are always visible (the `#include` is textually first),
	 * and parser states may be referenced before they are declared.
	 */
	function declaredBefore(symbol: Sym, name: ast.Name): boolean {
		if (symbol.uri !== uri || symbol.kind === 'state') return true;
		return symbol.nameSpan.start < name.span.start;
	}

	/**
	 * Looks `name` up the way p4c does: the nearest declaration that precedes
	 * the use. When the only candidate is declared later in the file, it is
	 * still returned -- go-to-definition should land on it -- but the use is
	 * reported as an error.
	 */
	function resolveName(
		scope: Scope,
		name: ast.Name,
		predicate?: (symbol: Sym) => boolean
	): Sym | undefined {
		const inOrder = lookup(
			scope,
			name.text,
			(s) => (!predicate || predicate(s)) && declaredBefore(s, name)
		);
		if (inOrder) return inOrder;

		const later = lookup(scope, name.text, predicate);
		if (later && !name.missing && name.text !== '') {
			diagnostics.push({
				span: name.span,
				message:
					`\`${name.text}\` is used before it is declared. ` +
					'P4 resolves names in declaration order; move the declaration above this use.',
				severity: 'error',
				code: 'use-before-declaration'
			});
		}
		return later;
	}

	function unresolved(name: ast.Name, what: string, code: string): void {
		if (name.missing || name.text === '') return;
		diagnostics.push({
			span: name.span,
			message: `Cannot find ${what} \`${name.text}\`.`,
			severity: 'error',
			code
		});
	}

	// ---------------------------------------------------------------- pass one

	for (const decl of program.declarations) declareTopLevel(decl, fileScope);

	function declareTopLevel(decl: ast.Decl, scope: Scope): void {
		switch (decl.kind) {
			case 'StructLikeDecl': {
				const kind: SymbolKind =
					decl.keyword === 'header' ? 'header' : decl.keyword === 'header_union' ? 'headerUnion' : 'struct';
				const members = new Map<string, Sym>();
				const memberOrder: Sym[] = [];
				declare(scope, decl.name, kind, decl, { members, memberOrder });
				break;
			}
			case 'EnumDecl': {
				const members = new Map<string, Sym>();
				const memberOrder: Sym[] = [];
				declare(scope, decl.name, 'enum', decl, { members, memberOrder });
				break;
			}
			case 'TypedefDecl':
				declare(scope, decl.name, decl.keyword === 'typedef' ? 'typedef' : 'newtype', decl);
				break;
			case 'ExternObjectDecl': {
				const members = new Map<string, Sym>();
				const memberOrder: Sym[] = [];
				declare(scope, decl.name, 'extern', decl, { members, memberOrder });
				break;
			}
			case 'ParserDecl': {
				const members = new Map<string, Sym>();
				declare(scope, decl.name, 'parser', decl, { members, params: decl.params });
				break;
			}
			case 'ParserTypeDecl':
				declare(scope, decl.name, 'parserType', decl, { params: decl.params });
				break;
			case 'ControlDecl': {
				const members = new Map<string, Sym>();
				declare(scope, decl.name, 'control', decl, { members, params: decl.params });
				break;
			}
			case 'ControlTypeDecl':
				declare(scope, decl.name, 'controlType', decl, { params: decl.params });
				break;
			case 'PackageDecl':
				declare(scope, decl.name, 'package', decl, { params: decl.params });
				break;
			case 'ActionDecl':
				declare(scope, decl.name, 'action', decl, {
					params: decl.params,
					...(scope.owner ? { owner: scope.owner } : {})
				});
				break;
			case 'TableDecl':
				declare(scope, decl.name, 'table', decl, {
					...(scope.owner ? { owner: scope.owner } : {})
				});
				break;
			case 'ConstDecl':
				declare(scope, decl.name, 'constant', decl);
				break;
			case 'VarDecl':
				declare(scope, decl.name, 'variable', decl);
				break;
			case 'InstantiationDecl':
				declare(scope, decl.name, 'instance', decl);
				break;
			case 'ValueSetDecl':
				declare(scope, decl.name, 'valueSet', decl, {
					...(scope.owner ? { owner: scope.owner } : {})
				});
				break;
			case 'FunctionDecl':
				declare(scope, decl.name, decl.isExtern ? 'method' : 'function', decl, { params: decl.params });
				break;
			case 'ErrorDecl':
				// `error` members share one namespace across every `error { }` block,
				// so they are declared directly into the file scope.
				for (const member of decl.members) {
					declare(scope, member.name, 'error', member);
				}
				break;
			case 'MatchKindDecl':
				for (const member of decl.members) {
					declare(scope, member.name, 'matchKind', member);
				}
				break;
			default:
				break;
		}
	}

	// ---------------------------------------------------------------- pass two

	for (const decl of program.declarations) resolveDecl(decl, fileScope);

	const exports = fileScope.symbols;

	return { uri, program, fileScope, exports, references, diagnostics, allSymbols };

	// ------------------------------------------------------------------ types

	function resolveType(node: ast.TypeNode | undefined, scope: Scope): Type {
		if (!node) return UNKNOWN;

		switch (node.kind) {
			case 'BaseType': {
				// Resolve the width expression as well as evaluating it, so that a
				// width written as a constant name (`bit<WIDTH>`) is navigable and
				// gets renamed along with every other use.
				if (node.size) resolveExpr(node.size, scope);
				const width = node.size ? constantValue(node.size, scope) : undefined;
				switch (node.name) {
					case 'bit': return width === undefined ? { kind: 'bit' } : { kind: 'bit', width };
					case 'int': return width === undefined ? { kind: 'int' } : { kind: 'int', width };
					case 'varbit': return width === undefined ? { kind: 'varbit' } : { kind: 'varbit', width };
					case 'bool': return { kind: 'bool' };
					case 'error': return { kind: 'error' };
					case 'match_kind': return { kind: 'matchKind' };
					case 'string': return { kind: 'string' };
					case 'void': return { kind: 'void' };
				}
				return UNKNOWN;
			}

			case 'TypeName': {
				const symbol = resolveName(scope, node.name);
				reference(node.name, symbol, 'type');
				if (!symbol) {
					unresolved(node.name, 'type', 'unknown-type');
					return UNKNOWN;
				}
				return { kind: 'named', symbol };
			}

			case 'SpecializedType': {
				const base = resolveType(node.base, scope);
				const args = node.args.map((arg) => resolveType(arg, scope));
				return base.kind === 'named' ? { kind: 'named', symbol: base.symbol, args } : base;
			}

			case 'HeaderStackType': {
				const element = resolveType(node.element, scope);
				const size = constantValue(node.size, scope);
				return size === undefined ? { kind: 'stack', element } : { kind: 'stack', element, size };
			}

			case 'TupleType':
				return { kind: 'tuple', elements: node.args.map((arg) => resolveType(arg, scope)) };

			case 'ListType':
				return { kind: 'list', element: resolveType(node.element, scope) };

			default:
				return UNKNOWN;
		}
	}

	/** Evaluates a compile-time-known integer, for widths and stack sizes. */
	function constantValue(expr: ast.Expr | undefined, scope: Scope, depth = 0): number | undefined {
		if (!expr || depth > 16) return undefined;

		switch (expr.kind) {
			case 'IntLiteral': {
				const value = expr.value.value;
				return value >= 0n && value <= 0xffffffffn ? Number(value) : undefined;
			}
			case 'ParenExpr':
				return constantValue(expr.inner, scope, depth + 1);
			case 'NameExpr': {
				const symbol = lookup(scope, expr.name.text);
				if (!symbol) return undefined;
				if (symbol.kind === 'constant' && symbol.node.kind === 'ConstDecl') {
					return constantValue((symbol.node as ast.ConstDecl).value, scope, depth + 1);
				}
				return undefined;
			}
			case 'UnaryExpr': {
				const operand = constantValue(expr.operand, scope, depth + 1);
				if (operand === undefined) return undefined;
				return expr.operator === '-' ? -operand : operand;
			}
			case 'BinaryExpr': {
				const left = constantValue(expr.left, scope, depth + 1);
				const right = constantValue(expr.right, scope, depth + 1);
				if (left === undefined || right === undefined) return undefined;
				switch (expr.operator) {
					case '+': return left + right;
					case '-': return left - right;
					case '*': return left * right;
					case '/': return right === 0 ? undefined : Math.trunc(left / right);
					case '<<': return left << right;
					case '>>': return left >> right;
					default: return undefined;
				}
			}
			default:
				return undefined;
		}
	}

	// ----------------------------------------------------------- declarations

	function resolveDecl(decl: ast.Decl, scope: Scope): void {
		const symbol = 'name' in decl && decl.name ? scope.symbols.get(decl.name.text) : undefined;

		switch (decl.kind) {
			case 'StructLikeDecl':
				resolveStructLike(decl, scope, symbol);
				break;
			case 'EnumDecl':
				resolveEnum(decl, scope, symbol);
				break;
			case 'TypedefDecl':
				if (symbol) symbol.type = resolveType(decl.type, scope);
				break;
			case 'ExternObjectDecl':
				resolveExtern(decl, scope, symbol);
				break;
			case 'ParserDecl':
				resolveParser(decl, scope, symbol);
				break;
			case 'ControlDecl':
				resolveControl(decl, scope, symbol);
				break;
			case 'ParserTypeDecl':
			case 'ControlTypeDecl':
			case 'PackageDecl': {
				const inner = createScope('function', decl.span, scope, symbol);
				declareTypeParams(decl.typeParams, inner);
				for (const param of decl.params) resolveParameter(param, inner);
				break;
			}
			case 'ActionDecl':
				resolveAction(decl, scope, symbol);
				break;
			case 'TableDecl':
				resolveTable(decl, scope, symbol);
				break;
			case 'ConstDecl':
			case 'VarDecl': {
				const type = resolveType(decl.type, scope);
				if (symbol) symbol.type = type;
				const value = decl.kind === 'ConstDecl' ? decl.value : decl.init;
				if (value) resolveExpr(value, scope);
				break;
			}
			case 'InstantiationDecl': {
				const type = resolveType(decl.type, scope);
				if (symbol) symbol.type = type;
				for (const arg of decl.args) resolveExpr(arg.value, scope);
				for (const member of decl.body ?? []) resolveDecl(member, scope);
				break;
			}
			case 'ValueSetDecl':
				if (symbol) symbol.type = { kind: 'set', element: resolveType(decl.elementType, scope) };
				resolveExpr(decl.size, scope);
				break;
			case 'FunctionDecl':
				resolveFunction(decl, scope, symbol);
				break;
			case 'ErrorDecl':
				for (const member of decl.members) {
					const memberSymbol = scope.symbols.get(member.name.text);
					if (memberSymbol) memberSymbol.type = { kind: 'error' };
				}
				break;
			case 'MatchKindDecl':
				for (const member of decl.members) {
					const memberSymbol = scope.symbols.get(member.name.text);
					if (memberSymbol) memberSymbol.type = { kind: 'matchKind' };
				}
				break;
			default:
				break;
		}
	}

	function declareTypeParams(params: readonly ast.Name[], scope: Scope): void {
		for (const param of params) declare(scope, param, 'typeParam', param);
	}

	function resolveStructLike(decl: ast.StructLikeDecl, scope: Scope, symbol: Sym | undefined): void {
		const inner = createScope('struct', decl.span, scope, symbol);
		declareTypeParams(decl.typeParams, inner);
		if (symbol) symbol.type = { kind: 'named', symbol };

		let bitOffset = 0;
		let offsetKnown = decl.keyword === 'header';

		for (const field of decl.fields) {
			const type = resolveType(field.type, inner);
			const fieldSymbol = declare(inner, field.name, 'field', field, {
				type,
				...(symbol ? { owner: symbol } : {})
			});
			if (!fieldSymbol) continue;

			if (offsetKnown) {
				fieldSymbol.bitOffset = bitOffset;
				const width = widthOf(type);
				if (width === undefined) offsetKnown = false;
				else bitOffset += width;
			}

			symbol?.members?.set(field.name.text, fieldSymbol);
			symbol?.memberOrder?.push(fieldSymbol);
		}
	}

	function resolveEnum(decl: ast.EnumDecl, scope: Scope, symbol: Sym | undefined): void {
		const underlying = decl.underlying ? resolveType(decl.underlying, scope) : undefined;
		if (symbol) symbol.type = underlying ?? { kind: 'named', symbol };

		const inner = createScope('enum', decl.span, scope, symbol);
		for (const member of decl.members) {
			const memberSymbol = declare(inner, member.name, 'enumMember', member, {
				type: symbol ? { kind: 'named', symbol } : UNKNOWN,
				...(symbol ? { owner: symbol } : {})
			});
			if (member.value) resolveExpr(member.value, scope);
			if (memberSymbol) {
				symbol?.members?.set(member.name.text, memberSymbol);
				symbol?.memberOrder?.push(memberSymbol);
			}
		}
	}

	function resolveExtern(decl: ast.ExternObjectDecl, scope: Scope, symbol: Sym | undefined): void {
		const inner = createScope('extern', decl.span, scope, symbol);
		declareTypeParams(decl.typeParams, inner);
		if (symbol) symbol.type = { kind: 'named', symbol };

		for (const method of decl.methods) {
			const methodScope = createScope('function', method.span, inner);
			declareTypeParams(method.typeParams, methodScope);
			const returnType = method.returnType ? resolveType(method.returnType, methodScope) : undefined;
			for (const param of method.params) resolveParameter(param, methodScope);

			// Methods live in the extern's member table, not in any lexical scope.
			if (!method.name.missing) {
				const methodSymbol: Sym = {
					name: method.name.text,
					kind: 'method',
					nameSpan: method.name.span,
					fullSpan: method.span,
					uri,
					node: method,
					isStdlib,
					params: method.params,
					...(returnType ? { type: returnType } : {}),
					...(symbol ? { owner: symbol } : {}),
					...(docComments?.get(method.span.start) ? { doc: docComments.get(method.span.start)! } : {})
				};
				allSymbols.push(methodSymbol);
				references.push({ name: method.name, span: method.name.span, symbol: methodSymbol, role: 'declaration' });
				symbol?.members?.set(method.name.text, methodSymbol);
				symbol?.memberOrder?.push(methodSymbol);
			}
		}
	}

	function resolveFunction(decl: ast.FunctionDecl, scope: Scope, symbol: Sym | undefined): void {
		const inner = createScope('function', decl.span, scope, symbol);
		declareTypeParams(decl.typeParams, inner);
		if (symbol && decl.returnType) symbol.type = resolveType(decl.returnType, inner);
		for (const param of decl.params) resolveParameter(param, inner);
		if (decl.body) resolveBlock(decl.body, inner);
	}

	function resolveParameter(param: ast.Parameter, scope: Scope): Sym | undefined {
		const type = resolveType(param.type, scope);
		const symbol = declare(scope, param.name, 'parameter', param, {
			type,
			direction: param.direction
		});
		if (param.defaultValue) resolveExpr(param.defaultValue, scope);
		return symbol;
	}

	function resolveParser(decl: ast.ParserDecl, scope: Scope, symbol: Sym | undefined): void {
		const inner = createScope('parser', decl.span, scope, symbol);
		declareTypeParams(decl.typeParams, inner);
		if (symbol) symbol.type = { kind: 'named', symbol };

		for (const param of decl.constructorParams) resolveParameter(param, inner);
		for (const param of decl.params) resolveParameter(param, inner);

		// States are mutually recursive, so declare them all before resolving any.
		const stateSymbols = new Map<string, Sym>();
		for (const state of decl.states) {
			const stateSymbol = declare(inner, state.name, 'state', state, {
				...(symbol ? { owner: symbol } : {})
			});
			if (stateSymbol) {
				stateSymbols.set(state.name.text, stateSymbol);
				symbol?.members?.set(state.name.text, stateSymbol);
			}
		}

		for (const local of decl.locals) declareTopLevel(local, inner);
		for (const local of decl.locals) resolveDecl(local, inner);

		for (const state of decl.states) {
			const stateScope = createScope('parserState', state.span, inner, stateSymbols.get(state.name.text));
			for (const stmt of state.statements) resolveStmt(stmt, stateScope);
			if (state.transition) resolveTransition(state.transition, stateScope, inner);
		}
	}

	function resolveTransition(
		transition: ast.TransitionStmt,
		scope: Scope,
		parserScope: Scope
	): void {
		if (transition.target) {
			resolveStateName(transition.target, parserScope);
		}
		if (transition.select) {
			for (const key of transition.select.keys) resolveExpr(key, scope);
			for (const selectCase of transition.select.cases) {
				const caseScope = createScope('select', selectCase.span, scope);
				for (const keyExpr of selectCase.keyset) resolveExpr(keyExpr, caseScope);
				resolveStateName(selectCase.target, parserScope);
			}
		}
	}

	/** `accept` and `reject` are built in and have no declaration to point at. */
	function resolveStateName(name: ast.Name, parserScope: Scope): void {
		if (name.missing) return;
		if (name.text === 'accept' || name.text === 'reject') {
			reference(name, undefined, 'state');
			return;
		}
		const symbol = lookup(parserScope, name.text, (s) => s.kind === 'state');
		reference(name, symbol, 'state');
		if (!symbol) {
			diagnostics.push({
				span: name.span,
				message: `Cannot find parser state \`${name.text}\`.`,
				severity: 'error',
				code: 'unknown-state'
			});
		}
	}

	function resolveControl(decl: ast.ControlDecl, scope: Scope, symbol: Sym | undefined): void {
		const inner = createScope('control', decl.span, scope, symbol);
		declareTypeParams(decl.typeParams, inner);
		if (symbol) symbol.type = { kind: 'named', symbol };

		for (const param of decl.constructorParams) resolveParameter(param, inner);
		for (const param of decl.params) resolveParameter(param, inner);

		// Declared up front so tooling can see every local from anywhere; the
		// declaration-order rule is enforced when each reference is resolved.
		for (const local of decl.locals) declareTopLevel(local, inner);
		for (const local of decl.locals) {
			resolveDecl(local, inner);
			if ('name' in local && local.name) {
				const localSymbol = inner.symbols.get(local.name.text);
				if (localSymbol && (localSymbol.kind === 'action' || localSymbol.kind === 'table')) {
					symbol?.members?.set(local.name.text, localSymbol);
				}
			}
		}

		if (decl.body) resolveBlock(decl.body, inner);
	}

	function resolveAction(decl: ast.ActionDecl, scope: Scope, symbol: Sym | undefined): void {
		const inner = createScope('action', decl.span, scope, symbol);
		for (const param of decl.params) resolveParameter(param, inner);
		if (decl.body) resolveBlock(decl.body, inner);
	}

	function resolveTable(decl: ast.TableDecl, scope: Scope, symbol: Sym | undefined): void {
		const inner = createScope('table', decl.span, scope, symbol);
		if (symbol) symbol.type = { kind: 'named', symbol };

		/** Actions listed in this table's `actions` block, which gate `default_action`. */
		const listed = new Set<string>();

		for (const property of decl.properties) {
			if (property.kind === 'ActionsProperty') {
				for (const actionRef of property.actions) {
					listed.add(actionRef.name.text);
					resolveActionRef(actionRef, scope);
				}
			}
		}

		for (const property of decl.properties) {
			switch (property.kind) {
				case 'KeyProperty':
					for (const element of property.elements) {
						resolveExpr(element.expr, inner);
						resolveMatchKind(element.matchKind, scope);
					}
					break;

				case 'ActionsProperty':
					break; // already handled

				case 'EntriesProperty':
					for (const entry of property.entries) {
						for (const keyExpr of entry.keyset) resolveExpr(keyExpr, inner);
						resolveActionRef(entry.action, scope);
						checkActionIsListed(entry.action.name, listed, decl);
						if (entry.priority) resolveExpr(entry.priority, inner);
					}
					break;

				case 'GenericProperty':
					resolveExpr(property.value, inner);
					if (property.name.text === 'default_action') {
						const actionName = calleeName(property.value);
						if (actionName) checkActionIsListed(actionName, listed, decl);
					}
					break;
			}
		}
	}

	function checkActionIsListed(name: ast.Name, listed: Set<string>, table: ast.TableDecl): void {
		if (name.missing || name.text === '') return;
		if (listed.has(name.text)) return;
		// A table with no `actions` block at all is already an error elsewhere;
		// do not pile on.
		if (listed.size === 0) return;
		diagnostics.push({
			span: name.span,
			message: `\`${name.text}\` is not in the \`actions\` list of table \`${table.name.text}\`.`,
			severity: 'error',
			code: 'action-not-listed'
		});
	}

	function calleeName(expr: ast.Expr): ast.Name | undefined {
		if (expr.kind === 'CallExpr') return calleeName(expr.callee);
		if (expr.kind === 'NameExpr') return expr.name;
		if (expr.kind === 'MemberExpr') return expr.member;
		return undefined;
	}

	function resolveActionRef(actionRef: ast.ActionRef, scope: Scope): void {
		const symbol = resolveName(scope, actionRef.name, (s) => s.kind === 'action');
		reference(actionRef.name, symbol, 'call');
		if (!symbol && !actionRef.name.missing && actionRef.name.text !== '') {
			diagnostics.push({
				span: actionRef.name.span,
				message: `Cannot find action \`${actionRef.name.text}\`.`,
				severity: 'error',
				code: 'unknown-action'
			});
		}
		for (const arg of actionRef.args) resolveExpr(arg.value, scope);
	}

	function resolveMatchKind(name: ast.Name, scope: Scope): void {
		const symbol = lookup(scope, name.text, (s) => s.kind === 'matchKind');
		reference(name, symbol, 'read');
		if (!symbol && !name.missing && name.text !== '') {
			diagnostics.push({
				span: name.span,
				message: `Cannot find match kind \`${name.text}\`. Did you forget \`#include <core.p4>\`?`,
				severity: 'error',
				code: 'unknown-match-kind'
			});
		}
	}

	// ------------------------------------------------------------- statements

	function resolveBlock(block: ast.BlockStmt, parent: Scope): void {
		const scope = createScope('block', block.span, parent);
		for (const stmt of block.statements) resolveStmt(stmt, scope);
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
	function checkStatementPlacement(stmt: ast.Stmt, scope: Scope): void {
		const body = enclosingBody(scope);
		const inParser = body === 'parser' || body === 'parserState';
		let message: string | undefined;

		switch (stmt.kind) {
			case 'ReturnStmt':
				if (inParser) message = '`return` statements are not allowed in parsers.';
				else if (stmt.value && body !== 'function') {
					message = 'Only a function can `return` a value.';
				}
				break;
			case 'ExitStmt':
				if (inParser) message = '`exit` statements are not allowed in parsers.';
				else if (body === 'function') message = '`exit` statements are not allowed in functions.';
				break;
			case 'SwitchStmt':
				if (inParser) message = '`switch` statements are not allowed in parsers.';
				else if (body === 'action') message = '`switch` statements are not allowed in actions.';
				break;
			default:
				return;
		}

		if (message) {
			diagnostics.push({ span: stmt.span, message, severity: 'error', code: 'statement-placement' });
		}
	}

	function resolveStmt(stmt: ast.Stmt, scope: Scope): void {
		checkStatementPlacement(stmt, scope);
		switch (stmt.kind) {
			case 'BlockStmt':
				resolveBlock(stmt, scope);
				break;
			case 'VarDecl':
			case 'ConstDecl': {
				// Declared in place: a local is not visible before its declaration.
				const type = resolveType(stmt.type, scope);
				const value = stmt.kind === 'ConstDecl' ? stmt.value : stmt.init;
				if (value) resolveExpr(value, scope);
				declare(scope, stmt.name, stmt.kind === 'ConstDecl' ? 'constant' : 'variable', stmt, { type });
				break;
			}
			case 'AssignStmt':
				resolveExpr(stmt.target, scope, 'write');
				resolveExpr(stmt.value, scope);
				break;
			case 'CallStmt':
				resolveExpr(stmt.call, scope);
				break;
			case 'IfStmt':
				resolveExpr(stmt.condition, scope);
				resolveStmt(stmt.then, scope);
				if (stmt.otherwise) resolveStmt(stmt.otherwise, scope);
				break;
			case 'SwitchStmt': {
				resolveExpr(stmt.subject, scope);
				// A `switch` on `t.apply().action_run` labels its cases with action
				// names belonging to `t`, not with names from the lexical scope.
				const table = switchTable(stmt.subject, scope);
				for (const switchCase of stmt.cases) {
					if (switchCase.label) resolveSwitchLabel(switchCase.label, scope, table);
					if (switchCase.body) resolveBlock(switchCase.body, scope);
				}
				break;
			}
			case 'ReturnStmt':
				if (stmt.value) resolveExpr(stmt.value, scope);
				break;
			default:
				break;
		}
	}

	/** Recognises `t.apply().action_run` and returns `t`'s symbol. */
	function switchTable(subject: ast.Expr, scope: Scope): Sym | undefined {
		if (subject.kind !== 'MemberExpr' || subject.member.text !== 'action_run') return undefined;
		const call = subject.object;
		if (call.kind !== 'CallExpr') return undefined;
		const applyMember = call.callee;
		if (applyMember.kind !== 'MemberExpr' || applyMember.member.text !== 'apply') return undefined;
		const target = applyMember.object;
		if (target.kind !== 'NameExpr') return undefined;
		return lookup(scope, target.name.text, (s) => s.kind === 'table');
	}

	function resolveSwitchLabel(label: ast.Expr, scope: Scope, table: Sym | undefined): void {
		if (table && label.kind === 'NameExpr') {
			const control = table.owner;
			const action = control?.members?.get(label.name.text)
				?? lookup(scope, label.name.text, (s) => s.kind === 'action');
			reference(label.name, action, 'call');
			if (!action) {
				diagnostics.push({
					span: label.name.span,
					message: `\`${label.name.text}\` is not an action of table \`${table.name}\`.`,
					severity: 'error',
					code: 'unknown-action'
				});
			}
			return;
		}
		resolveExpr(label, scope);
	}

	// ------------------------------------------------------------ expressions

	function resolveExpr(expr: ast.Expr, scope: Scope, role: Reference['role'] = 'read'): Type {
		switch (expr.kind) {
			case 'IntLiteral':
				return expr.value.width === undefined
					? { kind: 'infint' }
					: { kind: expr.value.signed ? 'int' : 'bit', width: expr.value.width };

			case 'StringLiteral':
				return { kind: 'string' };

			case 'BoolLiteral':
				return { kind: 'bool' };

			case 'NameExpr': {
				const symbol = resolveName(scope, expr.name);
				reference(expr.name, symbol, role);
				if (!symbol) {
					// `accept`, `reject` and the don't-care `_` reach here in keysets.
					if (expr.name.text !== 'accept' && expr.name.text !== 'reject') {
						unresolved(expr.name, 'name', 'unknown-name');
					}
					return UNKNOWN;
				}
				return symbol.type ?? UNKNOWN;
			}

			case 'MemberExpr': {
				const objectType = resolveExpr(expr.object, scope, role === 'write' ? 'write' : 'read');
				return resolveMember(expr, objectType, scope, role);
			}

			case 'IndexExpr': {
				const elementRole = role === 'write' ? 'write' : 'read';
				const arrayType = resolveAlias(resolveExpr(expr.array, scope, elementRole));
				resolveExpr(expr.index, scope);
				return arrayType.kind === 'stack' ? arrayType.element : UNKNOWN;
			}

			case 'SliceExpr': {
				resolveExpr(expr.value, scope, role);
				const hi = constantValue(expr.hi, scope);
				const lo = constantValue(expr.lo, scope);
				resolveExpr(expr.hi, scope);
				resolveExpr(expr.lo, scope);
				return hi !== undefined && lo !== undefined
					? { kind: 'bit', width: hi - lo + 1 }
					: { kind: 'bit' };
			}

			case 'CallExpr': {
				const calleeType = resolveExpr(expr.callee, scope, 'call');
				for (const typeArg of expr.typeArgs) resolveType(typeArg, scope);
				for (const arg of expr.args) resolveExpr(arg.value, scope);
				return calleeType;
			}

			case 'CastExpr': {
				const type = resolveType(expr.type, scope);
				resolveExpr(expr.operand, scope);
				return type;
			}

			case 'UnaryExpr':
				return resolveExpr(expr.operand, scope);

			case 'BinaryExpr': {
				const left = resolveExpr(expr.left, scope);
				const right = resolveExpr(expr.right, scope);
				switch (expr.operator) {
					case '&&': case '||': case '==': case '!=':
					case '<': case '>': case '<=': case '>=':
						return { kind: 'bool' };
					case '++': {
						const leftWidth = widthOf(left);
						const rightWidth = widthOf(right);
						return leftWidth !== undefined && rightWidth !== undefined
							? { kind: 'bit', width: leftWidth + rightWidth }
							: { kind: 'bit' };
					}
					default:
						return left.kind === 'unknown' || left.kind === 'infint' ? right : left;
				}
			}

			case 'TernaryExpr': {
				resolveExpr(expr.condition, scope);
				const whenTrue = resolveExpr(expr.whenTrue, scope);
				const whenFalse = resolveExpr(expr.whenFalse, scope);
				return whenTrue.kind === 'unknown' ? whenFalse : whenTrue;
			}

			case 'ParenExpr': {
				const inner = resolveExpr(expr.inner, scope, role);
				if (expr.castCandidate) {
					// The parser chose the arithmetic reading; warn if the name turns
					// out to be a type, since then the program means something else.
					const symbol = lookup(scope, expr.castCandidate.text);
					if (symbol && (symbol.kind === 'typedef' || symbol.kind === 'newtype' ||
						symbol.kind === 'header' || symbol.kind === 'struct' || symbol.kind === 'enum')) {
						diagnostics.push({
							span: expr.span,
							message:
								`\`(${expr.castCandidate.text})\` reads as a parenthesised value here, but ` +
								`\`${expr.castCandidate.text}\` is a type. If a cast was intended, ` +
								`parenthesise the operand: \`(${expr.castCandidate.text})(...)\`.`,
							severity: 'warning',
							code: 'ambiguous-cast'
						});
					}
				}
				return inner;
			}

			case 'ListExpr': {
				const elements = expr.elements.map((element) => resolveExpr(element, scope));
				return { kind: 'tuple', elements };
			}

			case 'StructExpr':
				for (const field of expr.fields) resolveExpr(field.value, scope);
				return UNKNOWN;

			case 'MaskExpr':
				resolveExpr(expr.value, scope);
				resolveExpr(expr.mask, scope);
				return UNKNOWN;

			case 'RangeExpr':
				resolveExpr(expr.lo, scope);
				resolveExpr(expr.hi, scope);
				return UNKNOWN;

			default:
				return UNKNOWN;
		}
	}

	/**
	 * Resolves `object.member`, covering struct and header fields, extern
	 * methods, enum and error members, header stack accessors, and the built-in
	 * header methods.
	 */
	function resolveMember(
		expr: ast.MemberExpr,
		objectType: Type,
		scope: Scope,
		role: Reference['role']
	): Type {
		const member = expr.member;
		// Set only for the callee of a `(...)` call, so the value members below
		// can tell `t.apply().hit` from `t.apply().hit()`.
		const called = role === 'call';

		// `error.NoError` and `MyEnum.Value` address a type's member namespace.
		if (expr.object.kind === 'NameExpr') {
			const objectSymbol = lookup(scope, expr.object.name.text);
			if (objectSymbol?.kind === 'enum') {
				const found = objectSymbol.members?.get(member.text);
				reference(member, found, 'read');
				if (!found) unresolvedMember(member, objectSymbol.name);
				else if (called) notAMethod(member, 'an enum member');
				return found?.type ?? UNKNOWN;
			}
			if (expr.object.name.text === 'error' && !objectSymbol) {
				const found = lookup(scope, member.text, (s) => s.kind === 'error');
				reference(member, found, 'read');
				if (called) notAMethod(member, 'an error constant');
				return { kind: 'error' };
			}
		}

		const resolved = resolveAlias(objectType);

		// Header stacks expose `next`, `last`, `lastIndex` and `size`.
		if (resolved.kind === 'stack') {
			if (member.text === 'next' || member.text === 'last') {
				reference(member, undefined, 'read');
				if (called) notAMethod(member, 'a header stack accessor');
				return resolved.element;
			}
			if (member.text === 'lastIndex' || member.text === 'size') {
				reference(member, undefined, 'read');
				if (called) notAMethod(member, 'a header stack property');
				return { kind: 'bit', width: 32 };
			}
		}

		const symbol = namedSymbol(resolved);

		// `t.apply()` yields a struct with `hit`, `miss` and `action_run`. It is
		// modelled here rather than as a real type because `action_run` is an
		// anonymous enum of the table's actions, which has no declaration to point
		// at and is only ever consumed by a `switch`.
		if (symbol?.kind === 'table') {
			if (member.text === 'hit' || member.text === 'miss') {
				reference(member, undefined, 'read');
				if (called) notAMethod(member, 'a field of the `apply()` result');
				return { kind: 'bool' };
			}
			if (member.text === 'action_run') {
				reference(member, undefined, 'read');
				if (called) notAMethod(member, 'a field of the `apply()` result');
				return UNKNOWN;
			}
		}

		// Built-in methods available on every header, stack and union.
		const builtin = builtinMethodType(member.text, resolved);
		if (builtin && !symbol?.members?.has(member.text)) {
			reference(member, undefined, 'call');
			return builtin;
		}

		if (!symbol) {
			reference(member, undefined, role);
			return UNKNOWN;
		}

		const found = symbol.members?.get(member.text);
		reference(member, found, found?.kind === 'method' ? 'call' : role);
		if (!found) {
			unresolvedMember(member, symbol.name);
			return UNKNOWN;
		}
		if (called && found.kind === 'field') notAMethod(member, 'a field');
		return found.type ?? UNKNOWN;
	}

	function unresolvedMember(member: ast.Name, ownerName: string): void {
		if (member.missing || member.text === '') return;
		diagnostics.push({
			span: member.span,
			message: `\`${ownerName}\` has no member \`${member.text}\`.`,
			severity: 'error',
			code: 'unknown-member'
		});
	}

	/**
	 * A value member written as a call: `t.apply().hit()`, `hdr.h.field()`.
	 * p4c rejects these as "is not a method", and the fix is always to drop the
	 * `()`, so the message says so rather than describing the type mismatch.
	 */
	function notAMethod(member: ast.Name, what: string): void {
		if (member.missing || member.text === '') return;
		diagnostics.push({
			span: member.span,
			message: `\`${member.text}\` is ${what}, not a method. Drop the \`()\`.`,
			severity: 'error',
			code: 'not-a-method'
		});
	}

	function builtinMethodType(name: string, objectType: Type): Type | undefined {
		switch (name) {
			case 'isValid':
				return { kind: 'bool' };
			case 'setValid':
			case 'setInvalid':
			case 'push_front':
			case 'pop_front':
				return { kind: 'void' };
			case 'minSizeInBits':
			case 'minSizeInBytes':
			case 'maxSizeInBits':
			case 'maxSizeInBytes':
				return { kind: 'infint' };
			case 'apply':
				// `t.apply()` on a table yields a struct with `hit`, `miss` and
				// `action_run`; modelled loosely, since only `action_run` is used in
				// practice and the switch handling covers it.
				return objectType;
			default:
				return undefined;
		}
	}
}

/**
 * Collects `///` and `/** *\/` doc comments, keyed by the offset of the token
 * they precede, so the binder can attach them to declarations.
 */
export function collectDocComments(tokens: readonly Token[]): Map<number, string> {
	const docs = new Map<number, string>();

	for (const token of tokens) {
		const lines: string[] = [];
		for (const trivia of token.leading) {
			if (trivia.kind === 'doc-comment') {
				lines.push(cleanDocComment(trivia.text));
			} else if (trivia.kind === 'whitespace') {
				// A blank line separates a doc comment from what follows it.
				if ((trivia.text.match(/\n/g)?.length ?? 0) > 1) lines.length = 0;
			} else {
				lines.length = 0;
			}
		}
		if (lines.length > 0) docs.set(token.span.start, lines.join('\n').trim());
	}

	return docs;
}

function cleanDocComment(text: string): string {
	if (text.startsWith('///')) return text.slice(3).trim();
	return text
		.replace(/^\/\*\*/, '')
		.replace(/\*\/$/, '')
		.split('\n')
		.map((line) => line.replace(/^\s*\* ?/, '').trim())
		.join('\n')
		.trim();
}
