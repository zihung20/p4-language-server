# Front-end component

`frontend/` reads your P4 code and returns one object, the **`Analysis`**: everything
the server knows about the code. Say you delete `packet.emit(hdr.ipv4);` from
`basic.p4`:

```mermaid
flowchart LR
    subgraph A["<b>Analysis</b> of basic.p4"]
        T["<b>program</b><br/>the syntax tree (AST)"]
        N["<b>names</b><br/>ttl is a bit&lt;8&gt; field of ipv4_t"]
        P["<b>problems</b><br/>hdr.ipv4 is never emitted"]
    end
    T -- "outline feature" --> O["list of declarations"]
    N -- "hover feature" --> H["hover text"]
    P -- "diagnostics feature" --> D["<b>diagnostics</b><br/>underlined code"]
```

Features turn these parts into something VS Code shows. `problems` become
**diagnostics**, the errors and warnings you see underlined.

## Hover example

You hover `ttl` in `basic.p4`. `Frontend` makes the `Analysis` in two halves,
`syntax/` and `semantics/`, and the hover feature finds `ttl` in it:

```mermaid
sequenceDiagram
    participant H as hover feature
    participant L as lsp/
    participant F as Frontend
    participant X as syntax/
    participant M as semantics/
    L->>F: analyze(basic.p4)
    F->>X: readSyntax(basic.p4)
    X-->>F: AST of basic.p4 and its includes
    F->>M: readSemantics(AST)
    M-->>F: names and problems
    F-->>L: Analysis
    L->>H: hover, with the Analysis
    Note over H: referenceAt(offset)<br/>returns ttl
```

`Frontend`'s steps in the code:

<<< @/../server/src/frontend/frontend.ts#build{ts}

| Half                              | Turns                                 | Into                                   |
| --------------------------------- | ------------------------------------- | -------------------------------------- |
| [syntax](./frontend/syntax)       | the text of an entry and its includes | the syntax tree (AST)                  |
| [semantics](./frontend/semantics) | the AST                               | what each name means, and the problems |

## Cache

`Frontend` keeps the last `Analysis` of each unit. When asked for that unit
again, it checks every file the unit read, and that each `#include` still finds the same file:

- if nothing changed, it returns the kept `Analysis`, so a second hover in
  `basic.p4` runs neither half;
- otherwise it runs both halves again, on the whole unit.

An edit alone runs nothing. [Typing](../lifecycle#typing) shows which keystrokes
cause a rebuild. An edit to a header that two entries include rebuilds both units,
each when it is next needed.

## Files

| File                   | Read it for                                             |
| ---------------------- | ------------------------------------------------------- |
| `frontend/index.ts`    | all that other components can import from the front end |
| `frontend/frontend.ts` | `Frontend`, which makes an `Analysis` and caches it     |
| `frontend/analysis.ts` | `Analysis`, which answers questions about a unit        |
