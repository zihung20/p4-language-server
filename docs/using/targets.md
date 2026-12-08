# Targets and p4project.json

The server must know which entry a file belongs to (see [P4 words](/basics/p4-words)).
It finds out like this:

```mermaid
flowchart TD
    open["open a folder"] --> proj["split into projects:<br/>each .git or p4project.json"]
    proj --> config{"p4project.json?"}
    config -- yes --> listed["use its targets"]
    config -- no --> auto["auto-detect: a file nothing includes<br/>that reaches v1model.p4 → bmv2,<br/>tna.p4 → tofino"]
    listed --> pick["active target: p4.target,<br/>else the project's default"]
    auto --> pick
```

- A folder holding several repos gives several projects; their targets do not mix.
- Auto-detect stops after `p4.maxAutoEntries` (20) entries and asks for a `p4project.json`.
- Hover and errors follow the **active** target. References and rename cover **all**.

## p4project.json

Put it at the project root when auto-detect guesses wrong, or to set defines
or a compiler:

```jsonc
{
  "default": "tofino",
  "exclude": ["old/**"],
  "targets": {
    "tofino": { "pack": "tna", "entries": ["src/main_tofino.p4"], "defines": { "PROFILE": "2" } },
    "bmv2": { "pack": "v1model", "entries": ["src/main_bmv2.p4"] },
    "remote": {
      "pack": "tna",
      "entries": ["src/*.p4"],
      "compiler": { "wrapper": ["ssh", "build-vm"], "pathMap": { "/Users/me/proj": "/home/me/proj" } }
    }
  }
}
```

| Key                       | Means                                                        |
| ------------------------- | ------------------------------------------------------------ |
| `default`                 | target used when `p4.target` is empty                        |
| `exclude`                 | globs to skip, on top of `p4.exclude`                        |
| `targets.<name>.pack`     | which [pack](/contributing/writing-a-pack) (architecture)    |
| `targets.<name>.entries`  | entry files or globs                                         |
| `targets.<name>.defines`  | like `-D` for this target                                    |
| `targets.<name>.compiler` | turn compile-on-save on; `wrapper` runs it via ssh or docker |

How it works inside: [projects and targets](/architecture/server/projects).
