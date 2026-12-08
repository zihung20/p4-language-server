# Where to change things

| You want to…                          | Go to                                                                                   |
| ------------------------------------- | --------------------------------------------------------------------------------------- |
| support new syntax                    | `lexer/token.ts`, a `parser/parse*.ts`, `parser/ast/`, then `analysis/bind/`            |
| add a hover detail                    | `features/hover.ts`                                                                     |
| add a completion                      | `features/completion/context.ts` (where), then the matching file beside it              |
| add a check true for all P4           | `analysis/checks/`                                                                      |
| add a check true for one architecture | a rule in `rules/builtin/`, listed in `rules/index.ts`                                  |
| support a new architecture            | a new folder in `packs/` ([writing a pack](./writing-a-pack))                           |
| change how targets are found          | `project/projectModel.ts`                                                               |
| change compile-on-save                | `compiler/`, `lsp/diagnosticsScheduler.ts`                                              |
| add an LSP feature                    | `features/<name>.ts`, a handler in `lsp/handlers.ts`, `lsp/capabilities.ts`             |
| add an editor command                 | `client/src/commands.ts`, a request in `shared/protocol.ts` and `lsp/customRequests.ts` |
| add a setting                         | `package.json` `contributes.configuration`, then `workspace/settings.ts`                |

## Rules for the code

These are checked by `npm run check`; see [decision 006](/decisions/006-readability-limits).

- Files under 400 lines, functions under 60, nesting at most 4, at most 5
  parameters. No exceptions: split the code.
- Comments say _why_, at most 10 lines. Longer notes belong in these docs.
- The [layers](/architecture/server/layers) only point down. A feature never imports
  another feature.
- No unused files, exports or dependencies (knip).
- Prefer a well-known library to writing our own.
- A choice someone will later ask "why?" about gets a [decision](/decisions/) note.
