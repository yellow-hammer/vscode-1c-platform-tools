import * as vscode from 'vscode';
import type { ProjectStorage } from './storage';

/**
 * Перечитывает избранное перед изменением.
 *
 * Сохранение записывает файл целиком: поверх файла с ошибкой оно стёрло бы проекты.
 *
 * @param storage - Хранилище избранного
 * @returns false, если файл не читается и менять список нельзя
 */
export function reloadBeforeEdit(storage: ProjectStorage): boolean {
	const error = storage.load();
	if (!error) {
		return true;
	}
	void vscode.window
		.showErrorMessage(`Список проектов не изменён: исправьте projects.json. ${error}`, 'Открыть файл')
		.then((choice) => {
			if (choice === 'Открыть файл') {
				void vscode.commands.executeCommand('1c-platform-tools.projects.editProjects');
			}
		});
	return false;
}
