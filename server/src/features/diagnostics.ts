import { DiagnosticSeverity, DiagnosticTag, type Diagnostic } from 'vscode-languageserver';
import type { Span } from '../lexer/token.js';
import type * as ast from '../parser/ast.js';
import type { Analysis } from '../analysis/analyzer.js';
import { offsetToPosition } from '../analysis/analyzer.js';
import { buildParserGraph } from '../analysis/parserGraph.js';
import { checkHeaderValidity } from '../analysis/validity.js';

export interface DiagnosticSettings {
	readonly maxNumberOfProblems: number;
	readonly parserStates: boolean;
	readonly headerValidity: boolean;
}

const SOURCE = 'p4';

/**
 * Assembles every diagnostic for a file: syntax, names and types, parser state
 * flow, and header validity.
 */
export function computeDiagnostics(
	analysis: Analysis,
	settings: DiagnosticSettings
): Diagnostic[] {
	const out: Diagnostic[] = [];
	const toRange = (span: Span) => ({
		start: offsetToPosition(analysis.lineStarts, span.start),
		end: offsetToPosition(analysis.lineStarts, Math.max(span.end, span.start + 1))
	});

	for (const error of analysis.preprocDiagnostics) {
		out.push({
			range: toRange(error.span),
			message: error.message,
			severity: error.severity === 'error' ? DiagnosticSeverity.Error : DiagnosticSeverity.Warning,
			source: SOURCE,
			code: 'preprocessor'
		});
	}

	for (const error of analysis.parseErrors) {
		out.push({
			range: toRange(error.span),
			message: error.message,
			severity: DiagnosticSeverity.Error,
			source: SOURCE,
			code: 'syntax'
		});
	}

	for (const error of analysis.bindDiagnostics) {
		out.push({
			range: toRange(error.span),
			message: error.message,
			severity:
				error.severity === 'error'
					? DiagnosticSeverity.Error
					: error.severity === 'warning'
						? DiagnosticSeverity.Warning
						: DiagnosticSeverity.Hint,
			source: SOURCE,
			code: error.code
		});
	}

	// A file that does not parse produces misleading flow analysis, so the
	// semantic passes only run once the syntax is sound.
	const parses = analysis.parseErrors.length === 0;

	if (parses && settings.parserStates) {
		for (const diagnostic of checkParserStates(analysis)) {
			out.push({
				range: toRange(diagnostic.span),
				message: diagnostic.message,
				severity:
					diagnostic.severity === 'error' ? DiagnosticSeverity.Error : DiagnosticSeverity.Warning,
				source: SOURCE,
				code: diagnostic.code,
				...(diagnostic.unnecessary ? { tags: [DiagnosticTag.Unnecessary] } : {})
			});
		}
	}

	if (parses && settings.headerValidity) {
		for (const diagnostic of checkHeaderValidity(analysis)) {
			out.push({
				range: toRange(diagnostic.span),
				message: diagnostic.message,
				severity:
					diagnostic.severity === 'warning' ? DiagnosticSeverity.Warning : DiagnosticSeverity.Hint,
				source: SOURCE,
				code: diagnostic.code,
				...(diagnostic.related
					? {
						relatedInformation: [
							{
								location: { uri: analysis.uri, range: toRange(diagnostic.related.span) },
								message: diagnostic.related.message
							}
						]
					}
					: {})
			});
		}
	}

	return out.slice(0, settings.maxNumberOfProblems);
}

interface FlowDiagnostic {
	readonly span: Span;
	readonly message: string;
	readonly severity: 'error' | 'warning';
	readonly code: string;
	/** Renders the range greyed out, as VS Code does for unused code. */
	readonly unnecessary?: boolean;
}

/**
 * Parser state flow checks.
 *
 * Every one of these is a mistake the compiler accepts. An unreachable state is
 * the classic "I wrote the state but never wired up the `select` arm"; a state
 * that cannot reach `accept` loops forever at run time; a `select` with no
 * default arm rejects every packet that does not match.
 */
export function checkParserStates(analysis: Analysis): FlowDiagnostic[] {
	const out: FlowDiagnostic[] = [];

	for (const decl of analysis.program.declarations) {
		if (decl.kind !== 'ParserDecl') continue;
		const graph = buildParserGraph(decl);

		if (!graph.states.has('start')) {
			out.push({
				span: decl.name.span,
				message: `Parser \`${decl.name.text}\` has no \`start\` state.`,
				severity: 'error',
				code: 'missing-start-state'
			});
			continue;
		}

		for (const node of graph.order) {
			if (!node.decl.transition) {
				out.push({
					span: node.decl.name.span,
					message:
						`State \`${node.name}\` has no \`transition\` statement. ` +
						`Every parser state must end with one.`,
					severity: 'error',
					code: 'missing-transition'
				});
				continue;
			}

			if (!node.reachable) {
				out.push({
					span: node.decl.name.span,
					message:
						`State \`${node.name}\` is unreachable from \`start\`. ` +
						`No transition targets it, so it will never run.`,
					severity: 'warning',
					code: 'unreachable-state',
					unnecessary: true
				});
				continue;
			}

			if (!node.terminating) {
				out.push({
					span: node.decl.name.span,
					message:
						`State \`${node.name}\` can never reach \`accept\` or \`reject\`. ` +
						`The parser will loop until it runs past the end of the packet.`,
					severity: 'warning',
					code: 'non-terminating-state'
				});
			}
		}

		for (const node of graph.order) {
			checkSelect(node.decl, out);
			checkDuplicateExtracts(node.decl, out);
		}
	}

	return out;
}

function checkSelect(state: ast.ParserState, out: FlowDiagnostic[]): void {
	const select = state.transition?.select;
	if (!select) return;

	const defaultIndex = select.cases.findIndex((c) => c.isDefault);

	if (defaultIndex === -1 && select.cases.length > 0) {
		out.push({
			span: select.keysSpan,
			message:
				'This `select` has no `default` arm. A packet matching none of the arms ' +
				'causes the parser to reject it.',
			severity: 'warning',
			code: 'select-no-default'
		});
	}

	for (let i = defaultIndex + 1; i < select.cases.length && defaultIndex !== -1; i++) {
		out.push({
			span: select.cases[i]!.span,
			message: 'This arm is unreachable: the `default` arm above it matches everything.',
			severity: 'warning',
			code: 'unreachable-select-arm',
			unnecessary: true
		});
	}

	// Duplicate literal labels, which the compiler accepts but which can never
	// both fire.
	const seen = new Map<string, ast.SelectCase>();
	for (const selectCase of select.cases) {
		if (selectCase.isDefault) continue;
		const key = keysetKey(selectCase.keyset);
		if (key === undefined) continue;
		const previous = seen.get(key);
		if (previous) {
			out.push({
				span: selectCase.span,
				message:
					`This arm repeats the label of an earlier arm, which transitions to ` +
					`\`${previous.target.text}\`. Only the first arm can ever match.`,
				severity: 'warning',
				code: 'duplicate-select-arm',
				unnecessary: true
			});
		} else {
			seen.set(key, selectCase);
		}
	}
}

/** A canonical string for a keyset made of literals, or `undefined` if it is not. */
function keysetKey(keyset: readonly ast.Expr[]): string | undefined {
	const parts: string[] = [];
	for (const expr of keyset) {
		if (expr.kind !== 'IntLiteral') return undefined;
		parts.push(expr.value.value.toString());
	}
	return parts.join(',');
}

function checkDuplicateExtracts(state: ast.ParserState, out: FlowDiagnostic[]): void {
	const graph = buildParserGraph({
		kind: 'ParserDecl',
		span: state.span,
		annotations: [],
		name: { kind: 'Name', span: state.span, text: '', dotPrefix: false, missing: true },
		typeParams: [],
		params: [],
		constructorParams: [],
		locals: [],
		states: [state],
		bodySpan: state.bodySpan
	});

	const node = graph.order[0];
	if (!node) return;

	const seen = new Map<string, Span>();
	for (const site of node.extracts) {
		// A header stack index is a different slot each time, so exclude them.
		if (site.path.endsWith('[]')) continue;
		const previous = seen.get(site.path);
		if (previous) {
			out.push({
				span: site.span,
				message:
					`\`${site.path}\` is extracted twice in state \`${state.name.text}\`. ` +
					`The second extract overwrites the first; a header stack is probably intended.`,
				severity: 'warning',
				code: 'duplicate-extract'
			});
		} else {
			seen.set(site.path, site.span);
		}
	}
}
