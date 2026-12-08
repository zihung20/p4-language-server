# lsp/connection/

The LSP half: turns each message from VS Code into a call on the `Session`, and
the result into a message back. `server.ts` opens the connection and builds a `LanguageServer`, which
creates the `Session` and attaches `standardRequests.ts` and `customRequests.ts`,
which only read, and `workspaceChanges.ts`, which holds every message that
changes the workspace. `diagnosticsPublisher.ts` decides when errors are
sent; `capabilities.ts` says what we support.

More: [the LSP component](../../../../docs/architecture/server/lsp.md).
