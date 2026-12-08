# tools/

The scripts behind `npm run`.

| File                    | Command                | Job                                            |
| ----------------------- | ---------------------- | ---------------------------------------------- |
| `build.ts`              | `npm run build`        | bundles the client and the server into `dist/` |
| `checks/comments.ts`    | `npm run lint`         | finds comments that are too long               |
| `checks/docPaths.ts`    | `npm run lint`         | finds docs and comments naming a missing file  |
| `checks/importRules.ts` | `npm run lint`         | the import rules dependency-cruiser enforces   |
| `checks/editor.ts`      | `npm run check:editor` | finds warnings VS Code shows on any file       |
| `media/screenshots.ts`  | `npm run screenshots`  | takes the docs' screenshots                    |
| `media/videos.ts`       | `npm run videos`       | records the docs' videos                       |
| `generateSpecDocs.ts`   | run by hand            | extracts the spec excerpts shown on hover      |

`vscode/` starts and drives the VS Code that the other scripts use.

More: [scripts](../docs/contributing/getting-started.md#scripts).

## Spec excerpts

`generateSpecDocs.ts` reads the Madoko-generated HTML of the P4_16 specification
(about 3.6 MB). Its headings carry stable `id="sec-*"` anchors and a
`data-heading-depth`, which is enough to slice it into sections without an HTML
parser. The script runs by hand when the spec changes and writes
`server/src/features/knowledge/spec-docs.json`, so the HTML itself stays out of
the packaged extension.
