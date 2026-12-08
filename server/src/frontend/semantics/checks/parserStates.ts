import type * as ast from '../../syntax/ast/ast.js';
import type { P4Problem } from '../problems/codes.js';
import type { BoundProgram } from '../binder/bind.js';
import { buildParserGraph, type StateNode } from '../queries/parserGraph.js';

/** Parser mistakes p4c accepts: an unreachable state, a state that never ends, a `select` with no default. */
export function checkParserStates(bound: BoundProgram): P4Problem[] {
	const problems: P4Problem[] = [];

	for (const parser of bound.program.declarations) {
		if (parser.kind !== 'ParserDecl') {
			continue;
		}
		const graph = buildParserGraph(parser);

		if (!graph.states.has('start')) {
			problems.push({
				span: parser.name.span,
				message: `Parser \`${parser.name.text}\` has no \`start\` state.`,
				code: 'missing-start-state'
			});
			continue;
		}

		problems.push(...graph.statesInOrder.flatMap((node) => wiringProblem(node) ?? []));

		for (const node of graph.statesInOrder) {
			problems.push(...selectProblems(node.decl), ...duplicateExtracts(node));
		}
	}

	return problems;
}

/** The first thing wrong with how a state is wired: no transition, unreachable, or never terminating. */
function wiringProblem(node: StateNode): P4Problem | undefined {
	const span = node.decl.name.span;
	if (!node.decl.transition) {
		return {
			span,
			message: `State \`${node.name}\` has no \`transition\` statement. Every parser state must end with one.`,
			code: 'missing-transition'
		};
	}
	if (!node.reachable) {
		return {
			span,
			message: `State \`${node.name}\` is unreachable from \`start\`. No transition targets it, so it will never run.`,
			code: 'unreachable-state',
			unnecessary: true
		};
	}
	if (!node.terminating) {
		return {
			span,
			message:
				`State \`${node.name}\` can never reach \`accept\` or \`reject\`. ` +
				`The parser will loop until it runs past the end of the packet.`,
			code: 'non-terminating-state'
		};
	}
	return undefined;
}

function selectProblems(state: ast.ParserState): P4Problem[] {
	const select = state.transition?.select;
	return select ? [...armsAfterDefault(select), ...duplicateArms(select)] : [];
}

/** A missing `default` arm, or the arms after it, which can never match. */
function armsAfterDefault(select: ast.SelectExpr): P4Problem[] {
	const defaultIndex = select.cases.findIndex((arm) => arm.isDefault);
	if (defaultIndex === -1 && select.cases.length === 0) {
		return [];
	}
	if (defaultIndex === -1) {
		return [
			{
				span: select.keysSpan,
				message:
					'This `select` has no `default` arm. A packet matching none of the arms causes the parser to reject it.',
				code: 'select-no-default'
			}
		];
	}
	const armsAfter = select.cases.slice(defaultIndex + 1);
	return armsAfter.map((arm) => ({
		span: arm.span,
		message: 'This arm is unreachable: the `default` arm above it matches everything.',
		code: 'unreachable-select-arm',
		unnecessary: true
	}));
}

/** Arms whose literal label repeats an earlier arm's, which the compiler accepts but which can never both fire. */
function duplicateArms(select: ast.SelectExpr): P4Problem[] {
	const firstArmByLabel = new Map<string, ast.SelectCase>();
	const problems: P4Problem[] = [];
	for (const arm of select.cases) {
		const label = arm.isDefault ? undefined : literalLabel(arm.keyset);
		if (label === undefined) {
			continue;
		}
		const previous = firstArmByLabel.get(label);
		if (previous) {
			problems.push({
				span: arm.span,
				message:
					`This arm repeats the label of an earlier arm, which transitions to ` +
					`\`${previous.target.text}\`. Only the first arm can ever match.`,
				code: 'duplicate-select-arm',
				unnecessary: true
			});
		} else {
			firstArmByLabel.set(label, arm);
		}
	}
	return problems;
}

/** A canonical string for a keyset made of literals, or `undefined` if it is not. */
function literalLabel(keyset: readonly ast.Expr[]): string | undefined {
	const parts: string[] = [];
	for (const expr of keyset) {
		if (expr.kind !== 'IntLiteral') {
			return undefined;
		}
		parts.push(expr.value.value.toString());
	}
	return parts.join(',');
}

function duplicateExtracts(node: StateNode): P4Problem[] {
	const extracted = new Set<string>();
	const problems: P4Problem[] = [];
	for (const site of node.extracts) {
		// A header stack index is a different slot each time, so exclude them.
		if (site.path.endsWith('[]')) {
			continue;
		}
		if (extracted.has(site.path)) {
			problems.push({
				span: site.span,
				message:
					`\`${site.path}\` is extracted twice in state \`${node.name}\`. ` +
					`The second extract overwrites the first; a header stack is probably intended.`,
				code: 'duplicate-extract'
			});
		} else {
			extracted.add(site.path);
		}
	}
	return problems;
}
