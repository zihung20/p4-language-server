# Writing a pack

A **pack** teaches the server one architecture. It is a folder:

```
mypack/
  pack.json          required: id, target name, how to detect it, compiler
  p4include/         the architecture's .p4 files
  docs.json          optional: hover text by name
  annotations.json   optional: annotations offered after @
  rules.js           optional, trusted workspaces only
```

Put it in `.p4packs/` in your workspace, list it in `p4.packs`, or ship it from
another extension under `contributes.p4Packs`. The built-in ones are
`packs/v1model/` and `packs/tna/`: copy one to start.

## pack.json

The real v1model one:

<<< @/../packs/v1model/pack.json{json}

| Key                         | Means                                                                                |
| --------------------------- | ------------------------------------------------------------------------------------ |
| `targetName`                | the target auto-detect creates, e.g. `bmv2`                                          |
| `detect.includes`           | a file that includes one of these is an entry of this pack                           |
| `includePaths`              | folders searched for `#include <…>`, relative to the pack                            |
| `defines`                   | macros set for every unit of this pack                                               |
| `compiler.command`          | `${entry}`, `${includePaths}`, `${defines}`, `${tmp}` are filled in per entry        |
| `compiler.errorFormats`     | regexes with named groups `file`, `line`, `col`, `severity`, `message`               |
| `compiler.enabledByDefault` | `false` keeps compile-on-save off until a target in `p4project.json` sets `compiler` |

Read by `server/src/packs/loadPack.ts` (comments allowed).

## docs.json and annotations.json

Hover text keyed by `type.field` or a bare name, and the annotations offered
after `@`. See `packs/tna/docs.json` and `packs/tna/annotations.json`.

## rules.js

A rule is a check true for one architecture only. It runs only in a trusted
workspace, because it is code. Export `{ rules: [...] }`, as CommonJS or an ES
module. Each rule has this shape:

<<< @/../server/src/rules/types.ts

`program` is a read-only `ProgramView` (`server/src/rules/programView.ts`), so
rules never depend on the syntax tree. A complete built-in rule:

<<< @/../server/src/rules/builtin/conditionWidth.ts

The rules that exist today: [rules](/using/diagnostics#rules). How they are run:
[packs and rules](/architecture/server/packs-and-rules).
