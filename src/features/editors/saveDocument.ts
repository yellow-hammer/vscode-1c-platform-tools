import * as vscode from 'vscode';

/** Совпадение текста в буфере не гарантирует, что предыдущая запись дошла до диска. */
export async function saveDocument(document: vscode.TextDocument, edit?: vscode.WorkspaceEdit): Promise<void> {
	if (edit?.size && !await vscode.workspace.applyEdit(edit)) {
		throw new Error('Не удалось применить изменения. Проверьте файл и повторите запись.');
	}
	if ((edit?.size || document.isDirty) && !await document.save()) {
		throw new Error('Не удалось записать файл. Проверьте доступ и повторите запись.');
	}
}

function replaceText(document: vscode.TextDocument, text: string): Thenable<boolean> {
	const edit = new vscode.WorkspaceEdit();
	edit.replace(document.uri, new vscode.Range(0, 0, document.lineCount, 0), text);
	return vscode.workspace.applyEdit(edit);
}

/**
 * У редакторов с явной записью черновик остаётся в WebView. При отказе записи
 * возвращаем в буфер прежний текст, только если он всё ещё содержит нашу правку.
 *
 * @param document Документ редактора.
 * @param next Текст для записи.
 * @returns Промис, который разрешается после сохранения файла.
 */
export async function saveEditorText(document: vscode.TextDocument, next: string): Promise<void> {
	const before = document.getText();
	const expected = next.replace(/\r?\n/g, document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n');
	if (before === expected) {
		return saveDocument(document);
	}
	if (!await replaceText(document, next)) {
		throw new Error('Не удалось применить изменения. Проверьте файл и повторите запись.');
	}
	const version = document.version;
	try {
		await saveDocument(document);
	} catch (error) {
		if (!document.isClosed && document.version === version && document.getText() === expected
			&& !await replaceText(document, before)) {
			throw new Error('Не удалось восстановить содержимое файла после ошибки записи.', { cause: error });
		}
		throw error;
	}
}
