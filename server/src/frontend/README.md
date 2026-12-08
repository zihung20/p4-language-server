# frontend/

`Frontend` (`frontend.ts`) turns P4 text into an `Analysis` (`analysis.ts`). Start at
its `build` method, which runs both halves in order. Other components import only
`index.ts`.

| Folder       | Holds                                  |
| ------------ | -------------------------------------- |
| `syntax/`    | from text to the syntax tree (AST)     |
| `semantics/` | from the AST to what the program means |

More: [the front-end component](../../../docs/architecture/server/frontend.md).
