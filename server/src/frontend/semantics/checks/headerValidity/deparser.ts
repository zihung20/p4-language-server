import type { P4Problem } from '../../problems/codes.js';
import type { Span } from '../../../syntax/unit/lexer/token.js';
import type * as ast from '../../../syntax/ast/ast.js';
import { exprPath, isMethodCall, walk } from '../../../syntax/ast/astWalk.js';
import { enumeratePaths, type ParserGraph } from '../../queries/parserGraph.js';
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

function isPacketOut(param: ast.Parameter): boolean {
	return param.type.kind === 'TypeName' && param.type.name.text === 'packet_out';
}

/** Every `packet.emit(hdr.x)` in the body, in source order. */
function collectEmits(body: ast.BlockStmt): EmitSite[] {
	const emits: EmitSite[] = [];
	walk(body, (node) => {
		const first = isMethodCall(node, 'emit') ? node.args[0]?.value : undefined;
		const path = first && exprPath(first);
		if (first && path) {
			emits.push({ path, span: first.span });
		}
	});
	return emits;
}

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

/** Parsed headers that are never emitted, and emits of headers that are never valid. */
export function checkEmitCoverage(
	deparser: Deparser,
	parsed: ParsedHeaders,
	setValid: ReadonlySet<string>,
	problems: P4Problem[]
): void {
	// `packet.emit(hdr)` emits every member of the struct, as PSA programs often do.
	const emitsWholeStruct = deparser.emits.some((emit) => !isHeaderPath(emit.path));
	if (!emitsWholeStruct) {
		problems.push(...unemittedHeaders(deparser, parsed));
	}
	problems.push(...deadEmits(deparser, parsed, setValid));
}

/** Reported where the header is parsed, pointing at the deparser where the fix goes. */
function unemittedHeaders(deparser: Deparser, parsed: ParsedHeaders): P4Problem[] {
	const emitted = new Set(deparser.emits.map((emit) => emit.path));
	const problems: P4Problem[] = [];
	for (const header of parsed.onSomePath) {
		const span = parsed.firstExtract.get(header);
		if (emitted.has(header) || !span || !isHeaderPath(header)) {
			continue;
		}
		problems.push({
			span,
			message: `\`${header}\` is parsed but never emitted by \`${deparser.decl.name.text}\`. It will be stripped from the outgoing packet.`,
			code: 'header-not-emitted',
			related: {
				span: deparser.decl.body?.span ?? deparser.decl.name.span,
				message: `add \`packet.emit(${header});\` here`
			}
		});
	}
	return problems;
}

function deadEmits(deparser: Deparser, parsed: ParsedHeaders, setValid: ReadonlySet<string>): P4Problem[] {
	const dead = deparser.emits.filter(
		(emit) => isHeaderPath(emit.path) && !parsed.onSomePath.has(emit.path) && !setValid.has(emit.path)
	);
	return dead.map((emit) => ({
		span: emit.span,
		message: `\`${emit.path}\` is emitted but never extracted or made valid, so this emit never writes anything.`,
		code: 'dead-emit'
	}));
}

/**
 * A path with no `.` is not a header: it is a whole struct, or a parser
 * parameter such as Tofino's `ig_intr_md`, which is metadata, not the packet.
 */
function isHeaderPath(path: string): boolean {
	return path.includes('.');
}

/**
 * Emit order against parse order. The deparser writes headers in emit order, so
 * a contradicting order puts headers in the wrong place on the wire. Reported
 * once per deparser.
 */
export function checkEmitOrder(deparser: Deparser, graphs: readonly ParserGraph[], problems: P4Problem[]): void {
	const emitIndex = new Map<string, number>();
	deparser.emits.forEach((emit, index) => {
		if (!emitIndex.has(emit.path)) {
			emitIndex.set(emit.path, index);
		}
	});

	for (const graph of graphs) {
		// A truncated list still holds real paths, so an order found on one is real.
		for (const path of enumeratePaths(graph).paths) {
			const problem = firstOutOfOrder(extractSequence(graph, path), emitIndex, deparser);
			if (problem) {
				problems.push(problem);
				return;
			}
		}
	}
}

function firstOutOfOrder(
	sequence: readonly string[],
	emitIndex: ReadonlyMap<string, number>,
	deparser: Deparser
): P4Problem | undefined {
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
			code: 'emit-order'
		};
	}
	return undefined;
}
