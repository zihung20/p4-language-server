# parser/

Recursive-descent parser: tokens to `ast.Program`. `state.ts` (`ParserState`)
plus one `parse*.ts` per grammar area; tree types in `ast/`; `astWalk.ts` walks
any tree.

More: [parser](../../../docs/architecture/server/parser.md).
