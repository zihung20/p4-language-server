# P4 words

Five words the rest of the docs use.

```mermaid
flowchart TD
    project["<b>project</b><br/>a repo or a folder with p4project.json"] --> target["<b>target</b><br/>e.g. tofino"]
    project --> target2["<b>target</b><br/>e.g. bmv2"]
    target --> pack["<b>pack</b><br/>tna: tna.p4, docs, rules, bf-p4c"]
    target --> entry["<b>entry</b><br/>src/main_tofino.p4"]
    entry --> unit["<b>unit</b><br/>main_tofino.p4 + every file it includes,<br/>as the compiler sees it"]
```

| Word        | Means                                                                                         |
| ----------- | --------------------------------------------------------------------------------------------- |
| **entry**   | a `.p4` file you hand to the compiler. Usually nothing includes it.                           |
| **target**  | an architecture plus its entries, and the defines to compile them with.                       |
| **pack**    | a folder describing one architecture: its `.p4` headers, hover docs, rules, compiler command. |
| **unit**    | an entry with everything it includes, flattened. **This is what the server analyses.**        |
| **project** | a folder with its own `.git` or `p4project.json`. Each has its own targets.                   |

Why units matter: `headers.p4` alone means little. It only makes sense inside
`main.p4`, with `main.p4`'s defines. So hover, completion and errors in
`headers.p4` come from the unit of the entry that includes it.

Next: [the architecture](/architecture/).
