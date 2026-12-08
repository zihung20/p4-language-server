# What a language server is

VS Code knows nothing about P4. An extension teaches it, in two parts:

- a **client** that runs inside VS Code, and
- a **language server**, a separate program that does the real work.

They talk over the [Language Server Protocol](https://microsoft.github.io/language-server-protocol/)
(LSP): JSON messages like "this file opened", "what is at line 12?", "here are
the errors".

```mermaid
sequenceDiagram
    participant U as You
    participant C as VS Code + client
    participant S as Server
    U->>C: open main.p4
    C->>S: didOpen (full text)
    S-->>C: publishDiagnostics (errors)
    U->>C: hover over hdr.ipv4
    C->>S: hover (file, line, column)
    S-->>C: "ipv4_t — 160 bits (20 bytes)"
    U->>C: type a character
    C->>S: didChange (the edit)
    S-->>C: publishDiagnostics (updated)
```

Three kinds of message, and that is all of LSP:

| Kind         | Direction       | Example                                       |
| ------------ | --------------- | --------------------------------------------- |
| notification | either way      | `didOpen`, `didChange`, `publishDiagnostics`  |
| request      | client → server | `hover`, `completion`, `definition`, `rename` |
| response     | server → client | the answer to one request                     |

## Why a separate program

- A slow analysis cannot freeze the editor.
- The server is plain Node with no VS Code API, so tests drive it directly.
- Any editor that speaks LSP could use it.

Microsoft's libraries do the protocol work: `vscode-languageclient` on the
client, `vscode-languageserver` on the server. Our code only sees typed calls
like `connection.onHover(params => …)`.

Next: [P4 words](./p4-words).
