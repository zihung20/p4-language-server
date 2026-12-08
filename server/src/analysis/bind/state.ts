import type * as ast from '../../parser/ast/index.js';
import type { Span } from '../../lexer/token.js';
import { createScope, lookup, type Reference, type Scope, type Sym, type SymbolKind } from '../model.js';
import type { Problem, Severity } from '../../common/problem.js';
import type { BindOptions } from './index.js';

/** What one `bind()` run builds up: scopes, symbols, references, diagnostics. */
export class BindState {
	readonly references: Reference[] = [];
	readonly diagnostics: Problem[] = [];
	readonly allSymbols: Sym[] = [];
	readonly unitScope: Scope;

	constructor(private readonly options: BindOptions) {
		this.unitScope = createScope('file', options.program.span);
	}

	/** Doc comment written just before a declaration, if any. */
	docAt(offset: number): string | undefined {
		return this.options.docComments.get(offset);
	}

	/** Adds a symbol to `scope`, reporting a duplicate unless it is an overload. */
	declare(scope: Scope, name: ast.Name, kind: SymbolKind, node: ast.AnyNode, extra: Partial<Sym> = {}): Sym | undefined {
		if (name.missing || name.text === '') {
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
	declareMember(owner: Sym | undefined, name: ast.Name, kind: SymbolKind, node: ast.AnyNode, extra: Partial<Sym> = {}): Sym | undefined {
		if (name.missing) {
			return undefined;
		}
		const symbol = this.newSymbol(name, kind, node, { ...(owner ? { owner } : {}), ...extra });
		owner?.members?.set(name.text, symbol);
		owner?.memberOrder?.push(symbol);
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
		const inOrder = lookup(scope, name.text, (s) => (!predicate || predicate(s)) && this.declaredBefore(s, name));
		if (inOrder) {
			return inOrder;
		}
		const later = lookup(scope, name.text, predicate);
		if (later && !name.missing && name.text !== '') {
			this.report(
				name.span,
				`\`${name.text}\` is used before it is declared. P4 resolves names in declaration order; move the declaration above this use.`,
				'use-before-declaration'
			);
		}
		return later;
	}

	unresolved(name: ast.Name, what: string, code: string): void {
		if (name.missing || name.text === '') {
			return;
		}
		this.report(name.span, `Cannot find ${what} \`${name.text}\`.`, code);
	}

	report(span: Span, message: string, code: string, severity: Severity = 'error'): void {
		this.diagnostics.push({ span, message, severity, code });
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

/** P4 overloads functions and methods by parameter count. */
function isOverload(existing: Sym, added: Sym): boolean {
	const callable = existing.kind === added.kind && (added.kind === 'function' || added.kind === 'method');
	return callable && existing.params?.length !== added.params?.length;
}
