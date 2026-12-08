# frontend/semantics/

From the AST to what the program means. Start at `index.ts`, which `Frontend` calls.

| Folder      | Holds                                        |
| ----------- | -------------------------------------------- |
| `binder/`   | each name linked to its declaration          |
| `checks/`   | `findProblems`: every problem in a program   |
| `queries/`  | lookups that features and checks share       |
| `problems/` | `Problem`, and every code the server reports |

More: [semantics](../../../../docs/architecture/server/frontend/semantics.md).
