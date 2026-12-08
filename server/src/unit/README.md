# unit/

Builds a unit (an entry and everything it includes, as one token stream) in
`buildUnit.ts`; `sourceMap.ts` maps unit offsets to files and back.

`packInfo.ts` holds the part of a pack a unit needs (include paths, defines,
hover docs). It lives here, not in `packs/`, because `packs/` sits above
`unit/` in the layers and a unit's spec carries its pack.

More: [units](../../../docs/architecture/server/units.md).
