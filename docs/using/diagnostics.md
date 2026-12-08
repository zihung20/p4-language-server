<script setup>
import { data } from '../.vitepress/data/source.data.ts';
</script>

# Problems

The extension lists what is wrong with your P4 code in VS Code's **Problems**
panel, and underlines it in the editor. Each problem is an error, a warning or
an info, and ends with who found it and a code, such as
`p4(unreachable-state)`:

![Problems panel with p4 warnings](/screenshots/diagnostics.png)

## Problem kinds

The word before the brackets tells you the kind of problem:

| You see                           | Kind                                     | Runs        | To turn it off                 |
| --------------------------------- | ---------------------------------------- | ----------- | ------------------------------ |
| `p4(unreachable-state)`           | [a p4 problem](#p4-problems)             | as you type | `rules` in `p4project.json`    |
| `tna(tna/condition-width)`        | [a device problem](#device-problems)     | as you type | `rules` in `p4project.json`    |
| `p4c-bm2-ss`, the compiler's name | [a compiler problem](#compiler-problems) | on save     | `compiler` in `p4project.json` |

All three check the file for the target shown in the status bar.

### p4 problems

The extension finds these itself: P4 that is wrong, such as an unknown name, or
valid P4 that is probably a bug, such as a parser state nothing reaches.
Pointing to the problem shows its message and code, here with the hover for
the state as well:

![p4(unreachable-state) on a parser state nothing reaches](/screenshots/problem-p4.png)

Each code means:

<SourceTable :rows="data.codes" :columns="['code', 'severity', 'meaning']" :code="['code']" />

### Device problems

These are valid P4 that one device cannot run, found by a **rule** of the
target's pack. The code is the rule's id, such as `tna/condition-width`, and
the word before the brackets is the architecture, or `core` for a rule every
pack shares.

In `examples/two-targets/shared/check.p4` the `if` on line 20 and the `if`
around it compare 48 bits together. A Tofino gateway matches 44, so under
tofino `tna/condition-width` warns on line 20.

The rules follow public reports of what each device's compiler rejects, and
none has been checked against that compiler. If a rule warns on code your
compiler accepts, [turn it off](#turn-a-problem-off).

![tna(tna/condition-width) on an if Tofino cannot evaluate](/screenshots/problem-device.png)

A file gets the rules of its target's [pack](./configuration#packs), plus those
every pack shares. These ship with the extension. A pack you add can bring its
own, in the file its `pack.json` names under `rules`
([writing a pack](/contributing/writing-a-pack#rules-js)).

<template v-for="pack in [...new Set(data.rules.map((r) => r.pack))].sort((a, b) => (a === 'every pack' ? -1 : b === 'every pack' ? 1 : a.localeCompare(b)))" :key="pack">
<h4>{{ pack === 'every pack' ? 'Every pack' : pack }}</h4>
<SourceTable :rows="data.rules.filter((r) => r.pack === pack)" :columns="['id', 'severity', 'params', 'description']" :code="['id', 'params']" />
</template>

### Compiler problems

These come from the target's own compiler, such as `p4c-bm2-ss` for bmv2. It
runs only when you save, and reads the saved file, so it does not see unsaved
edits. It runs only when all of these hold:

- the target's compiler is installed;
- the pack runs its compiler by default, or the target in `p4project.json`
  sets `compiler`. The [packs](./configuration#packs) table marks a pack that
  needs it, such as `tna-tofino`, with "once a target sets `compiler`";
- `compiler.enabled` in `p4project.json` is on, which is the default;
- VS Code trusts the folder.

It compiles for the target in the status bar, or for every target that uses the
file with `compiler.allTargets`. [The compiler](./configuration#compiler)
shows both settings. The status bar shows a spinner while it runs.

#### Errors only the compiler finds

The extension checks names and syntax, and leaves most type errors to the
compiler. With `ttl` a `bit<8>` field and `dst` a `bit<32>` field, it shows no
error as you type any of these:

| Code                             | Mistake                                 |
| -------------------------------- | --------------------------------------- |
| `hdr.ttl = hdr.dst;`             | the two fields have different widths    |
| `if (hdr.ttl) { }`               | the condition must be a `bool`          |
| `forward();`                     | the action `forward` needs an argument  |
| `x = 1;`, with `x` declared `in` | an `in` parameter cannot be assigned to |

Without the compiler installed, such mistakes stay hidden.

## Turn a problem off

Set the problem's code to `off` under `rules` in `p4project.json`. Any code
works, a `p4` one or a device rule's. The same key can instead make a problem an
`error`, `warning` or `info`, and give a device rule its params, such as a
higher limit.

This turns `unreachable-state` off, and makes `tna/condition-width` an error
with a 48-bit limit, which silences its warning in `check.p4`:

```jsonc
// p4project.json
{
  "rules": {
    "unreachable-state": "off",
    "tna/condition-width": { "severity": "error", "limitBits": 48 }
  }
}
```

The compiler's problems cannot be turned off one by one;
[`compiler.enabled`](./configuration#compiler) stops the compiler
altogether.

## Other targets

A file can belong to several targets, like `shared/top.p4`, which both bmv2 and
tofino include. To also check it for the target not in the status bar, set
`p4.diagnostics.allTargets`. Those problems start with the target's name, such
as `[tofino]`:

```jsonc
// .vscode/settings.json
{
  "p4.diagnostics.allTargets": true
}
```
