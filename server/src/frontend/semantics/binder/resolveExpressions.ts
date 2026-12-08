import type * as ast from '../../syntax/ast/ast.js';
import {
	UNKNOWN,
	lookup,
	namedSymbol,
	resolveAlias,
	widthOf,
	type Reference,
	type Scope,
	type Sym,
	type Type
} from './model.js';
import type { Binder } from './binder.js';
import { resolveType, constantValue } from './resolveTypes.js';

export function resolveExpr(binder: Binder, expr: ast.Expr, scope: Scope, role: Reference['role'] = 'read'): Type {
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
			return resolveNameExpr(binder, expr, scope, role);
		case 'MemberExpr':
			return resolveMember(binder, expr, scope, role);
		case 'IndexExpr':
			return resolveIndex(binder, expr, scope, role);
		case 'SliceExpr':
			return resolveSlice(binder, expr, scope, role);
		case 'CallExpr':
			return resolveCall(binder, expr, scope);
		case 'CastExpr':
			return resolveCast(binder, expr, scope);
		case 'UnaryExpr':
			return resolveExpr(binder, expr.operand, scope);
		case 'BinaryExpr':
			return resolveBinary(binder, expr, scope);
		case 'TernaryExpr':
			return resolveTernary(binder, expr, scope);
		case 'ParenExpr':
			return resolveParen(binder, expr, scope, role);
		case 'ListExpr':
			return { kind: 'tuple', elements: expr.elements.map((element) => resolveExpr(binder, element, scope)) };
		default:
			for (const child of untypedChildren(expr)) {
				resolveExpr(binder, child, scope);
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

function resolveNameExpr(binder: Binder, expr: ast.NameExpr, scope: Scope, role: Reference['role']): Type {
	const symbol = binder.resolveName(scope, expr.name);
	binder.reference(expr.name, symbol, role);
	if (symbol) {
		return symbol.type ?? UNKNOWN;
	}
	// `accept` and `reject` reach here in select keysets.
	if (expr.name.text !== 'accept' && expr.name.text !== 'reject') {
		binder.unresolved(expr.name, 'name', 'unknown-name');
	}
	return UNKNOWN;
}

function resolveIndex(binder: Binder, expr: ast.IndexExpr, scope: Scope, role: Reference['role']): Type {
	const arrayType = resolveExpr(binder, expr.array, scope, readOrWrite(role));
	const resolved = resolveAlias(arrayType);
	resolveExpr(binder, expr.index, scope);
	return resolved.kind === 'stack' ? resolved.element : UNKNOWN;
}

/** `v[hi:lo]` is `hi - lo + 1` bits wide; `v[base +: width]` is `width` bits. */
function resolveSlice(binder: Binder, expr: ast.SliceExpr, scope: Scope, role: Reference['role']): Type {
	resolveExpr(binder, expr.value, scope, role);
	const hi = constantValue(expr.hi, scope);
	const lo = constantValue(expr.lo, scope);
	resolveExpr(binder, expr.hi, scope);
	resolveExpr(binder, expr.lo, scope);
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

function resolveCall(binder: Binder, expr: ast.CallExpr, scope: Scope): Type {
	const calleeType = resolveExpr(binder, expr.callee, scope, 'call');
	const typeArgs = expr.typeArgs.map((typeArg) => resolveType(binder, typeArg, scope));
	for (const arg of expr.args) {
		resolveExpr(binder, arg.value, scope);
	}
	// `lookahead<T>()` returns T: with one explicit type argument, that is the result.
	const returnsTypeParam = calleeType.kind === 'named' && calleeType.symbol.kind === 'typeParam';
	return returnsTypeParam && typeArgs.length === 1 ? typeArgs[0]! : calleeType;
}

function resolveCast(binder: Binder, expr: ast.CastExpr, scope: Scope): Type {
	const type = resolveType(binder, expr.type, scope);
	resolveExpr(binder, expr.operand, scope);
	return type;
}

const COMPARISONS = new Set(['&&', '||', '==', '!=', '<', '>', '<=', '>=']);

function resolveBinary(binder: Binder, expr: ast.BinaryExpr, scope: Scope): Type {
	const left = resolveExpr(binder, expr.left, scope);
	const right = resolveExpr(binder, expr.right, scope);
	if (COMPARISONS.has(expr.operator)) {
		return { kind: 'bool' };
	}
	if (expr.operator === '++') {
		return concatenationType(left, right);
	}
	// An unknown or unsized left operand defers to the right: `1 + x` has `x`'s type.
	return left.kind === 'unknown' || left.kind === 'infint' ? right : left;
}

/** `a ++ b` is as wide as both operands together. */
function concatenationType(left: Type, right: Type): Type {
	const leftWidth = widthOf(left);
	const rightWidth = widthOf(right);
	if (leftWidth === undefined || rightWidth === undefined) {
		return { kind: 'bit' };
	}
	return { kind: 'bit', width: leftWidth + rightWidth };
}

function resolveTernary(binder: Binder, expr: ast.TernaryExpr, scope: Scope): Type {
	resolveExpr(binder, expr.condition, scope);
	const whenTrue = resolveExpr(binder, expr.whenTrue, scope);
	const whenFalse = resolveExpr(binder, expr.whenFalse, scope);
	return whenTrue.kind === 'unknown' ? whenFalse : whenTrue;
}

const TYPE_KINDS = new Set(['typedef', 'newtype', 'header', 'struct', 'enum']);

/**
 * The parser read `(X) y` as a parenthesised value. If `X` turns out to be a
 * type, the program means something else, so warn.
 */
function resolveParen(binder: Binder, expr: ast.ParenExpr, scope: Scope, role: Reference['role']): Type {
	const inner = resolveExpr(binder, expr.inner, scope, role);
	const name = expr.castCandidate?.text;
	const candidate = name ? lookup(scope, name) : undefined;
	if (name && candidate && TYPE_KINDS.has(candidate.kind)) {
		binder.report(
			expr.span,
			`\`(${name})\` reads as a parenthesised value here, but \`${name}\` is a type. If a cast was intended, parenthesise the operand: \`(${name})(...)\`.`,
			'ambiguous-cast'
		);
	}
	return inner;
}

/**
 * Resolves `object.member`: struct and header fields, extern methods, enum
 * and error members, header stack accessors, and built-in header methods.
 */
function resolveMember(binder: Binder, expr: ast.MemberExpr, scope: Scope, role: Reference['role']): Type {
	if (isErrorNamespace(expr.object)) {
		return resolveErrorConstant(binder, expr.member, scope, role);
	}
	const objectType = resolveExpr(binder, expr.object, scope, readOrWrite(role));
	const enumMember = resolveEnumMember(binder, expr, scope, role);
	if (enumMember) {
		return enumMember;
	}
	const resolved = resolveAlias(objectType);
	const symbol = namedSymbol(resolved);
	const pseudo = resolvePseudoMember(binder, expr.member, resolved, symbol, role);
	if (pseudo) {
		return pseudo;
	}
	return resolveDeclaredMember(binder, expr.member, symbol, role);
}

/** `error` in `error.NoError`, a keyword that nothing declares. */
function isErrorNamespace(object: ast.Expr): boolean {
	return object.kind === 'NameExpr' && object.name.text === 'error';
}

function resolveErrorConstant(binder: Binder, member: ast.Name, scope: Scope, role: Reference['role']): Type {
	const errorConstant = lookup(scope, member.text, (symbol) => symbol.kind === 'error');
	binder.reference(member, errorConstant, 'read');
	if (role === 'call') {
		notAMethod(binder, member, 'an error constant');
	}
	return { kind: 'error' };
}

/** `MyEnum.Value`; undefined when the object is no enum. */
function resolveEnumMember(
	binder: Binder,
	expr: ast.MemberExpr,
	scope: Scope,
	role: Reference['role']
): Type | undefined {
	if (expr.object.kind !== 'NameExpr') {
		return undefined;
	}
	const member = expr.member;
	const objectSymbol = lookup(scope, expr.object.name.text);
	if (objectSymbol?.kind === 'enum') {
		const found = objectSymbol.members?.get(member.text);
		binder.reference(member, found, 'read');
		if (!found) {
			unresolvedMember(binder, member, objectSymbol.name);
		} else if (role === 'call') {
			notAMethod(binder, member, 'an enum member');
		}
		return found?.type ?? UNKNOWN;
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

/** `Object.hasOwn` keeps a name like `constructor` from matching the object's prototype. */
function pseudoMemberNamed(name: string, resolved: Type, symbol: Sym | undefined): PseudoMember | undefined {
	const members = pseudoMembersOf(resolved, symbol);
	return members && Object.hasOwn(members, name) ? members[name] : undefined;
}

/** Members with no declaration: stack accessors, `apply()` results, built-in methods. */
function resolvePseudoMember(
	binder: Binder,
	member: ast.Name,
	resolved: Type,
	symbol: Sym | undefined,
	role: Reference['role']
): Type | undefined {
	const pseudo = pseudoMemberNamed(member.text, resolved, symbol);
	if (pseudo) {
		binder.reference(member, undefined, 'read');
		if (role === 'call') {
			notAMethod(binder, member, pseudo.what);
		}
		return pseudo.type(resolved.kind === 'stack' ? resolved.element : UNKNOWN);
	}
	const builtin = builtinMethodType(member.text, resolved);
	const declared = symbol?.members?.get(member.text);
	const callsPastField = role === 'call' && declared?.kind === 'field';
	if (builtin && (!declared || callsPastField)) {
		binder.reference(member, undefined, 'call');
		return builtin;
	}
	return undefined;
}

function resolveDeclaredMember(
	binder: Binder,
	member: ast.Name,
	symbol: Sym | undefined,
	role: Reference['role']
): Type {
	// A type parameter's members are unknown until it is instantiated.
	if (!symbol || symbol.kind === 'typeParam') {
		binder.reference(member, undefined, role);
		return UNKNOWN;
	}
	const found = symbol.members?.get(member.text);
	binder.reference(member, found, found?.kind === 'method' ? 'call' : role);
	if (!found) {
		unresolvedMember(binder, member, symbol.name);
		return UNKNOWN;
	}
	if (role === 'call' && found.kind === 'field') {
		notAMethod(binder, member, 'a field');
	}
	return found.type ?? UNKNOWN;
}

function unresolvedMember(binder: Binder, member: ast.Name, ownerName: string): void {
	if (member.missing) {
		return;
	}
	binder.report(member.span, `\`${ownerName}\` has no member \`${member.text}\`.`, 'unknown-member');
}

/**
 * A value member written as a call: `t.apply().hit()`, `hdr.h.field()`.
 * p4c rejects these as "is not a method", and the fix is always to drop the
 * `()`, so the message says so rather than describing the type mismatch.
 */
function notAMethod(binder: Binder, member: ast.Name, what: string): void {
	if (member.missing) {
		return;
	}
	binder.report(member.span, `\`${member.text}\` is ${what}, not a method. Drop the \`()\`.`, 'not-a-method');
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
