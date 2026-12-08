# 002: Analyse units with one global offset space

## Context

The base analysed each file on its own and treated `#include` as a scope import.
That breaks on macros defined in one file and used in another, on
`#ifdef`-guarded includes, and on the same header meaning different things under
two targets.

## Choice

Analyse a **unit**: entry + defines + every include, spliced once, like the
compiler. Every file gets a `base` offset, so a unit offset is `base + offset in
file`. `SourceMap` maps back. Defines live at a negative base so they never
collide with a file.

## One offset space

The parser, binder and every feature keep working on plain numbers. Only the
edges (LSP positions in and out) go through the map.

## Consequences

Offset order is not include order, so the binder asks `unit.orderOf(offset)` for
declaration order. A file read by several units is analysed several times; the
analyzer caches per unit and the benchmark
([performance](/contributing/performance)) shows this is fast enough.
