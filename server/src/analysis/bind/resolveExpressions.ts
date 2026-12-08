import type * as ast from '../../parser/ast/index.js';
import { UNKNOWN, lookup, namedSymbol, resolveAlias, widthOf, type Reference, type Scope, type Sym, type Type } from '../model.js';
import type { BindState } from './state.js';
import { resolveType, constantValue } from './resolveTypes.js';

/** Pass two over expressions: names, members, calls and their types. */

export function resolveExpr(b: BindState, expr: ast.Expr, scope: Scope, role: Reference['role'] = 'read'): Type {
	switch (expr.kind) {
		case 'IntLiteral':
			if (expr.value.width === undefined) {
				return { kind: 'infint' };
			}
			return { kind: expr.value.signed ? 'int' : 'bit', width: expr.value.width };
		case 'StringLiteral':
			return { kind: 'string' };
		case 'BoolLiteral':
			return { kind: 'bool' };
		case 'NameExpr':
			return resolveNameExpr(b, expr, scope, role);
		case 'MemberExpr':
			return resolveMember(b, expr, resolveExpr(b, expr.object, scope, readOrWrite(role)), scope, role);
		case 'IndexExpr':
			return resolveIndex(b, expr, scope, role);
		case 'SliceExpr':
			return resolveSlice(b, expr, scope, role);
		case 'CallExpr':
			return resolveCall(b, expr, scope);
		case 'CastExpr':
			return resolveCast(b, expr, scope);
		case 'UnaryExpr':
			return resolveExpr(b, expr.operand, scope);
		case 'BinaryExpr':
			return resolveBinary(b, expr, scope);
		case 'TernaryExpr':
			return resolveTernary(b, expr, scope);
		case 'ParenExpr':
			return resolveParen(b, expr, scope, role);
		case 'ListExpr':
			return { kind: 'tuple', elements: expr.elements.map((element) => resolveExpr(b, element, scope)) };
		default:
			for (const child of untypedChildren(expr)) {
				resolveExpr(b, child, scope);
			}
			return UNKNOWN;
	}
}

/** A write to `a.b` or `a[i]` writes `a`; anything else only reads it. */
function readOrWrite(role: Reference['role']): Reference['role'] {
	return role === 'write' ? 'write' : 'read';
}

/** Children of expressions whose own type is not tracked (struct literals, masks, ranges). */
function untypedChildren(expr: ast.Expr): ast.Expr[] {
	switch (expr.kind) {
		case 'StructExpr':
			return expr.fields.map((field) => field.value);
		case 'MaskExpr':
			return [expr.value, expr.mask];
		case 'RangeExpr':
			return [expr.lo, expr.hi];
		default:
			return [];
	}
}

function resolveNameExpr(b: BindState, expr: ast.NameExpr, scope: Scope, role: Reference['role']): Type {
	const symbol = b.resolveName(scope, expr.name);
	b.reference(expr.name, symbol, role);
	if (symbol) {
		return symbol.type ?? UNKNOWN;
	}
	// `accept` and `reject` reach here in select keysets.
	if (expr.name.text !== 'accept' && expr.name.text !== 'reject') {
		b.unresolved(expr.name, 'name', 'unknown-name');
	}
	return UNKNOWN;
}

function resolveIndex(b: BindState, expr: ast.IndexExpr, scope: Scope, role: Reference['role']): Type {
	const arrayType = resolveAlias(resolveExpr(b, expr.array, scope, readOrWrite(role)));
	resolveExpr(b, expr.index, scope);
	return arrayType.kind === 'stack' ? arrayType.element : UNKNOWN;
}

/** `v[hi:lo]` is `hi - lo + 1` bits wide; `v[base +: width]` is `width` bits. */
function resolveSlice(b: BindState, expr: ast.SliceExpr, scope: Scope, role: Reference['role']): Type {
	resolveExpr(b, expr.value, scope, role);
	const hi = constantValue(b, expr.hi, scope);
	const lo = constantValue(b, expr.lo, scope);
	resolveExpr(b, expr.hi, scope);
	resolveExpr(b, expr.lo, scope);
	const width = sliceWidth(expr, hi, lo);
	return width === undefined ? { kind: 'bit' } : { kind: 'bit', width };
}

function sliceWidth(expr: ast.SliceExpr, hi: number | undefined, lo: number | undefined): number | undefined {
	if (expr.indexed) {
		return lo;
	}
	if (hi === undefined || lo === undefined) {
		return undefined;
	}
	return hi - lo + 1;
}

function resolveCall(b: BindState, expr: ast.CallExpr, scope: Scope): Type {
	const calleeType = resolveExpr(b, expr.callee, scope, 'call');
	const typeArgs = expr.typeArgs.map((typeArg) => resolveType(b, typeArg, scope));
	for (const arg of expr.args) {
		resolveExpr(b, arg.value, scope);
	}
	// `lookahead<T>()` returns T: with one explicit type argument, that is the result.
	const returnsTypeParam = calleeType.kind === 'named' && calleeType.symbol.kind === 'typeParam';
	return returnsTypeParam && typeArgs.length === 1 ? typeArgs[0]! : calleeType;
}

function resolveCast(b: BindState, expr: ast.CastExpr, scope: Scope): Type {
	const type = resolveType(b, expr.type, scope);
	resolveExpr(b, expr.operand, scope);
	return type;
}

const COMPARISONS = new Set(['&&', '||', '==', '!=', '<', '>', '<=', '>=']);

function resolveBinary(b: BindState, expr: ast.BinaryExpr, scope: Scope): Type {
	const left = resolveExpr(b, expr.left, scope);
	const right = resolveExpr(b, expr.right, scope);
	if (COMPARISONS.has(expr.operator)) {
		return { kind: 'bool' };
	}
	if (expr.operator === '++') {
		const leftWidth = widthOf(left);
		const rightWidth = widthOf(right);
		return leftWidth !== undefined && rightWidth !== undefined ? { kind: 'bit', width: leftWidth + rightWidth } : { kind: 'bit' };
	}
	return left.kind === 'unknown' || left.kind === 'infint' ? right : left;
}

function resolveTernary(b: BindState, expr: ast.TernaryExpr, scope: Scope): Type {
	resolveExpr(b, expr.condition, scope);
	const whenTrue = resolveExpr(b, expr.whenTrue, scope);
	const whenFalse = resolveExpr(b, expr.whenFalse, scope);
	return whenTrue.kind === 'unknown' ? whenFalse : whenTrue;
}

const TYPE_KINDS = new Set(['typedef', 'newtype', 'header', 'struct', 'enum']);

/**
 * The parser read `(X) y` as a parenthesised value. If `X` turns out to be a
 * type, the program means something else, so warn.
 */
function resolveParen(b: BindState, expr: ast.ParenExpr, scope: Scope, role: Reference['role']): Type {
	const inner = resolveExpr(b, expr.inner, scope, role);
	const name = expr.castCandidate?.text;
	const symbol = name ? lookup(scope, name) : undefined;
	if (name && symbol && TYPE_KINDS.has(symbol.kind)) {
		b.report(
			expr.span,
			`\`(${name})\` reads as a parenthesised value here, but \`${name}\` is a type. If a cast was intended, parenthesise the operand: \`(${name})(...)\`.`,
			'ambiguous-cast',
			'warning'
		);
	}
	return inner;
}

/**
 * Resolves `object.member`: struct and header fields, extern methods, enum
 * and error members, header stack accessors, and built-in header methods.
 */
function resolveMember(b: BindState, expr: ast.MemberExpr, objectType: Type, scope: Scope, role: Reference['role']): Type {
	const namespaced = resolveNamespaceMember(b, expr, scope, role);
	if (namespaced) {
		return namespaced;
	}
	const resolved = resolveAlias(objectType);
	const symbol = namedSymbol(resolved);
	const pseudo = resolvePseudoMember(b, expr.member, resolved, symbol, role);
	if (pseudo) {
		return pseudo;
	}
	return resolveDeclaredMember(b, expr.member, symbol, role);
}

/** `MyEnum.Value` and `error.NoError` address a type's member namespace. */
function resolveNamespaceMember(b: BindState, expr: ast.MemberExpr, scope: Scope, role: Reference['role']): Type | undefined {
	if (expr.object.kind !== 'NameExpr') {
		return undefined;
	}
	const member = expr.member;
	const objectSymbol = lookup(scope, expr.object.name.text);
	if (objectSymbol?.kind === 'enum') {
		const found = objectSymbol.members?.get(member.text);
		b.reference(member, found, 'read');
		if (!found) {
			unresolvedMember(b, member, objectSymbol.name);
		} else if (role === 'call') {
			notAMethod(b, member, 'an enum member');
		}
		return found?.type ?? UNKNOWN;
	}
	if (expr.object.name.text === 'error' && !objectSymbol) {
		b.reference(
			member,
			lookup(scope, member.text, (s) => s.kind === 'error'),
			'read'
		);
		if (role === 'call') {
			notAMethod(b, member, 'an error constant');
		}
		return { kind: 'error' };
	}
	return undefined;
}

interface PseudoMember {
	readonly type: (element: Type) => Type;
	/** How a mistaken `()` after it is described. */
	readonly what: string;
}

/** Header stack accessors, which have no declaration to point at. */
const STACK_MEMBERS: Record<string, PseudoMember> = {
	next: { type: (element) => element, what: 'a header stack accessor' },
	last: { type: (element) => element, what: 'a header stack accessor' },
	lastIndex: { type: () => ({ kind: 'bit', width: 32 }), what: 'a header stack property' },
	size: { type: () => ({ kind: 'bit', width: 32 }), what: 'a header stack property' }
};

/**
 * Fields of `t.apply()`. `action_run` is an anonymous enum of the table's
 * actions with no declaration, only ever consumed by a `switch`.
 */
const APPLY_RESULT_MEMBERS: Record<string, PseudoMember> = {
	hit: { type: () => ({ kind: 'bool' }), what: 'a field of the `apply()` result' },
	miss: { type: () => ({ kind: 'bool' }), what: 'a field of the `apply()` result' },
	action_run: { type: () => UNKNOWN, what: 'a field of the `apply()` result' }
};

/** The built-in members a value has: a header stack's accessors, or a table's `apply()` result fields. */
function pseudoMembersOf(resolved: Type, symbol: Sym | undefined): Record<string, PseudoMember> | undefined {
	if (resolved.kind === 'stack') {
		return STACK_MEMBERS;
	}
	if (symbol?.kind === 'table') {
		return APPLY_RESULT_MEMBERS;
	}
	return undefined;
}

/** Members with no declaration: stack accessors, `apply()` results, built-in methods. */
function resolvePseudoMember(
	b: BindState,
	member: ast.Name,
	resolved: Type,
	symbol: Sym | undefined,
	role: Reference['role']
): Type | undefined {
	const members = pseudoMembersOf(resolved, symbol);
	const pseudo = members && Object.hasOwn(members, member.text) ? members[member.text] : undefined;
	if (pseudo) {
		b.reference(member, undefined, 'read');
		if (role === 'call') {
			notAMethod(b, member, pseudo.what);
		}
		return pseudo.type(resolved.kind === 'stack' ? resolved.element : UNKNOWN);
	}
	const builtin = builtinMethodType(member.text, resolved);
	if (builtin && !symbol?.members?.has(member.text)) {
		b.reference(member, undefined, 'call');
		return builtin;
	}
	return undefined;
}

function resolveDeclaredMember(b: BindState, member: ast.Name, symbol: Sym | undefined, role: Reference['role']): Type {
	// A type parameter's members are unknown until it is instantiated.
	if (!symbol || symbol.kind === 'typeParam') {
		b.reference(member, undefined, role);
		return UNKNOWN;
	}
	const found = symbol.members?.get(member.text);
	b.reference(member, found, found?.kind === 'method' ? 'call' : role);
	if (!found) {
		unresolvedMember(b, member, symbol.name);
		return UNKNOWN;
	}
	if (role === 'call' && found.kind === 'field') {
		notAMethod(b, member, 'a field');
	}
	return found.type ?? UNKNOWN;
}

function unresolvedMember(b: BindState, member: ast.Name, ownerName: string): void {
	if (member.missing || member.text === '') {
		return;
	}
	b.report(member.span, `\`${ownerName}\` has no member \`${member.text}\`.`, 'unknown-member');
}

/**
 * A value member written as a call: `t.apply().hit()`, `hdr.h.field()`.
 * p4c rejects these as "is not a method", and the fix is always to drop the
 * `()`, so the message says so rather than describing the type mismatch.
 */
function notAMethod(b: BindState, member: ast.Name, what: string): void {
	if (member.missing || member.text === '') {
		return;
	}
	b.report(member.span, `\`${member.text}\` is ${what}, not a method. Drop the \`()\`.`, 'not-a-method');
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
