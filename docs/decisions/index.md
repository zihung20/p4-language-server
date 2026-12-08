# Decisions

## Own front end

The server has its own preprocessor, parser and name lookup, and runs the
target's real compiler on save. While you type `hdr.ipv4.` the program is
broken, yet completion must list the fields within about 100 ms. p4c is built to
compile a finished program. It takes seconds and gives an editor nothing to
complete from in broken code.

| Option                             | Result                                                             |
| ---------------------------------- | ------------------------------------------------------------------ |
| Run p4c on every change            | Exact errors, but too slow, and no hover or completion.            |
| Build on p4analyzer                | It has no parser yet (see [related projects](#related-projects)).  |
| **Own front end, and p4c on save** | Fast answers in broken code. Some errors appear only after a save. |

rust-analyzer works the same way, with `cargo check` on save. Full type checking
and device limits stay with the compiler, since copying them would take years.

The front end can disagree with p4c about a program. `npm run test:conformance`
runs it over p4c's own test programs to find those cases, and the list of known
ones may only get shorter.

The choices inside the front end have their own notes:

| Part          | Decision                                                                     |
| ------------- | ---------------------------------------------------------------------------- |
| Preprocessor  | [Keep our own instead of running `cpp -E`](./001-own-preprocessor)           |
| Lexer, parser | [Write them by hand instead of using a generator](./004-hand-written-parser) |
| Units         | [Give all files of a unit one range of offsets](./002-unit-analysis)         |
| Symbols       | [Identify a symbol by its file and position](./003-symbol-identity)          |

## TypeScript

The project is a proof of concept, and being quick to build and change matters
more than raw speed. The code it was forked from was already TypeScript. VS Code
also ships the Node runtime the server needs, and one package runs on every
system.

Rust would be faster and use less memory, but needs a build for each system. The
[measured speed](/contributing/performance) has not called for it.

## Related projects

The extension started as a fork of wqrld/p4-vscode, and takes headers, test
programs and compilers from p4c.

### Code it builds on

| Project                                               | In this repo                                                                                                                                                              |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [wqrld/p4-vscode](https://github.com/wqrld/p4-vscode) | The front end in `server/src/frontend/` began as its lexer, preprocessor and parser.                                                                                      |
| [p4lang/p4c](https://github.com/p4lang/p4c)           | The headers in `packs/*/p4include/`, unmodified. Its test programs, which `npm run test:conformance` fetches and reads. Its compilers, such as `p4c-bm2-ss`, run on save. |

### Alternatives

[p4lang/p4analyzer](https://github.com/p4lang/p4analyzer) is the p4lang
language server. As of December 2026 it has a lexer and preprocessor but no
parser and no releases, and cannot give hover or completion.
