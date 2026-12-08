import type * as ast from '../../syntax/ast/ast.js';
import { typeToString, type Sym } from '../binder/model.js';

type Render = (symbol: Sym) => string;

const withParams =
	(keyword: string): Render =>
	(symbol) =>
		`${keyword} ${symbol.name}(${renderParams(symbol.params)})`;
const typed: Render = (symbol) => `${typeToString(symbol.type)} ${symbol.name}`;

/** One renderer per symbol kind; anything missing renders as its bare name. */
const RENDERERS: Partial<Record<Sym['kind'], Render>> = {
	header: renderStructLike,
	headerUnion: renderStructLike,
	struct: renderStructLike,
	enum: renderEnum,
	enumMember: (symbol) => `${symbol.owner?.name ?? 'enum'}.${symbol.name}`,
	error: (symbol) => `error.${symbol.name}`,
	matchKind: (symbol) => `match_kind ${symbol.name}`,
	typedef: (symbol) => `typedef ${typeToString(symbol.type)} ${symbol.name};`,
	newtype: (symbol) => `type ${typeToString(symbol.type)} ${symbol.name};`,
	field: (symbol) => `${typed(symbol)};`,
	parameter: renderParameter,
	constant: renderConstant,
	variable: typed,
	instance: typed,
	action: withParams('action'),
	table: (symbol) => `table ${symbol.name}`,
	state: (symbol) => `state ${symbol.name}`,
	parser: withParams('parser'),
	parserType: withParams('parser'),
	control: withParams('control'),
	controlType: withParams('control'),
	package: withParams('package'),
	extern: (symbol) => `extern ${symbol.name}`,
	method: renderFunction,
	function: renderFunction,
	valueSet: (symbol) => `value_set<...> ${symbol.name}`,
	typeParam: (symbol) => `<${symbol.name}>`
};

export function signatureOf(symbol: Sym): string {
	const render = RENDERERS[symbol.kind];
	return render ? render(symbol) : symbol.name;
}

function renderStructLike(symbol: Sym): string {
	const fields = (symbol.memberOrder ?? [])
		.map((field) => `    ${typeToString(field.type)} ${field.name};`)
		.join('\n');
	const keyword = symbol.node.kind === 'StructLikeDecl' ? symbol.node.keyword : 'struct';
	return `${keyword} ${symbol.name} {\n${fields}\n}`;
}

function renderEnum(symbol: Sym): string {
	const members = (symbol.memberOrder ?? []).map((member) => member.name).join(', ');
	const hasUnderlying = symbol.node.kind === 'EnumDecl' && symbol.node.underlying !== undefined;
	const underlying = hasUnderlying ? `${typeToString(symbol.type)} ` : '';
	return `enum ${underlying}${symbol.name} { ${members} }`;
}

function renderConstant(symbol: Sym): string {
	const value = symbol.node.kind === 'ConstDecl' ? symbol.node.value : undefined;
	const initializer = value ? ` = ${exprSource(value)}` : '';
	return `const ${typed(symbol)}${initializer}`;
}

function renderParameter(symbol: Sym): string {
	const direction = symbol.node.kind === 'Parameter' ? symbol.node.direction : 'none';
	return `${directionPrefix(direction)}${typed(symbol)}`;
}

function renderFunction(symbol: Sym): string {
	const returnType =
		symbol.node.kind === 'FunctionDecl' && symbol.node.returnType ? `${typeToString(symbol.type)} ` : '';
	const qualifier = symbol.owner ? `${symbol.owner.name}.` : '';
	return `${returnType}${qualifier}${symbol.name}(${renderParams(symbol.params)})`;
}

function renderParams(params: readonly ast.Parameter[] | undefined): string {
	if (!params || params.length === 0) {
		return '';
	}
	return params
		.map((param) => `${directionPrefix(param.direction)}${typeText(param.type, false)} ${param.name.text}`)
		.join(', ');
}

/** `in `, `out ` or `inout `; nothing for a directionless parameter. */
function directionPrefix(direction: ast.Direction): string {
	return direction === 'none' ? '' : `${direction} `;
}

/** Renders a syntactic type node, for signatures where no resolved type exists; `elide` writes `…` for arguments. */
function typeText(node: ast.TypeNode, elide: boolean): string {
	const inner = (full: () => string): string => (elide ? '…' : full());
	const list = (types: readonly ast.TypeNode[]): string => types.map((type) => typeText(type, elide)).join(', ');
	switch (node.kind) {
		case 'BaseType': {
			const { size } = node;
			return size ? `${node.name}<${inner(() => exprSource(size))}>` : node.name;
		}
		case 'TypeName':
			return node.name.text;
		case 'SpecializedType':
			return `${typeText(node.base, elide)}<${inner(() => list(node.args))}>`;
		case 'HeaderStackType':
			return `${typeText(node.element, elide)}[${inner(() => exprSource(node.size))}]`;
		case 'TupleType':
			return `tuple<${inner(() => list(node.args))}>`;
		case 'ListType':
			return `list<${inner(() => typeText(node.element, elide))}>`;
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
	return typeText(node, true);
}
