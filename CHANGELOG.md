# Changelog

All notable changes to the P4 Language extension are documented here. The
format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and
this project adheres to [Semantic Versioning](https://semver.org/).

## [0.2.0] — 2026-09-15

### Added

- **Missing semicolons are reported.** Every statement and declaration except a
  block must end in `;` (spec §12); the error is anchored at the end of the
  statement rather than on whatever token follows on the next line.
- **Use-before-declaration is reported.** P4 resolves names in declaration
  order and `p4c` rejects a use that precedes its declaration (`declaration
  not found`); the binder now does the same, with parser state names as the
  one permitted forward reference. Go-to-definition still lands on the
  declaration the use meant.
- **Statement placement checks** from spec §12: `return` in a parser, `exit` in
  a parser or function, `switch` in a parser or action, a `return` with a value
  outside a function, a `transition` outside a parser state, and statements
  after the `transition` of a parser state.
- **A stray `;` after a `transition` is reported.** `transition select(...) { }`
  ends at its `}` and a parser state's `transition` is its last statement, so
  `p4c` rejects a `;` in either place (`syntax error, unexpected ;,
  expecting }`). A `;` *before* the transition stays legal — it is an
  `emptyStatement`.
- **Calling a value member as a method is reported.** `t.apply().hit()` is a
  call on a `bool` field; `p4c` rejects it with `... is not a method`. Applies
  to the `apply()` result fields, header stack accessors and properties, enum
  members, error constants and ordinary fields.

### Fixed

- **`unguarded-header-read` no longer misfires on `&&` guards.** Only the left
  operand of `a.isValid() && b.isValid()` used to narrow, so reads of `b` in
  the guarded branch were flagged. Both operands now narrow, `||` is its exact
  dual, the `else` of an `&&` no longer claims either header is invalid, and
  the condition itself is visited under short-circuit evaluation.
- **`unguarded-header-read` no longer misfires on a ternary.** Each arm of
  `h.isValid() ? h.f : 0` is now narrowed by its own branch of the condition,
  the same way an `if` is.
- **Picking `select` no longer leaves a `;` after the block.** The `state`
  snippet ends in `transition accept;`; choosing the `select` completion at
  that tabstop now removes the `;` that would otherwise follow the `}`.

## [0.1.0] — 2026-09-12

First public release.

### Added

- **Syntax highlighting** in two layers: a TextMate grammar for P4₁₆ keywords,
  contextual table properties, match kinds and every numeric literal form, plus
  semantic tokens that separate header types from structs from controls, mark
  parameter directions, grey out `#if`-excluded regions and strike through
  `@deprecated` symbols.
- **Position-aware completion** — parser states after `transition`, width-matched
  constants inside a `select`, not-yet-extracted headers in `packet.extract(`,
  a table's own actions after `default_action`, match kinds in a `key` block,
  files after `#include <`, and the members of a resolved type after `.`.
- **Hover** merging three sources: computed facts about the program (header
  widths, field bit offsets, control-plane names), around 60 curated v1model
  notes, and excerpts from 65 sections of the P4₁₆ specification.
- **Navigation** — go-to-definition (including into the bundled `core.p4` and
  `v1model.p4`, to parser states, macros and included files), find-all-
  references, document highlight, scope-correct rename, a hierarchical outline,
  workspace symbols and folding.
- **Diagnostics for mistakes `p4c` accepts** — parser states unreachable from
  `start`, states that can never reach `accept`, `select` arms with no
  `default`, headers parsed but never emitted, emit order contradicting extract
  order, and unguarded reads of conditionally-valid headers.
- **Optional `p4c` integration** (`p4.compiler.enable`), merging the real
  compiler's errors on save. It probes once and stays silently disabled when no
  compiler is installed.
- The p4lang standard library headers are bundled, so `#include <core.p4>`
  resolves with nothing installed locally.
