# Server

The server is a Node process that understands P4. It keeps the text of every
open file, finds the entries and targets in the workspace, analyses units with
its own parser and binder, and answers every LSP request.

It has its own parser because completion after `hdr.ipv4.` must answer within
about 100 ms in code that does not compile yet, and p4c stops at the first
error and takes seconds. The target's real compiler still runs on save, for the
full type checking and device limits the server does not copy
([decision](/decisions/#own-front-end)).

Its code, `server/src/`, is split into components, one folder each.
Every arrow points down: a component calls and imports only the ones below it,
so tests call each one directly and the parser can be tested on a string. When
the compiler run needs the pack's compiler command, `lsp/` looks the pack up and
passes it in.

The numbers in the diagram follow a hover on `hdr.ipv4.ttl` in
`examples/basic/basic.p4`:

```mermaid
flowchart TD
    vscode["VS Code"] == "hover at basic.p4:122" ==> lsp["<b>lsp/</b><br/>receives every request"]
    lsp == "1 which unit reads basic.p4?" ==> targets["<b>targets/</b><br/>projects, entries, packs"]
    lsp == "2 analyse that unit" ==> frontend["<b>frontend/</b><br/>text to Analysis"]
    lsp == "3 hover text at this Cursor" ==> features["<b>features/</b><br/>hover, completion, …"]
    features -- "reads the Analysis" --> frontend
    targets -- "uses its types" --> frontend
```

`lsp/` is the only component that drives a request. For the hover:

1. `targets/` returns a `FileContext`, which names the entry `basic.p4` belongs to
   and its pack.
2. `lsp/` passes the `FileContext` to `frontend/`, which returns the unit's
   `Analysis`.
3. `features/` turns the result into the Markdown VS Code shows.

Each component's page picks up this hover where the page before it stopped,
in the order the code runs, and then covers the rest of what the component
does. The hover starts in [the LSP component](./server/lsp).

Each handler is two lines. `locate` does steps 1 and 2, and the feature
does step 3:

<<< @/../server/src/lsp/connection/standardRequests.ts#hover{ts}

Steps 1 and 2 are the same for every request about a position, so the
position handlers share them in `Session.locate`, which
[the LSP component](./server/lsp#locate) shows.

| Component   | Job                                                                                                          | Page                                     |
| ----------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------- |
| `lsp/`      | receives every LSP message, keeps the open files and settings, and decides when to send diagnostics          | [LSP component](./server/lsp)            |
| `targets/`  | finds the projects, entries and targets, loads the packs, and says which unit answers for a file             | [targets component](./server/targets)    |
| `frontend/` | reads an entry and its includes as one unit, lexes, preprocesses, parses and binds it, runs checks and rules | [front-end component](./server/frontend) |
| `features/` | one file per answer, such as hover, completion, rename, outline and colours, plus the compiler run on save   | [features component](./server/features)  |

Below them, `files/` holds file text, from the open editor or the disk. The
`Session` creates its `FileStore` and passes it to `targets/` and `frontend/`.
