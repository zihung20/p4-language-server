import type { Problem } from '../../../common/problem.js';
import type { Span } from '../../../lexer/token.js';
import type * as ast from '../../../parser/ast/index.js';
import { exprPath, isMethodCall } from '../../../parser/astWalk.js';
import { enumeratePaths, type ParserGraph } from '../../parserGraph.js';
import { extractSequence, type ParsedHeaders } from './parsedHeaders.js';

interface EmitSite {
	readonly path: string;
	readonly span: Span;
}

export interface Deparser {
	readonly decl: ast.ControlDecl;
	readonly emits: readonly EmitSite[];
}

/**
 * The deparser is the control that takes a `packet_out`. Every architecture
 * marks it that way, so this needs no per-architecture knowledge.
 */
export function findDeparser(controls: readonly ast.ControlDecl[]): Deparser | undefined {
	const decl = controls.find((control) => control.body && control.params.some(isPacketOut));
	return decl?.body ? { decl, emits: collectEmits(decl.body) } : undefined;
}

/** The deparser is the control that takes a `packet_out`. */
function isPacketOut(param: ast.Parameter): boolean {
	return param.type.kind === 'TypeName' && param.type.name.text === 'packet_out';
}

function collectEmits(body: ast.BlockStmt): EmitSite[] {
	const emits: EmitSite[] = [];
	const visit = (stmt: ast.Stmt): void => {
		switch (stmt.kind) {
			case 'BlockStmt':
				stmt.statements.forEach(visit);
				break;
			case 'IfStmt':
				visit(stmt.then);
				if (stmt.otherwise) {
					visit(stmt.otherwise);
				}
				break;
			case 'CallStmt': {
				const site = emitSite(stmt.call);
				if (site) {
					emits.push(site);
				}
				break;
			}
			default:
				break;
		}
	};
	body.statements.forEach(visit);
	return emits;
}

function emitSite(call: ast.Expr): EmitSite | undefined {
	if (!isMethodCall(call, 'emit')) {
		return undefined;
	}
	const first = call.args[0]?.value;
	const path = first && exprPath(first);
	return first && path ? { path, span: first.span } : undefined;
}

/** Parsed headers that are never emitted, and emits of headers that are never valid. */
export function checkEmitCoverage(deparser: Deparser, parsed: ParsedHeaders, setValid: ReadonlySet<string>, problems: Problem[]): void {
	const emitted = new Set(deparser.emits.map((emit) => emit.path));
	// `packet.emit(hdr)` emits every member of the struct, as PSA programs often do.
	const emitsWholeStruct = deparser.emits.some((emit) => !emit.path.includes('.'));

	for (const header of emitsWholeStruct ? [] : parsed.maybe) {
		const span = parsed.firstExtract.get(header);
		if (emitted.has(header) || !span) {
			continue;
		}
		// Reported where the header is parsed, pointing at the deparser where the fix goes.
		problems.push({
			span,
			message: `\`${header}\` is parsed but never emitted by \`${deparser.decl.name.text}\`. It will be stripped from the outgoing packet.`,
			severity: 'warning',
			code: 'header-not-emitted',
			related: { span: deparser.decl.body?.span ?? deparser.decl.name.span, message: `add \`packet.emit(${header});\` here` }
		});
	}

	for (const emit of deparser.emits) {
		if (parsed.maybe.has(emit.path) || setValid.has(emit.path) || !emit.path.includes('.')) {
			continue;
		}
		problems.push({
			span: emit.span,
			message: `\`${emit.path}\` is emitted but never extracted or made valid, so this emit never writes anything.`,
			severity: 'warning',
			code: 'dead-emit'
		});
	}
}

/**
 * Emit order against parse order. The deparser writes headers in emit order, so
 * a contradicting order puts headers in the wrong place on the wire. Reported
 * once per deparser.
 */
export function checkEmitOrder(deparser: Deparser, graphs: readonly ParserGraph[], problems: Problem[]): void {
	const emitIndex = new Map<string, number>();
	deparser.emits.forEach((emit, index) => emitIndex.has(emit.path) || emitIndex.set(emit.path, index));

	for (const graph of graphs) {
		for (const path of enumeratePaths(graph)) {
			const problem = firstOutOfOrder(extractSequence(graph, path), emitIndex, deparser);
			if (problem) {
				return void problems.push(problem);
			}
		}
	}
}

function firstOutOfOrder(sequence: readonly string[], emitIndex: ReadonlyMap<string, number>, deparser: Deparser): Problem | undefined {
	for (let i = 1; i < sequence.length; i++) {
		const earlier = sequence[i - 1]!;
		const later = sequence[i]!;
		const earlierEmit = emitIndex.get(earlier);
		const laterEmit = emitIndex.get(later);
		if (earlierEmit === undefined || laterEmit === undefined || earlierEmit <= laterEmit) {
			continue;
		}
		const emit = deparser.emits.find((e) => e.path === later);
		if (!emit) {
			continue;
		}
		return {
			span: emit.span,
			message:
				`\`${later}\` is emitted before \`${earlier}\`, but the parser extracts \`${earlier}\` first. ` +
				`The headers will be written to the packet in the wrong order.`,
			severity: 'warning',
			code: 'emit-order'
		};
	}
	return undefined;
}
