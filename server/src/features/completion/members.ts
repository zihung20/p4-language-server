import { CompletionItemKind, InsertTextFormat, type CompletionItem } from 'vscode-languageserver';
import type * as ast from '../../parser/ast/index.js';
import type { Analysis } from '../../analysis/analyzer.js';
import { resolveAlias, type Sym, type Type } from '../../analysis/model.js';
import { signatureOf } from '../../analysis/render.js';
import { SORT, builtinDocumentation, documentationFor, typeWithWidth } from './items.js';

export function memberCompletions(analysis: Analysis, object: ast.Expr): CompletionItem[] {
	const resolved = resolveAlias(typeOfExpression(analysis, object) ?? { kind: 'unknown' });
	const stack = resolved.kind === 'stack' ? STACK_MEMBERS.map(([name, detail]) => builtinItem(name, detail, false)) : [];
	const symbol = resolved.kind === 'named' ? resolved.symbol : undefined;
	if (!symbol) {
		return stack;
	}
	const declared = [...(symbol.memberOrder ?? symbol.members?.values() ?? [])].map((member, i) => declaredMemberItem(analysis, member, i));
	const builtins = builtinMembersOf(symbol)
		.filter((name) => !symbol.members?.has(name))
		.map((name) => builtinItem(name, 'built-in', !BUILTIN_PROPERTIES.has(name)));
	return [...stack, ...declared, ...builtins];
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

function declaredMemberItem(analysis: Analysis, member: Sym, index: number): CompletionItem {
	const isMethod = member.kind === 'method';
	return {
		label: member.name,
		kind: memberKind(member),
		detail: isMethod ? signatureOf(member) : typeWithWidth(member),
		sortText: SORT.best + String(index).padStart(3, '0'),
		documentation: documentationFor(analysis, member),
		...(isMethod ? { insertText: `${member.name}($0)`, insertTextFormat: InsertTextFormat.Snippet } : {})
	};
}

function typeOfExpression(analysis: Analysis, expr: ast.Expr): Type | undefined {
	// The binder recorded a reference for each name in the chain; the one ending
	// at this expression carries the resolved type.
	const candidates = analysis.bound.references.filter((r) => r.symbol && r.span.end === expr.span.end);
	return candidates[candidates.length - 1]?.symbol?.type;
}

function memberKind(symbol: Sym): CompletionItemKind {
	switch (symbol.kind) {
		case 'method':
			return CompletionItemKind.Method;
		case 'enumMember':
			return CompletionItemKind.EnumMember;
		case 'state':
			return CompletionItemKind.Event;
		case 'table':
			return CompletionItemKind.Struct;
		case 'action':
			return CompletionItemKind.Function;
		default:
			return CompletionItemKind.Field;
	}
}
