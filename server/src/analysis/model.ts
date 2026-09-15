import type { Span } from '../lexer/token.js';
import type * as ast from '../parser/ast.js';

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

/** Symbol kinds that name a type rather than a value. */
export const TYPE_SYMBOL_KINDS: ReadonlySet<SymbolKind> = new Set<SymbolKind>([
	'header',
	'headerUnion',
	'struct',
	'enum',
	'typedef',
	'newtype',
	'extern',
	'parser',
	'parserType',
	'control',
	'controlType',
	'package',
	'typeParam'
]);

export interface Sym {
	readonly name: string;
	readonly kind: SymbolKind;
	/** Span of the declared name. */
	readonly nameSpan: Span;
	/** Span of the whole declaration, for hover and outline ranges. */
	readonly fullSpan: Span;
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
	/** True when declared in a bundled `p4include/` file, which must not be edited. */
	readonly isStdlib?: boolean;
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
	| 'file'
	| 'parser'
	| 'parserState'
	| 'control'
	| 'action'
	| 'function'
	| 'block'
	| 'table'
	| 'struct'
	| 'extern'
	| 'enum'
	| 'select';

export interface Scope {
	readonly kind: ScopeKind;
	readonly parent?: Scope;
	readonly span: Span;
	readonly symbols: Map<string, Sym>;
	/**
	 * Scopes pulled in by `#include`.
	 *
	 * Included files are never spliced into the token stream, so their
	 * declarations reach the current file through here instead. Searching
	 * imports after the local chain gives local declarations precedence, and
	 * keeps go-to-definition pointing into the real `core.p4`.
	 */
	readonly imports: Scope[];
	/** The symbol this scope belongs to, when it has one. */
	readonly owner?: Sym;
	readonly children: Scope[];
}

export function createScope(
	kind: ScopeKind,
	span: Span,
	parent?: Scope,
	owner?: Sym
): Scope {
	const scope: Scope = {
		kind,
		span,
		symbols: new Map(),
		imports: [],
		children: [],
		...(parent ? { parent } : {}),
		...(owner ? { owner } : {})
	};
	parent?.children.push(scope);
	return scope;
}

/**
 * Looks a name up through the scope chain, then through imported scopes.
 *
 * `visited` guards against the include cycles that `#ifndef` guards usually but
 * not always prevent.
 */
export function lookup(
	scope: Scope | undefined,
	name: string,
	predicate?: (symbol: Sym) => boolean
): Sym | undefined {
	for (let current = scope; current; current = current.parent) {
		const local = current.symbols.get(name);
		if (local && (!predicate || predicate(local))) return local;

		for (const imported of current.imports) {
			const found = lookupInImport(imported, name, predicate, new Set());
			if (found) return found;
		}
	}
	return undefined;
}

function lookupInImport(
	scope: Scope,
	name: string,
	predicate: ((symbol: Sym) => boolean) | undefined,
	visited: Set<Scope>
): Sym | undefined {
	if (visited.has(scope)) return undefined;
	visited.add(scope);

	const local = scope.symbols.get(name);
	if (local && (!predicate || predicate(local))) return local;

	for (const imported of scope.imports) {
		const found = lookupInImport(imported, name, predicate, visited);
		if (found) return found;
	}
	return undefined;
}

/** Every symbol visible at `scope`, nearest declaration winning. */
export function visibleSymbols(scope: Scope | undefined): Map<string, Sym> {
	const result = new Map<string, Sym>();
	const seenScopes = new Set<Scope>();

	const addFrom = (current: Scope): void => {
		if (seenScopes.has(current)) return;
		seenScopes.add(current);
		for (const [name, symbol] of current.symbols) {
			if (!result.has(name)) result.set(name, symbol);
		}
		for (const imported of current.imports) addFrom(imported);
	};

	for (let current = scope; current; current = current.parent) addFrom(current);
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

// ------------------------------------------------------------------- type help

/** Resolves typedefs and newtypes down to the underlying type. */
export function resolveAlias(type: Type, depth = 0): Type {
	if (depth > 16) return UNKNOWN;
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
	if (depth > 32) return undefined;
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
		case 'stack':
			if (resolved.size === undefined) return undefined;
			{
				const element = widthOf(resolved.element, depth + 1);
				return element === undefined ? undefined : element * resolved.size;
			}
		case 'tuple': {
			let total = 0;
			for (const element of resolved.elements) {
				const width = widthOf(element, depth + 1);
				if (width === undefined) return undefined;
				total += width;
			}
			return total;
		}
		case 'named': {
			const symbol = resolved.symbol;
			if (symbol.kind === 'enum') {
				return symbol.type ? widthOf(symbol.type, depth + 1) : undefined;
			}
			if (symbol.kind === 'header' || symbol.kind === 'struct') {
				let total = 0;
				for (const field of symbol.memberOrder ?? []) {
					const width = field.type ? widthOf(field.type, depth + 1) : undefined;
					if (width === undefined) return undefined;
					total += width;
				}
				return total;
			}
			if (symbol.kind === 'headerUnion') {
				// A union occupies as much space as its widest member.
				let max = 0;
				for (const member of symbol.memberOrder ?? []) {
					const width = member.type ? widthOf(member.type, depth + 1) : undefined;
					if (width === undefined) return undefined;
					max = Math.max(max, width);
				}
				return max;
			}
			return undefined;
		}
		default:
			return undefined;
	}
}

/** Human-readable rendering, for hover and diagnostics. */
export function typeToString(type: Type | undefined, depth = 0): string {
	if (!type || depth > 12) return '?';
	switch (type.kind) {
		case 'bit': return type.width === undefined ? 'bit' : `bit<${type.width}>`;
		case 'int': return type.width === undefined ? 'int' : `int<${type.width}>`;
		case 'varbit': return type.width === undefined ? 'varbit' : `varbit<${type.width}>`;
		case 'bool': return 'bool';
		case 'string': return 'string';
		case 'error': return 'error';
		case 'matchKind': return 'match_kind';
		case 'void': return 'void';
		case 'infint': return 'int';
		case 'named':
			return type.args?.length
				? `${type.symbol.name}<${type.args.map((a) => typeToString(a, depth + 1)).join(', ')}>`
				: type.symbol.name;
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
	if (!type) return false;
	const resolved = resolveAlias(type);
	if (resolved.kind === 'stack') return isHeaderType(resolved.element);
	return resolved.kind === 'named' && resolved.symbol.kind === 'header';
}

export function namedSymbol(type: Type | undefined): Sym | undefined {
	if (!type) return undefined;
	const resolved = resolveAlias(type);
	return resolved.kind === 'named' ? resolved.symbol : undefined;
}
