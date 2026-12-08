<script setup>
import { data } from '../.vitepress/data/source.data.ts';
</script>

# Features

No compiler needs to be installed, since the standard P4 headers such as
`v1model.p4` ship with the extension. The pictures come from `examples/`, the
folder [Get started](./get-started) opens.

## Colours

Colour appears as soon as the file opens. A moment later the server recolours
each name by its kind, giving a header type and a struct type, or a table and an
action, different colours.

![Semantic highlighting](/screenshots/highlighting.png)

## Code switched off by `#if`

Code that `#if`, `#ifdef` or `#else` switches off is dimmed and keeps its
colours, as in C and C++ editors. In `examples/basic/basic.p4`, `LARGE_TABLES`
is not defined and the `65536` line is dimmed.

![The 65536 line dimmed](/screenshots/inactive-undefined.png)

A build usually sets such a flag on the compiler's command line, for example
`p4c -DLARGE_TABLES`. The extension reads these flags from `defines` in
the project's `p4project.json`. `examples/basic/p4project.json` has the line
below switched off. Remove its `//`, save, and the `1024` line is dimmed
instead, with no change to `basic.p4`.

```jsonc
// examples/basic/p4project.json
{
  // "defines": { "LARGE_TABLES": "1" }
}
```

![The 1024 line dimmed](/screenshots/inactive-defined.png)

These `defines` apply to every program in the project. A flag for one target
only goes in that target's `defines`, as
[flags and include paths](./configuration#flags-and-include-paths) shows.
`examples/two-targets/p4project.json` sets `MATCH_HW_TYPE` for tofino only. Line
10 of `examples/two-targets/shared/check.p4` is dimmed under bmv2 and bright
under tofino, as steps 6 to 8 of [Get started](./get-started#try-it) show.

## Hover

Hovering a name shows the comment written on the lines just above its
declaration, in any style: `//`, `/* */`, `///` or `/** */`. A blank line in
between, or a comment that ends a line of code, does not count.

Hovering a table shows its key, its actions, its size and the name the control
plane uses for it. Hovering a header field shows its type, its width and its bit
offset in the header. A table's hover also links to the section of the P4 spec
on tables.

![Hovering a table](/screenshots/hover-table.png)

![Hovering a header field](/screenshots/hover-field.png)

## Completion

Completion offers only names that fit at the cursor. After `transition` it lists
the parser's states. After `hdr.ipv4.` it lists that header's fields with their
widths.

![Completion after transition](/screenshots/completion-transition.png)

![Completion of header fields](/screenshots/completion-members.png)

Templates fill in a whole declaration, with the names to change selected in
turn. Each is offered only where it can go:

| Place                         | Templates                                                                                              |
| ----------------------------- | ------------------------------------------------------------------------------------------------------ |
| top level                     | `header`, `struct`, `typedef`, `const`, `parser`, `control`, `action`, and `v1model`, an empty program |
| in a parser, outside states   | `state`, `value_set`                                                                                   |
| in a control, outside `apply` | `table`, `action`, `apply`, `register`                                                                 |
| in `apply` or an action       | `if`, `switch`                                                                                         |
| in a parser state             | `if`                                                                                                   |
| after `transition`            | `select`                                                                                               |

After `table `, or any keyword that declares a name, nothing is offered: the
name is yours to choose.

![The table template offered in a control](/screenshots/completion-template.png)

## Definitions, references and rename

Right-click a name to see the navigation commands. In `examples/basic/basic.p4`,
right-click `TYPE_IPV4` on line 82.

![The right-click menu on TYPE_IPV4](/screenshots/context-menu.png)

- **Go to Definition** (F12, or Ctrl-click, Cmd-click on a Mac) jumps to the
  declaration. It also works into the bundled headers. On `standard_metadata_t`,
  it opens `v1model.p4`:

  ![v1model.p4 open at standard_metadata_t](/screenshots/definition.png)

- **Go to References** (Shift+F12) lists every use. `TYPE_IPV4` has three: its
  declaration, the parser's `select` and the `if` in the ingress control.

  ![The three references to TYPE_IPV4](/screenshots/references.png)

- **Rename Symbol** (F2) changes the name and every use of it. Press Enter to
  apply, or Escape to cancel.

  ![Renaming TYPE_IPV4](/screenshots/rename.png)

References and rename search the files of every target. Renaming a name in a
shared header changes it for all of them. Rename refuses a name that is already
taken, and refuses to change the bundled headers.

Go to Definition also works on a name defined with `#define`, and on an
`#include` line, where it opens the included file. Outline, folding, signature
help, search by symbol name, and highlighting the other uses of the name under
the cursor work as in other languages.

## Problems

Problems appear in the editor and the **Problems** panel while you type. Besides
plain syntax and name errors, the server reports mistakes the P4 compiler
accepts without complaint. In the picture, line 82 of `basic.p4` was changed to
`TYPE_IPV4: accept;`. Now the `parse_ipv4` state can never run, and `hdr.ipv4`
is emitted but never extracted.

![Problems panel with p4 warnings](/screenshots/diagnostics.png)

Saving the file also runs the target's compiler, when
[these conditions](./diagnostics#compiler-problems) hold, and adds its errors to
the list. [Problems](./diagnostics) explains each one and how to turn it off.

## Status bar

A P4 program is often built for more than one device, called a **target**, such
as the `bmv2` software switch or a Tofino chip. A file that two targets share
can mean different things in each, and the server checks it against one target
at a time. The item at the bottom left of the window, such as `P4: bmv2 ▾`,
names that target.

Clicking the item lists each target with its architecture and entry file.
Picking one checks every open file again under that target. In
`examples/two-targets/shared/check.p4`, `SIZE` is 128 under bmv2 and 64 under
tofino; [Get started](./get-started#try-it) walks through it.

![Choosing a target](/screenshots/select-target.png)

The item has two other forms. Hovering it gives an explanation.

- `P4: tofino ⓘ` appears when the target you picked does not use the open file.
  With bmv2 picked, open `examples/two-targets/targets/tofino/pipeline.p4`. Only
  the Tofino program uses it, and it is checked under tofino.

  ![The tooltip of P4: tofino ⓘ](/screenshots/status-other-target.png)

- `P4: standalone` appears when no program includes the open file, which is
  then checked on its own. A new file, such as `scratch.p4` in `examples/`, shows it.

  ![The tooltip of P4: standalone](/screenshots/status-standalone.png)

[Configuration](./configuration) covers target detection and setting targets
yourself.

## Commands

Open the command palette and type **P4** to see these commands:

<SourceTable :rows="data.commands" :columns="['title', 'command']" :code="['command']" />

When an answer looks wrong, run **P4: Show Flattened Unit**. It shows the file
merged with everything it includes, after `#define` and `#if` are applied. That
is the exact text the server analysed.
