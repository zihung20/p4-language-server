# client/

The part that runs inside VS Code: starts the server, shows the target in the
status bar, adds the **P4:** commands. Nothing here understands P4.

Start at `client/src/extension.ts`: VS Code calls its `activate()`, which
starts the server and creates each feature in `features/`, one file per
feature.

More: [the client](../docs/architecture/client.md).
