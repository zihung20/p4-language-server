import type { Span } from '../lexer/token.js';
import type * as ast from '../parser/ast.js';
import type { Analysis } from './analyzer.js';
import { buildParserGraph, enumeratePaths, exprPath, type ParserGraph } from './parserGraph.js';
import { isHeaderType, lookup, scopeAt, type Scope, type Sym } from './model.js';

export interface ValidityDiagnostic {
	readonly span: Span;
	readonly message: string;
	readonly severity: 'warning' | 'hint';
	readonly code: string;
	/** Related location, e.g. where the header is parsed. */
	readonly related?: { span: Span; message: string };
}

/** Where a header sits in the three-state validity lattice at a program point. */
type Validity = 'valid' | 'invalid' | 'maybe';

interface EmitSite {
	readonly path: string;
	readonly span: Span;
	readonly index: number;
}

/**
 * Checks that parsed headers survive to the wire, and that header fields are
 * only read where the header is known to be valid.
 *
 * The two mistakes this catches are the ones that cost the most time in
 * practice, because neither produces a compiler error and neither is visible in
 * the code: a header parsed but left out of the deparser is silently stripped
 * from the outgoing packet, and a field read from an invalid header returns
 * whatever happened to be in the buffer.
 */
export function checkHeaderValidity(analysis: Analysis): ValidityDiagnostic[] {
	const diagnostics: ValidityDiagnostic[] = [];

	const parsers = analysis.program.declarations.filter(
		(d): d is ast.ParserDecl => d.kind === 'ParserDecl'
	);
	const controls = analysis.program.declarations.filter(
		(d): d is ast.ControlDecl => d.kind === 'ControlDecl'
	);
	if (parsers.length === 0) return diagnostics;

	const graphs = parsers.map(buildParserGraph);
	const parsed = collectParsedHeaders(graphs);
	if (parsed.always.size === 0 && parsed.maybe.size === 0) return diagnostics;

	const deparser = findDeparser(controls);
	const setValid = collectSetValidTargets(analysis);

	if (deparser) {
		checkEmitCoverage(deparser, parsed, setValid, diagnostics);
		checkEmitOrder(deparser, graphs, diagnostics);
	}

	for (const control of controls) {
		if (control === deparser?.decl) continue;
		checkUnguardedReads(control, analysis, parsed, setValid, diagnostics);
	}

	return diagnostics;
}

// ------------------------------------------------------------------- parsing

interface ParsedHeaders {
	/** Extracted on every path that reaches `accept`. */
	readonly always: Set<string>;
	/** Extracted on at least one such path. */
	readonly maybe: Set<string>;
	/** Where each header is first extracted, for the "related" location. */
	readonly firstExtract: Map<string, Span>;
}

function collectParsedHeaders(graphs: readonly ParserGraph[]): ParsedHeaders {
	const always = new Set<string>();
	const maybe = new Set<string>();
	const firstExtract = new Map<string, Span>();

	for (const graph of graphs) {
		for (const node of graph.order) {
			for (const site of node.extracts) {
				if (!firstExtract.has(site.path)) firstExtract.set(site.path, site.span);
			}
		}

		const acceptingPaths = enumeratePaths(graph).filter((path) => path[path.length - 1] === 'accept');
		if (acceptingPaths.length === 0) continue;

		let intersection: Set<string> | undefined;

		for (const path of acceptingPaths) {
			const onPath = new Set<string>();
			for (const stateName of path) {
				const state = graph.states.get(stateName);
				for (const site of state?.extracts ?? []) {
					onPath.add(site.path);
					maybe.add(site.path);
				}
			}
			if (intersection === undefined) {
				intersection = onPath;
			} else {
				for (const header of [...intersection]) {
					if (!onPath.has(header)) intersection.delete(header);
				}
			}
		}

		for (const header of intersection ?? []) always.add(header);
	}

	return { always, maybe, firstExtract };
}

// ----------------------------------------------------------------- deparser

interface Deparser {
	readonly decl: ast.ControlDecl;
	readonly emits: EmitSite[];
}

/**
 * Finds the deparser: the control that takes a `packet_out`.
 *
 * This is how every architecture marks its deparser -- v1model's `MyDeparser`,
 * PSA's `*Deparser`, PNA's -- so it needs no per-architecture knowledge.
 */
function findDeparser(controls: readonly ast.ControlDecl[]): Deparser | undefined {
	for (const control of controls) {
		const takesPacketOut = control.params.some((param) => {
			const type = param.type;
			return type.kind === 'TypeName' && type.name.text === 'packet_out';
		});
		if (!takesPacketOut || !control.body) continue;
		return { decl: control, emits: collectEmits(control.body) };
	}
	return undefined;
}

function collectEmits(body: ast.BlockStmt): EmitSite[] {
	const emits: EmitSite[] = [];

	const visitExpr = (expr: ast.Expr): void => {
		if (expr.kind === 'CallExpr' && expr.callee.kind === 'MemberExpr'
			&& expr.callee.member.text === 'emit') {
			const first = expr.args[0]?.value;
			const path = first ? exprPath(first) : undefined;
			if (first && path) emits.push({ path, span: first.span, index: emits.length });
		}
	};

	const visitStmt = (stmt: ast.Stmt): void => {
		switch (stmt.kind) {
			case 'CallStmt': visitExpr(stmt.call); break;
			case 'BlockStmt': for (const inner of stmt.statements) visitStmt(inner); break;
			case 'IfStmt':
				visitStmt(stmt.then);
				if (stmt.otherwise) visitStmt(stmt.otherwise);
				break;
			default: break;
		}
	};

	for (const stmt of body.statements) visitStmt(stmt);
	return emits;
}

function checkEmitCoverage(
	deparser: Deparser,
	parsed: ParsedHeaders,
	setValid: Set<string>,
	diagnostics: ValidityDiagnostic[]
): void {
	const emitted = new Set(deparser.emits.map((emit) => emit.path));

	// A header emitted as part of a whole struct (`packet.emit(hdr)`) covers all
	// of its members, which is legal and common in PSA programs.
	const emitsWholeStruct = deparser.emits.some((emit) => !emit.path.includes('.'));

	if (!emitsWholeStruct) {
		for (const header of parsed.maybe) {
			if (emitted.has(header)) continue;
			const span = parsed.firstExtract.get(header);
			if (!span) continue;
			// Reported where the header is parsed, since that is the line the reader
			// is looking at, with a pointer to the deparser, where the fix goes.
			diagnostics.push({
				span,
				message:
					`\`${header}\` is parsed but never emitted by \`${deparser.decl.name.text}\`. ` +
					`It will be stripped from the outgoing packet.`,
				severity: 'warning',
				code: 'header-not-emitted',
				related: {
					span: deparser.decl.body?.span ?? deparser.decl.name.span,
					message: `add \`packet.emit(${header});\` here`
				}
			});
		}
	}

	for (const emit of deparser.emits) {
		if (parsed.maybe.has(emit.path) || setValid.has(emit.path)) continue;
		if (!emit.path.includes('.')) continue; // a whole-struct emit
		diagnostics.push({
			span: emit.span,
			message:
				`\`${emit.path}\` is emitted but never extracted or made valid, ` +
				`so this emit never writes anything.`,
			severity: 'warning',
			code: 'dead-emit'
		});
	}
}

/**
 * Compares emit order against the order the parser extracts headers in.
 *
 * The deparser writes headers in the order it emits them, so an emit order that
 * contradicts the parse order produces a packet whose headers are in the wrong
 * place on the wire -- valid P4, and silently wrong.
 */
function checkEmitOrder(
	deparser: Deparser,
	graphs: readonly ParserGraph[],
	diagnostics: ValidityDiagnostic[]
): void {
	const emitIndex = new Map<string, number>();
	deparser.emits.forEach((emit, index) => {
		if (!emitIndex.has(emit.path)) emitIndex.set(emit.path, index);
	});

	for (const graph of graphs) {
		for (const path of enumeratePaths(graph)) {
			const sequence: string[] = [];
			for (const stateName of path) {
				for (const site of graph.states.get(stateName)?.extracts ?? []) {
					sequence.push(site.path);
				}
			}

			for (let i = 1; i < sequence.length; i++) {
				const earlier = sequence[i - 1]!;
				const later = sequence[i]!;
				const earlierEmit = emitIndex.get(earlier);
				const laterEmit = emitIndex.get(later);
				if (earlierEmit === undefined || laterEmit === undefined) continue;
				if (earlierEmit <= laterEmit) continue;

				const emit = deparser.emits.find((e) => e.path === later);
				if (!emit) continue;
				diagnostics.push({
					span: emit.span,
					message:
						`\`${later}\` is emitted before \`${earlier}\`, but the parser extracts ` +
						`\`${earlier}\` first. The headers will be written to the packet in the wrong order.`,
					severity: 'warning',
					code: 'emit-order'
				});
				return; // one report per deparser is enough to make the point
			}
		}
	}
}

// --------------------------------------------------------- unguarded reads

function collectSetValidTargets(analysis: Analysis): Set<string> {
	const targets = new Set<string>();

	const visit = (node: ast.AnyNode): void => {
		if (node.kind === 'CallExpr') {
			const call = node as ast.CallExpr;
			if (call.callee.kind === 'MemberExpr' && call.callee.member.text === 'setValid') {
				const path = exprPath(call.callee.object);
				if (path) targets.add(path);
			}
		}
		for (const value of Object.values(node)) {
			if (Array.isArray(value)) {
				for (const element of value) {
					if (isAstNode(element)) visit(element);
				}
			} else if (isAstNode(value)) {
				visit(value);
			}
		}
	};

	visit(analysis.program);
	return targets;
}

function isAstNode(value: unknown): value is ast.AnyNode {
	return (
		typeof value === 'object' &&
		value !== null &&
		typeof (value as { kind?: unknown }).kind === 'string' &&
		typeof (value as { span?: unknown }).span === 'object'
	);
}

/**
 * Reports reads of header fields on paths where the header may be invalid.
 *
 * Walks the control's statements carrying a validity map, narrowing it inside
 * `if (h.isValid())` and widening it back at the join.
 *
 * Three things keep this quiet enough to leave switched on:
 *
 *  - Only headers the parser leaves *conditionally* valid are considered, so a
 *    program that always extracts a header produces nothing.
 *  - An `isValid()` passed as a call argument guards the call's other
 *    arguments. This is exactly the shape of `update_checksum(hdr.ipv4.isValid(),
 *    { ...every ipv4 field... }, ...)`, which would otherwise produce a warning
 *    per field of the header.
 *  - An action body is analysed under the validity state at the sites that can
 *    invoke it, rather than under no assumptions at all. An action called only
 *    from a table applied inside `if (hdr.ipv4.isValid())` is therefore clean.
 *
 * What remains is reported once per header per control, at the first offending
 * read, because the second read of the same invalid header is the same bug.
 */
function checkUnguardedReads(
	control: ast.ControlDecl,
	analysis: Analysis,
	parsed: ParsedHeaders,
	setValid: Set<string>,
	diagnostics: ValidityDiagnostic[]
): void {
	if (!control.body) return;
	void setValid;

	const conditional = new Set<string>();
	for (const header of parsed.maybe) {
		if (!parsed.always.has(header)) conditional.add(header);
	}
	if (conditional.size === 0) return;

	// Header paths are written relative to the parameter name in each control,
	// which need not match the parser's. Translate through the parameter that
	// carries the headers struct.
	const localPrefix = headersParameterName(control, analysis);
	const parserPrefixes = new Set([...conditional].map((path) => path.split('.')[0]!));
	const translate = (path: string): string | undefined => {
		const [head, ...rest] = path.split('.');
		if (head === undefined || rest.length === 0) return undefined;
		if (head !== localPrefix) return undefined;
		for (const prefix of parserPrefixes) {
			const candidate = [prefix, ...rest].join('.');
			if (conditional.has(candidate)) return candidate;
		}
		return undefined;
	};

	/** `known` with `facts` applied, translated into parser-relative paths. */
	const narrow = (
		known: Map<string, Validity>,
		facts: ReadonlyMap<string, Validity>
	): Map<string, Validity> => {
		const next = new Map(known);
		for (const [path, validity] of facts) {
			const canonical = translate(path);
			if (canonical) next.set(canonical, validity);
		}
		return next;
	};

	const reported = new Set<string>();
	/** Validity state observed at each `t.apply()` site, keyed by table name. */
	const applyStates = new Map<string, Map<string, Validity>[]>();

	const record = (base: string, member: ast.Name, span: Span, known: Map<string, Validity>): void => {
		const canonical = translate(base);
		if (!canonical) return;
		if (BUILTIN_HEADER_METHODS.has(member.text)) return;
		if ((known.get(canonical) ?? 'maybe') !== 'maybe') return;
		if (reported.has(canonical)) return;
		reported.add(canonical);

		const related = parsed.firstExtract.get(canonical);
		diagnostics.push({
			span,
			message:
				`\`${base}\` is only valid on some parser paths, so \`.${member.text}\` ` +
				`may read uninitialised data here. Guard it with \`if (${base}.isValid())\`.`,
			severity: 'warning',
			code: 'unguarded-header-read',
			...(related ? { related: { span: related, message: `\`${canonical}\` is extracted here` } } : {})
		});
	};

	const visitExpr = (expr: ast.Expr, known: Map<string, Validity>): void => {
		if (expr.kind === 'CallExpr') {
			// `t.apply()` -- remember the validity state so actions of `t` can be
			// analysed under it.
			if (expr.callee.kind === 'MemberExpr' && expr.callee.member.text === 'apply') {
				const tableName = exprPath(expr.callee.object);
				if (tableName && !tableName.includes('.')) {
					const list = applyStates.get(tableName) ?? [];
					list.push(new Map(known));
					applyStates.set(tableName, list);
				}
			}

			// An `isValid()` among the arguments vouches for the other arguments.
			let argumentKnown = known;
			for (const arg of expr.args) {
				const facts = guardFacts(arg.value).whenTrue;
				if (facts.size > 0) argumentKnown = narrow(argumentKnown, facts);
			}

			visitExpr(expr.callee, known);
			for (const arg of expr.args) visitExpr(arg.value, argumentKnown);
			return;
		}

		// `h.isValid() ? h.f : 0` guards its arms the same way an `if` does, and
		// only one of them runs, so each is visited under its own narrowing.
		if (expr.kind === 'TernaryExpr') {
			visitCondition(expr.condition, known);
			const facts = guardFacts(expr.condition);
			visitExpr(expr.whenTrue, narrow(known, facts.whenTrue));
			visitExpr(expr.whenFalse, narrow(known, facts.whenFalse));
			return;
		}

		if (expr.kind === 'MemberExpr') {
			const base = exprPath(expr.object);
			if (base) record(base, expr.member, expr.span, known);
		}

		for (const child of childExpressions(expr)) visitExpr(child, known);
	};

	/**
	 * Visits a condition under short-circuit evaluation: the right operand of
	 * `&&` only runs when the left was true, so `hdr.tcp.isValid() && hdr.tcp.srcPort == 80`
	 * reads the field under the guard it has just tested.
	 */
	const visitCondition = (expr: ast.Expr, known: Map<string, Validity>): void => {
		if (expr.kind === 'ParenExpr') return visitCondition(expr.inner, known);
		if (expr.kind === 'UnaryExpr' && expr.operator === '!') {
			return visitCondition(expr.operand, known);
		}
		if (expr.kind === 'BinaryExpr' && (expr.operator === '&&' || expr.operator === '||')) {
			visitCondition(expr.left, known);
			const facts = guardFacts(expr.left);
			const reached = expr.operator === '&&' ? facts.whenTrue : facts.whenFalse;
			return visitCondition(expr.right, narrow(known, reached));
		}
		visitExpr(expr, known);
	};

	const visitStmt = (stmt: ast.Stmt, known: Map<string, Validity>): void => {
		switch (stmt.kind) {
			case 'BlockStmt':
				for (const inner of stmt.statements) visitStmt(inner, known);
				break;

			case 'AssignStmt':
				visitExpr(stmt.value, known);
				visitExpr(stmt.target, known);
				break;

			case 'CallStmt':
				visitExpr(stmt.call, known);
				break;

			case 'IfStmt': {
				visitCondition(stmt.condition, known);
				const facts = guardFacts(stmt.condition);
				visitStmt(stmt.then, narrow(known, facts.whenTrue));
				if (stmt.otherwise) visitStmt(stmt.otherwise, narrow(known, facts.whenFalse));
				break;
			}

			case 'SwitchStmt':
				visitExpr(stmt.subject, known);
				for (const switchCase of stmt.cases) {
					if (switchCase.body) visitStmt(switchCase.body, new Map(known));
				}
				break;

			case 'VarDecl':
				if (stmt.init) visitExpr(stmt.init, known);
				break;

			case 'ReturnStmt':
				if (stmt.value) visitExpr(stmt.value, known);
				break;

			default:
				break;
		}
	};

	const initial = new Map<string, Validity>();
	for (const header of conditional) initial.set(header, 'maybe');

	visitStmt(control.body, initial);

	// Second pass: actions, under the state at the sites that reach them.
	for (const local of control.locals) {
		if (local.kind !== 'ActionDecl' || !local.body) continue;
		const entry = actionEntryState(local.name.text, control, applyStates, initial, conditional);
		if (!entry) continue;
		visitStmt(local.body, entry);
	}
}

/**
 * The validity state on entry to an action: the join over every table that
 * lists it, taken at the point each table is applied.
 *
 * An action no table reaches and nothing calls directly is dead code, and
 * returning `undefined` for it keeps the analysis from inventing a call site.
 */
function actionEntryState(
	actionName: string,
	control: ast.ControlDecl,
	applyStates: Map<string, Map<string, Validity>[]>,
	initial: Map<string, Validity>,
	conditional: Set<string>
): Map<string, Validity> | undefined {
	const states: Map<string, Validity>[] = [];

	for (const local of control.locals) {
		if (local.kind !== 'TableDecl') continue;
		const listsAction = local.properties.some(
			(property) =>
				property.kind === 'ActionsProperty' &&
				property.actions.some((ref) => ref.name.text === actionName)
		);
		if (!listsAction) continue;
		states.push(...(applyStates.get(local.name.text) ?? []));
	}

	if (states.length === 0) return undefined;

	// Join: a header counts as valid only if it is valid at every call site.
	const joined = new Map(initial);
	for (const header of conditional) {
		const allValid = states.every((state) => state.get(header) === 'valid');
		joined.set(header, allValid ? 'valid' : 'maybe');
	}
	return joined;
}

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
 * What a condition proves about header validity on each of its branches, keyed
 * by the path as written in the control.
 *
 * Both directions are carried because the useful narrowing is not always the
 * then-branch: the else of `if (!hdr.tcp.isValid())` is where the header is
 * known good.
 */
interface GuardFacts {
	readonly whenTrue: ReadonlyMap<string, Validity>;
	readonly whenFalse: ReadonlyMap<string, Validity>;
}

const NO_FACTS: GuardFacts = { whenTrue: new Map(), whenFalse: new Map() };

/**
 * Reads header validity facts out of a condition.
 *
 * `&&` proves both of its operands when true, but when false proves only what
 * both operands agree on -- knowing `a.isValid() && b.isValid()` failed does not
 * say which of the two is invalid. `||` is the mirror image. Getting this
 * asymmetry right is what lets `if (hdr.ipv4.isValid() && hdr.tcp.isValid())`
 * vouch for *both* headers inside the branch without also silencing a genuinely
 * unguarded read in its else.
 */
function guardFacts(condition: ast.Expr): GuardFacts {
	if (condition.kind === 'ParenExpr') return guardFacts(condition.inner);

	if (condition.kind === 'UnaryExpr' && condition.operator === '!') {
		const inner = guardFacts(condition.operand);
		return { whenTrue: inner.whenFalse, whenFalse: inner.whenTrue };
	}

	if (condition.kind === 'BinaryExpr' && (condition.operator === '&&' || condition.operator === '||')) {
		const left = guardFacts(condition.left);
		const right = guardFacts(condition.right);
		return condition.operator === '&&'
			? { whenTrue: union(left.whenTrue, right.whenTrue), whenFalse: agreed(left.whenFalse, right.whenFalse) }
			: { whenTrue: agreed(left.whenTrue, right.whenTrue), whenFalse: union(left.whenFalse, right.whenFalse) };
	}

	if (
		condition.kind === 'CallExpr' &&
		condition.callee.kind === 'MemberExpr' &&
		condition.callee.member.text === 'isValid'
	) {
		const path = exprPath(condition.callee.object);
		if (!path) return NO_FACTS;
		return {
			whenTrue: new Map<string, Validity>([[path, 'valid']]),
			whenFalse: new Map<string, Validity>([[path, 'invalid']])
		};
	}

	return NO_FACTS;
}

/** Everything either side proves, for when both sides hold. */
function union(
	a: ReadonlyMap<string, Validity>,
	b: ReadonlyMap<string, Validity>
): ReadonlyMap<string, Validity> {
	if (a.size === 0) return b;
	if (b.size === 0) return a;
	return new Map([...a, ...b]);
}

/** Only what both sides prove alike, for when either side may be the one holding. */
function agreed(
	a: ReadonlyMap<string, Validity>,
	b: ReadonlyMap<string, Validity>
): ReadonlyMap<string, Validity> {
	const shared = new Map<string, Validity>();
	for (const [path, validity] of a) {
		if (b.get(path) === validity) shared.set(path, validity);
	}
	return shared;
}

/** The name of the parameter carrying the headers struct in this control. */
function headersParameterName(control: ast.ControlDecl, analysis: Analysis): string | undefined {
	const scope: Scope = scopeAt(analysis.bound.fileScope, control.span.start + 1);

	for (const param of control.params) {
		if (param.type.kind !== 'TypeName') continue;
		const symbol = lookup(scope, param.type.name.text) ?? lookupGlobal(analysis, param.type.name.text);
		if (!symbol || symbol.kind !== 'struct') continue;
		// The headers struct is the one whose members are headers.
		const hasHeaderFields = (symbol.memberOrder ?? []).some((field) => isHeaderType(field.type));
		if (hasHeaderFields) return param.name.text;
	}
	return undefined;
}

function lookupGlobal(analysis: Analysis, name: string): Sym | undefined {
	return lookup(analysis.bound.fileScope, name);
}

function childExpressions(expr: ast.Expr): ast.Expr[] {
	switch (expr.kind) {
		case 'CallExpr': return [expr.callee, ...expr.args.map((a) => a.value)];
		case 'MemberExpr': return [expr.object];
		case 'IndexExpr': return [expr.array, expr.index];
		case 'SliceExpr': return [expr.value, expr.hi, expr.lo];
		case 'ParenExpr': return [expr.inner];
		case 'CastExpr': return [expr.operand];
		case 'UnaryExpr': return [expr.operand];
		case 'BinaryExpr': return [expr.left, expr.right];
		case 'TernaryExpr': return [expr.condition, expr.whenTrue, expr.whenFalse];
		case 'ListExpr': return [...expr.elements];
		case 'StructExpr': return expr.fields.map((f) => f.value);
		default: return [];
	}
}
