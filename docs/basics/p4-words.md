# P4 words

P4 is a language for programming what a network device does with each packet.
The rest of the docs use the P4 terms architecture and target, and this
project's own terms project, pack, entry and unit. They nest: a
**project** has **targets**, each target has a **pack** and **entries**, and
each entry with the files it includes is a **unit**, the thing the server
analyses.

Every example on this page comes from one project in the repository,
`examples/two-targets`. It builds one program for two devices, BMv2 and Tofino,
and both share the code in `shared/`.

## Example project

```
examples/two-targets/         project: has its own p4project.json
├── p4project.json            lists the two targets
├── shared/
│   ├── top.p4                headers and constants; includes check.p4
│   └── check.p4              a control with a table of SIZE entries
└── targets/
    ├── bmv2/
    │   ├── main.p4           entry of the bmv2 target
    │   ├── pipeline.p4       includes v1model.p4, resources.p4, shared/top.p4
    │   └── resources.p4      const int SIZE = 128;
    └── tofino/
        ├── main.p4           entry of the tofino target
        ├── pipeline.p4       includes tna.p4, resources.p4, shared/top.p4
        └── resources.p4      const int SIZE = 64;
```

<<< @/../examples/two-targets/p4project.json{jsonc}

## Architecture and target

A P4 program is written against an **architecture** and compiled for a
**target**.

| Word             | Means                                                                                                                                    | In the example                              |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| **architecture** | the interface a program is written against, declared in a header you include. It names the blocks you write, such as the ingress control | `v1model.p4` for BMv2, `tna.p4` for Tofino  |
| **target**       | the device or software switch that runs the program, together with its compiler                                                          | `bmv2`, a software switch; `tofino`, a chip |

One architecture can run on several targets: PSA runs on BMv2 and on DPDK. A
program says which architecture it uses by including its header, as
`targets/tofino/pipeline.p4` does with `#include <tna.p4>`.

## Projects, packs, entries and units

These are the server's model of your workspace, from the outside in:

```mermaid
flowchart TD
    project["<b>project</b><br/>examples/two-targets/"] -- "has" --> bmv2["<b>target</b> bmv2<br/>pack v1model-bmv2"]
    project -- "has" --> tofino["<b>target</b> tofino<br/>pack tna-tofino"]
    bmv2 -- "has" --> e1["<b>entry</b><br/>targets/bmv2/main.p4"]
    tofino -- "has" --> e2["<b>entry</b><br/>targets/tofino/main.p4"]
    e1 -- "plus its includes" --> u1["<b>unit</b><br/>main.p4, pipeline.p4, core.p4, v1model.p4,<br/>resources.p4, top.p4, check.p4"]
    e2 -- "plus its includes" --> u2["<b>unit</b><br/>main.p4, pipeline.p4, core.p4, tna.p4,<br/>resources.p4, top.p4, check.p4"]
```

**Project.** A folder with its own `p4project.json` or `.git`. Each project
keeps its own targets, so two repositories open in one window never mix their
files. `examples/two-targets/` is one project, and `examples/basic/` next to it is
another.

**Target.** In this project a target is the P4 target plus what to build for
it: a name, a pack and the entries. `p4project.json` above lists `bmv2` and
`tofino`. Without that list the server finds them itself, from the
architecture each entry includes.

**Pack.** A folder that adds one architecture on one target to the server:
its headers, hover docs, extra checks and compiler command. `v1model-bmv2`
holds `v1model.p4`; `tna-tofino` holds `tna.p4`. Adding a target means adding
a folder, with no server code.

**Entry.** A file you hand to the compiler, where reading starts:
`targets/bmv2/main.p4` for bmv2. Without a `targets` list, a file is an entry
when no other file includes it and it reaches a known architecture header.

**Unit.** An entry plus every file it includes, in order, read as one text.
The bmv2 unit is `main.p4`, then `pipeline.p4`, which pulls in `core.p4`, `v1model.p4`,
`resources.p4`, `top.p4` and `check.p4` at its `#include` lines. Each target
can also set defines: the tofino one sets `MATCH_HW_TYPE`, so its unit reads
code that bmv2's skips.

## Units

`shared/check.p4` alone cannot be understood. Its table is

```p4
size = SIZE;
```

and `check.p4` declares no `SIZE`. Each target's `resources.p4` does, before
`pipeline.p4` includes `shared/top.p4`, which includes `check.p4`. Read on its
own, `check.p4` uses a name that does not exist; read inside the bmv2 unit,
`SIZE` is 128. So every answer about `check.p4` (errors, hover, go to
definition) comes from analysing a unit that includes it.

## Active target

`check.p4` is in both units, and they give different answers. The server
answers from the unit of the **active target**, the one shown in the status
bar. With bmv2 active, hovering `SIZE` shows 128 from `targets/bmv2/resources.p4`,
and the `MATCH_HW_TYPE` key is dimmed:

![SIZE is 128 under bmv2](/screenshots/two-targets-bmv2.png)

Switching to tofino with **P4: Select Target** changes the answer to 64, and
the key is live:

![SIZE is 64 under tofino](/screenshots/two-targets-tofino.png)

A file that no entry includes, such as a header you have just created, is
analysed as its own unit. This is called **standalone**, and names the file only
gets from an entry, like `SIZE`, are then missing.
[The targets component](/architecture/server/targets#choosing-a-file-s-unit) gives
the full rule.
