# Binder and symbols

The binder (`analysis/bind/`) turns the tree into meaning: which declaration
each name refers to, what type each expression has, and the problems found on
the way. Its output, `BoundUnit`, is what hover, completion, definition,
references and rename all read.

```mermaid
flowchart TD
    tree["ast.Program"] --> pass1["pass 1: declareNames.ts<br/>declare every top-level name<br/>and its members"]
    pass1 --> pass2["pass 2: resolve*.ts<br/>types, declarations,<br/>statements, expressions"]
    pass2 --> out["BoundUnit<br/>unitScope · references · allSymbols · diagnostics"]
```

## The pieces

- `state.ts`: `BindState`, the one object both passes share: `declare`,
  `declareMember`, `reference`, `resolveName`, `report`.
- `declareNames.ts`: pass 1. Every name is declared up front, so a lookup
  works from anywhere, even for a declaration further down the file.
- `resolveTypes.ts`, `resolveDeclarations.ts`, `resolveStatements.ts`,
  `resolveExpressions.ts`: pass 2, one file per syntax area, plain functions
  that take the `BindState` first, just like the parser.
- `analysis/model.ts`: the vocabulary: `Sym` (a declared thing), `Scope`,
  `Type`, and lookups.

## Declaration order

P4 resolves names in order: using a name before its declaration is an error in
`p4c`, except for parser states. Pass 1 declares everything first anyway, so
`resolveName` can find the symbol, report "used before declaration" by
comparing `orderOf` positions, and still record the reference, which keeps
go-to-definition working on the very line with the error.

## A symbol in several units

A header file included by two targets' entries is bound twice, once per unit,
so the same declaration is two `Sym` objects. `crossUnit/linkSymbol.ts` matches
them by file and position ([decision 004](/decisions/004-symbol-identity)).

## The checks

`analysis/checks/` runs after binding when the unit parsed cleanly:

- `parserStates.ts`: unreachable states, states with no `transition`.
- `headerValidity/`: headers parsed but never emitted, emit order against parse
  order, and field reads where the header may be invalid. `guards.ts` works out
  what an `if (h.isValid() && …)` proves on each branch.
