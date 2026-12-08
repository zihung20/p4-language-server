# Units and source maps

A P4 file is rarely meaningful alone. `pipeline.p4` uses headers declared in
`headers.p4`, which is only included by `main.p4`, compiled with `-DTOFINO`.
So the server never analyses a file on its own. It analyses a **unit**: what
the compiler sees when it compiles one entry file.

```mermaid
flowchart TD
    main["main.p4 (entry)"] --> core["core.p4"]
    main --> tna["tna.p4"]
    main --> headers["headers.p4"]
    main --> pipeline["pipeline.p4"]
    pipeline --> headers
    style headers stroke-dasharray: 4
```

`unit/buildUnit.ts` preprocesses the entry and splices each included file's
tokens in at its `#include`, once per file (the dashed `headers.p4` is read
once). The target's defines are set before the first line.

## One offset space

Every file in the unit gets a **base**: its start offset in one shared number
line. A token in `headers.p4` at file offset 40, with `headers.p4` at base
12 000, has unit offset 12 040. Spans everywhere (tokens, tree nodes, symbols)
are unit offsets.

```mermaid
flowchart LR
    a["core.p4<br/>base 0"] --- b["tna.p4<br/>base 5 210"] --- c["headers.p4<br/>base 12 000"] --- d["pipeline.p4<br/>base 12 900"] --- e["main.p4<br/>base 15 300"]
```

`unit/sourceMap.ts` (`SourceMap`) converts both ways: a unit offset to a file,
line and column for the editor, and an editor position back to a unit offset.
Bases follow file order, not include order, so `Unit.orderOf(offset)` gives
the position in the token stream; the binder uses it for "declared before use".

[Decision 003](/decisions/003-unit-analysis) explains why one offset space and
not per-file analysis.
