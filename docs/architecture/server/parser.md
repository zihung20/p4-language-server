# Lexer, preprocessor, parser

```mermaid
flowchart LR
    text["text"] -->|"lexer/lexer.ts<br/>Scanner"| tokens["tokens + trivia"]
    tokens -->|"preproc/preprocessor.ts"| active["active tokens,<br/>macros expanded"]
    active -->|"parser/parser.ts"| tree["ast.Program"]
```

All three are hand-written. [Decision 007](/decisions/007-hand-written-parser)
explains why not tree-sitter or a parser generator.

## Lexer

`lex(text)` returns tokens with exact spans. Comments and whitespace are not
thrown away: each token carries the trivia before it as `leading`, so the text
can be rebuilt exactly (folding and doc comments use this). A `#` first on a
line makes one `Directive` token for the whole logical line; the lexer does not
interpret it.

- `lexer.ts`: the `Scanner` class, one method per token family.
- `punctuation.ts`: every operator, matched longest first.
- `chars.ts`: character classes. `token.ts`: the `T` token kinds and keywords.

## Preprocessor

P4 uses the C preprocessor. Ours runs on tokens, not text, so every token keeps
the span it had in its file, and a token produced by a macro carries the span
of the macro use plus an `expandedFrom` note for hover
([decision 002](/decisions/002-own-preprocessor)).

- `preprocessor.ts`: the `Preprocessor` class: walks tokens, dispatches
  directives, splices included files in when building a unit.
- `conditionals.ts`: the `#if` stack and the inactive ranges it leaves.
- `directives.ts`: parsing `#define` and `#include`.
- `macros.ts`: `MacroExpander`. `condition.ts`: evaluating `#if` expressions.

## Parser

Recursive descent. `parser/state.ts` holds `ParserState`: the position, the
errors, `peek`/`eat`/`expect`, and `speculate`/`lookahead` for trying a parse
and backing out. Each grammar area is a file of plain functions that take the
state first:

| File                   | Grammar                                       |
| ---------------------- | --------------------------------------------- |
| `parseTopLevel.ts`     | the program, declarations, annotations        |
| `parseTypes.ts`        | types, type arguments, parameters             |
| `parseDeclarations.ts` | header, struct, enum, extern, action, …       |
| `parseParserBlock.ts`  | parser blocks, states, `transition`, `select` |
| `parseControlBlock.ts` | controls and tables                           |
| `parseStatements.ts`   | statements                                    |
| `parseExpressions.ts`  | expressions, by precedence                    |

The tree types are in `parser/ast/`; `parser/astWalk.ts` walks any tree
generically (`walk`, `nodePathAt`), so a new node kind needs no visitor update.

Two rules the parser keeps:

- **It never throws.** What it cannot parse becomes an `ErrorNode`, and it
  resumes at the next declaration boundary.
- **It never uses a symbol table.** In `(T) x`, whether `T` is a type is only
  known after binding, and while typing the symbol table is always a keystroke
  behind. Ambiguous spots are parsed speculatively and the leftover choice is
  kept on the node (`ParenExpr.castCandidate`) for the binder to settle.
