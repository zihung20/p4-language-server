# Dependency layers

Each folder may only import folders below it. A folder never imports a sibling
on the same row. `npm run lint:deps` enforces exactly this list, from
`LAYERS` in `.dependency-cruiser.js`.

```mermaid
flowchart TD
    lsp --> workspace
    workspace --> features & compiler
    features --> crossUnit & knowledge
    compiler --> project
    crossUnit --> project
    knowledge --> project
    project --> packs --> rules --> analysis --> unit
    unit --> files & preproc & parser
    files --> common
    preproc --> common
    parser --> common
    common --> lexer
```

What the layering buys:

- **Only `lsp/` knows about the connection.** Everything below is plain
  functions and classes, which tests call directly.
- **Features never import each other.** Shared code moves down, into
  `analysis/` or `features/locations.ts`, so a feature can be read alone.
- **The syntax layers know nothing above them.** The lexer, preprocessor and
  parser can be tested on a string.
- **Client and server share only `shared/`.** They are separate programs.
- **A folder with an `index.ts` is imported through it.** Those folders
  (`compiler`, `crossUnit`, `files`, `packs`, `project`, `rules`, `unit`) have
  a small public surface and internals that may change. The syntax and
  analysis folders have no index: most of their files are public, so they are
  imported file by file.

When an import breaks a rule, the fix is to move the shared code down a layer,
not to silence the rule.
