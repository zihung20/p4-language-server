# Run and debug it

You need Node 24 (see `.nvmrc`) and VS Code 1.146 or later.

```sh
npm install
npm run build       # bundles client and server into dist/
```

## Try it in VS Code

Press **F5**. A second VS Code window opens on `test/fixtures/example/` with the extension
loaded from your working copy. Open `example1.p4` and hover over something.

- **Breakpoints in the client** work with **Run Extension**.
- **Breakpoints in the server** need **Extension + Server**, which also attaches
  to the server on port 6019 (it starts with `--inspect=6019` when debugging).
- `npm run watch` rebuilds on save; reload the second window to pick it up.

## See what the server is doing

| Command                       | Shows                                                     |
| ----------------------------- | --------------------------------------------------------- |
| **P4: Show Flattened Unit**   | the exact text the server analyses for this file          |
| **P4: Show Include Chain**    | how the active target's entry reaches this file           |
| **P4: Show Symbol at Cursor** | the symbol and every declaration it is linked to          |
| **P4: Show Server Log**       | the server's log; set `"p4.logTimings": true` for timings |

## Install it for real

```sh
npm run package                                    # makes p4-language-extension-<version>.vsix
code --install-extension p4-language-extension-*.vsix
```

## Scripts

| Script                     | Does                                                                          |
| -------------------------- | ----------------------------------------------------------------------------- |
| `npm run check`            | everything below that must pass before you finish a change                    |
| `npm run typecheck`        | `tsc` over client, server and tests                                           |
| `npm run lint`             | ESLint, including the size limits                                             |
| `npm run lint:deps`        | dependency-cruiser: the [layers](/architecture/server/layers) only point down |
| `npm run lint:unused`      | knip: no unused files, exports or dependencies                                |
| `npm run lint:comments`    | no comment longer than 10 lines                                               |
| `npm test`                 | unit tests                                                                    |
| `npm run test:e2e`         | starts the bundled server and talks LSP to it                                 |
| `npm run test:conformance` | parses the p4c test corpus; must not get worse                                |
| `npm run docs:dev`         | this site, live                                                               |
