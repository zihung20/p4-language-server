# features/compiler/

Runs a pack's compiler on an entry (`compilerRunner.ts`) and turns its output
into diagnostics with the pack's `errorFormats` (`parseOutput.ts`). It declares
the fields it reads from a pack's `compiler` in `CompileRequest`; `lsp/` passes
the pack's settings in.

More: [features](../../../../docs/architecture/server/features.md).
