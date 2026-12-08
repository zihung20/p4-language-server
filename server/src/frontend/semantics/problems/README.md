# frontend/semantics/problems/

`Problem`, the diagnostic an `Analysis` holds, in unit offsets. The binder,
checks and rules report it directly. The lexer, preprocessor and parser report
smaller shapes without a code; `checks/index.ts` gives them one and turns
them into `Problem`s. `features/diagnostics.ts` turns `Problem` into LSP.

More: [problems](../../../../../docs/architecture/server/frontend/semantics.md#problems).
