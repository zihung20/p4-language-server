# Changelog

## Unreleased

Changed

- A project's own packs load only from the folders listed in `packs` in `p4project.json`; a `.p4packs/` folder is no longer read without it.
- A preprocessor warning, such as `#warning`, has its own code, `preprocessor-warning`. `preprocessor` now covers only errors.

Fixed

- Hover on a macro works in a file with an `#include`, and go to definition on a macro jumps to its `#define`.
- Creating a file that an `#include` could not find clears the error straight away.
- Closing a file without saving updates the errors of the other open files.

## 0.4.0 — 2026-12-06

Changed

- Project settings moved from VS Code settings into `p4project.json`, which takes effect on save. See [configuration](/using/configuration).
- `rules` turns off any problem by its code. See [problems](/using/diagnostics).
- Packs cover every bundled header (PSA, PNA, eBPF, uBPF, XDP) and are named `<architecture>-<target>`, such as `v1model-bmv2`. `pack.json` is checked against a schema.
- The picked target is remembered per folder.
- Templates come only from completion, and only where they fit.

Added

- Hover shows the comment above a declaration and a constant's value; completion shows pack docs.
- A `.p4packs/` folder is found in every project of the window.

Fixed

- Unclosed comments and strings, and bad integers, are reported instead of hiding the rest of the file.
- Fewer false header warnings: Tofino intrinsic headers, `if` guards on `select` values, `emit` in loops and `switch`, parsers with many paths.
- Compiler errors clear when the compiler is turned off or a target goes away, and the status bar spinner and label stay correct.
- Overloads, duplicate structs, `~`/`!` widths and `FOO()` macros are read correctly.
- Rename refuses keywords; a new file named by an `#include` links at once.
- A failing compile after a save, or a failure while reading settings, is logged instead of stopping the server.

## 0.3.0 — 2026-11-28

First release.

- Highlighting: a grammar plus semantic tokens; `#if`-excluded code is greyed out.
- Completion by position: states after `transition`, width-matched constants in `select`, real members after `.`.
- Hover with widths, bit offsets, control-plane names, architecture notes and the spec section.
- Go to definition, references, rename, outline, folding and workspace symbols, across targets.
- Errors for mistakes `p4c` accepts, such as unreachable states and unguarded header reads.
- Projects and targets: entries found automatically or listed in `p4project.json`; switch from the status bar.
- Each file is analysed inside the entry that includes it, with its macros and defines.
- Packs for v1model and TNA/T2NA, plus your own; architecture rules configurable with `p4.rules`.
- Compile on save with the target's compiler.
- P4_16 1.2.5 syntax, and the standard headers bundled.
