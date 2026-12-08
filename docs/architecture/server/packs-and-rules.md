# Packs and rules

A **pack** describes one architecture. `packs/v1model` and `packs/tna` ship
with the extension; users add their own in `.p4packs/` or `p4.packs`.

```
packs/tna/
  pack.json          id, target name, how to detect it, defines, compiler command
  p4include/         the architecture's .p4 files (tna.p4, t2na.p4, …)
  docs.json          hover text for the architecture's names
  annotations.json   annotations offered after `@`
  rules.js           optional, trusted workspaces only
```

`packs/loadPack.ts` reads a pack (with jsonc-parser, so comments are allowed),
and `packs/registry.ts` (`PackRegistry`) holds them all and detects which pack a
file uses from the architecture files it includes.

## Rules

A rule is a check that is true for one architecture but not for P4 in general:
"on Tofino, an `if` condition wider than 32 bits will not fit", say. Rules
never touch the tree. They get a `ProgramView` (`rules/programView.ts`), a
small read-only summary: the controls and their pipeline roles, every `if`
with the bits its condition compares (`ifs()`), and the header and metadata
fields each control reads and writes (`memberAccesses`). That keeps rules short and
lets the tree change without breaking them.

<<< @/../server/src/rules/types.ts

`rules/builtin/` holds one rule per file. `rules/index.ts` lists which apply
everywhere (`CORE_RULES`) and which come with each built-in pack
(`BUILTIN_PACK_RULES`); a user pack adds its own through `rules.js`. Users
change severities and parameters with `p4.rules`. `rules/runRules.ts` runs
them and catches a rule that throws, so one broken rule cannot take
diagnostics down.

To write a pack, see [Writing a pack](/contributing/writing-a-pack).
