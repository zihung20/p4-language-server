# lsp/

Where every message from VS Code arrives and every answer leaves.

| Folder        | Holds                                                                         |
| ------------- | ----------------------------------------------------------------------------- |
| `connection/` | the only code that touches the LSP connection: handlers, timing, capabilities |
| `session/`    | `Session`: open files, settings, projects, packs, and which unit a file uses  |

More: [the LSP component](../../../docs/architecture/server/lsp.md).
