import * as fs from 'node:fs/promises';
import * as vscode from 'vscode';
import { projectRelativePath } from '../../commands/projectScope';
import { PROJECT_FILE } from '../../shared/projectLayout';
import { holdsOpenProject } from '../../shared/workspaceProjects';

/**
 * Можно ли создать пустую конфигурацию в каталоге: md-sparrow сначала удаляет всё его содержимое.
 *
 * Каталог, в котором лежит открытый проект, и корень любого проекта или репозитория Git
 * не очищаются, про другой непустой каталог спрашивается подтверждение.
 *
 * @param workspaceRoot - Корень проекта
 * @param cfRoot - Абсолютный путь каталога новой выгрузки
 * @returns true, если каталог пуст, ещё не создан или очистка подтверждена
 */
export async function confirmEmptyConfigurationRoot(workspaceRoot: string, cfRoot: string): Promise<boolean> {
	// Каталога может ещё не быть
	const entries = await fs.readdir(cfRoot).catch((): string[] => []);
	if (entries.length === 0) {
		return true;
	}
	if (entries.includes('.git') || entries.includes(PROJECT_FILE) || holdsOpenProject(cfRoot)) {
		void vscode.window.showWarningMessage(
			`Конфигурация не создана: каталог ${cfRoot} пришлось бы очистить, а в нём лежит проект или репозиторий Git.`
		);
		return false;
	}
	const answer = await vscode.window.showWarningMessage(
		`Каталог ${projectRelativePath(workspaceRoot, cfRoot)} не пуст. Всё его содержимое будет удалено. Продолжить?`,
		{ modal: true },
		'Продолжить'
	);
	return answer === 'Продолжить';
}
