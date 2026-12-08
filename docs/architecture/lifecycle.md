# A session, start to end

One VS Code window, from opening to closing. Two rules explain most of it.

1. An edit only updates the text the server stores. It analyses nothing
   until a request or the diagnostics timer needs a result, and then caches that
   result per unit.
2. Errors, hover and colours for a file all come from the one unit the server
   picks for that file ([many files at once](#many-files-at-once)).

```mermaid
flowchart LR
    start["<b>start-up</b><br/>find entries<br/>and targets"] -- "didOpen" --> open["<b>open a file</b><br/>store its text"]
    open -- "didChange" --> type["<b>type</b><br/>store the edit,<br/>analyse later"]
    type -- "didSave" --> save["<b>save</b><br/>run the<br/>compiler"]
    save -- "deactivate" --> close["<b>close the window</b><br/>server stops"]
```

Each box has a section below.

## Start-up

```mermaid
sequenceDiagram
    participant V as VS Code
    participant C as client
    participant S as server
    V->>C: activate() (the folder contains P4)
    C->>S: spawn a Node process (IPC)
    C->>S: initialize (folders, pack paths, trusted?)
    S->>S: new Session: load packs, scan files, find targets
    S-->>C: capabilities (the requests it answers)
    C->>S: initialized
    S->>C: workspace/configuration "p4"
    C-->>S: your p4.* settings
    S->>S: apply settings, no rescan
    V->>S: didOpen for each open .p4 tab
    C->>S: p4/fileStatus, which target is this file checked against?<br/>(fills in the status bar)
```

| Step | Part            | Action                                                                                                                                                           |
| ---- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | VS Code         | loads the extension when the workspace contains a `.p4` file or `p4project.json`, or a P4 file is opened                                                         |
| 2    | client          | starts the server as a child Node process, talking over IPC                                                                                                      |
| 3    | client → server | `initialize` carries the workspace folders and the client's [`initializationOptions`](./client#language-client-library)                                          |
| 4    | server          | builds `Session`. It reads every `p4project.json`, loads packs, scans every `.p4` file's `#include` lines and groups entries into targets. Nothing is parsed yet |
| 5    | server          | replies with its capabilities. From now on VS Code sends only the requests listed there                                                                          |
| 6    | server          | on `initialized`, asks for the `p4.*` editor settings. None of them changes what is scanned                                                                      |
| 7    | client          | creates the status bar, the dimming and the commands; each registers its own listeners                                                                           |

Three start-up details matter when debugging.

- The server reads the workspace folders and trust once. Granting trust later
  reloads the whole window (the client listens for it). A folder added to the
  workspace later is not picked up until reload.
- Scanning reads every `.p4` file, but only its `#include` lines, with a regex. That is enough to find entries and targets without
  parsing anything.
- The first analysis happens when something first needs a result, usually VS
  Code asking for the open file's colours (semantic tokens) or the diagnostics
  timer firing.

## Opening a file

VS Code sends `didOpen` with the full text, but only for files whose language is
`p4`. The server stores the text as an
**overlay**. From now on every unit that includes the file reads this buffer and
ignores the copy on disk.

It also re-reads the file's `#include` lines. The open text may include
different files from the copy on disk, which can change the entries and targets.
Then the diagnostics timer starts, as for an edit.

## Typing

An edit only stores the text. The server analyses the unit when a request or the
error timer next needs the result. Typing `hdr.` quickly:

```mermaid
sequenceDiagram
    participant V as VS Code
    participant S as Session
    participant A as Frontend
    V->>S: didChange "h"
    Note over S: stores the text
    V->>S: completion
    S->>A: analyze
    Note over A: text changed, rebuilds
    V->>S: didChange "d", then "r"
    Note over S: stores the text
    V->>S: didChange "."
    Note over S: stores the text
    V->>S: completion
    S->>A: analyze
    Note over A: text changed, rebuilds
    Note over S: 150 ms without a key
    S->>A: analyze, for the errors
    Note over A: text unchanged, reuses
    S->>V: errors for every open file
```

- VS Code asks for completion when a word starts and after a character such as
  `.`. Between them it filters the list it has, so `d` and `r` cost no analysis.
- A rebuild covers the whole unit, the entry and every file it includes. Changing
  one `#define` can change the meaning of everything after it.
- Diagnostics wait for a pause. 150 ms after the last change, the server
  republishes errors for every open file. An edit to a header can change the
  errors of every file that includes it.

The server handles one message at a time on Node's single thread. A slow
analysis delays the next request. VS Code itself stays responsive.

## Saving

```mermaid
sequenceDiagram
    participant V as VS Code
    participant S as server
    participant P as compiler (p4c, …)
    V->>S: didSave check.p4
    Note over S: wait 500 ms
    S->>V: p4/compiling (start)
    S->>P: compile each unit that includes check.p4
    P-->>S: errors
    S->>V: p4/compiling (end)
    S->>V: diagnostics for every open file
```

Saving does two things:

1. 500 ms later, the compiler runs on each unit that includes the file.
2. The file watcher reports the file, which changes nothing for an open file.

The compiler builds the active target's units, or every target's with
`compiler.allTargets` in `p4project.json`. It reads the files on disk, so it
never sees unsaved edits. Its errors are merged with the server's own, and
every open file is republished. A new save of the same unit stops a run still
going. `p4/compiling` at each start and end lets the status bar show a spinner.

The compiler runs only under [these conditions](/using/diagnostics#compiler-problems).
If its command is missing, it is not retried until restart.

## Closing a file

VS Code sends `didClose`. The server drops the overlay and reads the file from
disk again; if you discarded unsaved edits, units that include it change back.
It also sends an empty diagnostics list, so the file's errors disappear from the
Problems panel, and updates the errors of the other open files. Diagnostics are only ever published for open files.

## Changes outside the editor

The client asks VS Code to watch `**/*.p4` and `**/p4project.json` and forward
changes. A `git checkout`, a new file, or a deleted
file arrives as `didChangeWatchedFiles`.

| Change                  | Server's response                                                                                           |
| ----------------------- | ----------------------------------------------------------------------------------------------------------- |
| a `.p4` file            | forgets its cached disk text, re-reads its `#include` lines, rebuilds targets if they changed, republishes  |
| a `p4project.json`      | reads every project and its packs again, keeps the active target if it still exists, and republishes        |
| a `p4.*` setting        | VS Code sends `didChangeConfiguration`; the server pulls the settings again and republishes, with no rescan |
| workspace trust granted | the client reloads the window; everything starts again                                                      |

## Closing the window, or a crash

On close VS Code calls the client's `deactivate`, which stops the server. The
server keeps no state between sessions; the compiler's temporary folders are
deleted after each run.

If the server crashes, the language client restarts it and re-sends every open
document, and the new server rebuilds the same state. After several crashes in a
short time it gives up and shows an error; the log is in **P4: Show Server
Log**.

## Many files at once

### Open buffers and files on disk

The server uses the editor buffer if the file is open in a tab, saved or not,
and the file on disk otherwise. Unsaved changes in `check.p4` affect the
errors in `main.p4` straight away. The compiler is the exception, since it only
sees the disk.

### Choosing a unit

Every request is answered from one unit, picked by the rule in
[the targets component](./server/targets#choosing-a-file-s-unit).

### Open files that share a unit

They cost one analysis, since the cache is keyed by unit (entry, defines, pack).
`main.p4` and `check.p4` share one `Analysis`. An edit to either makes the
next request rebuild it once.

### Files that are not open

They are read from disk as part of units, and go to definition and rename work
across them. They get no diagnostics until you open them.

### Several targets include the same file

You see it through one target at a time, the active one. Rename and find
references search every unit of every target. A rename in a shared header
applies everywhere.

### Several repositories in one window

Each folder with its own `.git` or `p4project.json` is a separate project with
its own targets ([the targets component](./server/targets)). There is one active target name
for the whole window. A project that has no target by that name uses its own
default, the `default` in its `p4project.json` or else its first target.

## Files

| To see                               | Read                                                              |
| ------------------------------------ | ----------------------------------------------------------------- |
| VS Code ↔ client wiring              | `client/src/extension.ts`                                         |
| every LSP message the server handles | `server/src/lsp/connection/`                                      |
| when diagnostics are sent            | `server/src/lsp/connection/diagnosticsPublisher.ts`               |
| open buffers vs disk                 | `server/src/files/fileStore.ts`                                   |
| which unit a file belongs to         | `server/src/targets/projects.ts`, `server/src/targets/project.ts` |
