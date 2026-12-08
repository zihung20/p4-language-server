<script setup>
import { data } from '../.vitepress/data/source.data.ts';
</script>

# Where every error comes from

The Problems panel shows each diagnostic as `source(code)`, e.g.
`p4(unreachable-state)` or `tna(tna/condition-width)`. The source tells you
which producer made it. Use this page to audit one.

```mermaid
flowchart LR
    pre["1 · preprocessor"] --> list["one file's<br/>diagnostics"]
    syn["2 · parser"] --> list
    bind["3 · binder"] --> list
    checks["4 · always-on checks"] --> list
    rules["5 · pack rules"] --> list
    comp["6 · compiler, on save"] --> list
```

| #   | Producer | Source shown                    | Code lives in                                           | Judged against                     |
| --- | -------- | ------------------------------- | ------------------------------------------------------- | ---------------------------------- |
| 1   | preproc  | `p4`                            | `server/src/preproc/`                                   | C preprocessor behaviour           |
| 2   | parser   | `p4`                            | `server/src/parser/`                                    | P4-16 grammar; p4c's test programs |
| 3   | binder   | `p4`                            | `server/src/analysis/bind/`                             | P4-16 name and type rules          |
| 4   | checks   | `p4`                            | `server/src/analysis/checks/`                           | our own: mistakes p4c accepts      |
| 5   | rules    | the pack, e.g. `tna`            | `server/src/rules/builtin/`, or a pack's `rules.js`     | the architecture's limits          |
| 6   | compiler | the compiler, e.g. `p4c-bm2-ss` | your installed compiler, read by `server/src/compiler/` | the compiler itself                |

## Every code the server reports

Read from the source when the docs are built, so it is always current. Paths
are under `server/src/`.

<SourceTable :rows="data.codes" :columns="['code', 'severity', 'where']" :code="['code', 'where']" />

Turn off groups with `p4.diagnostics.parserStates` (`checks/parserStates.ts`)
and `p4.diagnostics.headerValidity` (`checks/headerValidity/`).

## Rules

Which pack gets a rule is set in `server/src/rules/index.ts`. Change severity
or parameters with [`p4.rules`](./settings).

<SourceTable :rows="data.rules" :columns="['id', 'severity', 'pack', 'params', 'description', 'file']" :code="['id', 'params', 'file']" />

## Other things to audit

| Question                                        | Look at                                                                                                                   |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Does the parser agree with p4c?                 | `npm run test:conformance`; p4c commit in `test/conformance/P4C_COMMIT`; scores in `test/conformance/known-failures.json` |
| Where does the spec text on hover come from?    | `server/src/knowledge/spec-docs.json`, made by `tools/gen-spec-docs.ts` from the P4-16 spec HTML                          |
| Where do architecture notes on hover come from? | each pack's `docs.json`, e.g. `packs/v1model/docs.json`                                                                   |
| Which `.p4` headers are bundled?                | `stdlib/` and `packs/*/p4include/`, copied unmodified from p4c (see `NOTICE`)                                             |
| Which compiler command runs?                    | `compiler.command` in `packs/<id>/pack.json`, overridden per target in `p4project.json`                                   |
| What text was actually analysed?                | **P4: Show Flattened Unit**                                                                                               |

How the list is put together and when it is sent:
[life of a request](/architecture/server/request-lifecycle#diagnostics).
