# server/

The language server: a separate Node process that understands P4.

Start at `server/src/lsp/connection/languageServer.ts`: it attaches the code for every LSP
message, which calls the `Session` (`server/src/lsp/session/session.ts`).

More: [the server](../docs/architecture/server.md).
