# lsp/session/

`Session`: everything the server knows about the workspace (settings, files,
packs, projects, analyses) and every answer worked out from it.
`checkResults.ts` turns each file's problems into diagnostics, and `compileResults.ts`
runs the pack's compiler on the units `compilePolicy.ts` picks and keeps each
unit's errors. `Session.diagnosticsFor` joins the two.

More: [the LSP component](../../../../docs/architecture/server/lsp.md).
