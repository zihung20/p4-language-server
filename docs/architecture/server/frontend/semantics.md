# Semantics

`frontend/semantics/` works out what the names in the AST mean, and finds mistakes.
`Frontend` calls its `readSemantics`, which takes two steps:

```mermaid
sequenceDiagram
    participant F as Frontend
    participant R as readSemantics
    participant B as binder/
    participant C as checks/
    F->>R: AST
    R->>B: bind(AST)
    B-->>R: what each name means
    R->>C: findProblems(AST, names)
    C-->>R: problems
    R-->>F: names and problems
```

## Hover example

From the AST we know that line 122 reads a field `ttl` of `hdr.ipv4`. Binding finds
which `ttl` that is, one name at a time from the left. Each name's type says
where to look for the next:

| Name   | Declaration                  | Line | Type      |
| ------ | ---------------------------- | ---- | --------- |
| `hdr`  | the parameter of `MyIngress` | 112  | `headers` |
| `ipv4` | the field of `headers`       | 57   | `ipv4_t`  |
| `ttl`  | the field of `ipv4_t`        | 43   | `bit<8>`  |

When you hover, `Analysis.referenceAt` finds the name under the cursor, and
[the hover feature](../features#hover-example) shows its declaration.

## Binder

Binding makes three kinds of object, which together hold what every name means:

| Object      | Is                                | Used, for example, by                            |
| ----------- | --------------------------------- | ------------------------------------------------ |
| `Sym`       | one declared thing, such as `ttl` | hover, to show `bit<8> ttl`                      |
| `Reference` | one place a name is used          | Find All References, to list every use of `ttl`  |
| `Scope`     | the names one block declares      | completion, to list the names you can type there |

The binder goes over the program twice. It first declares every top-level name, then
looks up each name that is used, from the innermost block outwards.

## Problems

`findProblems` collects mistakes from each part that looks for them:

| Found by           | Example                                                             |
| ------------------ | ------------------------------------------------------------------- |
| [syntax](./syntax) | a missing `;`                                                       |
| `binder/`          | `hdr.ipv4.tll`, a field that doesn't exist                          |
| `checks/`          | a deleted `packet.emit(hdr.ipv4);`, where every name is still right |
| `checks/rules/`    | on Tofino, an `if` that compares too many bits for the hardware     |

Rules are mostly for one target, and come from its pack. You can
[add your own](/contributing/writing-a-pack#rules-js).

Checks are skipped while there is a syntax error, since an unfinished line would set
off false warnings.

## Files

In `frontend/semantics/`:

| File                    | Read it for                            |
| ----------------------- | -------------------------------------- |
| `index.ts`              | `readSemantics`, which runs both steps |
| `binder/bind.ts`        | the binder                             |
| `binder/model.ts`       | symbols, references and scopes         |
| `checks/index.ts`       | `findProblems`                         |
| `checks/rules/builtin/` | one built-in rule per file             |
| `queries/`              | lookups shared by several features     |
