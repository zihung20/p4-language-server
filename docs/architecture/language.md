# Language files

`language/` holds two files that VS Code reads by itself: the colour rules and
the editing rules (comments, brackets, folding). None of our code runs for
them. They work the moment you open a `.p4` file, before the
server has started, and still work if it crashes.

The server adds one thing on top: it corrects the colour of names whose kind
the colour rules cannot see. The examples on this page come from
`examples/basic/basic.p4`.

```mermaid
flowchart LR
    pkg["package.json<br/>contributes"]
    subgraph files["language/, read by VS Code"]
        tm["p4.tmLanguage.json"]
        conf["language-configuration.json"]
    end
    pkg -- "names" --> tm & conf
    tm -- "scopes" --> colours["colours"]
    conf -- "rules" --> editing["comments, brackets,<br/>folding, indentation"]
    server["server"] -- "semantic tokens<br/>correct some names" --> colours
```

## `contributes` in package.json

When you open `basic.p4`, VS Code first decides which language the file is in.
It looks in the `package.json` of every installed extension, under the key
`contributes`. Ours says that a file ending in `.p4` is in the language `p4`,
and which files to use for `p4` (shortened):

```jsonc
// package.json
"contributes": {
  "languages": [{ "id": "p4", "extensions": [".p4"],
                  "configuration": "./language/language-configuration.json" }],
  "grammars":  [{ "language": "p4", "path": "./language/p4.tmLanguage.json" }]
}
```

VS Code reads this itself and never starts our client for it.

## Editing rules

`language-configuration.json` sets how the editor treats P4 text as you type.
VS Code defines the keys:

| Key                | Value, shortened                                                                    | In the editor                                                 |
| ------------------ | ----------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `comments`         | `{ "lineComment": { "comment": "//" } }`                                            | Cmd+/ adds `//` to the line                                   |
| `autoClosingPairs` | `{ "open": "{", "close": "}" }`, and the same for `[`, `(`, `"` and `/*`            | typing `{` adds `}`                                           |
| `folding.markers`  | starts at `#if`, `#ifdef`, `#ifndef` or `#region`, ends at `#endif` or `#endregion` | the block from `#if` to `#endif` folds                        |
| `onEnterRules`     | after a line starting `/**`, append `*`                                             | Enter inside a `/** */` comment starts the next line with `*` |
| `wordPattern`      | a run of characters that are not punctuation or space                               | double-click on `ttl` in `hdr.ipv4.ttl` selects only `ttl`    |

## Grammar colours

`p4.tmLanguage.json` is a grammar in the
[TextMate format](https://macromates.com/manual/en/language_grammars), the
format VS Code uses for the basic colours of every language. It is a list of
regular expressions, each giving the text it matches a **scope**. On line 29 of
`basic.p4`, `header ethernet_t {`, `ethernet_t` gets `entity.name.type.header.p4`.
The user's colour theme picks the colour of each scope; the grammar never names
one. Themes colour by the first parts of a scope, so new scopes must follow the
[TextMate naming conventions](https://macromates.com/manual/en/language_grammars#naming_conventions).

The grammar sees one line at a time, and only its text. On line 65,
`out headers hdr,`, nothing says that `headers` is a type, and the grammar
colours it as a variable.

## Colours from the server

After analysing a file, the server answers VS Code's request for **semantic
tokens** with a token type for each name. It knows `headers` on line 65 is a
type, declared as `struct headers` on line 54, and VS Code recolours it as one.

LSP's fixed list of token types has nothing for a parser state, a table, an
action or a match kind. `semanticTokenTypes` in `package.json` adds them, each
with a `superType` from the list, such as `function` for `parserState`. A theme
that has never heard of `parserState` colours it as a function.

## Colours by construct

No theme knows P4, so each P4 construct gets the scope or token type of the
closest C++ idea, and every theme colours it like that idea. A parser state is
code you jump to by name, so it is coloured as a function. A table is an object
you call `.apply()` on, so it is coloured as a variable.

| P4                                      | Coloured as           | Dark+                                                                                                                                                                                             |
| --------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| header, struct, enum, extern, control   | a type or class       | <code style="background:#1f1f1f;color:#4EC9B0">ethernet_t</code> <code style="background:#1f1f1f;color:#4EC9B0">MyIngress</code>                                                                  |
| action, function, method, parser state  | a function            | <code style="background:#1f1f1f;color:#DCDCAA">ipv4_forward</code> <code style="background:#1f1f1f;color:#DCDCAA">extract</code> <code style="background:#1f1f1f;color:#DCDCAA">parse_ipv4</code> |
| table, extern instance, variable, field | an object or variable | <code style="background:#1f1f1f;color:#9CDCFE">ipv4_lpm</code> <code style="background:#1f1f1f;color:#9CDCFE">hdr</code> <code style="background:#1f1f1f;color:#9CDCFE">dstAddr</code>            |
| constant, enum member, match kind       | a constant            | <code style="background:#1f1f1f;color:#4FC1FF">TYPE_IPV4</code> <code style="background:#1f1f1f;color:#4FC1FF">lpm</code>                                                                         |
| `key`, `actions`, `entries`, `state`    | a declaration keyword | <code style="background:#1f1f1f;color:#569CD6">key</code> <code style="background:#1f1f1f;color:#569CD6">state</code>                                                                             |
| `if`, `switch`, `transition`, `return`  | control flow          | <code style="background:#1f1f1f;color:#C586C0">transition</code> <code style="background:#1f1f1f;color:#C586C0">if</code>                                                                         |
| `32w16`                                 | one number            | <code style="background:#1f1f1f;color:#B5CEA8">32w16</code>                                                                                                                                       |

The same colours in VS Code, in the parser and the ingress control of
`basic.p4`:

![The parser of basic.p4 in Dark+](/screenshots/colours-parser.png)

![The ingress control of basic.p4 in Dark+](/screenshots/colours-control.png)

When you add a construct to the grammar, give it the scope of its row here.

## Files

| To see                            | Read                                    |
| --------------------------------- | --------------------------------------- |
| the grammar's rules and scopes    | `language/p4.tmLanguage.json`           |
| the editing rules                 | `language/language-configuration.json`  |
| which names the server classifies | `server/src/features/semanticTokens.ts` |
