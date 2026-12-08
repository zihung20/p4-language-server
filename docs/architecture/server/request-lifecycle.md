# Life of a request

## A hover

```mermaid
sequenceDiagram
    participant C as client
    participant H as lsp/handlers.ts
    participant S as workspace/Session
    participant A as Analyzer
    participant F as features/hover.ts
    C->>H: textDocument/hover (uri, line, char)
    H->>S: locate(uri, position)
    S->>S: contextOf(uri): which target and entry?
    S->>A: analyzeSpec(entry, defines, pack)
    A-->>S: Analysis (cached if nothing changed)
    S-->>H: Cursor: analysis, uri, offset, tokens
    H->>F: computeHover(cursor)
    F-->>H: Hover (Markdown)
    H-->>C: response
```

Every position request goes the same way: `session.locate` turns
(file, line, column) into a `Cursor` (`features/cursor.ts`): the `Analysis`
of the right unit, the file, the offset inside the unit, and the file's tokens.
Every position feature takes that one `Cursor` and returns an LSP answer. Features never see
the connection, so a test calls them directly.

`Analyzer` caches one `Analysis` per unit. Before reusing one it compares the
text of every file the unit read with the current text, and rebuilds if any
differs. A second hover in an unchanged file costs that comparison.

## Diagnostics

Diagnostics are pushed, not requested. `lsp/diagnosticsScheduler.ts` decides
when:

```mermaid
flowchart TD
    edit["didChange"] -->|"150 ms after typing stops"| own["server's own diagnostics<br/>for every open file"]
    save["didSave"] -->|"500 ms, per file"| compile["run the pack's compiler<br/>for each entry reading the file"]
    compile --> own
    own --> publish["publishDiagnostics"]
```

Every open file is republished after an edit, because an edit to a header file
changes the diagnostics of every file that includes it.

`workspace/diagnosticsCollector.ts` (`DiagnosticsCollector`) builds one file's list:
the unit's own problems, then the always-on checks (`analysis/checks/`), then
the pack's rules, cached per analysis. With
`p4.diagnostics.allTargets` it adds the problems the file has in other targets'
units, prefixed `[target]`. All of these are `Problem`s (`common/problem.ts`), in
unit offsets; `features/diagnostics.ts` converts them to LSP. Compiler output
names files and lines directly, so `compiler/` makes LSP diagnostics itself and
the scheduler adds them last.
