import * as vscode from 'vscode';
import * as path from 'node:path';
import * as fs from 'node:fs/promises';
import { BaseCommand } from './baseCommand';
import { logger } from '../shared/logger';
import { notifyQuiet } from '../shared/notify';
import { oneScriptTasksDirectory } from '../shared/oneScriptLayout';
import { readOneScriptTaskFiles, readOneScriptTaskTemplateId, type OneScriptTaskFile } from '../shared/oneScriptTaskTemplates';
import { ensureWorkspaceTrusted } from '../shared/workspaceTrust';
import { runOneScriptTaskTemplate } from './runOneScriptTaskTemplate';

const log = logger.scope('commands');

/**
 * Результат получения списка задач oscript из каталога tasks
 */
export type OscriptTask = OneScriptTaskFile;

/** Содержимое по умолчанию для нового файла задачи oscript */
const DEFAULT_TASK_CONTENT = '//Вставить содержимое скрипта ';

/**
 * Спрашивает имя и создаёт файл задачи в каталоге задач проекта.
 *
 * @param root - Корень проекта
 * @returns Абсолютный путь нового файла или undefined, если пользователь отказался
 */
export async function createOneScriptTask(root: string): Promise<string | undefined> {
	const fileName = await vscode.window.showInputBox({
		title: 'Задача',
		prompt: 'Имя задачи',
		ignoreFocusOut: true,
		validateInput: (value: string) => {
			const trimmed = value.trim();
			if (!trimmed) {
				return 'Введите имя';
			}
			if (/[\\/:*?"<>|]/.test(trimmed)) {
				return String.raw`Имя не должно содержать символы \ / : * ? " < > |`;
			}
			return undefined;
		},
	});
	const baseName = fileName?.trim();
	if (!baseName) {
		return undefined;
	}
	const nameWithExt = baseName.toLowerCase().endsWith('.os') ? baseName : `${baseName}.os`;
	const tasksPath = oneScriptTasksDirectory(root);
	const filePath = path.join(tasksPath, nameWithExt);
	try {
		await fs.mkdir(tasksPath, { recursive: true });
		await fs.writeFile(filePath, DEFAULT_TASK_CONTENT, { encoding: 'utf8', flag: 'wx' });
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code;
		const errMsg = (error as Error).message;
		log.error(`Ошибка при создании задачи oscript: ${errMsg}. Путь: ${filePath}`);
		vscode.window.showErrorMessage(code === 'EEXIST' ? 'Такая задача уже есть.' : 'Не удалось создать задачу.');
		return undefined;
	}
	log.info(`Создана задача oscript: ${nameWithExt}, путь: ${filePath}`);
	return filePath;
}

/**
 * Команды для работы с задачами oscript: каталог из настройки path.onescriptTasks, по умолчанию tasks
 */
export class OscriptTasksCommands extends BaseCommand {
	/**
	 * Получает список задач oscript из каталога задач
	 *
	 * Читает каталог задач OneScript (настройка path.onescriptTasks, по умолчанию tasks) и возвращает задачи по имени файла без расширения.
	 *
	 * @returns Промис, который разрешается массивом задач.
	 *          Возвращает пустой массив, если workspace не открыт, каталог задач
	 *          не существует или не содержит файлов *.os
	 */
	async getOscriptTasks(): Promise<OscriptTask[]> {
		const workspaceRoot = this.vrunner.getWorkspaceRoot();
		if (!workspaceRoot) {
			return [];
		}

		return readOneScriptTaskFiles(oneScriptTasksDirectory(workspaceRoot));
	}

	/**
	 * Запускает шаблон на движке проекта или обычную задачу через opm run.
	 *
	 * @param taskName - Имя задачи (имя файла без .os). Опционально при вызове из палитры
	 * @returns Промис, который разрешается после запуска команды в терминале или отмены выбора
	 */
	async runOscriptTask(taskName?: string): Promise<void> {
		const root = this.ensureWorkspace();
		if (!root || !ensureWorkspaceTrusted('Запуск задачи OneScript')) {
			return;
		}
		const tasks = await this.getOscriptTasks();
		const selected = taskName === undefined
			? await this.pickTask(tasks)
			: tasks.find((task) => task.name === taskName);
		if (!selected) {
			if (taskName !== undefined) {
				void vscode.window.showWarningMessage(`Задача OneScript «${taskName}» не найдена.`);
			}
			return;
		}
		const templateId = await readOneScriptTaskTemplateId(selected.filePath);
		if (selected.templateId !== templateId) {
			void vscode.window.showWarningMessage('Файл задачи изменился. Выберите задачу заново.');
			return;
		}
		if (templateId) {
			if (this.vrunner.ensureLaunchReady() && await this.ensureLocalOscriptAvailable(false)) {
				await runOneScriptTaskTemplate(this.vrunner, root, selected.filePath, templateId);
			}
		} else if (this.vrunner.ensureEnvironmentReady() && await this.ensureLocalOscriptAvailable()) {
			this.vrunner.executeOpmInTerminal(['run', selected.name], { name: `opm run ${selected.name}` });
		}
	}

	private async pickTask(tasks: OscriptTask[]): Promise<OscriptTask | undefined> {
		if (tasks.length === 0) {
			void vscode.window.showWarningMessage('Нет задач oscript в каталоге задач');
			return undefined;
		}
		const chosen = await vscode.window.showQuickPick(
			tasks.map((task) => ({
				label: task.name,
				description: task.templateId ? undefined : `opm run ${task.name}`,
				task,
			})),
			{ placeHolder: 'Выберите задачу oscript для запуска' }
		);
		return chosen?.task;
	}

	/**
	 * Добавляет новую задачу oscript
	 *
	 * Показывает диалог ввода имени файла, создаёт каталог задач проекта
	 * (если его нет), создаёт в нём файл с введённым именем в формате *.os
	 * и содержимым по умолчанию.
	 *
	 * @returns Промис, который разрешается после создания файла или отмены ввода
	 */
	async addOscriptTask(): Promise<boolean> {
		if (!this.ensureWorkspace()) {
			return false;
		}

		const workspaceRoot = this.vrunner.getWorkspaceRoot();
		if (!workspaceRoot) {
			return false;
		}

		const filePath = await createOneScriptTask(workspaceRoot);
		if (!filePath) {
			return false;
		}
		const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(filePath));
		await vscode.window.showTextDocument(doc);
		notifyQuiet(`Создана задача: ${path.basename(filePath, '.os')}`);
		return true;
	}
}
