# The server

Read it in five tiers, top to bottom. Each tier only calls the tiers below it
([layers](./server/layers) has the exact rule).

```mermaid
flowchart TD
    subgraph T1["1 · Protocol edge"]
        lsp["lsp/<br/>the only code that sees the connection"]
    end
    subgraph T2["2 · Workspace state"]
        ws["workspace/<br/>Session: settings, open files,<br/>packs, projects, analyzer"]
    end
    subgraph T3["3 · Answers"]
        features["features/<br/>hover, completion, rename, …"]
        compiler["compiler/<br/>compile on save"]
        cross["crossUnit/ · knowledge/<br/>links across units · hover prose"]
    end
    subgraph T4["4 · The project"]
        project["project/<br/>include graph, entries, targets"]
        packs["packs/ · rules/<br/>architectures and their checks"]
    end
    subgraph T5["5 · Analysis core"]
        analysis["analysis/<br/>bind names and types, checks"]
        unit["unit/<br/>entry + includes → one text"]
        syntax["lexer/ · preproc/ · parser/ · files/ · common/"]
    end
    T1 --> T2 --> T3 --> T4 --> T5
```

## One request, through the tiers

A hover on `hdr.ipv4`:

1. **lsp/** gets `textDocument/hover` and asks the session for a cursor.
2. **workspace/** finds which target and entry the file belongs to, and gets
   that unit's `Analysis` (cached if nothing changed).
3. **features/hover.ts** reads the analysis and returns Markdown.
4. **lsp/** sends it back.

Tiers 4 and 5 did the real work when the analysis was built: find the entry,
flatten its includes, parse, bind. Full walk-through:
[life of a request](./server/request-lifecycle).

## The folders

| Tier | Folder       | Holds                                                         |
| ---- | ------------ | ------------------------------------------------------------- |
| 1    | `lsp/`       | handlers, custom requests, when to publish diagnostics        |
| 2    | `workspace/` | `Session`, settings, building one file's diagnostics          |
| 3    | `features/`  | one LSP feature per file: an `Analysis` in, LSP types out     |
| 3    | `compiler/`  | runs the pack's compiler, turns its output into diagnostics   |
| 3    | `crossUnit/` | matches one declaration across the units that read its file   |
| 3    | `knowledge/` | hover text not in the source: spec excerpts, built-in methods |
| 4    | `project/`   | projects, include graph, entries, targets, `p4project.json`   |
| 4    | `packs/`     | loads packs, detects which one a file uses                    |
| 4    | `rules/`     | per-architecture checks over a read-only `ProgramView`        |
| 5    | `analysis/`  | binder (names, scopes, types) and always-on checks            |
| 5    | `unit/`      | builds a unit and its source map                              |
| 5    | `preproc/`   | `#include`, `#define`, `#if`                                  |
| 5    | `parser/`    | tokens → syntax tree                                          |
| 5    | `lexer/`     | text → tokens                                                 |
| 5    | `files/`     | file text from editors or disk, include resolution            |
| 5    | `common/`    | `Problem`, the one diagnostic type inside the server          |

Each folder has a `README.md` of a few lines.

## Deep dives, in reading order

1. [Life of a request](./server/request-lifecycle): hover and diagnostics, end to end
2. [Units and source maps](./server/units): why a file is analysed inside its entry
3. [The analysis pipeline](./server/pipeline): text → tokens → tree → symbols
4. [Lexer, preprocessor, parser](./server/parser)
5. [Binder and symbols](./server/binder)
6. [Projects and targets](./server/projects)
7. [Packs and rules](./server/packs-and-rules)
8. [Dependency layers](./server/layers)
