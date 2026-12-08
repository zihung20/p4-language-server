import type { BoundNames } from './semantics/binder/bind.js';
import type { Reference } from './semantics/binder/model.js';
import type { Semantics } from './semantics/index.js';
import type { Problem } from './semantics/problems/problem.js';
import type * as ast from './syntax/ast/ast.js';
import { contains } from './syntax/ast/astWalk.js';
import type { Syntax } from './syntax/index.js';
import type { ParseError } from './syntax/parser/parser.js';
import type { ResolvedInclude, SourceMap, Unit } from './syntax/unit/index.js';
import type { MacroExpansion, Span } from './syntax/unit/lexer/token.js';

interface MacroUse {
	readonly span: Span;
	readonly expansion: MacroExpansion;
}

/**
 * What `Frontend` learned about one program: the results of `syntax/` and `semantics/` together.
 * Features answer from it, such as hover, which asks `referenceAt` for the name under the cursor.
 */
export class Analysis {
	/** The file the program starts from; a request may be about a file it includes. */
	readonly entryUri: string;
	readonly unit: Unit;
	readonly map: SourceMap;
	/** The syntax tree (AST), from the parser. */
	readonly program: ast.Program;
	/** The syntax errors alone; the checks run only when there are none. */
	readonly parseErrors: readonly ParseError[];
	readonly names: BoundNames;
	readonly problems: readonly Problem[];

	constructor(syntax: Syntax, semantics: Semantics) {
		this.entryUri = syntax.unit.spec.entryUri;
		this.unit = syntax.unit;
		this.map = syntax.unit.map;
		this.program = syntax.program;
		this.parseErrors = syntax.parseErrors;
		this.names = semantics.names;
		this.problems = semantics.problems;
	}

	/**
	 * The name at `offset`, with what it refers to. References are not sorted across
	 * declarations, so this scans them all.
	 */
	referenceAt(offset: number): Reference | undefined {
		let tightest: Reference | undefined;
		for (const reference of this.names.references) {
			if (!contains(reference.span, offset)) {
				continue;
			}
			// A zero-width synthetic name still counts, but a real one wins.
			if (!tightest || spanLength(reference.span) < spanLength(tightest.span)) {
				tightest = reference;
			}
		}
		return tightest;
	}

	/** The `#include` whose file name is at `offset`. */
	includeAt(offset: number): ResolvedInclude | undefined {
		return this.unit.includes.find((directive) => contains(directive.targetSpan, offset));
	}

	/** The macro use at `offset`. Scans every token: a unit's tokens are not in offset order. */
	macroUseAt(offset: number): MacroUse | undefined {
		for (const { span, expandedFrom } of this.unit.tokens) {
			if (expandedFrom && contains(span, offset)) {
				return { span, expansion: expandedFrom };
			}
		}
		return undefined;
	}
}

function spanLength(span: Span): number {
	return span.end - span.start;
}
