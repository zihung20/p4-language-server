# Testing

```mermaid
flowchart LR
    unit["npm test<br/>test/unit/"] --- e2e["npm run test:e2e<br/>test/e2e/"] --- conf["npm run test:conformance<br/>p4c's own test programs"]
```

| Kind        | Where               | What it proves                                                  |
| ----------- | ------------------- | --------------------------------------------------------------- |
| unit        | `test/unit/`        | each layer on small inputs; features on a fixture with a cursor |
| end-to-end  | `test/e2e/`         | the bundled server answers real LSP messages over stdio         |
| conformance | `test/conformance/` | we parse what p4c parses, and flag what p4c rejects             |
| bench       | `test/bench/`       | time per stage and feature; see [performance](./performance)    |

**Where a test goes:** a test for `server/src/X/Y.ts` goes in
`test/unit/X/Y.test.ts` (or a file named after the behaviour, in that folder).
Shared setup lives in `test/helpers/`, test programs in `test/fixtures/<name>/`.
`test/fixtures/example/` is also the folder F5 opens, so what you try by hand
is what the tests check.

Tests use Node's built-in runner (`node:test`), with [tsx](https://tsx.is) to load
TypeScript. The e2e tests run the built `dist/server.js`, so they also check the bundle.

## Writing a feature test

`test/helpers/featureFixture.ts` turns a source string with a `▸` cursor into
an analysis. A real test, from `test/unit/features/completion.test.ts`:

<<< @/../test/unit/features/completion.test.ts#docs-example

- `program(body)` wraps a body in a small v1model program.
- `labels`, `ranked`, `hoverText`, `diagnosticCodes` call the feature.
- A test that needs real files uses a folder in `test/fixtures/`, opened with
  `sessionFor(folder)` from `test/helpers/session.ts`.

Every bug fix gets a test that failed before the fix.

## Conformance

`npm run fetch:p4c` checks out p4c's test programs into `.cache/p4c` (pinned in
`test/conformance/P4C_COMMIT`). `npm run test:conformance` then reports three
tiers: samples that parse, samples with false errors, and error samples we
flag. `known-failures.json` records today's numbers; a change may only make
them better.
