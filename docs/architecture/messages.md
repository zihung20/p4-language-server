# Custom messages

Besides standard LSP, the client and the server exchange messages of our own,
such as `p4/fileStatus`. Each is declared once in `shared/protocol.ts` and
imported by both sides, so a payload that does not match fails to compile.

| Message                | Sent by | Kind         | Used for                                                                          |
| ---------------------- | ------- | ------------ | --------------------------------------------------------------------------------- |
| `p4/fileStatus`        | client  | request      | the status bar, to learn which target checks the open file                        |
| `p4/targets`           | client  | request      | **Select Target**, for the list to pick from                                      |
| `p4/selectTarget`      | client  | request      | **Select Target**, to switch                                                      |
| `p4/includeChain`      | client  | request      | **Show Include Chain**                                                            |
| `p4/flattenedUnit`     | client  | request      | **Show Flattened Unit**, to show the exact text the server analysed               |
| `p4/symbolAtCursor`    | client  | request      | **Show Symbol at Cursor**                                                         |
| `p4/compiling`         | server  | notification | the spinner in the status bar while a compile runs                                |
| `p4/fileStatusChanged` | server  | notification | tells the status bar to ask `p4/fileStatus` again, after targets or errors change |
| `p4/inactiveRanges`    | server  | notification | dimming code in `#if` branches that are off                                       |

## A message, end to end

`shared/protocol.ts` declares `p4/fileStatus`, with the types of the question
and the reply:

```ts
export const FileStatusRequest = new RequestType<UriParams, FileStatus, void>('p4/fileStatus');
```

The client sends it, in `client/src/features/statusBar.ts`:

```ts
const status = await this.client.sendRequest(FileStatusRequest, { uri: editor.document.uri.toString() });
```

The server answers it, in `server/src/lsp/connection/customRequests.ts`:

```ts
connection.onRequest(FileStatusRequest, ({ uri }) => {
  /* returns a FileStatus */
});
```

## Adding a command that asks the server

A new **P4:** command that needs data from the server touches four places.

1. Declare the command under `contributes.commands` in `package.json`.
2. Declare the request and its payload in `shared/protocol.ts`.
3. Answer it in `server/src/lsp/connection/customRequests.ts`, or in
   `workspaceChanges.ts` next to it if it changes the workspace.
4. Register the command in its feature file in `client/src/features/`, and
   create that feature in `activate`.

Steps 2 to 4 are type-checked against each other. A command missing from step 1
still runs from code, but the command palette does not list it.

## Files

| To see                                  | Read                                                |
| --------------------------------------- | --------------------------------------------------- |
| every message and its payload           | `shared/protocol.ts`                                |
| the server's answers to requests        | `server/src/lsp/connection/customRequests.ts`       |
| when the server sends the notifications | `server/src/lsp/connection/diagnosticsPublisher.ts` |
