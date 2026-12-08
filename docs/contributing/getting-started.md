# Getting started

[Get started](/using/get-started#run-it) shows how to build the extension and
open it with **F5**. The window F5 opens loads the extension from your working
copy, and VS Code must be 1.146 or later.

## Debugging

- **Breakpoints in the client** work with the **Run Extension** launch
  configuration.
- **Breakpoints in the server** need **Extension + Server**, which also attaches
  the debugger to the server process.
- `npm run watch` rebuilds on save; reload the second window to pick it up.

## Inspecting the server

| Command                       | Shows                                                        |
| ----------------------------- | ------------------------------------------------------------ |
| **P4: Show Flattened Unit**   | the exact text the server analyses for this file             |
| **P4: Show Include Chain**    | the include path from the active target's entry to this file |
| **P4: Show Symbol at Cursor** | the symbol and every declaration it is linked to             |
| **P4: Show Server Log**       | the server's log; set `"p4.logTimings": true` for timings    |

## Scripts

| Script                     | Does                                                                                                                              |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `npm run check`            | `tsc`, `npm run lint`, Prettier and the unit tests; must pass before you finish a change                                          |
| `npm run lint`             | ESLint with the size limits, the [layers](/architecture/server), comment length, file paths in the docs, and knip for unused code |
| `npm run check:editor`     | opens every file in VS Code and fails on any warning it shows                                                                     |
| `npm test`                 | unit tests                                                                                                                        |
| `npm run test:e2e`         | starts the bundled server and talks LSP to it                                                                                     |
| `npm run test:conformance` | fetches the p4c test corpus and parses it; must not get worse                                                                     |
| `npm run bench`            | times the server as programs and folders grow, in about ten minutes; see [performance](./performance)                             |
| `npm run docs:dev`         | this site, live; search uses the index of the last `npm run docs:build`                                                           |
| `npm run screenshots`      | retakes the docs' pictures from a copy of `examples/`; `npm run screenshots -- hover-table` retakes one scene                     |
| `npm run videos`           | records the docs' videos again; needs `ffmpeg`                                                                                    |
