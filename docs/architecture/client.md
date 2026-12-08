# The client

Small on purpose: three files, about 150 lines. Everything that understands P4
lives in the server.

```mermaid
flowchart TD
    ext["extension.ts<br/>activate(): start the server"] --> lc["LanguageClient<br/>(vscode-languageclient)"]
    ext --> sb["statusBar.ts<br/>'P4: bmv2 ▾'"]
    ext --> cmd["commands.ts<br/>P4: Select Target, …"]
    lc <-->|"standard LSP:<br/>hover, completion, …"| server["server"]
    sb -->|"FileStatusRequest"| server
    cmd -->|"TargetsRequest, SelectTargetRequest,<br/>IncludeChainRequest, …"| server
```

| File           | Does                                                                                       |
| -------------- | ------------------------------------------------------------------------------------------ |
| `extension.ts` | starts the server, passes `stdlib/`, `packs/`, other extensions' packs and workspace trust |
| `statusBar.ts` | shows the open file's target (or "standalone"), and "compiling …" while a compile runs     |
| `commands.ts`  | the **P4:** commands; each sends one custom request and shows the reply                    |

## What it does not do

Hover, completion, go to definition and the rest are **not** in the client.
`LanguageClient` forwards them to the server and shows the answers. Adding a
standard feature never touches the client.

## Custom messages

Anything outside standard LSP is declared once, in `shared/protocol.ts`:

<<< @/../shared/protocol.ts

The client sends it, `server/src/lsp/customRequests.ts` answers it. Change the
shape and both sides fail to compile.

Next: [the server](./server).
