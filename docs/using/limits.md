<script setup>
import { data as bench } from '../.vitepress/data/bench.data.ts';
</script>

# Speed and limits

In a program of up to 50,000 lines, errors show well under a second after you stop
typing. Roughly:

<SourceTable :rows="bench.examples" :columns="['folder', 'first errors after startup', 'errors after an edit']" />

The video types in a program of 100,000 lines, at normal speed:

<video src="/videos/large-program.mp4" controls muted playsinline preload="metadata" aria-label="Typing in a program of 100,000 lines: completion, an error, and its fix"></video>

## Limits

- A program over 100,000 lines, counting every file it includes, takes several
  seconds to show errors. The extension is tested up to {{ bench.mostLines }}.
- A project with more than 20 programs is checked file by file, until you
  [list the targets](./configuration#listing-targets) or raise
  [`maxAutoEntries`](./configuration#targets-found-automatically).

## If it feels slow

Open the folder of the project you are working on instead of a folder above it.

If that project is still slow, turn on this setting and run **P4: Show Server
Log** to see how long each open file takes:

```jsonc
// .vscode/settings.json
{
  "p4.logTimings": true
}
```
