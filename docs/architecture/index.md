# Overview

This extension runs in three parts. Language files colour and format P4
inside VS Code with no code. A small client starts the server, a separate Node
process that understands P4. Two folders
hold what these share: `shared/` the messages client and server both import,
and `packs/` the architectures the server reads. Each has its own page; read
only the one you need.

While you type, the server answers with its own parser and checks. When you
save, it also runs the target's real compiler and adds its errors.

```mermaid
flowchart LR
    subgraph VSCode["VS Code process"]
        grammar["language/<br/>colours, brackets;<br/>no code, read by VS Code"]
        client["client/src/<br/>status bar, P4: commands"]
    end
    subgraph Server["server process"]
        server["server/src/<br/>understands P4"]
    end
    data["packs/<br/>headers, docs, rules"]
    compiler["target compiler<br/>p4c, bf-p4c, …"]
    client <== "LSP over IPC" ==> server
    data -- "read at start-up" --> server
    server -- "on save" --> compiler
```

## Parts

| Part          | Runs in        | Job                                                                                           | Page                             |
| ------------- | -------------- | --------------------------------------------------------------------------------------------- | -------------------------------- |
| `language/`   | VS Code itself | grammar colours and brackets, as data files                                                   | [the language files](./language) |
| `client/src/` | VS Code        | start and stop the server; the status bar, **P4:** commands and dimmed `#if` code             | [the client](./client)           |
| `shared/`     | both           | the custom `p4/*` messages, imported by both sides                                            | [custom messages](./messages)    |
| `server/src/` | its own Node   | everything that understands P4                                                                | [the server](./server)           |
| `packs/`      | read by server | one folder per architecture on a target, plus `core` for the `core.p4` every program includes | [packs](./server/targets#packs)  |

[A session, start to end](./lifecycle) follows the parts together, from
opening a window to closing it.

## Reading paths

| To change                                               | Read                                                                            |
| ------------------------------------------------------- | ------------------------------------------------------------------------------- |
| a colour, bracket or comment behaviour                  | [the language files](./language)                                                |
| a **P4:** command, the status bar or a custom message   | [the client](./client)                                                          |
| a hover, completion, rename or any other answer         | [the server](./server), then [features component](./server/features)            |
| the lexer, preprocessor, parser or name resolution      | [front-end component](./server/frontend)                                        |
| which entry or target a file is read through            | [targets component](./server/targets)                                           |
| support for a new architecture or target                | [packs](./server/targets#packs), [writing a pack](/contributing/writing-a-pack) |
| when something happens: start-up, typing, saving, crash | [a session, start to end](./lifecycle)                                          |
