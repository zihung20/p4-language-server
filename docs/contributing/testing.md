<script setup>
import { data as conformance } from '../.vitepress/data/conformance.data.ts';
</script>

# Testing

| Tests                                 | Checks                                                    | Run                                                         |
| ------------------------------------- | --------------------------------------------------------- | ----------------------------------------------------------- |
| [Unit tests](#unit-tests)             | one part of the server, such as hover, on a small program | `npm test`, after any change                                |
| [End-to-end tests](#end-to-end-tests) | the built server, through LSP messages                    | `npm run test:e2e`, after a change to the build or LSP code |
| [Conformance](#conformance)           | our errors against p4c's, on p4c's test programs          | `npm run test:conformance`, after a parser or binder change |

Every bug fix gets a test that failed before the fix.

## Unit tests

`test/unit/` has the same folders as `server/src/`. The tests run on Node's
built-in runner.

### Programs in a string

Most tests put a short program in a string. This one hovers `etherType`, with
`CURSOR` marking the mouse:

<<< @/../test/unit/features/hover/hover.test.ts#docs-example

`program` adds the includes and the `headers` struct, and `hoverText` returns the
Markdown of the hover. Helpers for completion and errors are next to them in
`test/helpers/featureFixture.ts`.

### Programs on disk

A test of includes, targets or `p4project.json` needs files on disk. Put them in
`test/fixtures/<name>/`, and open the folder with `sessionFor('<name>')`, which
loads it as the server would.

The programs in `examples/` are opened with `exampleSessionFor` instead. Tests
use them in place, and fail if a change breaks a program the docs tell users to
try.

## End-to-end tests

`test/e2e/` starts the built server on a folder of `examples/`, opens files and
sends requests, as an editor would. It catches mistakes the unit tests cannot
see, such as a file missing from the build.

## Conformance

p4c comes with programs it must accept and programs it must reject. The first run
downloads them to `.cache/p4c`, and each run prints these results:

| Result    | Counts                                                                       | Coverage                  |
| --------- | ---------------------------------------------------------------------------- | ------------------------- |
| `parse`   | valid programs we parse without a syntax error                               | {{ conformance.parse }}   |
| `resolve` | valid programs we show no error in, of those using only the headers we check | {{ conformance.resolve }} |
| `reject`  | invalid programs we show an error in                                         | {{ conformance.reject }}  |

`reject` is low because the server does not check types. Assigning a `bit<32>` to
a `bit<8>` is an error in p4c, for example, and the server shows none. We
[leave such errors to the compiler](/decisions/#own-front-end), and the user guide
lists [common ones](/using/diagnostics#errors-only-the-compiler-finds).

The programs we get wrong are listed in `test/conformance/known-failures.json`,
and a failure missing from that list fails the run. After fixing some,
`npm run test:conformance -- --update` rewrites the list
and the coverage above.
