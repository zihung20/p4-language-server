# Projects and targets

A **target** is an architecture (a [pack](./packs-and-rules)) plus the entry
files compiled for it, for example `tofino` with `src/main_tofino.p4`. A
project may have several, and one file may be read by units of several.

```mermaid
flowchart TD
    scan["project/includeGraph.ts<br/>regex scan of every include line"] --> roots["roots: files nothing includes"]
    roots --> config{"p4project.json?"}
    config -- yes --> listed["targets as listed"]
    config -- no --> detect["auto-detect: a root that reaches<br/>v1model.p4 is a bmv2 entry,<br/>tna.p4 a tofino entry, …"]
    listed --> model["ProjectModel"]
    detect --> model
```

## Several projects in one window

Opening a parent folder of several repositories should not mix their entries
into one target. `project/projects.ts` (`Projects`) treats every folder with
its own `p4project.json` or `.git` as a separate project, each with its own
`ProjectModel`, and a file belongs to the deepest one that contains it. The
target picker shows the targets of the current file's project. There is one
active target name (`p4.target`); a project without a target by that name uses
its own default.

## One project

`project/projectModel.ts` (`ProjectModel`) holds the result and answers the
question every request starts with, `contextOf(uri)`:

- **in the active target**: the entry of the active target whose unit reads
  this file;
- **only in another target**: the first such target, flagged `notInActiveTarget`, so the
  status bar can say so;
- **standalone**: nothing reaches it, so it is analysed as its own entry.

Hover, completion and errors follow that one unit. **Find All References** and
**Rename** look in every unit that reads the file (`session.allUnits`), and
`crossUnit/linkSymbol.ts` matches the declarations across them by file and
position ([decision 004](/decisions/004-symbol-identity)).

## Keeping it current

The include graph is rebuilt per file: when a file changes on disk,
`IncludeGraph.update` rescans only that file's `#include` lines, and the
targets are recomputed only if its edges changed. Typing inside a file does
not touch the graph at all.

Auto-detection stops at `p4.maxAutoEntries` roots and asks for a
`p4project.json`, so opening a huge folder does not analyse everything in it.

## `p4project.json`

`project/projectConfig.ts` reads it. What it can say: [targets and p4project.json](/using/targets#p4project-json).
