# Changelog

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
