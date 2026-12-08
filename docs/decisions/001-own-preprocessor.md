# 001: Keep our own preprocessor instead of `cpp -E`

## Context

Tofino programs rely on `#include` inside `#ifdef`, function-like macros and
`-D` defines. Units need to see the same text the compiler sees.

## Options

1. Run `cpp -E` (or `p4c --pp`) and analyse its output.
2. Extend the base's preprocessor.

## Choice

Option 2. `cpp` must be installed (often it is only inside a VM), runs in a
separate process on every keystroke, and its output loses columns inside macro
expansions. Ours keeps the span of the macro use on every expanded token, so
errors and navigation land in the right place.

## Added

A `splice` callback so includes join one token stream, a shared macro table
across files, `#include MACRO`, and a base offset per file.

## Consequences

Exotic `cpp` features (`##`, `#` stringify, variadic macros) are missing until a
real program needs them.
