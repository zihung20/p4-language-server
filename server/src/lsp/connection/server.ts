// Entry point of the language server (bundled to dist/server.js). VS Code's
// client starts it as a child process; messages arrive on `connection`.
import { ProposedFeatures, TextDocuments, createConnection } from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { LanguageServer } from './languageServer.js';

const connection = createConnection(ProposedFeatures.all);
const documents = new TextDocuments(TextDocument);

connection.onInitialize((params) => {
	const server = new LanguageServer(connection, documents, params);
	return server.initialize();
});

documents.listen(connection);
connection.listen();
