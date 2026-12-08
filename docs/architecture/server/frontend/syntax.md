# Syntax

`frontend/syntax/` turns P4 text into the syntax tree (AST). `Frontend` calls its
`readSyntax`, which takes two steps:

| Step                    | Folder    | Result                                                      |
| ----------------------- | --------- | ----------------------------------------------------------- |
| [build the unit](#unit) | `unit/`   | the entry and every file it includes, as one list of tokens |
| [parse](#parser)        | `parser/` | the AST, whose node types are in `ast/`                     |

## Hover example

You hover the first `ttl` of line 122:

```p4
hdr.ipv4.ttl = hdr.ipv4.ttl - 1;
```

Building the unit cuts the line into tokens:

```text
hdr   .   ipv4   .   ttl   =   hdr   .   ipv4   .   ttl   -   1   ;
```

Parsing groups the tokens into a tree. Each node is shown with the code it covers:

```text
AssignStmt                     hdr.ipv4.ttl = hdr.ipv4.ttl - 1;
├─ target: MemberExpr          hdr.ipv4.ttl
│  └─ object: MemberExpr       hdr.ipv4
│     └─ object: NameExpr      hdr
└─ value: BinaryExpr           hdr.ipv4.ttl - 1
   ├─ left: MemberExpr         hdr.ipv4.ttl
   └─ right: IntLiteral        1
```

A `MemberExpr` is something, a dot and a field name. In `hdr.ipv4.ttl` the field
is `ttl`, and the something is `hdr.ipv4`, which is a `MemberExpr` itself.

From the tree we know that `ttl` is a field name, but not which field.
[Semantics](./semantics#hover-example) finds that out.

## Unit

Line 120 of `basic.p4` sets `standard_metadata.egress_spec`, a field declared in
`v1model.p4`. `basic.p4` alone cannot explain that line, so the server reads an
entry together with every file it includes. This is called a **unit**
([P4 words](/basics/p4-words#units),
[decision 002](/decisions/002-unit-analysis)).

```mermaid
sequenceDiagram
    participant U as unit/
    participant F as files/
    participant P as preproc/
    participant L as lexer/
    U->>F: getText(basic.p4)
    F-->>U: text
    U->>P: preprocess(text)
    P->>L: lex(text)
    L-->>P: tokens
    loop each #35;include
        P->>U: splice(core.p4)
        Note over U,L: the same steps for core.p4
        U-->>P: tokens of core.p4
    end
    P-->>U: tokens of all files
```

An included file's tokens take the place of its `#include` line. Each part of the
result has its own use:

| Part of the unit      | Used for                                                 |
| --------------------- | -------------------------------------------------------- |
| tokens                | the parser's input                                       |
| source map            | [unit offsets](#unit-offsets) to file positions and back |
| includes              | hover and go to definition on an `#include`              |
| macros                | hover on a macro                                         |
| inactive ranges       | dimming the code an `#if` switches off                   |
| each file's text      | the [cache](../frontend#cache), to see if a file changed |
| preprocessor problems | errors such as a missing include file                    |

### Unit offsets

A unit is treated as one big file that contains every file. Each
word's position in it is one number, the **unit offset**, which counts the
characters before the word:

```text
 0                     6,620          10,427                    40,949
 ├─ basic.p4 ──────────┼─ core.p4 ────┼─ v1model.p4 ────────────┤
           ▲                                  ▲
           3,000                              12,748
           egress_spec used,                  egress_spec declared,
           basic.p4 line 120                  v1model.p4 line 71
```

This number also gives the file. `v1model.p4` starts at 10,427, so 12,748 is
2,321 characters into `v1model.p4`.

Every token, AST node and declaration stores its place as unit offsets. VS Code
uses a file, line and column instead, so `SourceMap` converts when a request
comes in and when the answer goes out. For go to definition on `egress_spec`:

```mermaid
sequenceDiagram
    participant V as VS Code
    participant S as Session
    participant M as SourceMap
    participant D as definition feature
    V->>S: basic.p4, line 120
    S->>M: toOffset(basic.p4, line 120)
    M-->>S: 3,000
    S->>D: offset 3,000
    Note over D: the name at 3,000<br/>is declared at 12,748
    D->>M: toLocation(12,748)
    M-->>D: v1model.p4, line 71
    D-->>V: v1model.p4, line 71
```

A unit offset says where the text is. It can't tell which code comes first in
the program. `egress_spec` is declared at 12,748 and used at 3,000, yet the
declaration comes first, since line 3 of `basic.p4` includes `v1model.p4`. To
report a name used before its declaration, the binder compares their places in
the unit's token list.

### Lexer

Lexing cuts a file's text into tokens. A token holds its kind, its text, its
place, and the comments and spaces before it. Those comments become the doc
comments hover shows. A line that starts with `#` becomes one token, which is
left to the preprocessor.

Features that deal with code as typed, such as completion, use these tokens,
since the preprocessor's output lacks macros and dimmed code.

### Preprocessor

Preprocessing carries out the `#` lines, here lines 7–11 of
`basic.p4`, where `LARGE_TABLES` is not defined:

```p4
#ifdef LARGE_TABLES
const bit<32> TABLE_SIZE = 65536;   // dropped, and dimmed in the editor
#else
const bit<32> TABLE_SIZE = 1024;    // kept
#endif
```

It also replaces each macro with its value. After `#define WIDTH 48`, the parser
gets `bit<WIDTH>` as:

```text
bit   <   48   >
```

This `48` keeps the place of `WIDTH`, so an error about it is underlined at
`WIDTH`, where the user can see it. It also records the macro, which takes go to
definition to the `#define`. Running `cpp` instead would lose both
([decision 001](/decisions/001-own-preprocessor)).

## Parser

`readSyntax` gives the parser the unit's tokens. `Frontend` passes the AST that
comes back on to [semantics](./semantics):

```mermaid
sequenceDiagram
    participant F as Frontend
    participant A as readSyntax
    participant P as parser/
    participant T as TokenCursor
    A->>P: parse(unit's tokens)
    loop until the last token
        P->>T: next token
        T-->>P: hdr
        Note over P: adds nodes<br/>to the AST
    end
    P-->>A: AST, syntax errors
    A-->>F: unit, AST, syntax errors
```

`TokenCursor` remembers which token is next and collects the syntax errors.
Node types come from `ast/`, which the binder and the features use to
read the tree.

Inside `parser/`, each function parses one piece of P4. It calls other functions
for the smaller pieces, and puts the nodes they return inside its own. For the
action with line 122:

```text
Function                             Code it parses                     Node it returns
parseActionDecl                      action ipv4_forward(…) { … }       ActionDecl
└─ parseBlockStatement               { … }                              BlockStmt
   └─ parseStatementOrDeclaration    hdr.ipv4.ttl = hdr.ipv4.ttl - 1;   AssignStmt
      ├─ parseExpression             hdr.ipv4.ttl                       MemberExpr
      └─ parseExpression             hdr.ipv4.ttl - 1                   BinaryExpr
```

So the calls have the same shape as the [tree](#hover-example).

### Unfinished code

While you type, the code is usually broken. Here you have just typed the last dot
and expect completion to list the fields of `ipv4`:

```p4
action ipv4_forward(macAddr_t dstAddr, egressSpec_t port) {
    hdr.ipv4.
}
```

A compiler can stop at this error. Our parser reports the missing name and
carries on, so the AST still has `hdr.ipv4` and the rest of the file. That is
enough for completion to list the fields. Parsers generated from a grammar
recover poorly here, which is one reason ours is hand-written
([decision 004](/decisions/004-hand-written-parser)).

## Files

In `frontend/syntax/`:

| File                           | Read it for                                |
| ------------------------------ | ------------------------------------------ |
| `index.ts`                     | `readSyntax`, which runs both steps        |
| `unit/buildUnit.ts`            | building the unit                          |
| `unit/sourceMap.ts`            | unit offsets to file positions and back    |
| `unit/lexer/lexer.ts`          | the lexer                                  |
| `unit/preproc/preprocessor.ts` | the preprocessor                           |
| `parser/parseTopLevel.ts`      | the parser, from the top of a program down |
| `ast/`                         | the AST node types                         |
