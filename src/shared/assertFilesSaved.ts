import * as vscode from 'vscode';

/** Останавливает установку, если в редакторе есть несохранённые правки целевого файла. */
export function assertFilesSaved(files: string[]): void {
	const key = (file: string) => process.platform === 'linux' ? file : file.toLowerCase();
	const targets = new Set(files.map(key));
	for (const doc of vscode.workspace.textDocuments) {
		if (doc.isDirty && targets.has(key(doc.uri.fsPath))) {
			throw new Error('Есть несохранённые изменения в ' + doc.uri.fsPath + '. Сохраните файл и повторите.');
		}
	}
}
