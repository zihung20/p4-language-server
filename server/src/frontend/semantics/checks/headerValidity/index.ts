import type { P4Problem } from '../../problems/codes.js';
import type * as ast from '../../../syntax/ast/ast.js';
import type { BoundProgram } from '../../binder/bind.js';
import { buildParserGraph } from '../../queries/parserGraph.js';
import { checkEmitCoverage, checkEmitOrder, collectSetValidTargets, findDeparser } from './deparser.js';
import { collectParsedHeaders } from './parsedHeaders.js';
import { collectSelectGuards } from './selectGuards.js';
import { checkUnguardedReads } from './unguardedReads.js';

/**
 * Checks that parsed headers survive to the wire, and that header fields are
 * only read where the header is known to be valid. Neither mistake produces a
 * compiler error: a header left out of the deparser is silently stripped, and a
 * field read from an invalid header returns whatever was in the buffer.
 */
export function checkHeaderValidity(bound: BoundProgram): P4Problem[] {
	const problems: P4Problem[] = [];
	const declarations = bound.program.declarations;
	const parsers = declarations.filter((d): d is ast.ParserDecl => d.kind === 'ParserDecl');
	const controls = declarations.filter((d): d is ast.ControlDecl => d.kind === 'ControlDecl');
	if (parsers.length === 0) {
		return problems;
	}

	const graphs = parsers.map(buildParserGraph);
	const parsed = collectParsedHeaders(graphs);
	if (parsed.onSomePath.size === 0) {
		return problems;
	}

	const deparser = findDeparser(controls);
	if (deparser) {
		const setValidTargets = collectSetValidTargets(bound.program);
		checkEmitCoverage(deparser, parsed, setValidTargets, problems);
		checkEmitOrder(deparser, graphs, problems);
	}
	const selects = collectSelectGuards(graphs);
	for (const control of controls) {
		if (control !== deparser?.decl) {
			checkUnguardedReads(control, bound, parsed, selects, problems);
		}
	}
	return problems;
}
