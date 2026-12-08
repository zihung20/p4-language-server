# features/

One LSP feature per file: a `Cursor` (`cursor.ts`) or an `Analysis` in, LSP
types out. `completion/` is a folder: `context.ts` works out where the cursor
is, the other files produce items. A feature never imports another; shared
code goes in `cursor.ts`, `locations.ts` or lower.

`diagnostics.ts` only converts problems to LSP: diagnostics are pushed, not
requested, so `workspace/diagnosticsCollector.ts` gathers them and
`lsp/diagnosticsScheduler.ts` decides when.

More: [request lifecycle](../../../docs/architecture/server/request-lifecycle.md).
