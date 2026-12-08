# P4 Language Server

P4₁₆ support for VS Code, made for projects with **several files and several
targets** (BMv2, Tofino and more). Each file is checked inside the program that
includes it, the way the compiler sees it. You don't need a compiler: the
standard headers are included.

> **Preview.** Expect some bugs, and please
> [report them](https://github.com/zihung20/p4-language-server/issues).

## Features

**Completion that fits the cursor.** Parser states after `transition`, header
fields after `hdr.ipv4.`, actions inside a table.

![Completion after transition](docs/public/screenshots/completion-transition.png)

**Hover** shows widths, bit offsets, control-plane names and the P4 spec.

![Hovering a header field](docs/public/screenshots/hover-field.png)

**Errors as you type.** Unknown names and fields, plus mistakes `p4c` accepts,
such as unreachable parser states and reads of invalid headers.

![Problems found in a P4 program](docs/public/screenshots/diagnostics.png)

**Switch targets** from the status bar, and shared files follow.

![Choosing a target](docs/public/screenshots/select-target.png)

Also: go to definition, find references, rename, outline, signature help,
dimmed `#if` code, and compile on save.

The [documentation](https://zihung20.github.io/p4-language-server/) covers
everything else.

## Start

Open a folder with a `.p4` file. Programs and targets are found automatically;
to set them yourself, add a
[`p4project.json`](https://zihung20.github.io/p4-language-server/using/configuration).

The server does not check types. If `p4c` is installed, it runs when you save and
its errors show up too.

## Develop

You need Node 24.

```sh
npm install
npm run check      # types, lint, tests
npm run docs:dev   # the documentation
```

Press **F5** to try it. Rules for the code are in
[.claude/CLAUDE.md](https://github.com/zihung20/p4-language-server/blob/main/.claude/CLAUDE.md).

## Credits and licence

Based on [P4 Language](https://github.com/wqrld/p4-vscode) by Wqrld. The P4
headers come from [p4lang/p4c](https://github.com/p4lang/p4c) and the hover
excerpts from the P4₁₆ specification. Apache-2.0; see
[`LICENSE`](LICENSE) and [`NOTICE`](NOTICE).
