# Architecture: the big picture

```mermaid
flowchart LR
    subgraph VSCode["VS Code process"]
        grammar["language/<br/>TextMate grammar,<br/>snippets, brackets"]
        client["client/src/<br/>starts the server,<br/>status bar, P4 commands"]
    end
    subgraph Server["server process (Node)"]
        server["server/src/<br/>parses, analyses,<br/>answers requests"]
    end
    data["stdlib/ and packs/<br/>.p4 headers, docs, rules"]
    client <-- "LSP over IPC<br/>+ shared/protocol.ts" --> server
    data --> server
```

| Part          | Runs in        | Job                                                                    |
| ------------- | -------------- | ---------------------------------------------------------------------- |
| `language/`   | VS Code itself | first colours, brackets, snippets. Pure data, no code.                 |
| `client/src/` | VS Code        | [the client](./client): start the server, status bar, commands.        |
| `server/src/` | its own Node   | [the server](./server): everything that understands P4.                |
| `shared/`     | both           | the P4-only messages, one file, so both sides type-check against it.   |
| `stdlib/`     | read by server | p4c's standard headers (`core.p4`, `v1model.p4`), so includes resolve. |
| `packs/`      | read by server | one folder per architecture ([packs](./server/packs-and-rules)).       |

## Start-up, in four steps

1. VS Code activates the extension when the folder has a `.p4` file or a
   `p4project.json` (`activationEvents` in `package.json`).
2. The client starts `dist/server.js` and tells it where `stdlib/` and
   `packs/` are.
3. The server replies to `initialize` with what it supports
   (`lsp/capabilities.ts`).
4. On `initialized` it reads the `p4.*` settings, loads packs, scans for `.p4`
   files and works out the [targets](./server/projects).

## Colour comes from two places

1. **The grammar** (`language/p4.tmLanguage.json`) colours instantly, before
   the server is up. It only sees one line at a time.
2. **Semantic tokens** from the server paint over it, using what only the
   analysis knows: is this name a header type or a struct, a table or an action?

Colours follow the nearest C++ idea ([decision 009](/decisions/009-colours)).

Next: [the client](./client), then [the server](./server).
