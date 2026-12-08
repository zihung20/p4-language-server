# frontend/syntax/

From text to the syntax tree (AST). Start at `index.ts`, which `Frontend` calls.

| Folder    | Holds                                                                          |
| --------- | ------------------------------------------------------------------------------ |
| `unit/`   | an entry and its includes as one token stream, through `lexer/` and `preproc/` |
| `parser/` | tokens to the AST                                                              |
| `ast/`    | the AST's node types, and a walker for any tree                                |

More: [syntax](../../../../docs/architecture/server/frontend/syntax.md).
