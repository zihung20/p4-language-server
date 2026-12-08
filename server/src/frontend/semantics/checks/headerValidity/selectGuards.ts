import type * as ast from '../../../syntax/ast/ast.js';
import { exprPath, walk } from '../../../syntax/ast/astWalk.js';
import { enumeratePaths, type ParserGraph, type StateNode } from '../../queries/parserGraph.js';
import type { EqualityFacts } from './guards.js';
import { acceptingPaths, extractedOnEvery, extractSequence } from './parsedHeaders.js';

/**
 * What `field == value` proves after parsing: by select key path, then by case
 * value, the headers every accepting path through that arm extracts.
 */
export type SelectGuards = ReadonlyMap<string, ReadonlyMap<string, ReadonlySet<string>>>;

/** A select key or case value as a comparable string; undefined for anything but a name or a number. */
function valueKey(expr: ast.Expr): string | undefined {
	if (expr.kind === 'NameExpr') {
		return expr.name.text;
	}
	return expr.kind === 'IntLiteral' ? expr.value.value.toString() : undefined;
}

export function collectSelectGuards(graphs: readonly ParserGraph[]): SelectGuards {
	const guards = new Map<string, Map<string, ReadonlySet<string>>>();
	const extractCounts = countExtracts(graphs);
	for (const graph of graphs) {
		const { paths, truncated } = enumeratePaths(graph);
		if (truncated) {
			continue;
		}
		const accepting = acceptingPaths(paths);
		for (const node of graph.statesInOrder) {
			const select = node.decl.transition?.select;
			const field = select && provingKeyField(node, select, extractCounts);
			if (!select || !field) {
				continue;
			}
			const headersByValue = headersProvenByArm(graph, node.name, select, accepting);
			if (headersByValue.size > 0) {
				guards.set(field, headersByValue);
			}
		}
	}
	return guards;
}

/**
 * The select's single key field, if it can prove anything. It can only when
 * its header is extracted in the selecting state and nowhere else, so any
 * packet with that header valid went through this select.
 */
function provingKeyField(
	node: StateNode,
	select: ast.SelectExpr,
	extractCounts: ReadonlyMap<string, number>
): string | undefined {
	const field = select.keys.length === 1 ? exprPath(select.keys[0]!) : undefined;
	const header = field?.slice(0, field.lastIndexOf('.'));
	if (!header || extractCounts.get(header) !== 1) {
		return undefined;
	}
	return node.extracts.some((site) => site.path === header) ? field : undefined;
}

/**
 * By case value, the headers each arm's target goes on to extract. Stops at
 * the first arm that is not an exact value: a later arm can be reached by
 * values that arm does not name, so its value proves nothing.
 */
function headersProvenByArm(
	graph: ParserGraph,
	state: string,
	select: ast.SelectExpr,
	accepting: readonly string[][]
): Map<string, ReadonlySet<string>> {
	const headersByValue = new Map<string, ReadonlySet<string>>();
	for (const arm of select.cases) {
		const value = arm.keyset.length === 1 && !arm.isDefault ? valueKey(arm.keyset[0]!) : undefined;
		if (value === undefined) {
			break;
		}
		const headers = extractedAfter(graph, state, arm.target.text, accepting);
		if (headers.size > 0) {
			headersByValue.set(value, headers);
		}
	}
	return headersByValue;
}

/** Headers extracted on every accepting path that goes from `state` to `target`, from `target` on. */
function extractedAfter(
	graph: ParserGraph,
	state: string,
	target: string,
	accepting: readonly string[][]
): Set<string> {
	const extractedPerPath = accepting.flatMap((path) => {
		const stateIndex = path.findIndex((name, i) => name === state && path[i + 1] === target);
		return stateIndex < 0 ? [] : [new Set(extractSequence(graph, path.slice(stateIndex + 1)))];
	});
	return extractedOnEvery(extractedPerPath);
}

function countExtracts(graphs: readonly ParserGraph[]): Map<string, number> {
	const counts = new Map<string, number>();
	for (const site of graphs.flatMap((graph) => graph.statesInOrder.flatMap((node) => node.extracts))) {
		counts.set(site.path, (counts.get(site.path) ?? 0) + 1);
	}
	return counts;
}

/**
 * The guards as seen from one control, whose headers parameter is
 * `headersParam`. A field the control assigns proves nothing: its value no
 * longer came from the parser.
 */
export function selectEquality(
	guards: SelectGuards,
	control: ast.ControlDecl,
	headersParam: string | undefined
): EqualityFacts {
	const assigned = assignedPaths(control);
	return (field, value) => {
		const path = exprPath(field);
		const key = valueKey(value);
		if (!path || key === undefined || path.split('.')[0] !== headersParam || assigned.has(path)) {
			return new Map();
		}
		const member = withoutParameter(path);
		const guard = [...guards].find(([selectKey]) => withoutParameter(selectKey) === member);
		const proven = guard?.[1].get(key) ?? [];
		return new Map([...proven].map((header) => [`${headersParam}.${withoutParameter(header)}`, 'valid' as const]));
	};
}

function assignedPaths(control: ast.ControlDecl): Set<string> {
	const assigned = new Set<string>();
	walk(control, (node) => {
		const target = node.kind === 'AssignStmt' ? exprPath(node.target) : undefined;
		if (target) {
			assigned.add(target);
		}
	});
	return assigned;
}

/** The parser and the control may name the headers parameter differently, so paths compare without it. */
function withoutParameter(path: string): string {
	return path.slice(path.indexOf('.') + 1);
}
