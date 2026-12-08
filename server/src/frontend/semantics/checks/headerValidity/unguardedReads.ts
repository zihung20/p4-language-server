import type { P4Problem } from '../../problems/codes.js';
import type { Span } from '../../../syntax/unit/lexer/token.js';
import type * as ast from '../../../syntax/ast/ast.js';
import { childExpressions, exprPath, isMethodCall, isShortCircuit } from '../../../syntax/ast/astWalk.js';
import type { BoundProgram } from '../../binder/bind.js';
import { isHeaderType, lookup, scopeAt } from '../../binder/model.js';
import { guardFacts, type EqualityFacts, type Validity, type ValidityMap } from './guards.js';
import type { ParsedHeaders } from './parsedHeaders.js';
import { selectEquality, type SelectGuards } from './selectGuards.js';

const BUILTIN_HEADER_METHODS: ReadonlySet<string> = new Set([
	'isValid',
	'setValid',
	'setInvalid',
	'minSizeInBits',
	'minSizeInBytes',
	'maxSizeInBits',
	'maxSizeInBytes'
]);

/**
 * Reports reads of header fields where the header may be invalid, once per
 * header per control. The control body is checked first; each action is then
 * checked under the validity at the `apply()` of the tables that list it.
 */
export function checkUnguardedReads(
	control: ast.ControlDecl,
	bound: BoundProgram,
	parsed: ParsedHeaders,
	selects: SelectGuards,
	problems: P4Problem[]
): void {
	const conditional = new Set([...parsed.onSomePath].filter((header) => !parsed.onEveryPath.has(header)));
	if (!control.body || conditional.size === 0) {
		return;
	}

	const headersParam = headersParameterName(control, bound);
	const equality = selectEquality(selects, control, headersParam);
	const checker = new ReadChecker(conditional, headersParam, parsed.firstExtract, equality, problems);
	const initial = new Map<string, Validity>([...conditional].map((header) => [header, 'maybe']));
	checker.visitStmt(control.body, initial);

	for (const action of control.locals) {
		if (action.kind !== 'ActionDecl' || !action.body) {
			continue;
		}
		const entry = checker.actionEntryState(action.name.text, control, initial);
		if (entry) {
			checker.visitStmt(action.body, entry);
		}
	}
}

/** Walks statements carrying what is known about each conditional header. */
class ReadChecker {
	private readonly reported = new Set<string>();
	private readonly validityAtApply = new Map<string, ValidityMap[]>();
	/** What the parsers call their headers parameter, as the first part of each parsed path. */
	private readonly parserHeadersParams: Set<string>;

	constructor(
		private readonly conditional: ReadonlySet<string>,
		private readonly headersParam: string | undefined,
		/** Where each header is first extracted, for the "related" location. */
		private readonly firstExtract: ReadonlyMap<string, Span>,
		private readonly equality: EqualityFacts,
		private readonly problems: P4Problem[]
	) {
		this.parserHeadersParams = new Set([...conditional].map((path) => path.split('.')[0]!));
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
				const facts = guardFacts(stmt.condition, this.equality);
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
		const listsAction = (table: ast.TableDecl): boolean =>
			table.properties.some(
				(p) => p.kind === 'ActionsProperty' && p.actions.some((ref) => ref.name.text === actionName)
			);
		const states = control.locals.flatMap((local) =>
			local.kind === 'TableDecl' && listsAction(local) ? (this.validityAtApply.get(local.name.text) ?? []) : []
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
			const facts = guardFacts(expr.condition, this.equality);
			this.visitExpr(expr.whenTrue, this.narrow(known, facts.whenTrue));
			return this.visitExpr(expr.whenFalse, this.narrow(known, facts.whenFalse));
		}
		if (expr.kind === 'MemberExpr') {
			const base = exprPath(expr.object);
			if (base) {
				this.checkRead(base, expr.member, expr.span, known);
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
				this.validityAtApply.set(table, [...(this.validityAtApply.get(table) ?? []), known]);
			}
		}
		// An `isValid()` among the arguments vouches for the other arguments.
		const argumentKnown = call.args.reduce(
			(narrowed, arg) => this.narrow(narrowed, guardFacts(arg.value, this.equality).whenTrue),
			known
		);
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
			const facts = guardFacts(expr.left, this.equality);
			const rightRunsWhen = expr.operator === '&&' ? facts.whenTrue : facts.whenFalse;
			return this.visitCondition(expr.right, this.narrow(known, rightRunsWhen));
		}
		this.visitExpr(expr, known);
	}

	private checkRead(base: string, member: ast.Name, span: Span, known: ValidityMap): void {
		const header = this.toParserPath(base);
		if (!header || BUILTIN_HEADER_METHODS.has(member.text) || this.reported.has(header)) {
			return;
		}
		if ((known.get(header) ?? 'maybe') !== 'maybe') {
			return;
		}
		this.reported.add(header);
		const extractSpan = this.firstExtract.get(header);
		this.problems.push({
			span,
			message: `\`${base}\` is only valid on some parser paths, so \`.${member.text}\` may read uninitialised data here. Guard it with \`if (${base}.isValid())\`.`,
			code: 'unguarded-header-read',
			...(extractSpan ? { related: { span: extractSpan, message: `\`${header}\` is extracted here` } } : {})
		});
	}

	private narrow(known: ValidityMap, facts: ValidityMap): ValidityMap {
		if (facts.size === 0) {
			return known;
		}
		const next = new Map(known);
		for (const [path, validity] of facts) {
			const header = this.toParserPath(path);
			if (header) {
				next.set(header, validity);
			}
		}
		return next;
	}

	/** A path written against this control's parameter, as the parser's header path. */
	private toParserPath(path: string): string | undefined {
		const [param, ...members] = path.split('.');
		if (param !== this.headersParam || members.length === 0) {
			return undefined;
		}
		const candidates = [...this.parserHeadersParams].map((parserParam) => [parserParam, ...members].join('.'));
		return candidates.find((candidate) => this.conditional.has(candidate));
	}
}

/** The parameter carrying the headers struct: the struct whose members are headers. */
function headersParameterName(control: ast.ControlDecl, bound: BoundProgram): string | undefined {
	const scope = scopeAt(bound.names.unitScope, control.span.start + 1);
	const isHeadersStruct = (typeName: string): boolean => {
		const symbol = lookup(scope, typeName) ?? lookup(bound.names.unitScope, typeName);
		return symbol?.kind === 'struct' && (symbol.memberOrder ?? []).some((field) => isHeaderType(field.type));
	};
	const headersParam = control.params.find(
		(param) => param.type.kind === 'TypeName' && isHeadersStruct(param.type.name.text)
	);
	return headersParam?.name.text;
}
