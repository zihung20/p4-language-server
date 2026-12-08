import type { Span } from '../lexer/token.js';
import type * as ast from '../parser/ast/index.js';

export type SymbolKind =
	| 'header'
	| 'headerUnion'
	| 'struct'
	| 'enum'
	| 'enumMember'
	| 'error'
	| 'matchKind'
	| 'typedef'
	| 'newtype'
	| 'extern'
	| 'method'
	| 'function'
	| 'parser'
	| 'parserType'
	| 'control'
	| 'controlType'
	| 'package'
	| 'action'
	| 'table'
	| 'state'
	| 'field'
	| 'parameter'
	| 'variable'
	| 'constant'
	| 'instance'
	| 'valueSet'
	| 'typeParam';

export interface Sym {
	readonly name: string;
	readonly kind: SymbolKind;
	/** Span of the declared name. */
	readonly nameSpan: Span;
	/** File the symbol is declared in. */
	readonly uri: string;
	readonly node: ast.AnyNode;
	/** Doc comment immediately preceding the declaration. */
	readonly doc?: string;
	/** The symbol's type, once resolved. */
	type?: Type;
	/** Members, for structured symbols: fields, states, tables, methods. */
	readonly members?: Map<string, Sym>;
	/** Ordered members, since field order is semantically meaningful in a header. */
	readonly memberOrder?: Sym[];
	/** Parameters, for callables. */
	readonly params?: readonly ast.Parameter[];
	/** Enclosing symbol: the control owning a table, the header owning a field. */
	readonly owner?: Sym;
	/** True when declared in the bundled `stdlib/` or a pack's `p4include/`, which must not be edited. */
	readonly isLibrary?: boolean;
	/** Direction, for parameters. */
	readonly direction?: ast.Direction;
	/** Bit offset within the enclosing header, for fields. */
	bitOffset?: number;
}

export type Type =
	| { readonly kind: 'bit'; readonly width?: number }
	| { readonly kind: 'int'; readonly width?: number }
	| { readonly kind: 'varbit'; readonly width?: number }
	| { readonly kind: 'bool' }
	| { readonly kind: 'string' }
	| { readonly kind: 'error' }
	| { readonly kind: 'matchKind' }
	| { readonly kind: 'void' }
	/** An unsized integer literal, `int` in the spec's terms. */
	| { readonly kind: 'infint' }
	| { readonly kind: 'named'; readonly symbol: Sym; readonly args?: readonly Type[] }
	| { readonly kind: 'stack'; readonly element: Type; readonly size?: number }
	| { readonly kind: 'tuple'; readonly elements: readonly Type[] }
	| { readonly kind: 'list'; readonly element: Type }
	| { readonly kind: 'set'; readonly element: Type }
	| { readonly kind: 'unknown' };

export const UNKNOWN: Type = { kind: 'unknown' };

export type ScopeKind =
	'file' | 'parser' | 'parserState' | 'control' | 'action' | 'function' | 'block' | 'table' | 'struct' | 'extern' | 'enum' | 'select';

export interface Scope {
	readonly kind: ScopeKind;
	readonly parent?: Scope;
	readonly span: Span;
	readonly symbols: Map<string, Sym>;
	/** The symbol this scope belongs to, when it has one. */
	readonly owner?: Sym;
	readonly children: Scope[];
}

export function createScope(kind: ScopeKind, span: Span, parent?: Scope, owner?: Sym): Scope {
	const scope: Scope = {
		kind,
		span,
		symbols: new Map(),
		children: [],
		...(parent ? { parent } : {}),
		...(owner ? { owner } : {})
	};
	parent?.children.push(scope);
	return scope;
}

/** Looks a name up through the scope chain, innermost first. */
export function lookup(scope: Scope | undefined, name: string, predicate?: (symbol: Sym) => boolean): Sym | undefined {
	for (let current = scope; current; current = current.parent) {
		const local = current.symbols.get(name);
		if (local && (!predicate || predicate(local))) {
			return local;
		}
	}
	return undefined;
}

/** Every symbol visible at `scope`, nearest declaration winning. */
export function visibleSymbols(scope: Scope | undefined): Map<string, Sym> {
	const result = new Map<string, Sym>();
	for (let current = scope; current; current = current.parent) {
		for (const [name, symbol] of current.symbols) {
			if (!result.has(name)) {
				result.set(name, symbol);
			}
		}
	}
	return result;
}

/** The innermost scope containing `offset`. */
export function scopeAt(root: Scope, offset: number): Scope {
	let best = root;
	const descend = (scope: Scope): void => {
		for (const child of scope.children) {
			if (offset >= child.span.start && offset <= child.span.end) {
				best = child;
				descend(child);
				return;
			}
		}
	};
	descend(root);
	return best;
}

export interface Reference {
	readonly name: ast.Name;
	readonly span: Span;
	readonly symbol?: Sym;
	/** How the name is used, which determines the semantic token modifiers. */
	readonly role: 'declaration' | 'read' | 'write' | 'type' | 'state' | 'call';
}

// A type that names itself (directly or through members) would recurse forever;
// past these depths the answer is "unknown" instead. Each is far beyond real programs.
const MAX_ALIAS_DEPTH = 16;
const MAX_WIDTH_DEPTH = 32;
const MAX_PRINT_DEPTH = 12;

/** Resolves typedefs and newtypes down to the underlying type. */
export function resolveAlias(type: Type, depth = 0): Type {
	if (depth > MAX_ALIAS_DEPTH) {
		return UNKNOWN;
	}
	if (type.kind === 'named' && (type.symbol.kind === 'typedef' || type.symbol.kind === 'newtype')) {
		return type.symbol.type ? resolveAlias(type.symbol.type, depth + 1) : UNKNOWN;
	}
	return type;
}

/**
 * Width of a type in bits, or `undefined` when it is not fixed-width.
 *
 * Header widths are what make byte-alignment checkable and what the hover for a
 * header type reports, so this walks into struct-like symbols rather than
 * stopping at the name.
 */
export function widthOf(type: Type, depth = 0): number | undefined {
	if (depth > MAX_WIDTH_DEPTH) {
		return undefined;
	}
	const resolved = resolveAlias(type, depth);

	switch (resolved.kind) {
		case 'bit':
		case 'int':
			return resolved.width;
		case 'bool':
			return 1;
		case 'varbit':
			// A varbit contributes a variable number of bits; its declared width is
			// only the maximum, so a containing header has no fixed width.
			return undefined;
		case 'stack': {
			const element = widthOf(resolved.element, depth + 1);
			if (element === undefined || resolved.size === undefined) {
				return undefined;
			}
			return element * resolved.size;
		}
		case 'tuple':
			return sumOf(resolved.elements.map((element) => widthOf(element, depth + 1)));
		case 'named':
			return namedTypeWidth(resolved.symbol, depth);
		default:
			return undefined;
	}
}

function namedTypeWidth(symbol: Sym, depth: number): number | undefined {
	switch (symbol.kind) {
		case 'enum':
			return symbol.type ? widthOf(symbol.type, depth + 1) : undefined;
		case 'header':
		case 'struct':
			return sumOf(memberWidths(symbol, depth));
		case 'headerUnion': {
			// A union occupies as much space as its widest member.
			const widths = memberWidths(symbol, depth);
			return widths.every(isKnown) ? Math.max(0, ...widths) : undefined;
		}
		default:
			return undefined;
	}
}

/** Only for struct-like symbols: an enum's members have the enum's own type. */
function memberWidths(symbol: Sym, depth: number): (number | undefined)[] {
	return (symbol.memberOrder ?? []).map((member) => (member.type ? widthOf(member.type, depth + 1) : undefined));
}

/** The total, or undefined when any part is unknown. */
function sumOf(widths: readonly (number | undefined)[]): number | undefined {
	return widths.every(isKnown) ? widths.reduce((total, width) => total + width, 0) : undefined;
}

function isKnown(width: number | undefined): width is number {
	return width !== undefined;
}

/** Human-readable rendering, for hover and diagnostics. */
export function typeToString(type: Type | undefined, depth = 0): string {
	if (!type || depth > MAX_PRINT_DEPTH) {
		return '?';
	}
	switch (type.kind) {
		case 'bit':
			return type.width === undefined ? 'bit' : `bit<${type.width}>`;
		case 'int':
			return type.width === undefined ? 'int' : `int<${type.width}>`;
		case 'varbit':
			return type.width === undefined ? 'varbit' : `varbit<${type.width}>`;
		case 'bool':
			return 'bool';
		case 'string':
			return 'string';
		case 'error':
			return 'error';
		case 'matchKind':
			return 'match_kind';
		case 'void':
			return 'void';
		case 'infint':
			return 'int';
		case 'named':
			return type.args?.length ? `${type.symbol.name}<${type.args.map((a) => typeToString(a, depth + 1)).join(', ')}>` : type.symbol.name;
		case 'stack':
			return `${typeToString(type.element, depth + 1)}[${type.size ?? '?'}]`;
		case 'tuple':
			return `tuple<${type.elements.map((e) => typeToString(e, depth + 1)).join(', ')}>`;
		case 'list':
			return `list<${typeToString(type.element, depth + 1)}>`;
		case 'set':
			return `set<${typeToString(type.element, depth + 1)}>`;
		default:
			return '?';
	}
}

/** True when the type is, after alias resolution, a header. */
export function isHeaderType(type: Type | undefined): boolean {
	if (!type) {
		return false;
	}
	const resolved = resolveAlias(type);
	if (resolved.kind === 'stack') {
		return isHeaderType(resolved.element);
	}
	return resolved.kind === 'named' && resolved.symbol.kind === 'header';
}

export function namedSymbol(type: Type | undefined): Sym | undefined {
	if (!type) {
		return undefined;
	}
	const resolved = resolveAlias(type);
	return resolved.kind === 'named' ? resolved.symbol : undefined;
}
