import * as path from 'node:path';
import * as vscode from 'vscode';
import { inspectOneScriptTaskTemplates, installOneScriptTaskTemplates, type TaskTemplateMode } from '../features/serviceFiles/oneScriptTaskInstallation';
import { logger } from '../shared/logger';
import { notifyQuiet } from '../shared/notify';
import { oneScriptTasksDirectory } from '../shared/oneScriptLayout';
import { ADD_PROJECT_TASKS_TITLE } from '../shared/oneScriptTaskTemplates';
import { isOneCProjectKind } from '../shared/projectKind';
import { projectByRoot } from '../shared/workspaceProjects';

/** Выбирает и устанавливает поставляемые сценарии в каталог задач текущего проекта. */
export async function pickOneScriptTaskTemplates(root: string, extensionPath: string, mode: TaskTemplateMode = 'add'): Promise<boolean> {
	try {
		const kind = projectByRoot(root)?.kind;
		if (!isOneCProjectKind(kind)) {
			return false;
		}
		const plan = await inspectOneScriptTaskTemplates(oneScriptTasksDirectory(root), extensionPath, kind, mode);
		if (plan.tasks.length === 0) {
			return false;
		}
		const selected = await vscode.window.showQuickPick(plan.tasks, {
			canPickMany: true,
			title: mode === 'recreate' ? 'Пересоздать задачи проекта 1С' : ADD_PROJECT_TASKS_TITLE,
			placeHolder: mode === 'recreate' ? 'Выберите задачи для пересоздания' : 'Выберите задачи для установки',
			matchOnDescription: true,
			matchOnDetail: true,
		});
		if (!selected?.length) {
			return false;
		}
		const result = await installOneScriptTaskTemplates(
			plan, selected.map((item) => item.file),
			async (files) => await vscode.window.showWarningMessage(
				'Заменить изменённые файлы поставляемыми версиями?',
				{ modal: true, detail: files.join('\n') },
				'Заменить'
			) === 'Заменить',
			(file) => vscode.workspace.textDocuments.some((doc) =>
				doc.isDirty && doc.uri.scheme === 'file' && path.relative(doc.uri.fsPath, file) === '')
		);
		if (!result) {
			return false;
		}
		if (result.skipped.length > 0) {
			void vscode.window.showWarningMessage(`Пропущены файлы: ${result.skipped.join(', ')}`);
		}
		if (result.written.length > 0) {
			const action = mode === 'recreate' ? 'Пересозданы' : 'Установлены';
			notifyQuiet(`${action} файлы задач: ${result.written.join(', ')}`);
		} else if (result.skipped.length === 0) {
			notifyQuiet('Выбранные задачи уже установлены');
		}
		return result.written.length > 0;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		const action = mode === 'recreate' ? 'пересоздать' : 'добавить';
		const text = `Не удалось ${action} задачи проекта 1С: ${message}`;
		logger.scope('commands').error(text);
		void vscode.window.showErrorMessage(text);
		return false;
	}
}
