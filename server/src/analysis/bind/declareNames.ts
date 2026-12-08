import type * as ast from '../../parser/ast/index.js';
import type { Scope, Sym, SymbolKind } from '../model.js';
import type { BindState } from './state.js';

const STRUCT_LIKE_KINDS: Record<ast.StructLikeDecl['keyword'], SymbolKind> = {
	header: 'header',
	header_union: 'headerUnion',
	struct: 'struct'
};

/** Pass one: declares every top-level name, so uses anywhere can find it. */
export function declareTopLevel(b: BindState, decl: ast.Decl, scope: Scope): void {
	// `error` and `match_kind` members share one namespace across every block.
	if (decl.kind === 'ErrorDecl' || decl.kind === 'MatchKindDecl') {
		const kind = decl.kind === 'ErrorDecl' ? 'error' : 'matchKind';
		for (const member of decl.members) {
			b.declare(scope, member.name, kind, member);
		}
		return;
	}
	const kind = symbolKindOf(decl);
	if (kind && 'name' in decl) {
		b.declare(scope, decl.name, kind, decl, symbolExtras(decl, kind, scope));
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

/** Kinds whose symbol holds members (fields, enum values, methods, locals). */
const HAS_MEMBERS = new Set<SymbolKind>(['header', 'headerUnion', 'struct', 'enum', 'extern', 'parser', 'control']);
/** Kinds whose members are listed in declaration order too. */
const HAS_MEMBER_ORDER = new Set<SymbolKind>(['header', 'headerUnion', 'struct', 'enum', 'extern']);
/** Kinds declared inside a control or parser, which they belong to. */
const OWNED = new Set<SymbolKind>(['action', 'table', 'valueSet']);

function symbolExtras(decl: ast.Decl, kind: SymbolKind, scope: Scope): Partial<Sym> {
	return {
		...(HAS_MEMBERS.has(kind) ? { members: new Map<string, Sym>() } : {}),
		...(HAS_MEMBER_ORDER.has(kind) ? { memberOrder: [] } : {}),
		...('params' in decl ? { params: decl.params } : {}),
		...(OWNED.has(kind) && scope.owner ? { owner: scope.owner } : {})
	};
}
