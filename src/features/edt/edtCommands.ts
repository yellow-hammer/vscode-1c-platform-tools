/**
 * Команды 1С:EDT над проектом.
 *
 * Всё, что здесь есть, выполняет сама EDT через `1cedtcli`, поэтому команды
 * работают независимо от версии vanessa-runner. Проект берётся у активной
 * конфигурации: спрашивать его каждый раз незачем.
 *
 * @module edtCommands
 */

import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { configurationScope, NO_CONFIGURATION_SOURCES } from '../../shared/activeConfiguration';
import { isAgentOptions } from '../../shared/agentGate';
import type { CommandExecutionOptions, StructuredCommandResult } from '../../shared/commandExecutionTypes';
import type { SourceFormat } from '../../shared/projectLayout';
import { DOCKER_IMAGE_REQUIRED, VRunnerManager } from '../../shared/vrunnerManager';
import { logger } from '../../shared/logger';
import { edtVersionPickRows, findEdtInstallations, type EdtInstallation } from '../../shared/edtLocator';
import { configurationWriteTarget, showWorkspaceRequired } from '../../shared/configurationWriteTarget';
import { projectConfiguration } from '../../shared/projectConfiguration';
import {
	detachProject,
	EDT_NOT_FOUND_MESSAGE,
	edtEditorTaskDefinition,
	edtExitMessage,
	edtFailureMessage,
	edtProjectName,
	edtWorkspaceDir,
	ensureProjectRegistered,
	readEdtSettings,
	resolveEdt,
	runEdtCommand,
	type EdtCommand,
	type EdtRunResult,
} from './edtRunner';
import { registerProjects } from './edtBridgeRunner';
import { baseProjectResolver } from './edtBridgeService';
import { showValidationFindings } from './edtDiagnostics';
import { buildProcessCommand } from '../../utils/commandUtils';
import { createVRunnerTask, TaskOutputChain } from '../tasks/vrunnerTask';
import { pickEdtPlatform } from '../metadata/dumpFormatPick';
import { ensureMdSparrowRuntime } from '../metadata/mdSparrowBootstrap';
import { runMdSparrowParamsMutation } from '../metadata/mdSparrowParams';
import { notifyQuiet } from '../../shared/notify';
import { ensureWorkspaceTrusted } from '../../shared/workspaceTrust';

const log = logger.scope('edt');

/** Проект EDT, над которым идёт работа. */
interface EdtTarget {
	/** Корень рабочей области VS Code. */
	workspaceRoot: string;
	/** Полный путь к каталогу проекта. */
	projectPath: string;
	/** Каталог проекта относительно рабочей области. */
	projectDir: string;
	/** Имя проекта: каталог, как его видит EDT. */
	projectName: string;
	/** Каталог рабочей области EDT. */
	workspaceDir: string;
	/** Формат исходников активной конфигурации. */
	format: SourceFormat;
}

/**
 * Проект активной конфигурации, если она в формате EDT.
 *
 * @param options - Допуск выгрузки конфигуратора и возврат ошибок без диалога
 */
async function edtTarget(options: { allowDesigner?: boolean; silent?: boolean } = {}): Promise<EdtTarget | undefined> {
	const vrunner = VRunnerManager.getInstance();
	const workspaceRoot = vrunner.getWorkspaceRoot();
	if (!workspaceRoot) {
		if (!options.silent) {
			showWorkspaceRequired();
		}
		return undefined;
	}

	const scope = await configurationScope(workspaceRoot);
	const configuration = scope.configuration;
	if (!configuration || (!options.allowDesigner && configuration.format !== 'edt')) {
		if (!options.silent) {
			void vscode.window.showErrorMessage(configuration
				? 'Команда работает с проектом EDT, а активная конфигурация в формате конфигуратора.'
				: NO_CONFIGURATION_SOURCES);
		}
		return undefined;
	}

	return {
		workspaceRoot,
		projectPath: configuration.dir,
		projectDir: path.relative(workspaceRoot, configuration.dir) || '.',
		projectName: edtProjectName(configuration.dir),
		workspaceDir: edtWorkspaceDir(workspaceRoot, vrunner.getOutPath()),
		format: configuration.format,
	};
}

/**
 * Импортирует выгрузку конфигуратора в проект EDT вместе с расширениями.
 *
 * @param arg - Опции агента с именем проекта или узел дерева
 * @returns При ожидании агент получает итог импорта конфигурации и расширений
 */
export async function importToEdt(arg?: unknown): Promise<StructuredCommandResult | void> {
	const opts = isAgentOptions(arg) ? arg as CommandExecutionOptions : undefined;
	const name = opts?.projectName?.trim();
	if (opts && !name) {
		return edtFailure('Передайте имя проекта 1C:EDT в параметре projectName.');
	}
	const target = await edtTarget({ allowDesigner: true, silent: opts !== undefined });
	if (!target) {
		return opts ? edtFailure(NO_CONFIGURATION_SOURCES) : undefined;
	}
	if (target.format === 'edt') {
		const message = 'Активная конфигурация уже в формате 1C:EDT.';
		if (opts) {
			return edtFailure(message);
		}
		void vscode.window.showErrorMessage(message);
		return;
	}

	const projectName = name ?? await vscode.window.showInputBox({
		title: 'Импорт в проект EDT',
		prompt: 'Имя проекта EDT',
		value: path.basename(target.workspaceRoot),
	});
	if (!projectName) {
		return;
	}

	const importing = importSources(target, projectName, new TaskOutputChain(opts !== undefined));
	if (opts?.wait === false) {
		void importing.catch((error) => log.error(`Ошибка импорта в 1C:EDT: ${error}`));
		return;
	}
	const result = await importing;
	if (opts) {
		return edtResult(result);
	}
}

/** Без имени базового проекта EDT примет расширение за самостоятельную конфигурацию. */
async function importSources(target: EdtTarget, projectName: string, output: TaskOutputChain): Promise<EdtRunResult> {
	const configurationImport = await runEdtCommand({
		command: 'import',
		args: ['--configuration-files', target.projectPath, '--project-name', projectName],
		title: `EDT: импорт в проект ${projectName}`,
		workspaceDir: target.workspaceDir,
		cwd: target.workspaceRoot,
		output,
	});
	if (configurationImport.exitCode !== 0) {
		return configurationImport;
	}

	const extensions = await extensionSources(target.workspaceRoot);
	let firstFailure: EdtRunResult | undefined;
	for (const extension of extensions) {
		const imported = await runEdtCommand({
			command: 'import',
			args: [
				'--configuration-files',
				extension.dir,
				'--project-name',
				`${projectName}.${extension.name}`,
				'--base-project-name',
				projectName,
			],
			title: `EDT: импорт расширения ${extension.name}`,
			workspaceDir: target.workspaceDir,
			cwd: target.workspaceRoot,
			output,
		});
		if (imported.exitCode !== 0) {
			firstFailure ??= imported;
		}
	}
	return firstFailure ?? configurationImport;
}

/**
 * Создаёт пустую конфигурацию в формате 1С:EDT.
 *
 * Своей команды создания у 1С:EDT нет: заготовкой служит пустая выгрузка
 * конфигуратора, а 1cedtcli превращает её в проект рядом с остальными.
 *
 * @param context - Контекст расширения: нужен для запуска md-sparrow
 * @returns Каталог созданного проекта либо undefined, если создание не состоялось
 */
export async function createEdtProject(context: vscode.ExtensionContext): Promise<string | undefined> {
	const vrunner = VRunnerManager.getInstance();
	const workspaceRoot = vrunner.getWorkspaceRoot();
	if (!workspaceRoot) {
		showWorkspaceRequired();
		return undefined;
	}

	const projectName = await vscode.window.showInputBox({
		title: 'Новая конфигурация в формате 1С:EDT',
		prompt: 'Имя конфигурации: так же назовётся каталог проекта',
		validateInput: (value) => (value.trim().length > 0 ? undefined : 'Введите имя конфигурации'),
	});
	if (!projectName) {
		return undefined;
	}

	const projectDir = path.join(workspaceRoot, projectName);
	if (await exists(projectDir)) {
		void vscode.window.showErrorMessage(`Каталог уже есть: ${projectName}`);
		return undefined;
	}

	// Платформа пишется в манифест и потом не меняется. Версия 1С:EDT в файлах проекта
	// не хранится: проект импортирует выбранная 1cedtcli.
	const settings = readEdtSettings(workspaceRoot);
	const local = settings.dockerImage === undefined ? findEdtInstallations(settings.path) : undefined;
	if (settings.dockerImage === '' || local?.installations.length === 0) {
		void vscode.window.showErrorMessage(local ? EDT_NOT_FOUND_MESSAGE : DOCKER_IMAGE_REQUIRED);
		return undefined;
	}
	const platform = await pickEdtPlatform(context);
	if (!platform) {
		return undefined;
	}
	let installation: EdtInstallation | undefined;
	if (local) {
		const picked = await vscode.window.showQuickPick(
			edtVersionPickRows(local.installations, settings.version).map((row) =>
				row.kind === 'separator'
					? { label: row.label, kind: vscode.QuickPickItemKind.Separator }
					: {
							label: row.installation.version || 'без номера',
							description: `платформа ${platform.platform}`,
							installation: row.installation,
						}
			),
			{
				title: 'Версия 1С:EDT',
				placeHolder: 'Этой версией создаётся проект. Младшая его не откроет',
			}
		);
		if (!picked || !('installation' in picked) || picked.installation === undefined) {
			return undefined;
		}
		installation = picked.installation;
		if (installation.version) {
			try {
				await projectConfiguration(workspaceRoot).update(
					'edt.version',
					installation.version,
					configurationWriteTarget(workspaceRoot)
				);
			} catch (error) {
				log.warn(`не удалось запомнить версию EDT: ${error instanceof Error ? error.message : String(error)}`);
				void vscode.window.showErrorMessage('Не удалось запомнить версию 1С:EDT.');
				return undefined;
			}
		}
	}

	// Промежуточную выгрузку md-sparrow должен видеть и контейнер.
	const temp = local ? os.tmpdir() : workspaceRoot;
	const emptyDump = await fs.mkdtemp(path.join(temp, 'edt-empty-'));
	try {
		const runtime = await ensureMdSparrowRuntime(context, workspaceRoot);
		const created = await runMdSparrowParamsMutation(
			runtime,
			{ op: 'init-empty-cf', targetCfRoot: emptyDump, schemaVersion: platform.schemaVersion, name: projectName },
			{ cwd: workspaceRoot }
		);
		if (created.exitCode !== 0) {
			void vscode.window.showErrorMessage(created.stderr.trim() || created.stdout.trim());
			return undefined;
		}

		const imported = await runEdtCommand({
			command: 'import',
			args: ['--configuration-files', emptyDump, '--project', projectDir],
			title: `EDT: новая конфигурация ${projectName}`,
			workspaceDir: edtWorkspaceDir(workspaceRoot, vrunner.getOutPath()),
			cwd: workspaceRoot,
			installation,
		});
		if (imported.exitCode !== 0) {
			return undefined;
		}
		const edt = installation?.version ? `1С:EDT ${installation.version}` : '1С:EDT';
		notifyQuiet(`Пустая конфигурация создана: ${projectName}, ${edt}, платформа ${platform.platform}`);
		return projectDir;
	} finally {
		await fs.rm(emptyDump, { recursive: true, force: true });
	}
}

/** Есть ли такой каталог или файл. */
async function exists(target: string): Promise<boolean> {
	try {
		await fs.access(target);
		return true;
	} catch {
		return false;
	}
}

/**
 * Каталоги расширений активной конфигурации с их именами из метаданных.
 */
async function extensionSources(workspaceRoot: string): Promise<{ name: string; dir: string }[]> {
	const scope = await configurationScope(workspaceRoot);
	// Импортируется выгрузка: проект расширения EDT ею не является
	return scope.extensions.filter((extension) => extension.format === 'designer').map((extension) => ({
		name: extension.name || path.basename(extension.dir),
		dir: extension.dir,
	}));
}

function edtFailure(stderr: string, exitCode = 1): StructuredCommandResult {
	return { success: false, exitCode, stdout: '', stderr };
}

function edtResult(result: EdtRunResult): StructuredCommandResult {
	return result.exitCode === 0
		? { success: true, exitCode: 0, stdout: result.stdout ?? '', stderr: '' }
		: edtFailure(result.error ?? edtExitMessage(result.exitCode), result.exitCode);
}

type ProjectCommand = Pick<EdtCommand, 'command' | 'args' | 'title'> & { artifact?: string };

/** При проверке расширения из дерева сначала подключаем его конфигурацию. */
async function runProjectCommand(
	arg: unknown,
	prepare: (target: EdtTarget, agent: boolean) => ProjectCommand | Promise<ProjectCommand | undefined>
): Promise<StructuredCommandResult | void> {
	const opts = isAgentOptions(arg) ? arg as CommandExecutionOptions : undefined;
	const base = await edtTarget({ silent: !!opts });
	if (!base) {
		return opts ? edtFailure('Не найдена активная конфигурация в формате 1C:EDT.') : undefined;
	}
	const target = typeof arg === 'string' ? projectTarget(base, arg) : base;
	const request = await prepare(target, !!opts);
	if (!request) {
		return;
	}
	const { command, args, title, artifact } = request;
	const { workspaceDir, workspaceRoot } = target;
	const output = new TaskOutputChain(opts?.wait === true);
	const run = async (): Promise<EdtRunResult> => {
		const projects = target.projectPath === base.projectPath ? [target] : [base, target];
		for (const project of projects) {
			const registration = await ensureProjectRegistered(project.projectPath, workspaceDir, workspaceRoot, output);
			if (registration.exitCode !== 0) {
				return registration;
			}
		}
		// После сбоя проверки в Problems не должны попасть замечания из старого отчёта.
		if (command === 'validate' && artifact) {
			await fs.rm(artifact, { force: true });
		}
		const result = await runEdtCommand({ command, args, title, workspaceDir, cwd: workspaceRoot, output });
		if (command === 'validate' && artifact) {
			await showValidationFindings(artifact, target.projectPath);
		}
		return result;
	};
	if (opts?.wait === false) {
		void run().catch((error) => log.error(`${title}: ${error}`));
		return;
	}
	const result = await run();
	if (opts) {
		const outcome = edtResult(result);
		if (outcome.success && artifact && await exists(artifact)) {
			outcome.artifact = artifact;
		}
		return outcome;
	}
}

/** Выгружает проект 1C:EDT в XML. */
export function exportFromEdt(arg?: unknown) {
	return runProjectCommand(arg, async (target, agent) => {
		const defaultOut = path.resolve(target.workspaceRoot, VRunnerManager.getInstance().getOutPath(), 'cf-designer');
		const out = agent ? defaultOut : await vscode.window.showInputBox({
			title: 'Выгрузка проекта EDT',
			prompt: 'Каталог для выгрузки в формате конфигуратора',
			value: defaultOut,
		});
		if (!out) {
			return;
		}
		return {
			command: 'export',
			args: ['--project-name', target.projectName, '--configuration-files', out],
			title: `EDT: выгрузка ${target.projectName}`,
			artifact: out,
		};
	});
}

export async function registerEdtExtension(workspaceRoot: string, projectDir: string): Promise<EdtRunResult> {
	const baseOf = await baseProjectResolver(workspaceRoot);
	const base = baseOf(projectDir);
	if (!base) {
		return { exitCode: 1, error: 'Не найден базовый проект 1С:EDT.' };
	}
	const buildDir = VRunnerManager.getInstance().getOutPath();
	return registerProjects([base, projectDir], edtWorkspaceDir(workspaceRoot, buildDir), {
		workspaceRoot, buildDir, output: new TaskOutputChain(true),
	});
}

export async function connectEdtExtension(root: string, dir: string, created = false): Promise<void> {
	const name = edtProjectName(dir);
	const message = created ? 'Расширение создано, но не подключено.' : `Не удалось подключить «${name}».`;
	while (true) {
		const result = await vscode.window.withProgress(
			{ location: vscode.ProgressLocation.Window, title: `Подключение «${name}» к 1С:EDT` },
			() => registerEdtExtension(root, dir)
		);
		if (result.exitCode === 0) {
			notifyQuiet(`Расширение «${name}» подключено к 1С:EDT`);
			return;
		}
		if (await vscode.window.showWarningMessage(edtFailureMessage(message, result), 'Повторить') !== 'Повторить') {
			return;
		}
	}
}

export function unregisterEdtExtension(workspaceRoot: string, projectDir: string): Promise<EdtRunResult> {
	const workspace = edtWorkspaceDir(workspaceRoot);
	return detachProject(projectDir, workspace, workspaceRoot, new TaskOutputChain(true));
}

/** Проверяет активную конфигурацию или расширение из дерева и показывает замечания в Problems. */
export function validateEdtProject(projectDir?: unknown) {
	return runProjectCommand(projectDir, (target) => {
		const report = path.resolve(target.workspaceRoot, VRunnerManager.getInstance().getOutPath(), 'edt-validate.tsv');
		return {
			command: 'validate',
			args: ['--file', report, '--project-name-list', target.projectName],
			title: `EDT: проверка ${target.projectName}`,
			artifact: report,
		};
	});
}

/** Тот же проект рабочей области, но другой каталог: расширение или соседняя конфигурация. */
function projectTarget(base: EdtTarget, projectPath: string): EdtTarget {
	return {
		...base,
		projectPath,
		projectDir: path.relative(base.workspaceRoot, projectPath) || '.',
		projectName: edtProjectName(projectPath),
	};
}

/**
 * Форматирует модули проекта по правилам EDT.
 */
export function formatEdtModules(arg?: unknown) {
	return runProjectCommand(arg, ({ projectName }) => ({
		command: 'format-modules',
		args: ['--project-name', projectName],
		title: `EDT: форматирование модулей ${projectName}`,
	}));
}

/** Сортирует объекты конфигурации по настройкам автоматической сортировки. */
export function sortEdtProject(arg?: unknown) {
	return runProjectCommand(arg, ({ projectName }) => ({
		command: 'sort-project',
		args: ['--project-name-list', projectName],
		title: `EDT: сортировка объектов ${projectName}`,
	}));
}

/** Показывает сведения о проекте. */
export function showEdtProjectInfo(arg?: unknown) {
	return runProjectCommand(arg, ({ projectName }) => ({
		command: 'project-info',
		args: [projectName],
		title: `EDT: сведения о проекте ${projectName}`,
	}));
}

/**
 * Открывает рабочую область проекта в графической 1С:EDT.
 */
export async function openInEdt(): Promise<void> {
	if (!ensureWorkspaceTrusted('запуск 1С:EDT')) {
		return;
	}

	const target = await VRunnerManager.getInstance().runOnThisMachine(() => edtTarget({ allowDesigner: true }));
	if (!target) {
		return;
	}

	const installation = resolveEdt(readEdtSettings());
	if (!installation) {
		void vscode.window.showErrorMessage(EDT_NOT_FOUND_MESSAGE);
		return;
	}
	if (!installation.gui) {
		void vscode.window.showErrorMessage(
			'Графический клиент 1С:EDT не найден рядом с 1cedtcli: проверьте настройку каталога установки.'
		);
		return;
	}

	// Задача живёт, пока открыта сама EDT: закрытие редактора завершает и её
	const task = createVRunnerTask({
		name: `EDT ${installation.version}`,
		command: buildProcessCommand(installation.gui, ['-data', target.workspaceDir]),
		cwd: target.workspaceRoot,
		definition: edtEditorTaskDefinition(target.workspaceDir),
	});
	await vscode.tasks.executeTask(task);
	log.info(`Открываю EDT ${installation.version}: ${target.workspaceDir}`);
}
