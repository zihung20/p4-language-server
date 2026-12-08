# Writing a pack

A **pack** teaches the server one architecture on one target, and is named
`<architecture>-<target>`: `psa-bmv2`, `psa-dpdk`, `tna-tofino`. An architecture
that runs on two targets is two packs. A pack is a folder:

```
myarch-mydevice/
  pack.json          required: id, architecture, target, how to detect it
  p4include/         the architecture's .p4 files
  docs.json          optional: hover text by name
  annotations.json   optional: annotations offered after @
  rules.js           optional: checks, loaded only if pack.json names it in "rules"
```

List its folder in `packs` in `p4project.json`, or ship it from another extension under
`contributes.p4Packs`. The packs that ship with the extension are in `packs/`,
and [configuration](/using/configuration#packs) lists them. Only `v1model-bmv2`
and `tna-tofino` have hover docs, rules and a compiler so far; copy one of those
to start.

## pack.json

The real v1model one:

<<< @/../packs/v1model-bmv2/pack.json{json}

| Key                         | Means                                                                                                 |
| --------------------------- | ----------------------------------------------------------------------------------------------------- |
| `id`                        | `<architecture>-<target>`, the same as the folder name                                                |
| `architecture`              | the architecture, e.g. `v1model`                                                                      |
| `target`                    | the device that runs it, e.g. `bmv2`; names the auto-detected target                                  |
| `detect.includes`           | an entry that includes one of these, as written, uses this pack; the longest wins                     |
| `alwaysOn`                  | `true` only for `core`: on every program's include path, never detected                               |
| `includePaths`              | folders searched for `#include <…>`, relative to the pack; `p4include` if left out                    |
| `defines`                   | macros set for every unit of this pack                                                                |
| `rules`                     | the file of the pack's own rules, such as `"rules.js"`; without it none are loaded                    |
| `compiler.command`          | `${entry}`, `${includePaths}`, `${defines}`, `${tmp}` are filled in per entry                         |
| `compiler.errorFormats`     | regexes with named groups `file`, `line`, `col`, `severity`, `message`; p4c's two formats if left out |
| `compiler.enabledByDefault` | `false` keeps compile-on-save off until a target in `p4project.json` sets `compiler`                  |

Read by `server/src/targets/packs/loadPack.ts` (comments allowed). VS Code checks and completes it against `schemas/pack.schema.json`.

## docs.json and annotations.json

`docs.json` holds hover text, keyed by `type.field` for a field or by a bare
name for a type, extern or function. `summary` is shown first; `note` is an
optional second paragraph:

```jsonc
// docs.json
{
  "ingress_intrinsic_metadata_t.ingress_port": {
    "summary": "The port the packet arrived on. Read-only, set by the parser's intrinsic metadata extraction."
  }
}
```

`annotations.json` lists the annotations completion offers after `@`.
`snippet` is optional; without it, picking the item inserts the name:

```jsonc
// annotations.json
[
  {
    "name": "pa_no_overlay",
    "description": "Keep a field out of PHV container overlays",
    "snippet": "pa_no_overlay(\"${1|ingress,egress|}\", \"${2:hdr.field}\")"
  }
]
```

## rules.js

A rule is a check true for one architecture only. The server loads the file
that `rules` in `pack.json` names, and only in a trusted workspace. The file
exports `{ rules: [...] }`, as CommonJS or an ES module:

```jsonc
// pack.json
{
  "id": "myarch-mydevice",
  "rules": "rules.js"
}
```

Each rule has this shape:

<<< @/../server/src/frontend/semantics/checks/rules/rule.ts

`program` is a read-only `ProgramView` (`server/src/frontend/semantics/checks/rules/programView.ts`).
A complete built-in rule:

<<< @/../server/src/frontend/semantics/checks/rules/builtin/conditionWidth.ts

[Problems](/using/diagnostics#device-problems) lists the
rules that exist today, and
[rules](/architecture/server/frontend/semantics#problems) covers running them.
