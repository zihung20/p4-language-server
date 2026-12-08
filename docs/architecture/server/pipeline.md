# The analysis pipeline

```mermaid
flowchart LR
    files["files/<br/>text"] --> lexer["lexer/<br/>tokens"]
    lexer --> preproc["preproc/<br/>include, define, if"]
    preproc --> unit["unit/<br/>one token stream<br/>+ SourceMap"]
    unit --> parser["parser/<br/>syntax tree"]
    parser --> bind["analysis/bind/<br/>symbols, scopes,<br/>references, types"]
    bind --> checks["analysis/checks/<br/>parser states,<br/>header validity"]
    bind --> rules["rules/<br/>pack rules"]
```

`analysis/analyzer.ts` runs it: `analyzeUnit(unit)` parses, binds and collects
the problems. The result, an `Analysis`, is what every feature reads:

| Field      | What it is                                                      |
| ---------- | --------------------------------------------------------------- |
| `unit`     | the unit: text, tokens, includes, macros, inactive `#if` ranges |
| `map`      | the `SourceMap` from unit offsets to files and back             |
| `program`  | the syntax tree                                                 |
| `bound`    | the binder's output: symbols, scopes, every name reference      |
| `problems` | preprocessor, syntax and binding problems                       |

## Each stage never gives up

Completion is asked for exactly when the file does not parse: `transition `
with nothing after it. So every stage keeps going on bad input:

- the lexer turns an unknown character into an `Unknown` token;
- the preprocessor reports a bad directive and carries on;
- the parser turns what it cannot parse into an `ErrorNode` and resumes at the
  next declaration;
- the binder records an unresolved name and still records the reference.

The checks in `analysis/checks/` only run when the unit parsed cleanly, so a
half-typed line does not produce a cascade of flow warnings. Pack rules run on
whatever parsed, through a read-only [`ProgramView`](./packs-and-rules).
