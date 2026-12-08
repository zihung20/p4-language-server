import type * as ast from '../parser/ast/index.js';
import { typeToString, type Sym } from './model.js';

// Declarations rendered the way they would be written in source, for hover and completion.

type Render = (symbol: Sym) => string;

const withParams =
	(keyword: string): Render =>
	(s) =>
		`${keyword} ${s.name}(${renderParams(s.params)})`;
const typed: Render = (s) => `${typeToString(s.type)} ${s.name}`;

/** One renderer per symbol kind; anything missing renders as its bare name. */
const RENDERERS: Partial<Record<Sym['kind'], Render>> = {
	header: renderStructLike,
	headerUnion: renderStructLike,
	struct: renderStructLike,
	enum: renderEnum,
	enumMember: (s) => `${s.owner?.name ?? 'enum'}.${s.name}`,
	error: (s) => `error.${s.name}`,
	matchKind: (s) => `match_kind ${s.name}`,
	typedef: (s) => `typedef ${typeToString(s.type)} ${s.name};`,
	newtype: (s) => `type ${typeToString(s.type)} ${s.name};`,
	field: (s) => `${typed(s)};`,
	parameter: renderParameter,
	constant: (s) => `const ${typed(s)}`,
	variable: typed,
	instance: typed,
	action: withParams('action'),
	table: (s) => `table ${s.name}`,
	state: (s) => `state ${s.name}`,
	parser: withParams('parser'),
	parserType: withParams('parser'),
	control: withParams('control'),
	controlType: withParams('control'),
	package: withParams('package'),
	extern: (s) => `extern ${s.name}`,
	method: renderFunction,
	function: renderFunction,
	valueSet: (s) => `value_set<...> ${s.name}`,
	typeParam: (s) => `<${s.name}>`
};

/** Renders a declaration the way it would be written in source. */
export function signatureOf(symbol: Sym): string {
	return (RENDERERS[symbol.kind] ?? ((s: Sym) => s.name))(symbol);
}

function renderStructLike(symbol: Sym): string {
	const fields = (symbol.memberOrder ?? []).map((field) => `    ${typeToString(field.type)} ${field.name};`).join('\n');
	return `${(symbol.node as ast.StructLikeDecl).keyword} ${symbol.name} {\n${fields}\n}`;
}

function renderEnum(symbol: Sym): string {
	const members = (symbol.memberOrder ?? []).map((m) => m.name).join(', ');
	const underlying = (symbol.node as ast.EnumDecl).underlying ? `${typeToString(symbol.type)} ` : '';
	return `enum ${underlying}${symbol.name} { ${members} }`;
}

function renderParameter(symbol: Sym): string {
	const { direction } = symbol.node as ast.Parameter;
	return `${direction === 'none' ? '' : `${direction} `}${typed(symbol)}`;
}

function renderFunction(symbol: Sym): string {
	const returnType = (symbol.node as ast.FunctionDecl).returnType ? `${typeToString(symbol.type)} ` : '';
	const qualifier = symbol.owner ? `${symbol.owner.name}.` : '';
	return `${returnType}${qualifier}${symbol.name}(${renderParams(symbol.params)})`;
}

function renderParams(params: readonly ast.Parameter[] | undefined): string {
	if (!params || params.length === 0) {
		return '';
	}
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
			return node.size ? `${node.name}<${exprSource(node.size)}>` : node.name;
		case 'TypeName':
			return node.name.text;
		case 'SpecializedType':
			return `${typeNodeText(node.base)}<${node.args.map(typeNodeText).join(', ')}>`;
		case 'HeaderStackType':
			return `${typeNodeText(node.element)}[${exprSource(node.size)}]`;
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

/** An expression as source text, shortened: calls lose their arguments, unknown forms become `…`. */
export function exprSource(expr: ast.Expr): string {
	switch (expr.kind) {
		case 'IntLiteral':
			return expr.text;
		case 'StringLiteral':
			return `"${expr.value}"`;
		case 'BoolLiteral':
			return String(expr.value);
		case 'NameExpr':
			return expr.name.text;
		case 'MemberExpr':
			return `${exprSource(expr.object)}.${expr.member.text}`;
		case 'CallExpr':
			return `${exprSource(expr.callee)}()`;
		case 'IndexExpr':
			return `${exprSource(expr.array)}[${exprSource(expr.index)}]`;
		default:
			return '…';
	}
}

/** A one-glance rendering of a type with its arguments elided (`bit<…>`), for outlines and signatures. */
export function typeLabel(node: ast.TypeNode): string {
	switch (node.kind) {
		case 'BaseType':
			return node.size ? `${node.name}<…>` : node.name;
		case 'TypeName':
			return node.name.text;
		case 'SpecializedType':
			return `${typeLabel(node.base)}<…>`;
		case 'HeaderStackType':
			return `${typeLabel(node.element)}[…]`;
		case 'TupleType':
			return 'tuple<…>';
		case 'ListType':
			return 'list<…>';
		case 'DontCareType':
			return '_';
		default:
			return '?';
	}
}
