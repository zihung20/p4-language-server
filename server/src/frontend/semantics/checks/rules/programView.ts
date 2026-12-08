import type { Span } from '../../../syntax/unit/lexer/token.js';
import type * as ast from '../../../syntax/ast/ast.js';
import type { BoundProgram } from '../../binder/bind.js';
import { exprPath, isShortCircuit, walk } from '../../../syntax/ast/astWalk.js';
import { widthOf, type Reference, type Sym } from '../../binder/model.js';

type PipelineRole = 'ingress' | 'egress' | 'other';

export interface ControlView {
	readonly decl: ast.ControlDecl;
	readonly name: string;
	readonly role: PipelineRole;
}

export interface IfView {
	readonly stmt: ast.IfStmt;
	readonly control?: ControlView;
	readonly ownBits: number;
	/** Bits compared by this `if` and every enclosing `if` in the same block. */
	readonly totalBits: number;
}

export interface MemberAccess {
	/** Dotted path as written, e.g. `meta.verdicts.drop`. */
	readonly path: string;
	readonly span: Span;
	readonly role: 'read' | 'write';
}

/**
 * One unit as pack rules see it: controls with their pipeline role, nested
 * `if` widths, member accesses. It hands out the analyser's own AST nodes and
 * symbols, so rules must only read them.
 */
export class ProgramView {
	private readonly referenceAt = new Map<number, Reference>();
	readonly controls: readonly ControlView[];

	constructor(readonly bound: BoundProgram) {
		for (const reference of bound.names.references) {
			this.referenceAt.set(reference.span.start, reference);
		}
		const roles = pipelineRoles(bound.program);
		const controlDecls = bound.program.declarations.filter(
			(decl): decl is ast.ControlDecl => decl.kind === 'ControlDecl'
		);
		this.controls = controlDecls.map((decl) => ({
			decl,
			name: decl.name.text,
			role: roles.get(decl.name.text) ?? 'other'
		}));
	}

	symbolAt(span: Span): Sym | undefined {
		return this.referenceAt.get(span.start)?.symbol;
	}

	/** True for spans in user files, as opposed to library and pack files. */
	isUserCode(span: Span): boolean {
		const file = this.bound.unit.map.fileAt(span.start);
		return file !== undefined && !file.isLibrary;
	}

	ifs(): IfView[] {
		const ifs: IfView[] = [];
		for (const control of this.controls) {
			if (control.decl.body) {
				this.collectIfs(control.decl.body, control, 0, ifs);
			}
		}
		return ifs;
	}

	memberAccesses(control: ControlView): MemberAccess[] {
		const accesses: MemberAccess[] = [];
		walk(control.decl, (node) => {
			if (node.kind !== 'MemberExpr') {
				return;
			}
			const role = this.referenceAt.get(node.member.span.start)?.role === 'write' ? 'write' : 'read';
			const path = exprPath(node);
			// Indexed paths (`h.stack[0].f`) are left out: rules compare plain field paths.
			if (path && !path.includes('[')) {
				accesses.push({ path, span: node.span, role });
			}
		});
		return accesses;
	}

	/** Bits a condition compares: the wider operand of each comparison, summed over `&&`, `||` and `!`. */
	comparedBits(expr: ast.Expr): number {
		if (isShortCircuit(expr)) {
			return this.comparedBits(expr.left) + this.comparedBits(expr.right);
		}
		if (expr.kind === 'BinaryExpr' && COMPARISONS.has(expr.operator)) {
			return Math.max(this.exprWidth(expr.left), this.exprWidth(expr.right));
		}
		if (expr.kind === 'UnaryExpr' && expr.operator === '!') {
			return this.comparedBits(expr.operand);
		}
		if (expr.kind === 'ParenExpr') {
			return this.comparedBits(expr.inner);
		}
		return this.exprWidth(expr);
	}

	exprWidth(expr: ast.Expr): number {
		const nameSpan = nameSpanOf(expr);
		const type = nameSpan ? this.symbolAt(nameSpan)?.type : undefined;
		if (type === undefined) {
			return 0;
		}
		if (type.kind === 'bool') {
			return 1;
		}
		return widthOf(type) ?? 0;
	}

	private collectIfs(stmt: ast.AnyNode, control: ControlView, outerBits: number, ifs: IfView[]): void {
		if (stmt.kind === 'IfStmt') {
			const ownBits = this.comparedBits(stmt.condition);
			const totalBits = outerBits + ownBits;
			ifs.push({ stmt, control, ownBits, totalBits });
			this.collectIfs(stmt.then, control, totalBits, ifs);
			if (stmt.otherwise) {
				this.collectIfs(stmt.otherwise, control, totalBits, ifs);
			}
			return;
		}
		if (stmt.kind === 'BlockStmt') {
			for (const inner of stmt.statements) {
				this.collectIfs(inner, control, outerBits, ifs);
			}
		}
	}
}

const COMPARISONS: ReadonlySet<string> = new Set(['==', '!=', '<', '>', '<=', '>=']);

/**
 * Pipeline roles from package instantiations: an argument `MyIngress()` passed
 * where the package expects a parameter whose type is named like `Ingress`
 * makes `MyIngress` the ingress control. Parsers, deparsers and checksum
 * controls are left as `other`.
 */
function pipelineRoles(program: ast.Program): Map<string, PipelineRole> {
	const packages = new Map<string, ast.PackageDecl>();
	walk(program, (node) => {
		if (node.kind === 'PackageDecl') {
			packages.set(node.name.text, node);
		}
	});
	const roles = new Map<string, PipelineRole>();
	walk(program, (node) => {
		if (node.kind !== 'InstantiationDecl') {
			return;
		}
		const packageDecl = packages.get(typeName(node.type));
		if (!packageDecl) {
			return;
		}
		node.args.forEach((arg, index) => {
			const control = constructedName(arg.value);
			const param = packageDecl.params[index];
			if (control && param) {
				roles.set(control, roleOfType(typeName(param.type)));
			}
		});
	});
	return roles;
}

function roleOfType(name: string): PipelineRole {
	const lower = name.toLowerCase();
	if (/parser|deparser|checksum/.test(lower)) {
		return 'other';
	}
	if (lower.includes('ingress')) {
		return 'ingress';
	}
	if (lower.includes('egress')) {
		return 'egress';
	}
	return 'other';
}

function typeName(node: ast.TypeNode): string {
	if (node.kind === 'TypeName') {
		return node.name.text;
	}
	if (node.kind === 'SpecializedType') {
		return typeName(node.base);
	}
	return '';
}

function constructedName(expr: ast.Expr | undefined): string | undefined {
	if (expr?.kind !== 'CallExpr') {
		return undefined;
	}
	return expr.callee.kind === 'NameExpr' ? expr.callee.name.text : undefined;
}

/** The span of the name an expression refers to: `x` in `x`, `f` in `hdr.f`. */
function nameSpanOf(expr: ast.Expr): Span | undefined {
	if (expr.kind === 'MemberExpr') {
		return expr.member.span;
	}
	if (expr.kind === 'NameExpr') {
		return expr.name.span;
	}
	return undefined;
}
