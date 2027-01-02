import * as vscode from 'vscode';
import * as path from 'node:path';
import * as fs from 'node:fs/promises';
import { BaseCommand } from './baseCommand';
import { projectRelativePath } from './projectScope';
import {
	getCreateEmptyInfobaseCommandName,
	getUpdateConfigurationInInfobaseCommandName,
	getUpdateDatabaseCommandName,
	getBlockExternalResourcesCommandName,
	getInitializeCommandName,
	getDumpInfobaseToDtCommandName,
	getLoadInfobaseFromDtCommandName
} from '../features/tools/commandNames';
import { vanessaRunnerEpf, EPF_NAMES, EPF_COMMANDS } from '../shared/constants';
import { formatDateForDtFileName } from '../utils/dateUtils';
import { logger } from '../shared/logger';
import type { CommandExecutionOptions, StructuredCommandResult } from '../shared/commandExecutionTypes';

const log = logger.scope('commands');

/**
 * Команды для работы с информационными базами
 */
export class InfobaseCommands extends BaseCommand {

	async createEmptyInfobase(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		const ibConnectionParam = await this.vrunner.getIbConnectionParam();
		const cmd = getCreateEmptyInfobaseCommandName();
		return this.runIntent(
			{ kind: 'infobase.init', common: ibConnectionParam },
			opts, cmd.title, undefined, cmd.id
		);
	}

	async updateInfobase(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		const ibConnectionParam = await this.vrunner.getIbConnectionParam();
		const cmd = getUpdateConfigurationInInfobaseCommandName();
		return this.runIntent(
			{ kind: 'infobase.updateDb', common: ibConnectionParam },
			opts, cmd.title, undefined, cmd.id
		);
	}

	async updateDatabase(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		const ibConnectionParam = await this.vrunner.getIbConnectionParam();
		const epfPath = vanessaRunnerEpf(EPF_NAMES.CLOSE_ENTERPRISE);
		const cmd = getUpdateDatabaseCommandName();
		return this.runIntent(
			{ kind: 'run.enterprise', command: EPF_COMMANDS.UPDATE_DATABASE, execute: epfPath, common: ibConnectionParam },
			opts, cmd.title, undefined, cmd.id
		);
	}

	async blockExternalResources(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		const ibConnectionParam = await this.vrunner.getIbConnectionParam();
		const epfPath = vanessaRunnerEpf(EPF_NAMES.BLOCK_EXTERNAL_RESOURCES);
		const cmd = getBlockExternalResourcesCommandName();
		return this.runIntent(
			{ kind: 'run.enterprise', command: EPF_COMMANDS.BLOCK_EXTERNAL_RESOURCES, execute: epfPath, common: ibConnectionParam },
			opts, cmd.title, undefined, cmd.id
		);
	}

	async initialize(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		// Команда берёт файл инициализации целиком: база и путь к параметрам Vanessa лежат в нём.
		const settingsFile = this.vrunner.getVRunnerInitSettingsPath();
		const root = this.vrunner.getWorkspaceRoot();
		if (root) {
			try {
				await fs.access(path.join(root, settingsFile));
			} catch {
				const message = 'Нет файла инициализации данных';
				if (opts?.wait === true) {
					return this.executionError(message);
				}
				void vscode.window.showWarningMessage(message);
				return;
			}
		}
		const cmd = getInitializeCommandName();
		return this.runIntent(
			{ kind: 'test.vanessa' },
			{ ...opts, settingsFile },
			cmd.title, undefined, cmd.id
		);
	}

	async dumpToDt(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		const cwd = this.getExecutionCwd(opts);
		if (!cwd) {
			if (opts?.wait === true) {
				return this.executionError(
					'Укажите projectPath или откройте рабочую область с проектом 1С'
				);
			}
			this.ensureWorkspace();
			return;
		}
		if (!(await this.ensureOscriptForExecution(opts))) {
			if (opts?.wait === true) {
				return this.executionError('OneScript (oscript) или opm не найдены');
			}
			return;
		}

		const buildPath = this.vrunner.getOutPath();
		const dtFolder = path.join(buildPath, 'dt');
		const dtFolderFullPath = path.resolve(cwd, dtFolder);

		try {
			await fs.mkdir(dtFolderFullPath, { recursive: true });
		} catch (error) {
			const errMsg = (error as Error).message;
			if (opts?.wait === true) {
				return this.executionError(`Не удалось создать каталог ${dtFolder}: ${errMsg}`);
			}
			log.error(`Ошибка при создании папки ${dtFolder}: ${errMsg}`);
			vscode.window.showErrorMessage(`Ошибка при создании папки ${dtFolder}: ${errMsg}`);
			return;
		}

		const fileName = `1Cv8_${formatDateForDtFileName()}.dt`;
		const dtPath = path.join(dtFolder, fileName);
		const ibConnectionParam = await this.vrunner.getIbConnectionParam();
		const cmd = getDumpInfobaseToDtCommandName();
		return this.runIntent(
			{ kind: 'infobase.dumpDt', out: dtPath, common: ibConnectionParam },
			opts, cmd.title, dtPath, cmd.id
		);
	}

	async loadFromDt(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		const workspaceRoot = this.getExecutionCwd(opts);
		if (!workspaceRoot) {
			return this.missingWorkspace(opts);
		}

		let selectedFilePath: string;
		if (opts) {
			const file = opts.dtFile?.trim();
			if (!file || path.extname(file).toLowerCase() !== '.dt') {
				return this.executionError('Укажите файл выгрузки .dt в параметре dtFile.');
			}
			if (!opts.ibConnection?.trim()) {
				return this.executionError('Укажите целевую базу в параметре ibConnection.');
			}
			if (opts.confirmRestore !== true) {
				return this.executionError('Получите согласие пользователя на замену содержимого базы и передайте confirmRestore: true.');
			}
			selectedFilePath = path.resolve(workspaceRoot, file);
			const stat = await fs.stat(selectedFilePath).catch(() => undefined);
			if (!stat?.isFile() || !stat.size) {
				return this.executionError('Файл выгрузки .dt недоступен или пуст. Проверьте путь и содержимое файла.');
			}
		} else {
			if (!(await this.ensureOscriptAvailable())) {
				return;
			}
			const dtFolder = path.resolve(workspaceRoot, this.vrunner.getOutPath(), 'dt');
			const files = await vscode.window.showOpenDialog({
				canSelectFiles: true,
				canSelectFolders: false,
				canSelectMany: false,
				openLabel: 'Загрузить',
				filters: { 'DT файлы': ['dt'] },
				defaultUri: vscode.Uri.file(dtFolder)
			});
			if (!files?.length) {
				return;
			}
			selectedFilePath = files[0].fsPath;
		}

		const inputPath = projectRelativePath(workspaceRoot, selectedFilePath);
		const ibConnectionParam = await this.vrunner.getIbConnectionParam();
		const cmd = getLoadInfobaseFromDtCommandName();
		return this.runIntent(
			{ kind: 'infobase.restoreDt', file: inputPath, common: ibConnectionParam },
			opts, cmd.title, undefined, cmd.id
		);
	}
}
