# targets/

Decides what to analyse: the projects in the workspace (`projects.ts`), each
project's files and targets (`project.ts`), the include graph
(`includeGraph.ts`), `p4project.json` (`projectConfig.ts`), and targets
with, for each entry, the `UnitSpec` the front end reads and the rules its
pack adds (`target.ts`). `Projects` is the one object the rest of the server
uses: it loads all of this at start-up and answers which unit reads a file.
`packs/` loads the packs a target is built from; `Projects` says which
folders they come from.

More: [the targets component](../../../docs/architecture/server/targets.md).
