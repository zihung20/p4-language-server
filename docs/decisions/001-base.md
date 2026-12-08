# 001: Fork Wqrld's P4 extension, refactor freely

**Context.** We want a P4_16 language server for v1model and Tofino projects with
many entries, shared includes and macros. Writing a parser and binder from
scratch is months of work.

**Options.** Two open-source bases were cloned and tested:

|              | Wqrld (`p4-vscode`)                                                | Ca1len           |
| ------------ | ------------------------------------------------------------------ | ---------------- |
| Language     | TypeScript, strict                                                 | plain JavaScript |
| Parser       | hand-written, error recovery, no symbol table                      | ANTLR generated  |
| Preprocessor | own: function-like macros, `#if` expressions                       | none             |
| Tests        | 186 passing                                                        | 81 passing       |
| Features     | hover, completion, definition, semantic tokens, checks p4c accepts | fewer            |

**Choice.** Fork Wqrld. Its parser keeps working on broken code, which an
editor needs, and it is typed. We keep its licence and NOTICE.

**Consequences.** Its structure was one-file-per-stage with very long closures
(parser 1,694 lines, binder 1,010). We are free to restructure; the parser and
binder are now split into modules. How the code is kept readable now is in
[008](008-plain-functions-no-exceptions.md).
