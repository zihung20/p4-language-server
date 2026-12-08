# 004: Keep the hand-written lexer and parser

## Context

The lexer, preprocessor and parser are written by hand. The
obvious alternatives are tree-sitter (there is a community `tree-sitter-p4`
grammar) or a parser generator such as Chevrotain or ANTLR.

## Options

1. **tree-sitter.** Fast, incremental, error-tolerant. But the P4 grammar is a
   community one that trails the spec, it runs as WebAssembly in the server, and
   it produces a concrete syntax tree we would still have to convert to our AST.
   It also cannot see the preprocessor. P4 programs are full of `#ifdef` around
   declarations, and tree-sitter parses the text as written. Run on the
   preprocessor's output instead, it re-parses the whole unit after every edit,
   as our parser does, and its incremental parsing gains nothing. Its generic
   error recovery would also decide what completion sees in half-typed code.
2. **A parser generator.** A grammar file instead of code. But P4's grammar is
   ambiguous without a symbol table (`(T) x`), and generated parsers are poor at
   the error recovery an editor needs: a parser that stops at the first error
   has nothing to complete.
3. **Hand-written recursive descent.** Full control over
   recovery and speculation, runs on our preprocessed tokens, no native or WASM
   dependency.

## Choice

Option 3. The LSP side uses Microsoft's libraries (`vscode-languageserver`,
`vscode-languageclient`); only the P4 language itself is ours.

## Consequences

- New syntax is a change in `parser/parse*.ts` and `parser/ast/`.
- `npm run test:conformance` over p4c's own test programs is what keeps the
  parser honest; it must not get worse.
- Parsing is not incremental. A unit re-parses in tens of milliseconds
  ([performance](/contributing/performance)), so this has not mattered.
