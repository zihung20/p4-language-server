# frontend/syntax/unit/

A unit is an entry and everything it includes, as one token stream
(`unit.ts`). `buildUnit.ts` builds one; `sourceMap.ts` maps unit offsets to
files and back.

`packInfo.ts` holds the part of a pack a unit needs (include paths, defines,
hover docs). A unit's spec carries its pack, and `targets/packs/` sits above
`frontend/` in the layers, so the type lives here.

More: [units](../../../../../docs/architecture/server/frontend/syntax.md).
