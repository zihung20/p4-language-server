# 009. Colour P4 like the nearest C++ idea

**Context.** No theme knows P4. The extension colours a file twice: the
TextMate grammar (`language/p4.tmLanguage.json`) at once, then the server's
semantic tokens on top. Earlier choices made P4 look unlike other languages:
tables had the type colour, parser states were grey, `key` and `actions`
looked like variables, and `32w16` came out in three colours.

**Options.** Invent P4-specific scopes and hope themes pick them up, or reuse
the scopes every theme already colours.

**Choice.** Each P4 construct takes the colour of the closest C++ idea, in
both the grammar and the semantic token `superType`:

| P4                                      | Reads like            | Dark+       |
| --------------------------------------- | --------------------- | ----------- |
| header, struct, enum, extern, control   | a type or class       | teal        |
| action, function, method, parser state  | a function            | yellow      |
| table, extern instance, variable, field | an object or variable | light blue  |
| constant, enum member, match kind       | a constant            | bright blue |
| `key`, `actions`, `entries`, `state`    | a declaration keyword | blue        |
| `if`, `switch`, `transition`, `return`  | control flow          | purple      |
| `32w16`                                 | one number            | green       |

A parser state is code you jump to by name, so it reads like a function. A
table is an object you `.apply()`, like a counter instance.

**Consequences.** `package.json` declares no `semanticTokenScopes`; the
P4-specific token types fall back to their `superType`. Each new P4 construct
picks a row of this table. `test/unit/grammar/` checks the colours in Dark+.
