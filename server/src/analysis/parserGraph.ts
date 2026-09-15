import type { Span } from '../lexer/token.js';
import type * as ast from '../parser/ast.js';

export interface StateNode {
	readonly name: string;
	readonly decl: ast.ParserState;
	/** States this one can transition to, `accept` and `reject` included. */
	readonly successors: Set<string>;
	/** States that can transition here. */
	readonly predecessors: Set<string>;
	/** True when reachable from `start`. */
	reachable: boolean;
	/** True when `accept` or `reject` is reachable from here. */
	terminating: boolean;
	/** Headers extracted in this state, in extraction order. */
	readonly extracts: ExtractSite[];
}

export interface ExtractSite {
	/** Dotted path as written, e.g. `hdr.ethernet`. */
	readonly path: string;
	readonly span: Span;
	readonly expr: ast.Expr;
}

export interface TransitionEdge {
	readonly from: string;
	readonly to: string;
	readonly span: Span;
	/** The select arm that produces this edge, if any. */
	readonly selectCase?: ast.SelectCase;
}

export interface ParserGraph {
	readonly decl: ast.ParserDecl;
	readonly states: Map<string, StateNode>;
	readonly edges: TransitionEdge[];
	/** Targets named by a transition that no state declares. */
	readonly danglingTargets: { name: ast.Name }[];
	/** States, in declaration order. */
	readonly order: StateNode[];
}

export const BUILTIN_STATES: ReadonlySet<string> = new Set(['accept', 'reject']);

/**
 * Builds the transition graph of a parser and answers reachability questions
 * about it.
 *
 * This is the structure behind both halves of the parser story: completion
 * ranks candidate states by whether they are currently wired up, and the lints
 * report the ones that are not.
 */
export function buildParserGraph(decl: ast.ParserDecl): ParserGraph {
	const states = new Map<string, StateNode>();
	const order: StateNode[] = [];
	const edges: TransitionEdge[] = [];
	const danglingTargets: { name: ast.Name }[] = [];

	for (const state of decl.states) {
		if (state.name.missing || state.name.text === '') continue;
		if (states.has(state.name.text)) continue;
		const node: StateNode = {
			name: state.name.text,
			decl: state,
			successors: new Set(),
			predecessors: new Set(),
			reachable: false,
			terminating: false,
			extracts: collectExtracts(state)
		};
		states.set(node.name, node);
		order.push(node);
	}

	for (const node of order) {
		const transition = node.decl.transition;
		if (!transition) continue;

		const addEdge = (target: ast.Name, selectCase?: ast.SelectCase): void => {
			if (target.missing || target.text === '') return;
			edges.push({
				from: node.name,
				to: target.text,
				span: target.span,
				...(selectCase ? { selectCase } : {})
			});
			node.successors.add(target.text);
			const targetNode = states.get(target.text);
			if (targetNode) targetNode.predecessors.add(node.name);
			else if (!BUILTIN_STATES.has(target.text)) danglingTargets.push({ name: target });
		};

		if (transition.target) addEdge(transition.target);
		for (const selectCase of transition.select?.cases ?? []) {
			addEdge(selectCase.target, selectCase);
		}
	}

	computeReachability(states);
	computeTermination(states);

	return { decl, states, edges, danglingTargets, order };
}

function computeReachability(states: Map<string, StateNode>): void {
	const start = states.get('start');
	if (!start) return;

	const queue = [start];
	start.reachable = true;

	while (queue.length > 0) {
		const node = queue.pop()!;
		for (const successor of node.successors) {
			const next = states.get(successor);
			if (next && !next.reachable) {
				next.reachable = true;
				queue.push(next);
			}
		}
	}
}

/**
 * Marks every state from which `accept` or `reject` is reachable.
 *
 * Computed as a backwards fixpoint: a state terminates if any successor is a
 * built-in terminal state or itself terminates. A state that does not terminate
 * is stuck in a cycle with no way out, which at run time means the parser loops
 * until it runs off the end of the packet.
 */
function computeTermination(states: Map<string, StateNode>): void {
	let changed = true;
	while (changed) {
		changed = false;
		for (const node of states.values()) {
			if (node.terminating) continue;
			for (const successor of node.successors) {
				if (BUILTIN_STATES.has(successor) || states.get(successor)?.terminating) {
					node.terminating = true;
					changed = true;
					break;
				}
			}
		}
	}
}

/** Collects `packet.extract(hdr.x)` calls in a state, in source order. */
function collectExtracts(state: ast.ParserState): ExtractSite[] {
	const sites: ExtractSite[] = [];

	const visitExpr = (expr: ast.Expr): void => {
		if (expr.kind === 'CallExpr') {
			const callee = expr.callee;
			if (callee.kind === 'MemberExpr' && callee.member.text === 'extract') {
				const first = expr.args[0]?.value;
				if (first) {
					const path = exprPath(first);
					if (path) sites.push({ path, span: first.span, expr: first });
				}
			}
		}
		for (const child of childExpressions(expr)) visitExpr(child);
	};

	const visitStmt = (stmt: ast.Stmt): void => {
		switch (stmt.kind) {
			case 'CallStmt': visitExpr(stmt.call); break;
			case 'AssignStmt': visitExpr(stmt.value); break;
			case 'BlockStmt': for (const inner of stmt.statements) visitStmt(inner); break;
			case 'IfStmt':
				visitStmt(stmt.then);
				if (stmt.otherwise) visitStmt(stmt.otherwise);
				break;
			default: break;
		}
	};

	for (const stmt of state.statements) visitStmt(stmt);
	return sites;
}

function childExpressions(expr: ast.Expr): ast.Expr[] {
	switch (expr.kind) {
		case 'CallExpr': return [expr.callee, ...expr.args.map((a) => a.value)];
		case 'MemberExpr': return [expr.object];
		case 'IndexExpr': return [expr.array, expr.index];
		case 'ParenExpr': return [expr.inner];
		case 'CastExpr': return [expr.operand];
		case 'UnaryExpr': return [expr.operand];
		case 'BinaryExpr': return [expr.left, expr.right];
		default: return [];
	}
}

/** Renders a member chain such as `hdr.inner.ipv4` back to its dotted path. */
export function exprPath(expr: ast.Expr): string | undefined {
	switch (expr.kind) {
		case 'NameExpr': return expr.name.text;
		case 'MemberExpr': {
			const base = exprPath(expr.object);
			return base === undefined ? undefined : `${base}.${expr.member.text}`;
		}
		case 'IndexExpr': {
			const base = exprPath(expr.array);
			return base === undefined ? undefined : `${base}[]`;
		}
		default: return undefined;
	}
}

/** Every path from `start` to a terminal state, capped to keep analysis bounded. */
export function enumeratePaths(graph: ParserGraph, limit = 64): string[][] {
	const paths: string[][] = [];
	const start = graph.states.get('start');
	if (!start) return paths;

	const walk = (node: StateNode, prefix: string[], visited: Set<string>): void => {
		if (paths.length >= limit) return;
		const path = [...prefix, node.name];

		if (node.successors.size === 0) {
			paths.push(path);
			return;
		}

		for (const successor of node.successors) {
			if (BUILTIN_STATES.has(successor)) {
				paths.push([...path, successor]);
				continue;
			}
			const next = graph.states.get(successor);
			// A loop is walked at most once per path; header validity does not
			// change on a second trip round the same cycle.
			if (!next || visited.has(successor)) continue;
			walk(next, path, new Set([...visited, successor]));
		}
	};

	walk(start, [], new Set(['start']));
	return paths;
}
