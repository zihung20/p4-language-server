# LSP component

`lsp/` is where the server meets VS Code, in two halves. `connection/` speaks
LSP: it turns each message into a call on `Session`, turns the result into
a message back, and decides when errors are sent.
`session/` holds `Session`, which knows the workspace (file texts,
settings, projects, packs, analyses, compiler results) and works out what each
answer needs: where a position is, a file's analysis, a file's diagnostics.

```mermaid
flowchart TD
    V["VS Code"] == "hover at basic.p4:122" ==> C["<b>connection/</b><br/>messages in and out"]
    C == "1 locate, returns a Cursor" ==> S["<b>session/</b><br/>Session"]
    S -- "contextOf, returns a FileContext" --> T["targets/"]
    S -- "analyze, returns an Analysis" --> F["frontend/"]
    C == "2 computeHover(Cursor)" ==> X["features/"]
```

A `FileContext` says which entry and target answer for the file. A request, an edit and a compile send these messages:

```mermaid
sequenceDiagram
    participant V as VS Code
    participant C as connection/
    participant S as Session
    participant F as features/
    Note over V,F: a request, in standardRequests.ts
    V->>C: hover at basic.p4, line 122
    C->>S: locate(uri, position)
    S-->>C: Cursor
    C->>F: computeHover(Cursor)
    F-->>C: Hover
    C-->>V: response
    Note over V,F: a change, in workspaceChanges.ts
    V->>C: didChange basic.p4
    C->>S: fileEdited(uri, text)
    Note over C: DiagnosticsPublisher waits 150 ms
    C->>S: diagnosticsFor(uri), for each open file
    S-->>C: Diagnostic[]
    C->>V: publishDiagnostics
    Note over V,F: a report from the Session
    S->>C: compiling(target, running)
    C->>V: p4/compiling
```

`Session` reports only through two callbacks, `log` and `compiling`,
which `connection/` sends on.

`connection/` splits messages by what they do. `standardRequests.ts` and
`customRequests.ts` hold the requests that only read. `workspaceChanges.ts`
holds every message that changes the workspace, and only it tells the
`DiagnosticsPublisher`, since a change can change the errors.

## locate

The hover handler calls `locate`, as does every request about a position. In
`analysisFor`, `contextOf` asks [the targets component](./targets#hover-example)
which unit answers for `basic.p4`, and `analyze` asks
[the front end](./frontend#hover-example) for that entry's analysis:

<<< @/../server/src/lsp/session/session.ts#locate{ts}

`Cursor` holds the analysis, the file, the offset in the unit and the
file's own tokens, which [the hover feature](./features#hover-example) turns into
Markdown. Requests about a whole file, such as the outline, call `analysisFor`
alone.

## Events

| Event                                | `lsp/` does                                                                                                                                                      |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| start-up                             | creates `Session`, which finds the projects and loads the packs; then reads the settings and publishes errors                                                    |
| a file opens or changes              | stores the text and reads its `#include` lines again; errors follow 150 ms after typing stops                                                                    |
| a save                               | runs the compiler 500 ms later, then republishes errors                                                                                                          |
| a file closes                        | reads the file from disk again, clears its errors and republishes the other files'                                                                               |
| a file changes on disk               | reads it again; a `p4project.json` reloads every project and pack, and a `.p4` file whose `#include` lines changed rebuilds the targets; then republishes errors |
| a `p4.*` setting changes             | reads the settings again and republishes errors                                                                                                                  |
| **P4: Select Target**                | makes the target active and republishes errors                                                                                                                   |
| hover, completion or another request | finds the analysis for the file and passes it to one feature                                                                                                     |

Nothing is analysed until a request or the diagnostics timer needs a result, as
[typing](../lifecycle#typing) draws. [A session, start to end](../lifecycle) draws
each event with the client's side.

## Diagnostics

VS Code never asks for diagnostics. `DiagnosticsPublisher` decides when to
send them, and `Session` decides what they are. An edit and a save take
different paths:

```mermaid
sequenceDiagram
    participant V as VS Code
    participant W as WorkspaceChanges
    participant P as DiagnosticsPublisher
    participant S as Session
    participant D as CheckResults
    participant R as CompileResults
    V->>W: didChange, on every key
    W->>S: fileEdited(uri, text)
    W->>P: publishSoon()
    Note over P: waits until no key for 150 ms
    loop each open file
        P->>S: diagnosticsFor(uri)
        S->>D: diagnosticsFor(uri)
        Note over D: reads the problems<br/>in the Analysis
        D-->>S: the problems as diagnostics
        S->>R: diagnosticsFor(uri)
        R-->>S: the last compile's errors
        S-->>P: both lists
        P->>V: publishDiagnostics, p4/inactiveRanges
    end
    P->>V: p4/fileStatusChanged
    V->>W: didSave
    W->>P: compileSoon(uri)
    Note over P: waits until no save of the file for 500 ms
    P->>S: compile(uri)
    S->>R: compileUnitsReading(uri)
    Note over R: picks the units to compile,<br/>runs the pack's compiler,<br/>keeps the result per unit
    Note over P: then each open file again, as above
```

Every open file is sent again, since an edit to `check.p4` changes the errors
of every file that includes it. Each file has its own save timer, so saving
twice quickly compiles once.

`CheckResults` returns the problems in the file's `Analysis`. A vendor header gets
none, and `p4.diagnostics.allTargets` adds what other targets' units report, prefixed
`[target]`. `CompileResults` returns the active target's errors, or every
target's with `compiler.allTargets` in `p4project.json`.
[The features component](./features#problems) covers where each kind of
problem comes from.

## Files

| File, in `lsp/`                                                    | Read it for                                                        |
| ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `connection/languageServer.ts`                                     | the start: builds `Session`, attaches the rest                     |
| `connection/standardRequests.ts`, `customRequests.ts`              | the requests that only read                                        |
| `connection/workspaceChanges.ts`                                   | the messages that change the workspace                             |
| `connection/diagnosticsPublisher.ts`                               | when errors are sent                                               |
| `session/session.ts`                                               | `Session`                                                          |
| `session/settings.ts`                                              | the `p4.*` settings; a new one is declared in `package.json` first |
| `session/checkResults.ts`, `compileResults.ts`, `compilePolicy.ts` | where errors come from                                             |
