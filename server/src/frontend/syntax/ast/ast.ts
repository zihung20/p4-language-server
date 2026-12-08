// The syntax tree the parser builds. Every node has a `kind` and a `span`
// (unit offsets); docs/architecture/server/frontend/syntax.md covers spans and error nodes.
export type * from './base.js';
export type * from './types.js';
export type * from './expressions.js';
export type * from './statements.js';
export type * from './declarations.js';
