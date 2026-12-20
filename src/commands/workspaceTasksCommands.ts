import * as vscode from 'vscode';
import * as path from 'node:path';
import * as fs from 'node:fs/promises';
import { BaseCommand } from './baseCommand';
import { logger } from '../shared/logger';
import { showWorkspaceRequired } from '../shared/configurationWriteTarget';
import { readLaunchConfigurations } from '../shared/launchConfigurations';
import { currentRoot, isOneScriptProject, sameProjectRoot, workspaceFolderOf } from '../shared/workspaceProjects';
import { OnecDebugConfigurationProvoider } from '../features/debug/debugConfigurations';

const log = logger.scope('tasks');

interface LaunchConfiguration {
	name: string;
	type: string;
	request: string;
	[key: string]: any;
}

/**
 * @param tasks - Задачи, полученные от VS Code
 * @param folder - Папка текущего проекта
 * @returns Задачи этой папки и общие задачи файла .code-workspace
 */
export function tasksForFolder(tasks: readonly vscode.Task[], folder: vscode.WorkspaceFolder): vscode.Task[] {
	return tasks.filter(({ scope }) => scope === vscode.TaskScope.Workspace
		|| (typeof scope === 'object' && sameProjectRoot(scope.uri.fsPath, folder.uri.fsPath)));
}

/** Задачи и конфигурации запуска VS Code для текущего проекта. */
export class WorkspaceTasksCommands extends BaseCommand {
	/** Папка рабочей области текущего проекта. */
	private workspaceFolder(): vscode.WorkspaceFolder | undefined {
		const root = currentRoot();
		return root === undefined ? undefined : workspaceFolderOf(root);
	}

	/**
	 * @returns Промис, который разрешается списком задач текущего проекта
	 */
	async getTasks(): Promise<vscode.Task[]> {
		const folder = this.workspaceFolder();
		if (!folder) {
			return [];
		}
		try {
			return tasksForFolder(await vscode.tasks.fetchTasks(), folder);
		} catch {
			return [];
		}
	}

	/**
	 * Конфигурации запуска папки текущего проекта.
	 *
	 * Берёт их из настроек VS Code: комментарии в `launch.json` сохраняются,
	 * секция `launch` файла `.code-workspace` видна вместе с файлом папки.
	 *
	 * @returns Промис, который разрешается массивом конфигураций запуска.
	 *          Пустой массив, если папки проекта нет
	 */
	async getLaunchConfigurations(): Promise<LaunchConfiguration[]> {
		const folder = this.workspaceFolder();
		if (!folder) {
			return [];
		}
		const inspected = vscode.workspace.getConfiguration('launch', folder.uri)
			.inspect<LaunchConfiguration[]>('configurations');
		return readLaunchConfigurations(inspected);
	}

	/**
	 * Запускает задачу
	 *
	 * Ищет задачу по имени среди задач текущего проекта.
	 * Если задача не найдена, пытается запустить конфигурацию отладки с таким же именем.
	 *
	 * @param taskLabel - Имя задачи для запуска
	 * @returns Промис, который разрешается после запуска задачи
	 * @throws {Error} Если произошла ошибка при запуске задачи или конфигурации
	 */
	async runTask(taskLabel: string): Promise<void> {
		const folder = this.workspaceFolder();
		if (!folder) {
			log.warn('Команда runTask вызвана без открытой рабочей области');
			showWorkspaceRequired();
			return;
		}

		try {
			const tasks = tasksForFolder(await vscode.tasks.fetchTasks(), folder);
			const vscodeTask = tasks.find(task => task.name === taskLabel);

			if (vscodeTask) {
				log.debug(`Запуск задачи: ${taskLabel}`);
				await vscode.tasks.executeTask(vscodeTask);
			} else {
				await this.runLaunchConfiguration(taskLabel);
			}
		} catch (error) {
			const errMsg = (error as Error).message;
			log.error(`Ошибка при запуске задачи "${taskLabel}": ${errMsg}`);
			vscode.window.showErrorMessage(`Ошибка при запуске задачи "${taskLabel}": ${errMsg}`);
		}
	}

	/**
	 * Запускает конфигурацию отладки
	 *
	 * Ищет конфигурацию отладки с указанным именем в launch.json и запускает её.
	 * Если конфигурация не найдена, показывает сообщение об ошибке.
	 *
	 * @param name - Имя конфигурации для запуска
	 * @returns Промис, который разрешается после запуска конфигурации
	 * @throws {Error} Если произошла ошибка при запуске конфигурации отладки
	 */
	async runLaunchConfiguration(name: string): Promise<void> {
		const folder = this.workspaceFolder();
		if (!folder) {
			log.warn('Команда runLaunchConfiguration вызвана без открытой рабочей области');
			showWorkspaceRequired();
			return;
		}

		const configs = await this.getLaunchConfigurations();
		const config = configs.find(c => c.name === name);

		if (!config) {
			log.warn(`Конфигурация отладки не найдена: ${name}`);
			vscode.window.showErrorMessage(`Конфигурация отладки "${name}" не найдена`);
			return;
		}

		try {
			log.debug(`Запуск конфигурации отладки: ${name}`);
			await vscode.debug.startDebugging(folder, config);
		} catch (error) {
			const errMsg = (error as Error).message;
			log.error(`Ошибка при запуске конфигурации "${name}": ${errMsg}`);
			vscode.window.showErrorMessage(`Ошибка при запуске конфигурации "${name}": ${errMsg}`);
		}
	}

	/**
	 * Открывает tasks.json для редактирования
	 *
	 * Открывает файл `.vscode/tasks.json` в редакторе VS Code.
	 * Если файл не существует, создает его с базовой структурой (version: '2.0.0', tasks: []).
	 *
	 * @returns Промис, который разрешается после открытия файла
	 * @throws {Error} Если не удалось создать директорию .vscode или записать файл
	 */
	async editTasks(): Promise<void> {
		const folder = this.workspaceFolder();
		if (!folder) {
			log.warn('Команда editTasks вызвана без открытой рабочей области');
			showWorkspaceRequired();
			return;
		}

		await this.openOrCreate(folder.uri.fsPath, 'tasks.json', () => ({ version: '2.0.0', tasks: [] }));
	}

	/**
	 * Открывает launch.json для редактирования
	 *
	 * Открывает файл `.vscode/launch.json` в редакторе VS Code.
	 * Для нового файла проекта 1С использует тот же провайдер, что и панель отладки VS Code.
	 *
	 * @returns Промис, который разрешается после открытия файла
	 * @throws {Error} Если не удалось создать директорию .vscode или записать файл
	 */
	async editLaunchConfigurations(): Promise<void> {
		const folder = this.workspaceFolder();
		if (!folder) {
			log.warn('Команда editLaunchConfigurations вызвана без открытой рабочей области');
			showWorkspaceRequired();
			return;
		}

		await this.openOrCreate(folder.uri.fsPath, 'launch.json', async () => ({
			version: '0.2.0',
			configurations: isOneScriptProject()
				? []
				: await new OnecDebugConfigurationProvoider(this.vrunner).provideDebugConfigurations(folder),
		}));
	}

	/**
	 * Открывает файл из `.vscode` папки, создавая его с начальным содержимым.
	 *
	 * @param folderRoot - Корень папки рабочей области
	 * @param fileName - Имя файла в `.vscode`
	 * @param initial - Формирует содержимое только при создании файла
	 */
	private async openOrCreate(folderRoot: string, fileName: string, initial: () => object | Promise<object>): Promise<void> {
		const filePath = path.join(folderRoot, '.vscode', fileName);
		const uri = vscode.Uri.file(filePath);
		try {
			await fs.access(filePath);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
				throw error;
			}
			const content = JSON.stringify(await initial(), null, '\t');
			await fs.mkdir(path.dirname(filePath), { recursive: true });
			// Пока искали исходники, файл мог создать мастер отладки VS Code.
			await fs.writeFile(filePath, content, { flag: 'wx' }).catch((writeError: NodeJS.ErrnoException) => {
				if (writeError.code !== 'EEXIST') {
					throw writeError;
				}
			});
		}
		const doc = await vscode.workspace.openTextDocument(uri);
		await vscode.window.showTextDocument(doc);
	}
}
