import type { Problem } from '../../../common/problem.js';
import type * as ast from '../../../parser/ast/index.js';
import type { Analysis } from '../../analyzer.js';
import { buildParserGraph } from '../../parserGraph.js';
import { checkEmitCoverage, checkEmitOrder, findDeparser } from './deparser.js';
import { collectParsedHeaders } from './parsedHeaders.js';
import { checkUnguardedReads, collectSetValidTargets } from './unguardedReads.js';

/**
 * Checks that parsed headers survive to the wire, and that header fields are
 * only read where the header is known to be valid. Neither mistake produces a
 * compiler error: a header left out of the deparser is silently stripped, and a
 * field read from an invalid header returns whatever was in the buffer.
 */
export function checkHeaderValidity(analysis: Analysis): Problem[] {
	const problems: Problem[] = [];
	const declarations = analysis.program.declarations;
	const parsers = declarations.filter((d): d is ast.ParserDecl => d.kind === 'ParserDecl');
	const controls = declarations.filter((d): d is ast.ControlDecl => d.kind === 'ControlDecl');
	if (parsers.length === 0) {
		return problems;
	}

	const graphs = parsers.map(buildParserGraph);
	const parsed = collectParsedHeaders(graphs);
	if (parsed.maybe.size === 0) {
		return problems;
	}

	const deparser = findDeparser(controls);
	if (deparser) {
		checkEmitCoverage(deparser, parsed, collectSetValidTargets(analysis.program), problems);
		checkEmitOrder(deparser, graphs, problems);
	}
	for (const control of controls) {
		if (control !== deparser?.decl) {
			checkUnguardedReads(control, analysis, parsed, problems);
		}
	}
	return problems;
}
