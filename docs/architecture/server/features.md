# Features component

`features/` turns an `Analysis` into what VS Code shows. Each feature answers
one kind of request. It takes a `Cursor` for a request about a position, or the
`Analysis` for a request about a whole file, and returns what VS Code displays.
Beside the features sit two shared helpers, one for matching a declaration
across units and one for the built-in docs and spec excerpts, and the compiler
run on save.

```mermaid
flowchart LR
    cursor["Cursor<br/>from lsp/"] --> hover["hover"]
    hover -- "names in the source" --> analysis["Analysis<br/>symbols, types"]
    hover -- "built-ins, spec text" --> knowledge["built-in docs,<br/>spec excerpts"]
    hover -- "writes" --> md["Markdown"]
```

## Hover example

The hover feature gets the `Cursor` for offset 3 077 in `basic.p4`. It finds
the binder's reference at that offset, follows it to the `ttl` field, and
writes the declaration with its width and its offset in the header. The
handler returns the Markdown, and VS Code shows it:

![Hovering hdr.ipv4.ttl](/screenshots/hover-field.png)

The offset, 64, is the sum of the widths of the fields declared before `ttl`.
For a built-in name such as `isValid`, the text comes from the built-in docs
instead. That ends the hover.

## Shared code

Features do not import each other. Code two of them need lives in a shared
helper or down in the front end, so each feature can be read and tested alone.

## Completion and hover

Completion and hover are the largest. Completion first works out where the
cursor is (after a `.`, in a `transition`, in a table's `actions`, …), and each
kind of place then has its own list of items. Hover first works out what is
hovered, then adds facts about it, such as a field's width and offset.

## Several units

Most features read the one unit [the targets component](./targets#choosing-a-file-s-unit)
picks for the file. **Find All References**, **Rename** and **P4: Show Symbol at
Cursor** look in every unit that reads it. In the [P4 words](/basics/p4-words)
example, the header `arp_t` in `shared/top.p4` is declared once in the tofino
unit and once in the bmv2 unit. The cross-unit helper matches the two by file
and position, so renaming a field of it renames it for both targets.

## Problems

The front end and the pack's rules report problems in unit offsets, and one
feature turns them into LSP diagnostics. The compiler's output already names
files and lines, so the compiler run turns it into diagnostics itself, with
the pack's error formats. [The LSP component](./lsp#diagnostics) shows when
each is sent.

## Adding a feature

Write a function that takes a `Cursor` or an `Analysis` and returns LSP types,
in a new file here. Then give it a handler in [the LSP component](./lsp) and
declare it in the server's capabilities, since VS Code sends only the requests
the server declares.

## Files

| File                                  | Read it for                              |
| ------------------------------------- | ---------------------------------------- |
| `features/cursor.ts`                  | `Cursor`, and the token at an offset     |
| `features/hover/index.ts`             | what is hovered, and the Markdown for it |
| `features/completion/context.ts`      | where the cursor is, for completion      |
| `features/crossUnit/linkSymbol.ts`    | one declaration across units             |
| `features/knowledge/specDocs.ts`      | spec excerpts on hover                   |
| `features/compiler/compilerRunner.ts` | running the pack's compiler on save      |
