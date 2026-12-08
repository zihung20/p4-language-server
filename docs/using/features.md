<script setup>
import { data } from '../.vitepress/data/source.data.ts';
</script>

# What you get

Install the `.vsix`, open a folder with `.p4` files. No compiler needed: the
p4c standard headers ship with the extension, so `#include <v1model.p4>`
resolves anywhere.

| Feature                                                         | What is special about it                                                                                             |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Highlighting                                                    | grammar first, then semantic tokens: header vs struct, table vs action, `#if`-excluded code greyed out               |
| Completion                                                      | by position: after `transition` only states; in `select` only constants of the key's width; `hdr.` only real members |
| Hover                                                           | widths and bit offsets, a table's control-plane name, curated architecture notes, the spec section                   |
| Go to definition                                                | also into `core.p4`/`v1model.p4`, to a `#define`, and to the file of an `#include`                                   |
| References, rename                                              | across every target that reads the file; rename refuses collisions and the bundled headers                           |
| Outline, folding, highlights, signature help, workspace symbols | the usual                                                                                                            |
| Diagnostics                                                     | mistakes p4c accepts, plus the compiler's own errors on save. [Where each comes from](./diagnostics)                 |

Every picture below is taken from `test/fixtures/example` by `npm run screenshots`,
so they show what the current build does. Rerun it after a visible change.

## Hover

A table shows its key, actions, size and control-plane name; a field shows its
type, width and bit offset. Both link to the spec.

![Hovering a table](/screenshots/hover-table.png)

![Hovering a header field](/screenshots/hover-field.png)

## Completion

Only what fits where the cursor is: after `transition`, the parser's states;
after `hdr.ipv4.`, the header's fields with their widths.

![Completion after transition](/screenshots/completion-transition.png)

![Completion of header fields](/screenshots/completion-members.png)

## Diagnostics

Mistakes p4c accepts. Here `TYPE_IPV4` now goes to `accept`, so the
`parse_ipv4` state can never run, and `hdr.ipv4` is emitted but never extracted.

![Problems panel with p4 warnings](/screenshots/diagnostics.png)

## Highlighting

![Semantic highlighting](/screenshots/highlighting.png)

## The status bar

`P4: bmv2 ▾` shows the target the open file is analysed under. Click it to
switch. `standalone` means no entry includes this file. An ⓘ, as in
`P4: tofino ⓘ`, means your selected target does not include this file, so it is
checked under the target that does; hover it to see which you selected. See
[targets](./targets).

![Status bar](/screenshots/status-bar.png)

![Choosing a target](/screenshots/select-target.png)

## Commands

Open the command palette and type **P4**. Read from `package.json`:

<SourceTable :rows="data.commands" :columns="['title', 'command']" :code="['command']" />

**Show Flattened Unit** is the one to reach for when something looks wrong: it
is the exact text the server analysed.

## Untrusted workspaces

Compiler wrappers, `.p4packs/` and pack `rules.js` run code, so they are
ignored until you trust the folder.
