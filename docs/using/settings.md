<script setup>
import { data } from '../.vitepress/data/source.data.ts';
</script>

# Settings

Everything under `p4.` in VS Code settings. This table is read from
`package.json` when the docs are built.

<SourceTable :rows="data.settings" :columns="['name', 'default', 'description']" :code="['name', 'default']" />

`p4.includePaths`, `p4.defines`, `p4.exclude`, `p4.maxAutoEntries` and
`p4.packs` rescan the workspace when changed; the rest apply at once
(`RELOAD_KEYS` in `server/src/workspace/settings.ts`).

```json
"p4.rules": { "tna/condition-width": { "severity": "error", "limitBits": 40 } }
```

Per-target settings (entries, defines, compiler) go in
[`p4project.json`](./targets#p4project-json).
