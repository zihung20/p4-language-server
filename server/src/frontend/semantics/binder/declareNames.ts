import type * as ast from '../../syntax/ast/ast.js';
import type { Scope, Sym, SymbolKind } from './model.js';
import type { Binder } from './binder.js';

const STRUCT_LIKE_KINDS: Record<ast.StructLikeDecl['keyword'], SymbolKind> = {
	header: 'header',
	header_union: 'headerUnion',
	struct: 'struct'
};

/**
 * Pass one: declares `decl`'s name in `scope` before anything is resolved, so a use anywhere in the scope
 * finds it. Runs on the unit's top-level declarations and on each parser's and control's locals.
 */
export function declareName(binder: Binder, decl: ast.Decl, scope: Scope): void {
	// `error` and `match_kind` members share one namespace across every block.
	if (decl.kind === 'ErrorDecl' || decl.kind === 'MatchKindDecl') {
		const kind = decl.kind === 'ErrorDecl' ? 'error' : 'matchKind';
		for (const member of decl.members) {
			binder.declare(scope, member.name, kind, member);
		}
		return;
	}
	const kind = symbolKindOf(decl);
	if (!kind || !('name' in decl)) {
		return;
	}
	const extras = initialFields(decl, kind, scope);
	const symbol = binder.declare(scope, decl.name, kind, decl, extras);
	if (symbol) {
		binder.declaredSymbols.set(decl, symbol);
	}
}

function symbolKindOf(decl: ast.Decl): SymbolKind | undefined {
	switch (decl.kind) {
		case 'StructLikeDecl':
			return STRUCT_LIKE_KINDS[decl.keyword];
		case 'TypedefDecl':
			return decl.keyword === 'typedef' ? 'typedef' : 'newtype';
		case 'FunctionDecl':
			return decl.isExtern ? 'method' : 'function';
		default:
			return SIMPLE_KINDS[decl.kind];
	}
}

const SIMPLE_KINDS: Partial<Record<ast.Decl['kind'], SymbolKind>> = {
	EnumDecl: 'enum',
	ExternObjectDecl: 'extern',
	ParserDecl: 'parser',
	ParserTypeDecl: 'parserType',
	ControlDecl: 'control',
	ControlTypeDecl: 'controlType',
	PackageDecl: 'package',
	ActionDecl: 'action',
	TableDecl: 'table',
	ConstDecl: 'constant',
	VarDecl: 'variable',
	InstantiationDecl: 'instance',
	ValueSetDecl: 'valueSet'
};

const KINDS_WITH_MEMBERS = new Set<SymbolKind>([
	'header',
	'headerUnion',
	'struct',
	'enum',
	'extern',
	'parser',
	'control'
]);
const KINDS_WITH_ORDERED_MEMBERS = new Set<SymbolKind>(['header', 'headerUnion', 'struct', 'enum', 'extern']);
const KINDS_WITH_OWNER = new Set<SymbolKind>(['action', 'table', 'valueSet']);

function initialFields(decl: ast.Decl, kind: SymbolKind, scope: Scope): Partial<Sym> {
	return {
		...(KINDS_WITH_MEMBERS.has(kind) ? { members: new Map<string, Sym>() } : {}),
		...(KINDS_WITH_ORDERED_MEMBERS.has(kind) ? { memberOrder: [] } : {}),
		...('params' in decl ? { params: decl.params } : {}),
		...(KINDS_WITH_OWNER.has(kind) && scope.owner ? { owner: scope.owner } : {})
	};
}
