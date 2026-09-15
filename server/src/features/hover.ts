import { MarkupKind, type Hover } from 'vscode-languageserver';
import { T, type Span, type Token } from '../lexer/token.js';
import type * as ast from '../parser/ast.js';
import type { Analysis } from '../analysis/analyzer.js';
import { offsetToPosition, uriBasename } from '../analysis/analyzer.js';
import { includeAt, referenceAt } from '../analysis/locate.js';
import { controlPlaneName } from '../analysis/controlPlane.js';
import { resolveAlias, typeToString, widthOf, type Sym } from '../analysis/model.js';
import { BUILTIN_METHOD_DOCS, curatedDoc } from '../docs/v1model.js';
import specDocs from '../docs/spec-docs.json';

interface SpecEntry {
	readonly title: string;
	readonly section?: string;
	readonly anchor: string;
	readonly body: string;
}

const SPEC: Readonly<Record<string, SpecEntry>> = specDocs as Readonly<Record<string, SpecEntry>>;
const SPEC_URL = 'https://p4.org/p4-spec/docs/P4-16-v1.2.5.html';

/**
 * Builds the hover card for a position.
 *
 * Three sources are merged, in decreasing order of specificity: what the
 * program itself says (the declaration, its doc comment, and facts computed
 * from it such as a header's width or a table's control-plane name), curated
 * notes for the v1model and core.p4 symbols whose declarations are too terse to
 * be useful, and the relevant section of the P4_16 specification.
 */
export function computeHover(
	analysis: Analysis,
	offset: number,
	tokens: readonly Token[]
): Hover | undefined {
	const include = includeAt(analysis, offset);
	if (include) return includeHover(analysis, include);

	const reference = referenceAt(analysis, offset);
	if (reference?.symbol) {
		return symbolHover(analysis, reference.symbol, reference.span);
	}

	const token = tokenAt(tokens, offset);
	if (!token) return undefined;

	// A macro use: show what it expands to and where it came from. The expansion
	// provenance lives on the preprocessed stream, not on a fresh lex of the text.
	const expanded = tokenAt(analysis.preprocessedTokens, offset);
	if (expanded?.expandedFrom) {
		const macro = analysis.macros.get(expanded.expandedFrom.macro);
		if (macro) {
			return markdown(
				[
					codeBlock(`#define ${expanded.expandedFrom.macro} ${macro.bodyText}`),
					`Expands to \`${macro.bodyText}\`.`
				],
				expanded.span,
				analysis
			);
		}
	}

	// An unresolved name that is nevertheless a built-in method.
	if (reference && !reference.symbol) {
		const builtin = BUILTIN_METHOD_DOCS[reference.name.text];
		if (builtin) {
			return markdown(
				[
					`**\`${reference.name.text}\`** — built-in`,
					builtin.summary,
					...(builtin.note ? [builtin.note] : []),
					specSection(reference.name.text)
				],
				reference.span,
				analysis
			);
		}
		if (reference.name.text === 'accept' || reference.name.text === 'reject') {
			return builtinStateHover(analysis, reference.name.text, reference.span);
		}
	}

	// Otherwise: a keyword or contextual keyword, documented from the spec.
	const word = token.kind === T.Identifier || token.kind >= T.Abstract ? token.text : undefined;
	if (word && SPEC[word]) {
		return markdown([`**\`${word}\`**`, SPEC[word]!.body, specLink(word)], token.span, analysis);
	}

	return undefined;
}

// ---------------------------------------------------------------- symbol hover

function symbolHover(analysis: Analysis, symbol: Sym, span: Span): Hover {
	const parts: string[] = [codeBlock(signatureOf(symbol))];

	const facts = computedFacts(symbol);
	if (facts.length > 0) parts.push(facts.join('  \n'));

	if (symbol.doc) parts.push(symbol.doc);

	const curated = curatedDoc(symbol.name, symbol.owner?.name);
	if (curated) {
		parts.push(curated.summary);
		if (curated.note) parts.push(curated.note);
	}

	// Where it comes from, when that is not the current file.
	if (symbol.uri !== analysis.uri) {
		parts.push(`_Declared in \`${uriBasename(symbol.uri)}\`._`);
	}

	const spec = specKeyFor(symbol);
	if (spec) parts.push(specLink(spec));

	return markdown(parts, span, analysis);
}

/**
 * Facts the source states only implicitly: widths, bit offsets, the
 * control-plane name, and the transitions into and out of a parser state.
 */
function computedFacts(symbol: Sym): string[] {
	const facts: string[] = [];

	switch (symbol.kind) {
		case 'header':
		case 'struct':
		case 'headerUnion': {
			const bits = widthOf(symbol.type ?? { kind: 'unknown' });
			const fieldCount = symbol.memberOrder?.length ?? 0;
			if (bits === undefined) {
				facts.push(`${fieldCount} field${fieldCount === 1 ? '' : 's'}, variable width`);
			} else {
				const bytes = bits / 8;
				const size = Number.isInteger(bytes)
					? `${bits} bits (${bytes} bytes)`
					: `${bits} bits — **not byte-aligned**`;
				facts.push(`${fieldCount} field${fieldCount === 1 ? '' : 's'}, ${size}`);
			}
			break;
		}

		case 'field': {
			const bits = symbol.type ? widthOf(symbol.type) : undefined;
			const pieces: string[] = [];
			if (bits !== undefined) pieces.push(`${bits} bit${bits === 1 ? '' : 's'}`);
			if (symbol.bitOffset !== undefined) {
				pieces.push(`at bit offset ${symbol.bitOffset}`);
			}
			if (symbol.owner) pieces.push(`in \`${symbol.owner.name}\``);
			if (pieces.length > 0) facts.push(pieces.join(', '));
			break;
		}

		case 'parameter': {
			const direction = symbol.direction && symbol.direction !== 'none' ? symbol.direction : undefined;
			if (direction) {
				facts.push(
					direction === 'in'
						? 'Read-only inside the block.'
						: direction === 'out'
							? 'Write-only; its incoming value is undefined.'
							: 'Read and written; changes are visible to the caller.'
				);
			}
			break;
		}

		case 'table': {
			const decl = symbol.node as ast.TableDecl;
			facts.push(...tableFacts(decl));
			const cpName = controlPlaneName(symbol);
			if (cpName) {
				facts.push(`Control-plane name: \`${cpName}\``);
			}
			break;
		}

		case 'action': {
			const cpName = controlPlaneName(symbol);
			if (cpName) facts.push(`Control-plane name: \`${cpName}\``);
			break;
		}

		case 'state': {
			const decl = symbol.node as ast.ParserState;
			const targets = transitionTargets(decl);
			if (targets.length > 0) {
				facts.push(`Transitions to ${targets.map((t) => `\`${t}\``).join(', ')}`);
			} else if (!decl.transition) {
				facts.push('**No `transition` statement** — every state needs one.');
			}
			break;
		}

		case 'typedef':
		case 'newtype': {
			const resolved = resolveAlias(symbol.type ?? { kind: 'unknown' });
			const rendered = typeToString(resolved);
			if (rendered !== '?') {
				facts.push(
					symbol.kind === 'typedef'
						? `Alias for \`${rendered}\`.`
						: `A distinct type with the same representation as \`${rendered}\`; ` +
							'assignments need an explicit cast.'
				);
			}
			break;
		}

		case 'enum': {
			const count = symbol.memberOrder?.length ?? 0;
			facts.push(`${count} member${count === 1 ? '' : 's'}`);
			break;
		}

		default:
			break;
	}

	return facts;
}

function tableFacts(decl: ast.TableDecl): string[] {
	const facts: string[] = [];

	for (const property of decl.properties) {
		if (property.kind === 'KeyProperty') {
			const keys = property.elements.map(
				(element) => `${exprText(element.expr)}: \`${element.matchKind.text}\``
			);
			if (keys.length > 0) facts.push(`Key: ${keys.join(', ')}`);
		}
		if (property.kind === 'ActionsProperty') {
			const actions = property.actions.map((a) => `\`${a.name.text}\``);
			if (actions.length > 0) facts.push(`Actions: ${actions.join(', ')}`);
		}
		if (property.kind === 'GenericProperty' && property.name.text === 'size') {
			facts.push(`Size: ${exprText(property.value).replace(/`/g, '')}`);
		}
		if (property.kind === 'GenericProperty' && property.name.text === 'default_action') {
			facts.push(`Default action: ${exprText(property.value)}`);
		}
	}

	return facts;
}

function transitionTargets(state: ast.ParserState): string[] {
	const transition = state.transition;
	if (!transition) return [];
	if (transition.target && !transition.target.missing) return [transition.target.text];
	const targets = (transition.select?.cases ?? [])
		.map((c) => c.target.text)
		.filter((text) => text !== '');
	return [...new Set(targets)];
}

// ------------------------------------------------------------------ signatures

/** Renders a declaration the way it would be written in source. */
export function signatureOf(symbol: Sym): string {
	const node = symbol.node;

	switch (symbol.kind) {
		case 'header':
		case 'headerUnion':
		case 'struct': {
			const decl = node as ast.StructLikeDecl;
			const fields = (symbol.memberOrder ?? [])
				.map((field) => `    ${typeToString(field.type)} ${field.name};`)
				.join('\n');
			return `${decl.keyword} ${symbol.name} {\n${fields}\n}`;
		}

		case 'enum': {
			const members = (symbol.memberOrder ?? []).map((m) => m.name).join(', ');
			const underlying = (node as ast.EnumDecl).underlying
				? `${typeToString(symbol.type)} `
				: '';
			return `enum ${underlying}${symbol.name} { ${members} }`;
		}

		case 'enumMember':
			return `${symbol.owner?.name ?? 'enum'}.${symbol.name}`;

		case 'error':
			return `error.${symbol.name}`;

		case 'matchKind':
			return `match_kind ${symbol.name}`;

		case 'typedef':
		case 'newtype':
			return `${symbol.kind === 'typedef' ? 'typedef' : 'type'} ${typeToString(symbol.type)} ${symbol.name};`;

		case 'field':
			return `${typeToString(symbol.type)} ${symbol.name};`;

		case 'parameter': {
			const decl = node as ast.Parameter;
			const direction = decl.direction === 'none' ? '' : `${decl.direction} `;
			return `${direction}${typeToString(symbol.type)} ${symbol.name}`;
		}

		case 'constant':
			return `const ${typeToString(symbol.type)} ${symbol.name}`;

		case 'variable':
			return `${typeToString(symbol.type)} ${symbol.name}`;

		case 'instance':
			return `${typeToString(symbol.type)} ${symbol.name}`;

		case 'action':
			return `action ${symbol.name}(${renderParams(symbol.params)})`;

		case 'table':
			return `table ${symbol.name}`;

		case 'state':
			return `state ${symbol.name}`;

		case 'parser':
		case 'parserType':
			return `parser ${symbol.name}(${renderParams(symbol.params)})`;

		case 'control':
		case 'controlType':
			return `control ${symbol.name}(${renderParams(symbol.params)})`;

		case 'package':
			return `package ${symbol.name}(${renderParams(symbol.params)})`;

		case 'extern':
			return `extern ${symbol.name}`;

		case 'method':
		case 'function': {
			const decl = node as ast.FunctionDecl;
			const returnType = decl.returnType ? `${typeToString(symbol.type)} ` : '';
			const qualifier = symbol.owner ? `${symbol.owner.name}.` : '';
			return `${returnType}${qualifier}${symbol.name}(${renderParams(symbol.params)})`;
		}

		case 'valueSet':
			return `value_set<...> ${symbol.name}`;

		case 'typeParam':
			return `<${symbol.name}>`;

		default:
			return symbol.name;
	}
}

function renderParams(params: readonly ast.Parameter[] | undefined): string {
	if (!params || params.length === 0) return '';
	return params
		.map((param) => {
			const direction = param.direction === 'none' ? '' : `${param.direction} `;
			return `${direction}${typeNodeText(param.type)} ${param.name.text}`;
		})
		.join(', ');
}

/** Renders a syntactic type node, for signatures where no resolved type exists. */
function typeNodeText(node: ast.TypeNode): string {
	switch (node.kind) {
		case 'BaseType':
			return node.size ? `${node.name}<${exprText(node.size).replace(/`/g, '')}>` : node.name;
		case 'TypeName':
			return node.name.text;
		case 'SpecializedType':
			return `${typeNodeText(node.base)}<${node.args.map(typeNodeText).join(', ')}>`;
		case 'HeaderStackType':
			return `${typeNodeText(node.element)}[${exprText(node.size).replace(/`/g, '')}]`;
		case 'TupleType':
			return `tuple<${node.args.map(typeNodeText).join(', ')}>`;
		case 'ListType':
			return `list<${typeNodeText(node.element)}>`;
		case 'DontCareType':
			return '_';
		default:
			return '?';
	}
}

/** A short rendering of an expression, for hover facts. */
export function exprText(expr: ast.Expr): string {
	switch (expr.kind) {
		case 'IntLiteral': return `\`${expr.text}\``;
		case 'StringLiteral': return `\`"${expr.value}"\``;
		case 'BoolLiteral': return `\`${expr.value}\``;
		case 'NameExpr': return `\`${expr.name.text}\``;
		case 'MemberExpr': {
			const base = exprText(expr.object).replace(/`/g, '');
			return `\`${base}.${expr.member.text}\``;
		}
		case 'CallExpr': {
			const callee = exprText(expr.callee).replace(/`/g, '');
			return `\`${callee}()\``;
		}
		case 'IndexExpr': {
			const base = exprText(expr.array).replace(/`/g, '');
			return `\`${base}[${exprText(expr.index).replace(/`/g, '')}]\``;
		}
		default: return '`…`';
	}
}

// ---------------------------------------------------------------- other hovers

function includeHover(analysis: Analysis, include: Analysis['includes'][number]): Hover {
	const parts: string[] = [codeBlock(`#include ${include.system ? `<${include.target}>` : `"${include.target}"`}`)];

	if (include.uri) {
		parts.push(`Resolves to \`${decodeURIComponent(include.uri.replace('file://', ''))}\`.`);
	} else {
		parts.push('**Not found.** Searched:');
		parts.push(include.searched.map((path) => `- \`${path}\``).join('\n'));
	}

	return markdown(parts, include.targetSpan, analysis);
}

function builtinStateHover(analysis: Analysis, name: string, span: Span): Hover {
	const summary =
		name === 'accept'
			? 'The built-in state that ends parsing successfully. Control passes to the next pipeline stage.'
			: 'The built-in state that ends parsing with an error. The architecture decides what happens ' +
				'to the packet; in v1model it continues to ingress with `standard_metadata.parser_error` set.';
	return markdown([`**\`${name}\`** — built-in parser state`, summary, specLink(name)], span, analysis);
}

// --------------------------------------------------------------------- helpers

function specKeyFor(symbol: Sym): string | undefined {
	const byKind: Partial<Record<Sym['kind'], string>> = {
		header: 'header',
		headerUnion: 'header_union',
		struct: 'struct',
		enum: 'enum',
		typedef: 'typedef',
		newtype: 'type',
		extern: 'extern',
		parser: 'parser',
		parserType: 'parser',
		control: 'control',
		controlType: 'control',
		package: 'package',
		action: 'action',
		table: 'table',
		state: 'state',
		matchKind: 'match_kind',
		valueSet: 'value_set'
	};
	const key = byKind[symbol.kind];
	return key && SPEC[key] ? key : undefined;
}

function specSection(key: string): string {
	return SPEC[key] ? specLink(key) : '';
}

function specLink(key: string): string {
	const entry = SPEC[key];
	if (!entry) return '';
	const label = entry.section ? `§${entry.section} ${stripNumber(entry.title)}` : entry.title;
	return `_[${label}](${SPEC_URL}#${entry.anchor}) in the P4₁₆ specification._`;
}

function stripNumber(title: string): string {
	return title.replace(/^[0-9A-Z][0-9.]*\.\s*/, '');
}

function codeBlock(code: string): string {
	return ['```p4', code, '```'].join('\n');
}

function markdown(parts: readonly string[], span: Span, analysis: Analysis): Hover {
	return {
		contents: {
			kind: MarkupKind.Markdown,
			value: parts.filter((part) => part.trim().length > 0).join('\n\n')
		},
		range: {
			start: offsetToPosition(analysis.lineStarts, span.start),
			end: offsetToPosition(analysis.lineStarts, span.end)
		}
	};
}

function tokenAt(tokens: readonly Token[], offset: number): Token | undefined {
	for (const token of tokens) {
		if (offset >= token.span.start && offset <= token.span.end) return token;
		if (token.span.start > offset) break;
	}
	return undefined;
}
