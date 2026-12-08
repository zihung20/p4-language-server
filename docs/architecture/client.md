# Client

The client is the extension code. It starts the server and adds
the custom features that standard LSP lacks: the target in the status bar, the
**P4:** commands, and dimmed `#if` branches.

```mermaid
flowchart LR
    server["server"]
    lc["LanguageClient<br/>library"]
    subgraph ours["our code"]
        statusBar["target in<br/>the status bar"]
        selectTarget["Select Target"]
        inspect["Show commands"]
        inactive["dimming"]
    end
    subgraph window["VS Code window"]
        editor["hover, completion,<br/>errors, rename"]
        bar["status bar<br/>P4: bmv2 ▾"]
        palette["P4: commands"]
        dimmed["dimmed #if code"]
    end
    server <== "IPC" ==> lc
    lc <== "standard LSP" ==> editor
    lc <-- "p4/fileStatus<br/>p4/compiling<br/>p4/fileStatusChanged" --> statusBar -- "draws" --> bar
    lc <-- "p4/targets<br/>p4/selectTarget" --> selectTarget -- "registers" --> palette
    lc <-- "p4/includeChain …" --> inspect -- "registers" --> palette
    lc -- "p4/inactiveRanges" --> inactive -- "dims" --> dimmed
```

Standard features, such as hover and completion, take the thick path and run no
code of ours. Each thin path is one custom feature, in a file of its own, with its own
messages; [custom messages](./messages) lists them.

## Lifecycle

### Start and stop

VS Code calls two functions that the extension exports:

```ts
// client/src/extension.ts
export async function activate(context: vscode.ExtensionContext): Promise<void> {
  client = await startServer(context);
  await startFeatures(context, client);
}

export async function deactivate(): Promise<void> {
  await client?.stop();
  client = undefined;
}
```

There is no main loop. `activate` creates the status bar, the dimming and the
commands, and each registers listeners for the events it reacts to. Between
`activate` and `deactivate`, client code runs only in those listeners.

| Moment     | Triggered by                                         | The client                                                  |
| ---------- | ---------------------------------------------------- | ----------------------------------------------------------- |
| activate   | a folder with P4 files opens, or a P4 file opens     | starts the server, then sets up the status bar and commands |
| an event   | a tab switch, a command or a message from the server | runs the listener for that event                            |
| deactivate | the window closes                                    | stops the server                                            |

The whole sequence, server side included, is in
[a session, start to end](./lifecycle).

### Language client library

The client is built on `LanguageClient`, Microsoft's library
(`vscode-languageclient`) for connecting VS Code to a language server. It starts
the server, tells it when a P4 file opens, changes or closes, and turns its
answers into hover boxes, completion lists and squiggles. It also restarts the
server if it crashes.

Only files that exist on disk go to the server. The text a **P4: Show** command
opens in a new tab gets colours from the grammar, but no errors or hover.

At start-up the client tells the server where the packs are, whether you trust
the workspace, and which target you picked last time:

```ts
// client/src/extension.ts
initializationOptions: {
	bundledPacksPath: context.asAbsolutePath('packs'),
	extensionPacks: packsFromOtherExtensions(), // other extensions' p4Packs
	trusted: vscode.workspace.isTrusted,
	target: context.workspaceState.get<string>(TARGET_KEY)
}
```

The client sends these once. Trusting the workspace later reloads the window,
which starts the server again with `trusted: true`.

## Custom features

`activate` creates each custom feature. The [user guide](/using/features#status-bar) shows them on screen.

| Feature                      | Runs when                                                                         | Messages                                                              |
| ---------------------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| the target in the status bar | you switch tab, select a target, a compile starts or stops, or the targets change | asks `p4/fileStatus`, hears `p4/compiling` and `p4/fileStatusChanged` |
| **P4: Select Target**        | you run it, or click the status bar                                               | asks `p4/targets`, then sends `p4/selectTarget`                       |
| dimmed `#if` code            | the server sends a file's errors                                                  | hears `p4/inactiveRanges`                                             |
| **P4: Show …** commands      | you run one                                                                       | one request each, such as `p4/flattenedUnit`                          |

## Files

| To see                           | Read                                     |
| -------------------------------- | ---------------------------------------- |
| start-up and the custom features | `activate` in `client/src/extension.ts`  |
| the status bar                   | `client/src/features/statusBar.ts`       |
| Select Target                    | `client/src/features/selectTarget.ts`    |
| dimmed `#if` code                | `client/src/features/inactiveRegions.ts` |
| the Show commands                | `client/src/features/inspect.ts`         |
