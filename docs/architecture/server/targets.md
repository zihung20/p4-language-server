# Targets component

`targets/` decides what the server analyses. At start-up it splits the
workspace into projects, finds each project's entries, and groups them into
targets. For every request it [chooses the unit](#choosing-a-file-s-unit)
that answers for the file, and says what the front end must read for it.

A **target** is a pack plus the entry files compiled with it, for example
`tofino` with `targets/tofino/main.p4` in the [P4 words](/basics/p4-words)
example. The user picks only the active target in the status bar.

## Packs

What makes the `bmv2` target differ from `tofino` is its pack, a folder such as
`packs/v1model-bmv2/`. Adding a target means adding a pack. Each part of a pack
is read by a different part of the server:

| Part of the pack                    | In `v1model-bmv2`               | Read by                                                   |
| ----------------------------------- | ------------------------------- | --------------------------------------------------------- |
| the headers that identify it        | `v1model.p4`                    | this component, to give an entry including it this target |
| the architecture's headers, defines | `p4include/v1model.p4`          | the front end, when it builds the unit                    |
| hover docs                          | `docs.json`, `annotations.json` | the hover and completion features                         |
| rules, the checks for this target   | ingress metadata read in egress | the front end, when it finds problems                     |
| the compiler command                | `p4c-bm2-ss`                    | compile on save                                           |

`Projects` loads every pack into one `PackRegistry`. Each target gets its pack
from it in one of two ways, and the pack then travels with every unit of the
target:

```mermaid
flowchart LR
    q{"pack named?"} -- yes --> id["by id"]
    q -- no --> inc["by includes"]
    id --> pack["pack"]
    inc --> pack
    pack -- "headers, defines, rules" --> fe["front end"]
```

`examples/two-targets` names `v1model-bmv2` in its `p4project.json`;
`examples/basic` names none, so its `#include <v1model.p4>` picks it.

When the includes match several packs, the most specific wins: `<dpdk/pna.p4>`
picks `pna-dpdk` over `pna`. Users add packs by listing
folders under `packs` in `p4project.json`; an untrusted workspace loads none of
them.

## Start-up

`Session` creates one `Projects` object when the server starts, and that
object loads everything itself. With the `examples/` folder open:

```mermaid
sequenceDiagram
    participant S as Session (lsp/)
    participant P as Projects
    S->>P: new Projects(examples/)
    P->>P: find projects
    P->>P: load packs
    P->>P: scan #includes, make targets
```

1. Find the projects and read their `p4project.json` files ([its
   keys](/using/configuration#p4project-json)).
2. Load the packs, including those the projects add. They come before the
   targets, which need them to recognise an entry's architecture.
3. Scan every `.p4` file's `#include` lines and make each project's targets,
   as its `p4project.json` lists them or detected. `examples/two-targets`
   lists its targets; `examples/basic` gets them detected.

When detected, every root (a file nothing includes) that reaches an architecture
header is an entry, grouped by pack: a root reaching `v1model.p4` is a `bmv2`
entry.

When auto-detection finds more than `maxAutoEntries` entries, it makes no
targets at all, and every file is checked standalone until `p4project.json`
lists `targets`. Opening a huge folder does not analyse everything in it.

Then `Projects` waits for requests. Each one asks it which unit answers for a
file, as [the hover](#hover-example) shows.

## Choosing a file's unit

The server analyses units, but VS Code asks about files. A file can be in
several units, and they disagree: in the [P4 words](/basics/p4-words) example,
`shared/check.p4` is in the bmv2 and tofino units, and `SIZE` in it is 128 in
one and 64 in the other. A new file may be in none. Every request needs one
answer, so this component picks one unit for the file:

```mermaid
flowchart LR
    q1{"active target<br/>reads it?"} -- yes --> a["its unit"]
    q1 -- no --> q2{"another target<br/>reads it?"}
    q2 -- yes --> b["that unit, ⓘ"]
    q2 -- no --> c["standalone"]
```

The targets asked are those of the file's project, the deepest folder with
`.git` or `p4project.json` that holds it. When a target has several entries
that read the file, the first one's unit answers.

When another target's unit answers, the answer says so, and the status bar
shows ⓘ. A standalone file misses every name it only gets from an entry, such
as a macro the entry defines before its `#include`. The headers it includes
pick its pack.

Most requests use that one unit; a few need more:

| Units                          | Used by                                                                  |
| ------------------------------ | ------------------------------------------------------------------------ |
| the file's one unit            | hover, completion, outline, dimmed code, errors, the status bar          |
| every unit that reads the file | compile on save, and other targets' errors with `diagnostics.allTargets` |
| every unit of every target     | **Find All References** and **Rename**                                   |

References and Rename search every unit, since a name in `shared/` can be used
from any entry ([the features component](./features)).

## Hover example

For the hover, `Session` asks this component one thing about `basic.p4`:
which unit answers for it. The targets were made at [start-up](#start-up), and
the hover only applies the rule above:

```mermaid
sequenceDiagram
    participant S as Session (lsp/)
    participant P as Projects
    participant M as Project of examples/basic
    participant A as Frontend (frontend/)
    S->>P: contextOf(basic.p4)
    P->>M: contextOf, under the active target bmv2
    M-->>P: target bmv2, entry basic.p4
    P-->>S: FileContext
    S->>A: analyze(FileContext)
```

1. Find the file's project: `examples/basic`.
2. Find the target and entry that read the file under the active target:
   `bmv2`, entry `basic.p4`.
3. Return a `FileContext`, which holds all the front end needs: the entry, defines,
   include paths, pack and rules. The pack's folder is where it finds `v1model.p4`.
4. `Session` hands it to [the front-end component](./frontend#hover-example).

## Several projects in one window

Opening a parent folder of several repositories should not mix their entries
into one target. Every folder with its own `p4project.json` or `.git` is a
separate project with its own targets, and a file belongs to the deepest one
that contains it. The target picker shows the targets of the
current file's project.

There is one active target name. A project without a target by that name uses
its own default. Each project reads its own `p4project.json`; a project inside
another does not inherit the outer one's.

## Keeping it current

Only these changes can change the targets:

| Change                                                        | Effect                                                                  |
| ------------------------------------------------------------- | ----------------------------------------------------------------------- |
| an `#include` line added, removed or edited, typed or on disk | that file is scanned again; targets are rebuilt if its includes changed |
| a `.p4` file created or deleted                               | the same, plus the files whose includes now find or lose it             |
| a `p4project.json` created, saved or deleted                  | every project and pack is read again                                    |

Any other edit, such as a table body, leaves the targets as they are. A new
`.git` folder is not watched, so a new repository becomes a project only after
the window reloads.

## Files

| File                        | Read it for                                                     |
| --------------------------- | --------------------------------------------------------------- |
| `targets/projects.ts`       | `Projects`, the one object the rest of the server asks          |
| `targets/project.ts`        | `Project`, one project's targets and the unit for each file     |
| `targets/target.ts`         | `Target`, and the `UnitSpec` and rules each entry carries       |
| `targets/includeGraph.ts`   | the `#include` edges between files                              |
| `targets/projectConfig.ts`  | reading `p4project.json`, with a default for every key left out |
| `targets/packs/registry.ts` | `PackRegistry`, which holds every pack and picks one for a file |
| `targets/packs/loadPack.ts` | reading one pack folder; `pack.json` may have comments          |
