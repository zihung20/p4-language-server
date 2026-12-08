<script setup>
import { data } from '../.vitepress/data/source.data.ts';
</script>

# Configuration

Targets are detected automatically. To set anything yourself, write a
`p4project.json` in the project's folder. It holds everything about the project:
its targets, flags, include paths, packs, checks and compiler. VS Code settings
hold only how this editor shows things, such as how many problems to list.

| File                    | Sets                                                                          |
| ----------------------- | ----------------------------------------------------------------------------- |
| `p4project.json`        | the project, as in `examples/two-targets/p4project.json`                      |
| `.vscode/settings.json` | `p4.` editor preferences, listed at the [end of this page](#vs-code-settings) |

VS Code checks `p4project.json` as you type it, completes its keys and shows
what each does on hover. The server reads it again as soon as you save it.

## Targets found automatically

| Word    | Means                                                                   | Example                          |
| ------- | ----------------------------------------------------------------------- | -------------------------------- |
| project | a folder with its own `.git` or `p4project.json`, with its own settings | `examples/two-targets`           |
| target  | the device a program is built for                                       | the `bmv2` switch, a Tofino chip |
| entry   | the file you would hand to the compiler, the top of one program         | `targets/bmv2/main.p4`           |

Without `targets` in `p4project.json`, an entry is a file that no other file
includes and that reaches an architecture header through its `#include` lines.
That header picks the target: an entry that reaches `v1model.p4` is built for
bmv2, and one that reaches `tna.p4` for Tofino.

`examples/two-targets` lists its targets, but auto-detect finds the same two.
Each `main.p4` is an entry because nothing includes it, and `shared/top.p4` is
not because both pipelines include it. Following the includes from each entry
picks its target:

```mermaid
flowchart LR
    bm["targets/bmv2/main.p4"] -- "includes" --> bp["bmv2/pipeline.p4"]
    tm["targets/tofino/main.p4"] -- "includes" --> tp["tofino/pipeline.p4"]
    bp -- "includes" --> top["shared/top.p4"]
    tp -- "includes" --> top
    bp -- "includes" --> v1["v1model.p4"] -- "picks" --> bmv2(["target bmv2"])
    tp -- "includes" --> tna["tna.p4"] -- "picks" --> tofino(["target tofino"])
```

- A folder holding several repositories gives several projects. A target found
  in one repository does not include files from another, and a project inside
  another does not read the outer one's `p4project.json`.
- Auto-detect gives up when a project has more than 20 entries, the
  `maxAutoEntries` default. A folder of many separate test programs would
  otherwise give hundreds of entries, each analysed on its own. Past the limit
  there are no targets, every file is checked as `standalone`, and the **P4
  Language Server** output says so. List `targets`, or raise `maxAutoEntries`.
- The target you pick in the status bar is remembered for the folder, with no
  file changed. Until you pick one, the project's `default` is used.

## Listing targets

List the targets when auto-detect guesses wrong, or to give one target its own
flags or compiler command. Each target names its pack and its entry files:

```jsonc
// p4project.json
{
  "default": "bmv2",
  "targets": {
    "bmv2": { "pack": "v1model-bmv2", "entries": ["targets/bmv2/main.p4"] },
    "tofino": { "pack": "tna-tofino", "entries": ["targets/tofino/main.p4"] }
  }
}
```

`examples/two-targets/p4project.json` is this file plus a flag for tofino, shown
in [flags and include paths](#flags-and-include-paths). The pack can be left
out; it is then detected from the includes.

## Packs

A pack tells the extension about one architecture on one device: its headers,
and where written, hover docs, [rules](./diagnostics#device-problems)
and the compiler to run. These packs ship
with the extension, so there is nothing to download. A program's pack is picked
from its `#include` lines, or named with `pack` in a target.

<SourceTable :rows="data.packs" :columns="['pack', 'selected by', 'hover docs', 'rules', 'compiler']" :code="['pack']" />

The rules column lists the extension's own checks for each device, which cover
only a few of the device compiler's rules
([device problems](./diagnostics#device-problems)).

If your architecture or device is not in the list,
[write a pack](/contributing/writing-a-pack) and list its folder, or a folder
of packs, in `packs`:

```jsonc
// p4project.json
{
  "packs": ["p4packs"]
}
```

## Flags and include paths

A flag is what `-D` sets on the compiler's command line. Each flag maps to its
value, so `-DLARGE_TABLES` is `"LARGE_TABLES": "1"` and `-DPROFILE=2` is
`"PROFILE": "2"`. `defines` at the top applies to every program in the project:

```jsonc
// p4project.json
{
  "defines": { "LARGE_TABLES": "1", "PROFILE": "2" }
}
```

`examples/basic/p4project.json` holds the first of these, switched off with
`//`. [Features](./features#code-switched-off-by-if) shows the effect on
`examples/basic/basic.p4`.

To set a flag for one target only, give that target `defines`. Here only tofino
gets `MATCH_HW_TYPE`, as in `examples/two-targets/p4project.json`:

```jsonc
// p4project.json
{
  "targets": {
    "bmv2": { "pack": "v1model-bmv2", "entries": ["targets/bmv2/main.p4"] },
    "tofino": {
      "pack": "tna-tofino",
      "entries": ["targets/tofino/main.p4"],
      "defines": { "MATCH_HW_TYPE": "1" }
    }
  }
}
```

When both set the same flag, the target's value wins.

`includePaths` adds folders to search for `#include`, like `-I`, before the
pack's own headers and the bundled ones. A relative path starts at the folder of
`p4project.json`:

```jsonc
// p4project.json
{
  "includePaths": ["include", "/opt/p4/include"]
}
```

## Compiler

Saving a file runs the target's compiler and adds its errors to the list, when
[these conditions](./diagnostics#compiler-problems) hold. It compiles for the
active target only. To compile for every target that uses the saved file:

```jsonc
// p4project.json
{
  "compiler": { "allTargets": true }
}
```

To stop compiling on save:

```jsonc
// p4project.json
{
  "compiler": { "enabled": false }
}
```

A target's own `compiler` runs the command through another one, for a compiler
on another machine or in a container. `wrapper` is put in front of the command,
and `pathMap` rewrites your paths to the ones the compiler sees. For
`tna-tofino`, this key is also what turns compiling on; `"compiler": {}` runs
`bf-p4c` as installed.

```jsonc
// p4project.json
{
  "targets": {
    "tofino": {
      "pack": "tna-tofino",
      "entries": ["main.p4"],
      "compiler": {
        "wrapper": ["ssh", "build-vm"],
        "pathMap": { "/Users/me/proj": "/home/me/proj" }
      }
    }
  }
}
```

## Untrusted folders

The compiler and a project's own packs, listed in `packs`,
can run programs on your machine. In a folder VS Code does not trust, the
extension skips them. Everything else still works.

## Reference

### p4project.json

To start one, copy this template into the project's folder as `p4project.json`.
It holds every key at its default, so copied as it is it changes nothing. It is
`schemas/template/p4project.json` in the repository.

<<< ../../schemas/template/p4project.json{jsonc}

Each key in full:

<SourceTable :rows="data.projectKeys" :columns="['name', 'default', 'description']" :code="['name', 'default']" />

### VS Code settings

Set in `.vscode/settings.json` or your user settings. They take effect at once.
This template holds them all at their default; it is
`schemas/template/settings.json` in the repository.

<<< ../../schemas/template/settings.json{jsonc}

<SourceTable :rows="data.settings" :columns="['name', 'default', 'description']" :code="['name', 'default']" />
