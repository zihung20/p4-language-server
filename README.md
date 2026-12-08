# P4 Language

DISCLAIMER: Large parts of this codebase and README are LLM-generated. They _may_ be wrong or contain bugs. Every release is tested extensively by a real human.

A VS Code language server for **P4₁₆**, for v1model (BMv2) and Tofino
(TNA/T2NA). Each file is analysed the way the compiler sees it, inside the
entry that includes it. No compiler needed: the p4c standard headers ship with
the extension.

- Highlighting that knows a header from a struct, a table from an action
- Completion by position: after `transition` only states, in `select` only constants of the right width
- Hover with bit widths and offsets, control-plane names, and the spec section
- Go to definition, references, rename, outline, folding
- Diagnostics for mistakes p4c accepts, plus the compiler's errors on save
- Several targets and repos in one window; architectures added as packs

## Docs

```sh
npm install && npm run docs:dev
```

| If you want to…                 | Read                                                       |
| ------------------------------- | ---------------------------------------------------------- |
| learn what a language server is | [docs/basics/](docs/basics/language-server.md)             |
| use it: targets, settings       | [docs/using/](docs/using/features.md)                      |
| audit where an error comes from | [docs/using/diagnostics.md](docs/using/diagnostics.md)     |
| understand how it is built      | [docs/architecture/](docs/architecture/index.md)           |
| change it                       | [docs/contributing/](docs/contributing/getting-started.md) |

## Develop

```sh
npm install
npm run check      # types, lint, layers, docs paths, tests
```

Press **F5** to try it. Rules for the code: [.claude/CLAUDE.md](.claude/CLAUDE.md).

## Licence

Apache-2.0, see [`LICENSE`](LICENSE). Bundled from elsewhere and credited in
[`NOTICE`](NOTICE): the headers in `stdlib/` and `packs/*/p4include/`, vendored
unmodified from [p4lang/p4c](https://github.com/p4lang/p4c), and the
specification excerpts shown on hover, from the P4₁₆ language specification
published by the P4 Language Consortium.
