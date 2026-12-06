import * as path from 'node:path';
import * as vscode from 'vscode';
import { runCancellableCommand } from '../shared/cancellableProcess';
import { DEFAULT_IB_CONNECTION, resolveFileIbConnectionString } from '../shared/ibConnectionPath';
import { logger } from '../shared/logger';
import { notifyQuiet } from '../shared/notify';
import { readOneScriptTaskTemplateId, type OneScriptTaskTemplateId } from '../shared/oneScriptTaskTemplates';
import { projectPaths } from '../shared/projectPaths';
import type { VRunnerManager } from '../shared/vrunnerManager';
import { ensureWorkspaceTrusted } from '../shared/workspaceTrust';

interface TaskParameters {
	source?: string;
	target?: string;
	extension?: string;
}

function extensionName(value = ''): Thenable<string | undefined> {
	return vscode.window.showInputBox({
		title: 'Имя расширения в информационной базе',
		value,
		ignoreFocusOut: true,
		validateInput: (name) => /^[\p{L}_][\p{L}\p{N}_]*$/u.test(name.trim())
			? undefined : 'Введите имя расширения из метаданных.',
	});
}

/** Уже известные имена берём из метаданных проекта. В базе могут быть и другие расширения. */
async function pickExtension(root: string, title: string): Promise<string | undefined> {
	const paths = await projectPaths(root);
	const main = { label: 'Основная конфигурация', extension: '' };
	const extensions = [...paths.extensions, ...paths.testExtensions].map((config) => ({
		label: config.name, description: config.dir, extension: config.name,
	}));
	const manual = { label: 'Указать имя расширения...', extension: '' };
	const selected = await vscode.window.showQuickPick([main, ...extensions, manual], { title, placeHolder: 'Выберите конфигурацию или расширение' });
	return selected === manual ? (await extensionName())?.trim() : selected?.extension;
}

async function taskParameters(
	id: OneScriptTaskTemplateId, root: string, title: string
): Promise<TaskParameters | undefined> {
	switch (id) {
		case 'restore-dt': {
			const files = await vscode.window.showOpenDialog({
				title: 'Файл DT для восстановления', defaultUri: vscode.Uri.file(root),
				canSelectFiles: true, canSelectFolders: false, canSelectMany: false, filters: { DT: ['dt'] },
			});
			return files?.[0] ? { source: files[0].fsPath } : undefined;
		}
		case 'dump-dt': {
			const file = await vscode.window.showSaveDialog({
				title: 'Сохранить выгрузку информационной базы', defaultUri: vscode.Uri.file(path.join(root, '1Cv8.dt')), filters: { DT: ['dt'] },
			});
			return file ? { target: file.fsPath } : undefined;
		}
		case 'check-syntax':
		case 'update-db': {
			const extension = await pickExtension(root, title);
			return extension === undefined ? undefined : { extension };
		}
		default:
			return {};
	}
}

/**
 * Запускает выбранный .os отдельным процессом в контексте проекта.
 *
 * @param manager - Менеджер профиля и выбранного движка
 * @param root - Корень проекта
 * @param filePath - Файл задачи из каталога проекта
 * @param id - Идентификатор первой строки файла
 * @returns Промис, который разрешается после старта задачи или отмены выбора
 */
export async function runOneScriptTaskTemplate(
	manager: VRunnerManager, root: string, filePath: string, id: OneScriptTaskTemplateId
): Promise<void> {
	const title = path.parse(filePath).name;
	const parameters = await taskParameters(id, root, title);
	if (!parameters) {
		return;
	}
	let profile: ReturnType<VRunnerManager['readOneScriptTaskProfile']>;
	try {
		profile = manager.readOneScriptTaskProfile();
	} catch (error) {
		void vscode.window.showErrorMessage((error as Error).message);
		return;
	}
	// При сборке и разборке без настроенной базы скрипт создаёт временную.
	const connection = profile.connection ?? (id.startsWith('compile-') || id.startsWith('decompile-') ? '' : DEFAULT_IB_CONNECTION);
	const engineEnv = await manager.oneScriptEnv();
	const engine = manager.getResolvedOscriptPath();
	if (!engine) {
		void vscode.window.showErrorMessage('Не найден движок OneScript для запуска задачи.');
		return;
	}
	if (id === 'restore-dt') {
		if (!/^\/[FS]\s*\S/i.test(connection) || /\s\/[NP]/i.test(connection.slice(2).trim()) || /[;\r\n]\s*(?:Pwd|Password)\s*=/i.test(connection)) {
			void vscode.window.showErrorMessage('Проверьте подключение в профиле. Укажите путь /F или адрес /S, а имя пользователя и пароль задайте отдельно.');
			return;
		}
		const confirm = 'Восстановить';
		const choice = await vscode.window.showWarningMessage('Заменить содержимое информационной базы?', {
			modal: true,
			detail: `База: ${resolveFileIbConnectionString(connection, root)}\nФайл: ${parameters.source}`,
		}, confirm);
		if (choice !== confirm) {
			return;
		}
	}
	if (!ensureWorkspaceTrusted(title)) {
		return;
	}
	if (await readOneScriptTaskTemplateId(filePath) !== id) {
		void vscode.window.showWarningMessage('Файл задачи изменился. Выберите задачу заново.');
		return;
	}
	const env: Record<string, string> = {
		ONECPT_CONNECTION: connection,
		ONECPT_USER: profile.user,
		ONECPT_PASSWORD: profile.password,
		ONECPT_PLATFORM_VERSION: profile.version ?? '',
		ONECPT_SOURCE: parameters.source ?? '',
		ONECPT_TARGET: parameters.target ?? '',
		ONECPT_EXTENSION: parameters.extension ?? '',
	};
	// Терминал уже наследует окружение родителя. Передаём только изменения проекта и движка.
	for (const [key, value] of Object.entries(engineEnv)) {
		if (value !== undefined && value !== process.env[key] && !Object.hasOwn(env, key.toUpperCase())) {
			env[key] = value;
		}
	}
	if (id === 'restore-dt') {
		// Повтор задачи из меню VS Code обошёл бы подтверждение замены базы.
		const result = await vscode.window.withProgress({
			location: vscode.ProgressLocation.Notification, title: 'Восстановление информационной базы',
		}, () => runCancellableCommand({ file: engine, args: [filePath] }, { cwd: root, env }));
		if (result.success) {
			notifyQuiet('Информационная база восстановлена.');
		} else {
			const details = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
			const log = logger.scope('commands');
			log.error(profile.password ? details.replaceAll(profile.password, '***') : details);
			void vscode.window.showErrorMessage(`Не удалось восстановить базу (код ${result.exitCode}). Подробности в журнале 1C: Platform Tools.`);
		}
		return;
	}
	const scope = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(root)) ?? vscode.TaskScope.Workspace;
	const execution = new vscode.ProcessExecution(engine, [filePath], { cwd: root, env });
	const task = new vscode.Task({ type: '1c-platform-tools.oscript', file: filePath }, scope, title, 'OneScript', execution);
	await vscode.tasks.executeTask(task);
}
