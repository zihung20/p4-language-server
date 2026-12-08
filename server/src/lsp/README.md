# lsp/

The only code that talks to the LSP connection. `server.ts` wires it up;
`handlers.ts` and `customRequests.ts` answer requests; `diagnosticsScheduler.ts`
decides when to publish; `capabilities.ts` says what we support.

More: [request lifecycle](../../../docs/architecture/server/request-lifecycle.md).
