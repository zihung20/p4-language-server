# 008: Plain functions over a state object; no exceptions to the limits

Replaces the "factories" and "tracked debt" parts of [006](./006-readability-limits).

## Context

The parser and binder were factories, `xRules(c, g)`, whose body held every
rule as a closure, with a hand-kept interface (`Grammar`, `Binder`) so modules
could call each other. Go-to-definition on a rule landed on the interface, not
the code, and the factories were exempt from the function-length limit. A
`LEGACY` list let ten inherited files break the limits with warnings.

## Choice

- The parser state is a class, `ParserState`; the binder's is `BindState`.
  Grammar and bind modules are files of plain exported functions that take the
  state first (`parseExpression(p)`, `resolveExpr(b, …)`) and import each other
  directly. Same-folder cycles are fine; only cross-folder ones are banned.
- Larger stateful pieces (`Scanner`, `Preprocessor`, `MacroExpander`,
  `ConditionalStack`, the header-read checker) are small classes, one method
  per case.
- The `LEGACY` list is gone. Every file meets the limits; a new violation is an
  error.
- knip (`npm run lint:unused`) keeps unused exports and files out.

## Consequences

Go-to-definition works everywhere, there is no interface to keep in sync, and
no file has a special status. Splitting a long function is now always the fix.
