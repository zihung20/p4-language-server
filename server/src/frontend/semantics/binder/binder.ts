import type * as ast from '../../syntax/ast/ast.js';
import type { Span } from '../../syntax/unit/lexer/token.js';
import { createScope, lookup, type Reference, type Scope, type Sym, type SymbolKind, type Type } from './model.js';
import type { Code, P4Problem } from '../problems/codes.js';
import type { BindOptions } from './bind.js';

/** What one `bind()` run builds up: scopes, symbols, references, problems. */
export class Binder {
	readonly references: Reference[] = [];
	readonly problems: P4Problem[] = [];
	readonly allSymbols: Sym[] = [];
	readonly unitScope: Scope;
	/** What pass one declared for each declaration; a name lookup would find the first of two overloads. */
	readonly declaredSymbols = new Map<ast.Decl, Sym>();

	constructor(private readonly options: BindOptions) {
		this.unitScope = createScope('file', options.program.span);
	}

	/** The comment on the lines just above a declaration, if any. */
	docAt(offset: number): string | undefined {
		return this.options.docComments.get(offset);
	}

	/** Adds a symbol to `scope`, reporting a duplicate unless it is an overload. */
	declare(
		scope: Scope,
		name: ast.Name,
		kind: SymbolKind,
		node: ast.AnyNode,
		extra: Partial<Sym> = {}
	): Sym | undefined {
		if (name.missing) {
			return undefined;
		}
		const symbol = this.newSymbol(name, kind, node, extra);
		const existing = scope.symbols.get(name.text);
		if (!existing) {
			scope.symbols.set(name.text, symbol);
		} else if (!isOverload(existing, symbol)) {
			this.report(name.span, `\`${name.text}\` is already declared in this scope.`, 'duplicate-declaration');
		}
		return symbol;
	}

	/** Adds a member (an extern method) to `owner`'s member table, not to a scope. */
	declareMember(
		owner: Sym | undefined,
		name: ast.Name,
		kind: SymbolKind,
		node: ast.AnyNode,
		extra: Partial<Sym> = {}
	): Sym | undefined {
		if (name.missing) {
			return undefined;
		}
		const symbol = this.newSymbol(name, kind, node, { ...(owner ? { owner } : {}), ...extra });
		addMember(owner, symbol);
		return symbol;
	}

	reference(name: ast.Name, symbol: Sym | undefined, role: Reference['role']): void {
		if (name.missing) {
			return;
		}
		this.references.push({ name, span: name.span, symbol, role });
	}

	/**
	 * Looks `name` up the way p4c does: the nearest declaration before the use.
	 * A candidate declared later is still returned, so go-to-definition finds
	 * it, but the use is reported.
	 */
	resolveName(scope: Scope, name: ast.Name, predicate?: (symbol: Sym) => boolean): Sym | undefined {
		const accepts = (symbol: Sym): boolean => !predicate || predicate(symbol);
		const inOrder = lookup(scope, name.text, (symbol) => accepts(symbol) && this.declaredBefore(symbol, name));
		if (inOrder) {
			return inOrder;
		}
		const later = lookup(scope, name.text, predicate);
		if (later && !name.missing) {
			this.report(
				name.span,
				`\`${name.text}\` is used before it is declared. P4 resolves names in declaration order; move the declaration above this use.`,
				'use-before-declaration'
			);
		}
		return later;
	}

	/** Reports a name nothing declares; `hint` follows the message. A name the parser had to invent is not reported. */
	unresolved(name: ast.Name, what: string, code: Code, hint = ''): void {
		if (name.missing) {
			return;
		}
		this.report(name.span, `Cannot find ${what} \`${name.text}\`.${hint}`, code);
	}

	report(span: Span, message: string, code: Code): void {
		this.problems.push({ span, message, code });
	}

	/** Creates a symbol and records its declaration as a reference. */
	private newSymbol(name: ast.Name, kind: SymbolKind, node: ast.AnyNode, extra: Partial<Sym>): Sym {
		const doc = this.docAt(node.span.start);
		const symbol: Sym = {
			name: name.text,
			kind,
			nameSpan: name.span,
			...this.options.originOf(name.span.start),
			node,
			...(doc ? { doc } : {}),
			...extra
		};
		this.allSymbols.push(symbol);
		this.references.push({ name, span: name.span, symbol, role: 'declaration' });
		return symbol;
	}

	/**
	 * Parser states and type parameters are visible before their declaration.
	 * A name the parser synthesized has no token, so no order; it is not
	 * reported, since the syntax error already is.
	 */
	private declaredBefore(symbol: Sym, name: ast.Name): boolean {
		if (symbol.kind === 'state' || symbol.kind === 'typeParam') {
			return true;
		}
		const declared = this.options.orderOf(symbol.nameSpan.start);
		const used = this.options.orderOf(name.span.start);
		return declared === undefined || used === undefined || declared < used;
	}
}

export function setType(symbol: Sym | undefined, type: Type): void {
	if (symbol) {
		symbol.type = type;
	}
}

/** Headers, structs, externs, parsers, controls and tables are types named by their own symbol. */
export function setNamedType(symbol: Sym | undefined): void {
	if (symbol) {
		symbol.type = { kind: 'named', symbol };
	}
}

/** Adds `member` to `owner`'s member table and, for kinds that keep one, its declaration order. */
export function addMember(owner: Sym | undefined, member: Sym): void {
	owner?.members?.set(member.name, member);
	owner?.memberOrder?.push(member);
}

const OVERLOADABLE = new Set<SymbolKind>(['function', 'method', 'package']);

/** P4 also overloads by parameter names and types, which this does not compare. */
function isOverload(existing: Sym, added: Sym): boolean {
	const callable = existing.kind === added.kind && OVERLOADABLE.has(added.kind);
	return callable && existing.params?.length !== added.params?.length;
}
