import * as path from 'node:path';
import * as vscode from 'vscode';
import { runCancellableCommand, type CommandRun, type ProcessCommand } from '../../shared/cancellableProcess';
import { runCommandGroups, type CommandGroup, type CommandGroupIO } from '../../shared/commandGroups';
import { logger } from '../../shared/logger';
import { currentRoot, deepestProject, projectOf, workspaceFolderOf } from '../../shared/workspaceProjects';
import { signalTaskFinished } from './taskFinishSignal';
import { rememberTaskProject } from './terminalProjects';

const log = logger.scope('vrunner-task');

/** Тип задачи vrunner в tasks.json (contributes.taskDefinitions). */
export const VRUNNER_TASK_TYPE = '1c-vrunner';

/** Источник задач, отображаемый в списке Tasks: Run Task. */
export const VRUNNER_TASK_SOURCE = '1C: Platform Tools';

/** Ошибка подготовки одного запуска обрабатывается как ошибка его расширения. */
export type TaskCommandRun = CommandRun | { error: string };

/** Строка «Выполнение задачи». VS Code свою не показывает, если первый вывод с кодом цвета. */
function executingTaskLine(name: string): string {
	return `* Выполнение задачи: ${VRUNNER_TASK_SOURCE}: ${name}\r\n\r\n`;
}

/**
 * Определение задачи vrunner для tasks.json.
 *
 * `command` — имя команды vrunner (например, `vanessa`, `compile`, `syntax-check`),
 * `args` — дополнительные аргументы. Используется при разрешении пользовательских
 * задач из tasks.json в {@link VRunnerTaskProvider}.
 */
export interface VRunnerTaskDefinition extends vscode.TaskDefinition {
	command: string;
	args?: string[];
	/** Корень проекта: абсолютный путь или путь от папки рабочей области задачи. */
	project?: string;
}

/**
 * Корень проекта задачи из tasks.json.
 *
 * Явный `project` берётся от папки задачи. Без него: текущий проект, если он в
 * папке задачи; иначе проект, в котором лежит папка, или сама папка.
 *
 * @param scope - Область задачи
 * @param project - Значение `project` из определения задачи
 * @returns Корень или undefined, когда проекта нет
 */
export function taskProjectRoot(scope: vscode.Task['scope'], project: unknown): string | undefined {
	const folder = typeof scope === 'object' && scope !== null ? scope.uri.fsPath : undefined;
	const current = currentRoot();
	if (typeof project === 'string' && project.trim() !== '') {
		const value = project.trim();
		if (path.isAbsolute(value)) {
			return value;
		}
		const base = folder ?? current;
		return base === undefined ? undefined : path.resolve(base, value);
	}
	if (folder === undefined) {
		return current;
	}
	if (current !== undefined && deepestProject([{ root: folder }], current) !== undefined) {
		return current;
	}
	return projectOf(folder) ?? folder;
}

/**
 * Параметры построения задачи vrunner для ad-hoc запуска из команд расширения.
 */
export interface VRunnerTaskParams {
	/** Имя задачи (заголовок панели и метка в списке задач). */
	name: string;
	/**
	 * Строка команды для системной оболочки либо программа с аргументами. Функция
	 * вызывается на каждый запуск задачи, включая повтор, и отдаёт один или
	 * несколько последовательных запусков с уборкой при остановке.
	 */
	command: ProcessCommand | (() => TaskCommandRun | TaskCommandRun[]);
	/** Группы независимых шагов пакетной задачи. */
	groups?: readonly CommandGroup[];
	/** Рабочая директория выполнения. */
	cwd: string;
	/** Дополнительные переменные окружения (поверх process.env). */
	env?: NodeJS.ProcessEnv;
	/** Имена problem matcher'ов (по умолчанию пусто). */
	problemMatchers?: string[];
	/** Определение задачи (по умолчанию строится из имени). */
	definition?: vscode.TaskDefinition;
	/** Вызывается с exit code при завершении задачи (для отслеживания результата). */
	exitCallback?: (exitCode: number) => void;
	/** Дописать вывод к прошлой задаче в терминале, а не очистить его: шаги одной команды читаются подряд. */
	appendOutput?: boolean;
	/** Получает вывод процесса по мере появления. */
	onOutput?: CommandGroupIO['onOutput'];
	/** Корень проекта: папка рабочей области задачи, её определение и ссылки в выводе; по умолчанию текущий проект. */
	root?: string;
	/** Настройки перед эхом команды. Пустая строка отключает вводный текст. */
	preface?: string;
}

/**
 * Вывод шагов одной команды.
 *
 * В общем терминале первая задача очищает его, остальные дописывают, иначе каждый
 * шаг стирал бы вывод предыдущего. Шаги команды, которую ждёт вызывающий (цепочка,
 * агент), идут в фоне, без терминала, как vrunner в этом режиме.
 */
export class TaskOutputChain {
	private tasks = 0;

	constructor(
		/** Шаги идут без отдельной задачи VS Code. */
		public readonly background = false,
		/** Вывод и отмена фонового шага в терминале пакетной команды. */
		public readonly io?: CommandGroupIO
	) {}

	/** Дописывать ли вывод очередной задачи; звать при её создании. */
	public append(): boolean {
		return this.tasks++ > 0;
	}
}

/**
 * Команда в том виде, в каком её показывает эхо задачи.
 *
 * Служебный префикс кодировки не показывается. Программа с аргументами
 * показывается без экранирования под оболочку.
 *
 * @param command - Команда задачи
 * @returns Текст для эха и журнала
 */
function commandEcho(command: ProcessCommand): string {
	if (typeof command !== 'string') {
		return [command.file, ...command.args].map(quoteForEcho).join(' ');
	}
	return command.replaceAll('chcp 65001 >nul && ', '');
}

/** Аргумент с пробелом, кавычкой или пустой берётся в кавычки. */
function quoteForEcho(value: string): string {
	return value === '' || /[\s"]/.test(value) ? `"${value.replaceAll('"', '\\"')}"` : value;
}

/**
 * Псевдотерминал, исполняющий команду vrunner как отменяемый дочерний процесс.
 *
 * Поток вывода транслируется в панель задачи. Закрытие панели (или остановка
 * задачи) отменяет процесс с завершением всего дерева (cmd → oscript → 1cv8).
 */
class VRunnerPseudoterminal implements vscode.Pseudoterminal {
	private readonly writeEmitter = new vscode.EventEmitter<string>();
	public readonly onDidWrite = this.writeEmitter.event;

	private readonly closeEmitter = new vscode.EventEmitter<number>();
	public readonly onDidClose?: vscode.Event<number>;

	private readonly cts = new vscode.CancellationTokenSource();

	constructor(
		private readonly params: VRunnerTaskParams,
		private readonly runs: readonly TaskCommandRun[],
		keepOpen: boolean
	) {
		this.onDidClose = keepOpen ? undefined : this.closeEmitter.event;
	}

	public open(): void {
		const startedAt = Date.now();
		if (this.onDidClose !== undefined && this.params.root !== undefined) {
			rememberTaskProject({ name: this.params.name, source: VRUNNER_TASK_SOURCE }, this.params.root);
		}
		if (this.params.preface) {
			this.writeEmitter.fire(`${this.params.preface.replace(/\r?\n/g, '\r\n')}\r\n\r\n`);
		} else if (this.params.preface === undefined) {
			this.writeEmitter.fire(executingTaskLine(this.params.name));
		}
		void this.runCommands(startedAt);
	}

	private async runCommands(startedAt: number): Promise<void> {
		const exitCode = await runCommandGroups(
			this.params.groups ?? [{ end: this.runs.length }],
			async (index) => {
				if (index > 0) {
					this.writeEmitter.fire('\r\n');
				}
				const run = this.runs[index];
				if ('error' in run) {
					this.writeOutput(`${run.error}\n`, 'stderr');
					return 1;
				}
				const result = await this.runCommand(run);
				return result.success ? 0 : Math.max(1, result.exitCode);
			},
			{
				token: this.cts.token,
				onOutput: (chunk, stream) => this.writeOutput(chunk, stream),
			}
		);

		if (this.cts.token.isCancellationRequested) {
			this.writeEmitter.fire('\r\n\u001b[33mЗадача остановлена\u001b[0m\r\n');
		} else {
			signalTaskFinished({ name: this.params.name, exitCode, durationMs: Date.now() - startedAt });
		}
		this.params.exitCallback?.(exitCode);
		this.closeEmitter.fire(exitCode);
	}

	private runCommand(run: CommandRun): ReturnType<typeof runCancellableCommand> {
		// Эхо команды: видно, что именно запущено. Служебный префикс кодировки спрятан.
		const displayCommand = commandEcho(run.command);
		log.debug(`запуск задачи: ${displayCommand}`);
		this.writeEmitter.fire(`[90m> ${displayCommand}[0m\r\n\r\n`);
		return runCancellableCommand(run.command, {
			cwd: this.params.cwd,
			env: run.env === undefined ? this.params.env : { ...this.params.env, ...run.env },
			token: this.cts.token,
			onCancel: run.onCancel,
			onCancelled: run.onCancelled,
			onExit: run.onExit,
			onOutput: (chunk, stream) => this.writeOutput(chunk, stream),
		});
	}

	private writeOutput(chunk: string, stream: 'stdout' | 'stderr'): void {
		this.params.onOutput?.(chunk, stream);
		this.writeEmitter.fire(chunk.replace(/\r?\n/g, '\r\n'));
	}

	public close(): void {
		this.cts.cancel();
	}

	public handleInput(data: string): void {
		if (data === '\x03') {
			this.close();
		}
	}
}

/**
 * Строит псевдотерминал задачи: он исполняет команду и сообщает о её завершении.
 *
 * @param params - Параметры задачи (имя, команда, cwd, окружение)
 * @param keepOpen - Сохранить терминал с выводом после выполнения в режиме без задач
 * @returns Псевдотерминал для {@link vscode.CustomExecution}
 */
export function createVRunnerTaskTerminal(params: VRunnerTaskParams, keepOpen = false): vscode.Pseudoterminal {
	const run = typeof params.command === 'function' ? params.command() : { command: params.command };
	return new VRunnerPseudoterminal(
		{ ...params, root: params.root ?? currentRoot() },
		Array.isArray(run) ? run : [run],
		keepOpen
	);
}

/**
 * Строит задачу VS Code для запуска готовой команды vrunner.
 *
 * Задача исполняется через {@link VRunnerPseudoterminal}, поэтому поддерживает
 * Docker, отмену и единый способ построения команды (как у синхронного пути).
 * Запуск через `vscode.tasks.executeTask` делает задачу доступной для «Rerun Last Task».
 *
 * @param params - Параметры задачи (имя, команда, cwd, окружение)
 * @returns Готовая к выполнению задача VS Code
 */
export function createVRunnerTask(params: VRunnerTaskParams): vscode.Task {
	const root = params.root ?? currentRoot();
	const scope = (root === undefined ? undefined : workspaceFolderOf(root)) ?? vscode.TaskScope.Workspace;
	const definition: vscode.TaskDefinition =
		params.definition ?? { type: VRUNNER_TASK_TYPE, command: params.name, ...(root === undefined ? {} : { project: root }) };

	const execution = new vscode.CustomExecution(async () => createVRunnerTaskTerminal({ ...params, root }));

	const task = new vscode.Task(
		definition,
		scope,
		params.name,
		VRUNNER_TASK_SOURCE,
		execution,
		params.problemMatchers ?? []
	);

	task.presentationOptions = {
		reveal: vscode.TaskRevealKind.Always,
		echo: false,
		panel: vscode.TaskPanelKind.Shared,
		clear: params.appendOutput !== true,
		showReuseMessage: false,
	};

	return task;
}

/**
 * Задача, которая пишет готовый текст в терминал.
 *
 * @param name - Заголовок задачи
 * @param text - Текст
 * @param root - Корень проекта
 */
export async function showTextTask(name: string, text: string, root?: string, exitCode = 0): Promise<void> {
	const project = root ?? currentRoot();
	const scope = (project === undefined ? undefined : workspaceFolderOf(project)) ?? vscode.TaskScope.Workspace;
	const execution = new vscode.CustomExecution(async () => {
		const writeEmitter = new vscode.EventEmitter<string>();
		const closeEmitter = new vscode.EventEmitter<number>();
		return {
			onDidWrite: writeEmitter.event,
			onDidClose: closeEmitter.event,
			open() {
				const startedAt = Date.now();
				if (project !== undefined) {
					rememberTaskProject({ name, source: VRUNNER_TASK_SOURCE }, project);
				}
				writeEmitter.fire(executingTaskLine(name));
				const body = text.endsWith('\n') ? text : `${text}\n`;
				writeEmitter.fire(body.replace(/\r?\n/g, '\r\n'));
				signalTaskFinished({ name, exitCode, durationMs: Date.now() - startedAt });
				closeEmitter.fire(exitCode);
			},
			close() {},
		};
	});
	const task = new vscode.Task(
		{ type: VRUNNER_TASK_TYPE, command: name, ...(project === undefined ? {} : { project }) },
		scope,
		name,
		VRUNNER_TASK_SOURCE,
		execution
	);
	task.presentationOptions = {
		reveal: vscode.TaskRevealKind.Always,
		echo: false,
		panel: vscode.TaskPanelKind.Shared,
		clear: true,
		showReuseMessage: false,
	};
	await vscode.tasks.executeTask(task);
}
