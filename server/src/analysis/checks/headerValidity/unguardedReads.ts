import type { Problem } from '../../../common/problem.js';
import type { Span } from '../../../lexer/token.js';
import type * as ast from '../../../parser/ast/index.js';
import { childExpressions, exprPath, isMethodCall, isShortCircuit, walk } from '../../../parser/astWalk.js';
import type { Analysis } from '../../analyzer.js';
import { isHeaderType, lookup, scopeAt } from '../../model.js';
import { guardFacts, type Validity, type ValidityMap } from './guards.js';
import type { ParsedHeaders } from './parsedHeaders.js';

const BUILTIN_HEADER_METHODS: ReadonlySet<string> = new Set([
	'isValid',
	'setValid',
	'setInvalid',
	'minSizeInBits',
	'minSizeInBytes',
	'maxSizeInBits',
	'maxSizeInBytes'
]);

/** Every header path that some `h.setValid()` call makes valid. */
export function collectSetValidTargets(program: ast.Program): Set<string> {
	const targets = new Set<string>();
	walk(program, (node) => {
		if (!isMethodCall(node, 'setValid')) {
			return;
		}
		const path = exprPath(node.callee.object);
		if (path) {
			targets.add(path);
		}
	});
	return targets;
}

/**
 * Reports reads of header fields where the header may be invalid, once per
 * header per control. The control body is checked first; each action is then
 * checked under the validity at the `apply()` of the tables that list it.
 */
export function checkUnguardedReads(control: ast.ControlDecl, analysis: Analysis, parsed: ParsedHeaders, problems: Problem[]): void {
	const conditional = new Set([...parsed.maybe].filter((header) => !parsed.always.has(header)));
	if (!control.body || conditional.size === 0) {
		return;
	}

	const reads = new ReadChecker(conditional, headersParameterName(control, analysis), parsed, problems);
	const initial = new Map<string, Validity>([...conditional].map((header) => [header, 'maybe']));
	reads.visitStmt(control.body, initial);

	for (const local of control.locals) {
		if (local.kind !== 'ActionDecl' || !local.body) {
			continue;
		}
		const entry = reads.actionEntryState(local.name.text, control, initial);
		if (entry) {
			reads.visitStmt(local.body, entry);
		}
	}
}

/** Walks statements carrying what is known about each conditional header. */
class ReadChecker {
	private readonly reported = new Set<string>();
	/** Validity at each `t.apply()`, by table name. */
	private readonly applyStates = new Map<string, ValidityMap[]>();
	private readonly parserPrefixes: Set<string>;

	constructor(
		private readonly conditional: ReadonlySet<string>,
		private readonly localPrefix: string | undefined,
		private readonly parsed: ParsedHeaders,
		private readonly problems: Problem[]
	) {
		this.parserPrefixes = new Set([...conditional].map((path) => path.split('.')[0]!));
	}

	visitStmt(stmt: ast.Stmt, known: ValidityMap): void {
		switch (stmt.kind) {
			case 'BlockStmt':
				for (const inner of stmt.statements) {
					this.visitStmt(inner, known);
				}
				return;
			case 'AssignStmt':
				this.visitExpr(stmt.value, known);
				return this.visitExpr(stmt.target, known);
			case 'CallStmt':
				return this.visitExpr(stmt.call, known);
			case 'IfStmt': {
				this.visitCondition(stmt.condition, known);
				const facts = guardFacts(stmt.condition);
				this.visitStmt(stmt.then, this.narrow(known, facts.whenTrue));
				if (stmt.otherwise) {
					this.visitStmt(stmt.otherwise, this.narrow(known, facts.whenFalse));
				}
				return;
			}
			case 'SwitchStmt':
				this.visitExpr(stmt.subject, known);
				for (const switchCase of stmt.cases) {
					if (switchCase.body) {
						this.visitStmt(switchCase.body, known);
					}
				}
				return;
			case 'VarDecl':
				if (stmt.init) {
					this.visitExpr(stmt.init, known);
				}
				return;
			case 'ReturnStmt':
				if (stmt.value) {
					this.visitExpr(stmt.value, known);
				}
				return;
			default:
				return;
		}
	}

	/** The join over every table listing the action, at each table's `apply()`; undefined if none does. */
	actionEntryState(actionName: string, control: ast.ControlDecl, initial: ValidityMap): ValidityMap | undefined {
		const lists = (table: ast.TableDecl): boolean =>
			table.properties.some((p) => p.kind === 'ActionsProperty' && p.actions.some((ref) => ref.name.text === actionName));
		const states = control.locals.flatMap((local) =>
			local.kind === 'TableDecl' && lists(local) ? (this.applyStates.get(local.name.text) ?? []) : []
		);
		if (states.length === 0) {
			return undefined;
		}
		const joined = new Map(initial);
		for (const header of this.conditional) {
			joined.set(header, states.every((state) => state.get(header) === 'valid') ? 'valid' : 'maybe');
		}
		return joined;
	}

	private visitExpr(expr: ast.Expr, known: ValidityMap): void {
		if (expr.kind === 'CallExpr') {
			return this.visitCall(expr, known);
		}
		if (expr.kind === 'TernaryExpr') {
			// Only one arm runs, so each is checked under its own narrowing.
			this.visitCondition(expr.condition, known);
			const facts = guardFacts(expr.condition);
			this.visitExpr(expr.whenTrue, this.narrow(known, facts.whenTrue));
			return this.visitExpr(expr.whenFalse, this.narrow(known, facts.whenFalse));
		}
		if (expr.kind === 'MemberExpr') {
			const base = exprPath(expr.object);
			if (base) {
				this.record(base, expr.member, expr.span, known);
			}
		}
		for (const child of childExpressions(expr)) {
			this.visitExpr(child, known);
		}
	}

	private visitCall(call: ast.CallExpr, known: ValidityMap): void {
		if (isMethodCall(call, 'apply')) {
			const table = exprPath(call.callee.object);
			if (table && !table.includes('.')) {
				this.applyStates.set(table, [...(this.applyStates.get(table) ?? []), known]);
			}
		}
		// An `isValid()` among the arguments vouches for the other arguments.
		const argumentKnown = call.args.reduce((k, arg) => this.narrow(k, guardFacts(arg.value).whenTrue), known);
		this.visitExpr(call.callee, known);
		for (const arg of call.args) {
			this.visitExpr(arg.value, argumentKnown);
		}
	}

	/** Short-circuit: the right of `a && b` only runs when `a` held, so it is checked under `a`'s facts. */
	private visitCondition(expr: ast.Expr, known: ValidityMap): void {
		if (expr.kind === 'ParenExpr') {
			return this.visitCondition(expr.inner, known);
		}
		if (expr.kind === 'UnaryExpr' && expr.operator === '!') {
			return this.visitCondition(expr.operand, known);
		}
		if (isShortCircuit(expr)) {
			this.visitCondition(expr.left, known);
			const facts = guardFacts(expr.left);
			return this.visitCondition(expr.right, this.narrow(known, expr.operator === '&&' ? facts.whenTrue : facts.whenFalse));
		}
		this.visitExpr(expr, known);
	}

	private record(base: string, member: ast.Name, span: Span, known: ValidityMap): void {
		const header = this.translate(base);
		if (!header || BUILTIN_HEADER_METHODS.has(member.text) || this.reported.has(header)) {
			return;
		}
		if ((known.get(header) ?? 'maybe') !== 'maybe') {
			return;
		}
		this.reported.add(header);
		const related = this.parsed.firstExtract.get(header);
		this.problems.push({
			span,
			message: `\`${base}\` is only valid on some parser paths, so \`.${member.text}\` may read uninitialised data here. Guard it with \`if (${base}.isValid())\`.`,
			severity: 'warning',
			code: 'unguarded-header-read',
			...(related ? { related: { span: related, message: `\`${header}\` is extracted here` } } : {})
		});
	}

	private narrow(known: ValidityMap, facts: ValidityMap): ValidityMap {
		if (facts.size === 0) {
			return known;
		}
		const next = new Map(known);
		for (const [path, validity] of facts) {
			const header = this.translate(path);
			if (header) {
				next.set(header, validity);
			}
		}
		return next;
	}

	/** A path written against this control's parameter, as the parser's header path. */
	private translate(path: string): string | undefined {
		const [head, ...rest] = path.split('.');
		if (head !== this.localPrefix || rest.length === 0) {
			return undefined;
		}
		return [...this.parserPrefixes].map((prefix) => [prefix, ...rest].join('.')).find((candidate) => this.conditional.has(candidate));
	}
}

/** The parameter carrying the headers struct: the struct whose members are headers. */
function headersParameterName(control: ast.ControlDecl, analysis: Analysis): string | undefined {
	const scope = scopeAt(analysis.bound.unitScope, control.span.start + 1);
	const isHeadersStruct = (typeName: string): boolean => {
		const symbol = lookup(scope, typeName) ?? lookup(analysis.bound.unitScope, typeName);
		return symbol?.kind === 'struct' && (symbol.memberOrder ?? []).some((field) => isHeaderType(field.type));
	};
	return control.params.find((p) => p.type.kind === 'TypeName' && isHeadersStruct(p.type.name.text))?.name.text;
}
