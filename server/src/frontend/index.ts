/** The front end, as other components see it: `Frontend` makes an `Analysis`, and the rest helps read one. */

export type { Analysis } from './analysis.js';
export { Frontend, type UnitToAnalyze } from './frontend.js';
export {
	lookup,
	type Reference,
	resolveAlias,
	type Scope,
	scopeAt,
	type Sym,
	type SymbolKind,
	type Type,
	typeToString,
	visibleSymbols,
	widthOf
} from './semantics/binder/model.js';
export { BUILTIN_PACK_RULES, type Rule, type RuleSettings } from './semantics/checks/rules/index.js';
export type { Problem, Severity } from './semantics/problems/problem.js';
export { annotationName, controlPlaneName, findAnnotation } from './semantics/queries/controlPlane.js';
export { buildParserGraph, type ParserGraph } from './semantics/queries/parserGraph.js';
export { exprSource, signatureOf, typeLabel } from './semantics/queries/render.js';
export type * as ast from './syntax/ast/ast.js';
export { contains, nodePathAt, walk } from './syntax/ast/astWalk.js';
export type { AnnotationDoc, CuratedDoc, PackInfo, UnitSpec } from './syntax/unit/index.js';
export { isIdentPart } from './syntax/unit/lexer/chars.js';
export { isKeyword, KEYWORDS, type Span, T, type Token } from './syntax/unit/lexer/token.js';
