# Language servers

In VS Code, errors, hover text, completion and go-to-definition for P4 come from
a language server, a separate program that keeps a copy of your files,
understands the language and answers the editor's questions.

Editor and server talk in the
[Language Server Protocol](https://microsoft.github.io/language-server-protocol/)
(LSP), a standard set of JSON messages, so one server works in any editor that
speaks LSP.

This extension contains both halves. The client is a small piece of code that
runs inside VS Code and starts the server. The server is its own Node process
and does all the P4 work. The client starts it as a child process, and the two
exchange messages over IPC, Node's built-in channel between a process and the
child it started.

## Parts

```mermaid
flowchart LR
    subgraph VSCode["VS Code process"]
        editor["VS Code<br/>windows, text, squiggles,<br/>hover boxes"]
        client["client<br/>client/src/extension.ts"]
    end
    subgraph ServerProc["server process (Node)"]
        lsp["LSP layer<br/>server/src/lsp/connection/server.ts"]
        engine["P4 analysis<br/>the rest of server/src/"]
    end
    editor <-- "VS Code API" --> client
    client <== "LSP messages over IPC" ==> lsp
    lsp <-- "file, position /<br/>answer" --> engine
```

VS Code draws everything on screen. The client sits between VS Code and the
server and forwards messages.

On the server side, the LSP layer receives each message and asks the P4 analysis
behind it for the answer. Only the code in `server/src/lsp/connection/` handles LSP
messages. The analysis is called with a file and a position.

## Client and server together

The first message is `initialize`. The client sends it when the server starts,
with a few settings of its own. The server replies with its **capabilities**,
the list of requests it answers, and VS Code sends only those.

When you open a file, VS Code sends its whole text to the server. After that,
each keystroke sends only the edit, and closing the file tells the server to
drop its copy. For an open file the server uses this copy and never the file on
disk, so its answers include your unsaved changes.

Hover, completion, go-to-definition and rename all work the same way. VS Code
sends a **request** with the file and the cursor position, waits for the reply,
and shows it.

Errors work the other way round. VS Code never asks for them. A moment after you
stop typing, the server checks every open file and sends the errors it found, as
a **notification**, a message that gets no reply.
After you save, it also runs the real P4 compiler and sends that compiler's
errors as well.

```mermaid
sequenceDiagram
    participant U as You
    participant C as VS Code + client
    participant S as Server
    U->>C: open main.p4
    C->>S: here is the text of main.p4
    S-->>C: errors for main.p4
    U->>C: type a character
    C->>S: this range changed
    S-->>C: errors, a moment after typing stops
    U->>C: hover over hdr.ipv4
    C->>S: what is at line 12, column 9?
    S-->>C: "ipv4_t, 160 bits (20 bytes)"
```

LSP covers the features most languages share. Some features belong to this
extension alone. One P4 program can be built for several devices, and the status
bar shows which one the current file is checked against, for example
`P4: tofino`. LSP has no message for that, so the extension adds its own custom
messages. Their names, such as `p4/fileStatus`, all start with "p4/", which tells them apart from standard
LSP messages such as `textDocument/hover`.
[Custom messages](/architecture/messages) lists them and follows one from the
client to the server.
