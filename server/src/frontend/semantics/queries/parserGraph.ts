import type { Span } from '../../syntax/unit/lexer/token.js';
import type * as ast from '../../syntax/ast/ast.js';
import { exprPath, isMethodCall, walk } from '../../syntax/ast/astWalk.js';

export interface StateNode {
	readonly name: string;
	readonly decl: ast.ParserState;
	/** States this one can transition to, `accept` and `reject` included. */
	readonly successors: Set<string>;
	readonly predecessors: Set<string>;
	reachable: boolean;
	/** True when `accept` or `reject` is reachable from here. */
	terminating: boolean;
	readonly extracts: ExtractSite[];
}

interface ExtractSite {
	/** Dotted path as written, e.g. `hdr.ethernet`. */
	readonly path: string;
	readonly span: Span;
	readonly expr: ast.Expr;
}

interface TransitionEdge {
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
	readonly statesInOrder: StateNode[];
}

const BUILTIN_STATES: ReadonlySet<string> = new Set(['accept', 'reject']);

/** A parser's transition graph, with which states are reachable; completion and the parser checks both read it. */
export function buildParserGraph(decl: ast.ParserDecl): ParserGraph {
	const statesInOrder = collectStates(decl);
	const states = new Map(statesInOrder.map((node) => [node.name, node]));
	const edges: TransitionEdge[] = [];
	const danglingTargets: { name: ast.Name }[] = [];
	for (const node of statesInOrder) {
		for (const { target, selectCase } of transitionTargets(node.decl)) {
			const to = target.text;
			edges.push({ from: node.name, to, span: target.span, ...(selectCase ? { selectCase } : {}) });
			node.successors.add(to);
			const targetNode = states.get(to);
			if (targetNode) {
				targetNode.predecessors.add(node.name);
			} else if (!BUILTIN_STATES.has(to)) {
				danglingTargets.push({ name: target });
			}
		}
	}
	computeReachability(states);
	computeTermination(states);
	return { decl, states, edges, danglingTargets, statesInOrder };
}

/** One node per named state, in declaration order; a repeated name keeps its first state. */
function collectStates(decl: ast.ParserDecl): StateNode[] {
	const seen = new Set<string>();
	return decl.states.flatMap((state) => {
		if (state.name.missing || seen.has(state.name.text)) {
			return [];
		}
		seen.add(state.name.text);
		const node: StateNode = {
			name: state.name.text,
			decl: state,
			successors: new Set(),
			predecessors: new Set(),
			reachable: false,
			terminating: false,
			extracts: collectExtracts(state)
		};
		return [node];
	});
}

interface TransitionTarget {
	readonly target: ast.Name;
	readonly selectCase?: ast.SelectCase;
}

/** Where a state's `transition` can go: its direct target, or each select arm's. */
function transitionTargets(state: ast.ParserState): TransitionTarget[] {
	const transition = state.transition;
	if (!transition) {
		return [];
	}
	const direct = transition.target ? [{ target: transition.target }] : [];
	const arms = (transition.select?.cases ?? []).map((selectCase) => ({ target: selectCase.target, selectCase }));
	return [...direct, ...arms].filter(({ target }) => !target.missing);
}

/** Marks every state a walk from `start` can reach. */
function computeReachability(states: Map<string, StateNode>): void {
	const start = states.get('start');
	if (!start) {
		return;
	}

	const toVisit = [start];
	start.reachable = true;

	while (toVisit.length > 0) {
		const node = toVisit.pop()!;
		for (const successor of node.successors) {
			const next = states.get(successor);
			if (next && !next.reachable) {
				next.reachable = true;
				toVisit.push(next);
			}
		}
	}
}

/** Marks the states that can reach `accept` or `reject`; any other is a loop that runs off the end of the packet. */
function computeTermination(states: Map<string, StateNode>): void {
	let changed = true;
	while (changed) {
		changed = false;
		for (const node of states.values()) {
			if (node.terminating) {
				continue;
			}
			const reachesTerminal = [...node.successors].some(
				(name) => BUILTIN_STATES.has(name) || states.get(name)?.terminating === true
			);
			if (!reachesTerminal) {
				continue;
			}
			node.terminating = true;
			changed = true;
		}
	}
}

/** Collects `packet.extract(hdr.x)` calls in a state, in source order. */
function collectExtracts(state: ast.ParserState): ExtractSite[] {
	const sites: ExtractSite[] = [];
	for (const stmt of state.statements) {
		walk(stmt, (node) => {
			const header = isMethodCall(node, 'extract') ? node.args[0]?.value : undefined;
			const path = header ? exprPath(header) : undefined;
			if (header && path) {
				sites.push({ path, span: header.span, expr: header });
			}
		});
	}
	return sites;
}

/** Paths through a parser; `truncated` when there were more than `MAX_PARSER_PATHS`. */
export interface ParserPaths {
	readonly paths: readonly string[][];
	readonly truncated: boolean;
}

/** Keeps path enumeration bounded: a parser of chained selects has exponentially many paths. */
const MAX_PARSER_PATHS = 64;

/** Every path from `start` to a terminal state, up to `MAX_PARSER_PATHS`. */
export function enumeratePaths(graph: ParserGraph): ParserPaths {
	const paths: string[][] = [];
	let truncated = false;
	const start = graph.states.get('start');
	if (!start) {
		return { paths, truncated };
	}

	const visit = (node: StateNode, prefix: string[], visited: Set<string>): void => {
		if (paths.length >= MAX_PARSER_PATHS) {
			truncated = true;
			return;
		}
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
			if (!next || visited.has(successor)) {
				continue;
			}
			visit(next, path, new Set([...visited, successor]));
		}
	};

	visit(start, [], new Set(['start']));
	return { paths, truncated };
}
