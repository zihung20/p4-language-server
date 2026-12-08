import { CompletionItemKind, InsertTextFormat, type CompletionItem } from 'vscode-languageserver';
import { type Analysis, type ast, resolveAlias, signatureOf, type Sym, type Type } from '../../frontend/index.js';
import { COMPLETION_KIND, SORT, builtinDocumentation, documentationFor, typeWithWidth } from './items.js';

/** The members of `object` offered after `object.`: declared ones first, then the built-in ones. */
export function memberCompletions(analysis: Analysis, object: ast.Expr): CompletionItem[] {
	const objectType = resolveAlias(typeOfExpression(analysis, object) ?? { kind: 'unknown' });
	if (objectType.kind === 'stack') {
		return STACK_MEMBERS.map(([name, detail]) => builtinItem(name, detail, false));
	}
	if (objectType.kind !== 'named') {
		return [];
	}
	const symbol = objectType.symbol;
	const declaredMembers = [...(symbol.memberOrder ?? symbol.members?.values() ?? [])];
	const declaredItems = declaredMembers.map((member, index) => declaredMemberItem(analysis, member, index));
	const builtinItems = builtinMembersOf(symbol)
		.filter((name) => !symbol.members?.has(name))
		.map((name) => builtinItem(name, 'built-in', !BUILTIN_PROPERTIES.has(name)));
	return [...declaredItems, ...builtinItems];
}

const STACK_MEMBERS = [
	['next', 'the next unfilled entry — parser only'],
	['last', 'the most recently filled entry'],
	['lastIndex', 'index of the most recently filled entry'],
	['size', 'number of entries']
] as const;

const BUILTIN_PROPERTIES: ReadonlySet<string> = new Set(['hit', 'miss', 'action_run']);

function builtinMembersOf(symbol: Sym): string[] {
	if (symbol.kind === 'header' || symbol.kind === 'headerUnion') {
		return ['isValid', 'setValid', 'setInvalid', 'minSizeInBits', 'minSizeInBytes'];
	}
	if (symbol.kind === 'table') {
		return ['apply', 'hit', 'miss', 'action_run'];
	}
	return symbol.kind === 'control' || symbol.kind === 'parser' ? ['apply'] : [];
}

function builtinItem(name: string, detail: string, isMethod: boolean): CompletionItem {
	return {
		label: name,
		kind: isMethod ? CompletionItemKind.Method : CompletionItemKind.Property,
		detail,
		sortText: SORT.good + name,
		documentation: builtinDocumentation(name),
		...(isMethod ? { insertText: `${name}($0)`, insertTextFormat: InsertTextFormat.Snippet } : {})
	};
}

/** Digits in a member's index, so `010` sorts after `009` as text. */
const INDEX_DIGITS = 3;

function declaredMemberItem(analysis: Analysis, member: Sym, index: number): CompletionItem {
	const isMethod = member.kind === 'method';
	return {
		label: member.name,
		kind: COMPLETION_KIND[member.kind],
		detail: isMethod ? signatureOf(member) : typeWithWidth(member),
		sortText: SORT.best + String(index).padStart(INDEX_DIGITS, '0'),
		documentation: documentationFor(analysis, member),
		...(isMethod ? { insertText: `${member.name}($0)`, insertTextFormat: InsertTextFormat.Snippet } : {})
	};
}

function typeOfExpression(analysis: Analysis, expr: ast.Expr): Type | undefined {
	// The binder recorded a reference for each name in the chain; the one ending
	// at this expression carries the resolved type.
	const endingHere = analysis.names.references.filter((r) => r.symbol && r.span.end === expr.span.end);
	return endingHere.at(-1)?.symbol?.type;
}
