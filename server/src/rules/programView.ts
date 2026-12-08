import type { Span } from '../lexer/token.js';
import type * as ast from '../parser/ast/index.js';
import type { Analysis } from '../analysis/analyzer.js';
import { exprPath, isShortCircuit, walk } from '../parser/astWalk.js';
import { widthOf, type Reference, type Sym } from '../analysis/model.js';

type PipelineRole = 'ingress' | 'egress' | 'other';

export interface ControlView {
	readonly decl: ast.ControlDecl;
	readonly name: string;
	readonly role: PipelineRole;
}

export interface IfView {
	readonly stmt: ast.IfStmt;
	readonly control?: ControlView;
	/** Bits compared by this `if`'s own condition. */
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

	constructor(readonly analysis: Analysis) {
		for (const reference of analysis.bound.references) {
			this.referenceAt.set(reference.span.start, reference);
		}
		const roles = pipelineRoles(analysis.program);
		this.controls = analysis.program.declarations
			.filter((d): d is ast.ControlDecl => d.kind === 'ControlDecl')
			.map((decl) => ({ decl, name: decl.name.text, role: roles.get(decl.name.text) ?? 'other' }));
	}

	symbolAt(span: Span): Sym | undefined {
		return this.referenceAt.get(span.start)?.symbol;
	}

	/** True for spans in user files, as opposed to library and pack files. */
	isUserCode(span: Span): boolean {
		const file = this.analysis.map.fileAt(span.start);
		return file !== undefined && !file.isLibrary;
	}

	ifs(): IfView[] {
		const out: IfView[] = [];
		for (const control of this.controls) {
			if (control.decl.body) {
				this.collectIfs(control.decl.body, control, 0, out);
			}
		}
		return out;
	}

	memberAccesses(control: ControlView): MemberAccess[] {
		const out: MemberAccess[] = [];
		walk(control.decl, (node) => {
			if (node.kind !== 'MemberExpr') {
				return;
			}
			const role = this.referenceAt.get(node.member.span.start)?.role === 'write' ? 'write' : 'read';
			const path = exprPath(node);
			// Indexed paths (`h.stack[0].f`) are left out: rules compare plain field paths.
			if (path && !path.includes('[')) {
				out.push({ path, span: node.span, role });
			}
		});
		return out;
	}

	/** Bits a condition compares: the wider operand of each comparison, summed over `&&`, `||` and `!`. */
	comparedBits(expr: ast.Expr): number {
		if (isShortCircuit(expr)) {
			return this.comparedBits(expr.left) + this.comparedBits(expr.right);
		}
		if (expr.kind === 'BinaryExpr' && COMPARISONS.has(expr.operator)) {
			return Math.max(this.widthOf(expr.left), this.widthOf(expr.right));
		}
		if (expr.kind === 'UnaryExpr' && expr.operator === '!') {
			return this.comparedBits(expr.operand);
		}
		if (expr.kind === 'ParenExpr') {
			return this.comparedBits(expr.inner);
		}
		return this.widthOf(expr);
	}

	widthOf(expr: ast.Expr): number {
		const nameSpan = nameSpanOf(expr);
		const type = nameSpan ? this.symbolAt(nameSpan)?.type : undefined;
		if (type?.kind === 'bool') {
			return 1;
		}
		return (type && widthOf(type)) ?? 0;
	}

	private collectIfs(stmt: ast.AnyNode, control: ControlView, outerBits: number, out: IfView[]): void {
		if (stmt.kind === 'IfStmt') {
			const ownBits = this.comparedBits(stmt.condition);
			const totalBits = outerBits + ownBits;
			out.push({ stmt, control, ownBits, totalBits });
			this.collectIfs(stmt.then, control, totalBits, out);
			if (stmt.otherwise) {
				this.collectIfs(stmt.otherwise, control, totalBits, out);
			}
			return;
		}
		if (stmt.kind === 'BlockStmt') {
			for (const s of stmt.statements) {
				this.collectIfs(s, control, outerBits, out);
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
		const pkg = packages.get(typeName(node.type));
		if (!pkg) {
			return;
		}
		node.args.forEach((arg, index) => {
			const control = constructedName(arg.value);
			const param = pkg.params[index];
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
