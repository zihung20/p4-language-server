# P4 Language

A VS Code language server for **P4₁₆** (v1model/BMv2, TNA/Tofino and more).
Each file is checked the way the compiler sees it, inside the program that
includes it. No compiler needed: the standard headers ship with the extension.

Docs: `npm install && npm run docs:dev`, or start at
[docs/using/get-started.md](docs/using/get-started.md).

## Develop

```sh
npm install
npm run check      # types, lint, layers, docs paths, tests
```

Press **F5** to try it. Rules for the code: [.claude/CLAUDE.md](.claude/CLAUDE.md).

## Licence

Apache-2.0, see [`LICENSE`](LICENSE). The headers in `packs/*/p4include/` come
unmodified from [p4lang/p4c](https://github.com/p4lang/p4c), and the hover
excerpts from the P4₁₆ specification; both are credited in [`NOTICE`](NOTICE).
