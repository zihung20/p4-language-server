import type { FileStore } from '../../files/index.js';
import type * as ast from './ast/ast.js';
import { parse, type ParseError } from './parser/parser.js';
import { buildUnit, type Unit, type UnitSpec } from './unit/index.js';

/** What the syntax half makes: the unit's tokens, and the syntax tree (AST) built from them. */
export interface Syntax {
	readonly unit: Unit;
	readonly program: ast.Program;
	readonly parseErrors: readonly ParseError[];
}

/** The syntax half: from the files' text to the AST. */
export function readSyntax(spec: UnitSpec, files: FileStore): Syntax {
	const unit = buildUnit(spec, files);
	return parseUnit(unit);
}

export function parseUnit(unit: Unit): Syntax {
	const { program, errors } = parse(unit.tokens);
	// Token order is not offset order across files, so the root covers the whole unit text.
	const wholeUnit = { start: 0, end: unit.text.length };
	return { unit, program: { ...program, span: wholeUnit }, parseErrors: errors };
}
