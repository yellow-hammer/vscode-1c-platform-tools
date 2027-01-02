/**
 * Запуск команд 1С:EDT через `1cedtcli`.
 *
 * Команды EDT идут долго - импорт большой конфигурации занимает десятки минут, -
 * поэтому выполняются задачей VS Code: с выводом в терминал, отменой и повтором,
 * как команды vanessa-runner. Когда команду ждёт вызывающий (цепочка, агент),
 * 1cedtcli, как и vanessa-runner, идёт в фоне: без терминала, с выводом в журнал.
 *
 * Рабочую область `1cedtcli` занимает монопольно: пока идёт одна команда, вторая
 * в том же каталоге падает с сообщением о занятой рабочей области. Поэтому у
 * проекта своя рабочая область, а команды выстраиваются в очередь.
 *
 * @module edtRunner
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as vscode from 'vscode';
import { buildDockerCommand, buildProcessCommand, PROCESS_HOST_SHELL } from '../../utils/commandUtils';
import { createVRunnerTask, type TaskOutputChain } from '../tasks/vrunnerTask';
import { CONTAINER_WORKSPACE, containerPath, type DockerMount } from '../../shared/dockerPaths';
import { dockerCommandRun } from '../../shared/dockerRun';
import { runCancellableCommand, type CommandRun } from '../../shared/cancellableProcess';
import { logger } from '../../shared/logger';
import { edtStartDataDirectory, findEdtInstallations, pickEdtInstallation, type EdtInstallation } from '../../shared/edtLocator';
import { iniSetVm, javaExecutable, launcherJava, recordedJavaFeatures, requiredJavaFeature, vmFromIni } from '../ibases/edtStart';
import { directoryKey, isEdtProject } from '../../shared/projectLayout';
import { edtDockerMounts, edtTemporaryDir } from '../../shared/edtStaging';
import { projectConfiguration } from '../../shared/projectConfiguration';
import { currentRoot } from '../../shared/workspaceProjects';
import { ensureWorkspaceTrusted, WORKSPACE_TRUST_REQUIRED } from '../../shared/workspaceTrust';
import { DOCKER_IMAGE_REQUIRED, VRunnerManager } from '../../shared/vrunnerManager';

const log = logger.scope('edt');

/** Тип задачи EDT в списке задач. */
const EDT_TASK_TYPE = '1c-edt';

/** Рабочая область по умолчанию: рядом со сборкой проекта. */
const DEFAULT_WORKSPACE_DIR = 'edt-workspace';

/** Идёт ли сейчас команда EDT: рабочую область нельзя делить. */
let running: Promise<number> | undefined;

/** Ответ, когда 1С:EDT на машине не найдена. */
export const EDT_NOT_FOUND_MESSAGE =
	'1С:EDT не найдена. Укажите каталог установки в настройках.';

const EDT_WORKSPACE_BUSY_MESSAGE =
	'Рабочая область 1С:EDT занята. Закройте EDT.';

/** Сколько последнего вывода команды хранится для объяснения ошибки. */
const OUTPUT_TAIL_LIMIT = 64_000;

/** Итог команды EDT. */
export interface EdtRunResult {
	/** Вывод запроса сведений о проекте для агента. */
	stdout?: string;
	/** Код возврата процесса. */
	exitCode: number;
	/** Причина неудачи для пользователя; у успешной и остановленной команды её нет. */
	error?: string;
}

/**
 * Строки, которые 1cedtcli печатает и при успешной команде. Строки с отступом
 * сразу после них относятся к ним же.
 */
const EDT_NOISE = [
	/^\[Fatal Error\] :1:1: Premature end of file\./,
	/com\.e1c\.edt\.ai\.ui/,
	/weaving hook/i,
	/class file major version/i,
];

/** Строки стека Java. */
const JAVA_STACK_LINE = /^(?:at \S|\.\.\. \d+ more|Caused by: |Suppressed: )/;

/** Известные ошибки запуска и выполнения команд 1cedtcli. */
const EDT_FAILURES: { pattern: RegExp; explain: (match: RegExpMatchArray) => string }[] = [
	{
		pattern: /exec 1cedtcli failed: No such file or directory/,
		explain: () => 'Не удалось запустить 1cedtcli в Docker. Проверьте, что он доступен в PATH образа.',
	},
	{
		pattern: /рабочая область '[^']*' уже используется другим приложением|workspace .* is currently in use by another application/i,
		explain: () => EDT_WORKSPACE_BUSY_MESSAGE,
	},
	{
		pattern: /Проект с именем (.+?) уже существует в рабочей области|project (?:with name )?'?(.+?)'? already exists in the workspace|Workspace project with name (.+?) already exist/i,
		explain: (match) => `Проект ${match[1] ?? match[2] ?? match[3]} уже подключён к рабочей области 1С:EDT.`,
	},
	{
		pattern: /Project not found: (.+)|Не найдено проекта с именем (.+?) в рабочей области|Workspace project with name (.+?) does not exist/i,
		explain: (match) => `Проекта ${(match[1] ?? match[2] ?? match[3]).trim()} нет в рабочей области 1С:EDT.`,
	},
];

/**
 * Причина неудачной команды по выводу 1cedtcli.
 *
 * @param output - Вывод команды
 * @returns Объяснение для пользователя либо undefined, если отказ не распознан
 */
export function explainEdtFailure(output: string): string | undefined {
	for (const failure of EDT_FAILURES) {
		const match = output.match(failure.pattern);
		if (match) {
			return failure.explain(match);
		}
	}
	return undefined;
}

/**
 * Строка вывода, которой 1cedtcli сообщает об отказе.
 *
 * Причина идёт первой строкой отказа, за ней подробности: варианты вызова,
 * ошибки по отдельным файлам. Подробности могут начинаться со слова «Ошибка».
 *
 * @param output - Вывод команды
 * @returns Строка как есть либо undefined, если в выводе нет ничего, кроме шума
 */
export function edtErrorLine(output: string): string | undefined {
	let noiseBlock = false;
	for (const line of output.split(/\r?\n/)) {
		const text = line.trim();
		if (text === '') {
			noiseBlock = false;
		} else if (EDT_NOISE.some((noise) => noise.test(text))) {
			noiseBlock = true;
		} else if (!JAVA_STACK_LINE.test(text) && !(noiseBlock && /^\s/.test(line))) {
			return text;
		}
	}
	return undefined;
}

/**
 * Сообщение о коде возврата 1cedtcli.
 *
 * @param exitCode - Код возврата
 * @param line - Строка отказа из вывода
 */
export function edtExitMessage(exitCode: number, line?: string): string {
	return line === undefined
		? `Команда 1С:EDT завершилась с кодом ${exitCode}.`
		: `Команда 1С:EDT завершилась с кодом ${exitCode}: ${line}`;
}

/**
 * Причина неудачной команды 1cedtcli для ответа вызывающему: известный отказ
 * объясняется, остальные идут строкой из вывода как есть.
 *
 * @param output - Вывод команды
 * @param exitCode - Код возврата
 */
export function describeEdtFailure(output: string, exitCode: number): string {
	return explainEdtFailure(output) ?? edtExitMessage(exitCode, edtErrorLine(output));
}

/**
 * Итог завершившейся команды: у успешной и остановленной причины нет.
 *
 * @param exitCode - Код возврата
 * @param output - Вывод команды
 * @param cancelled - Остановил ли задачу пользователь
 */
export function edtRunResult(exitCode: number, output: string, cancelled: boolean): EdtRunResult {
	return exitCode === 0 || cancelled ? { exitCode } : { exitCode, error: describeEdtFailure(output, exitCode) };
}

/** Ошибка шага, за которым стоит команда 1cedtcli: несёт её код возврата. */
export class EdtCommandError extends Error {
	constructor(
		message: string,
		public readonly exitCode: number
	) {
		super(message);
		this.name = 'EdtCommandError';
	}
}

/**
 * Сообщение о неудавшемся шаге вместе с причиной от 1cedtcli.
 *
 * @param summary - Что не получилось, законченной фразой
 * @param result - Итог команды EDT
 */
export function edtFailureMessage(summary: string, result: EdtRunResult): string {
	return result.error === undefined ? summary : `${summary} ${result.error}`;
}

/**
 * Хвост вывода не длиннее предела, начиная с целой строки.
 *
 * @param output - Накопленный вывод
 * @param limit - Предел длины
 */
export function outputTail(output: string, limit = OUTPUT_TAIL_LIMIT): string {
	if (output.length <= limit) {
		return output;
	}
	const start = output.length - limit;
	const lineEnd = output.indexOf('\n', start - 1);
	return lineEnd < 0 ? output.slice(start) : output.slice(lineEnd + 1);
}

/**
 * Определение задачи графической EDT на рабочей области: по нему команды
 * узнают, что редактор держит рабочую область.
 *
 * @param workspaceDir - Каталог рабочей области EDT
 */
export function edtEditorTaskDefinition(workspaceDir: string): vscode.TaskDefinition {
	return { type: EDT_TASK_TYPE, command: 'open', workspace: path.resolve(workspaceDir) };
}

/** Открыта ли графическая EDT на рабочей области командой «Запустить EDT». */
function editorHoldsWorkspace(workspaceDir: string): boolean {
	const wanted = path.resolve(workspaceDir).toLowerCase();
	return vscode.tasks.taskExecutions.some((execution) => {
		const definition = execution.task.definition;
		return (
			definition.type === EDT_TASK_TYPE &&
			definition.command === 'open' &&
			typeof definition.workspace === 'string' &&
			definition.workspace.toLowerCase() === wanted
		);
	});
}

/** Настройки раздела «1С:EDT». */
export interface EdtSettings {
	/** undefined при локальном запуске, пустая строка при включённом Docker без образа. */
	dockerImage?: string;
	/** Каталог установки или каталог со списком версий. */
	path: string;
	/** Версия при нескольких установленных. */
	version: string;
	/** Каталог рабочей области. */
	workspace: string;
	/** Таймаут команды в секундах. */
	timeoutSeconds: number;
	/** Дополнительные аргументы JVM. */
	vmargs: string[];
	/** Путь к java.exe. Пусто: Java из установки EDT. */
	java: string;
}

/**
 * Читает настройки EDT проекта.
 *
 * @param root - Корень проекта
 */
export function readEdtSettings(root: string | undefined = currentRoot()): EdtSettings {
	const config = projectConfiguration(root);
	return {
		dockerImage: VRunnerManager.getInstance().getDockerImage(root),
		path: config.get<string>('edt.path', ''),
		version: config.get<string>('edt.version', ''),
		workspace: config.get<string>('edt.workspace', ''),
		timeoutSeconds: config.get<number>('edt.timeoutSeconds', 3600),
		vmargs: config.get<string[]>('edt.vmargs', []),
		java: config.get<string>('edt.java', ''),
	};
}

/**
 * Установка EDT, которой выполняются команды.
 *
 * @returns Установка или undefined, если EDT не найдена
 */
export function resolveEdt(settings: EdtSettings = readEdtSettings()): EdtInstallation | undefined {
	const { installations } = findEdtInstallations(settings.path);
	return pickEdtInstallation(installations, settings.version);
}

/** Для пакетных команд в Docker локальная установка и Java не нужны. */
export function resolveEdtCli(settings: EdtSettings): EdtInstallation | { image: string } | { error: string } {
	if (settings.dockerImage !== undefined) {
		return settings.dockerImage
			? { image: settings.dockerImage }
			: { error: DOCKER_IMAGE_REQUIRED };
	}
	return resolveEdt(settings) ?? { error: EDT_NOT_FOUND_MESSAGE };
}

/**
 * Корень выгрузок моста: каталог сборки, а у проекта EDT, открытого как рабочая область,
 * временный каталог.
 *
 * @param workspaceRoot - Корень рабочей области VS Code
 * @param buildPath - Каталог сборки проекта
 */
export function edtStagingRoot(workspaceRoot: string, buildPath: string): string {
	return isEdtProject(workspaceRoot) ? edtTemporaryDir(workspaceRoot) : buildPath;
}

/**
 * Каталог рабочей области для команд EDT.
 *
 * @param workspaceRoot - Корень рабочей области VS Code
 * @param buildPath - Каталог сборки проекта
 */
export function edtWorkspaceDir(
	workspaceRoot: string,
	buildPath = VRunnerManager.getInstance().getOutPath(),
	settings: EdtSettings = readEdtSettings(workspaceRoot)
): string {
	const configured = settings.workspace.trim();
	if (configured) {
		return path.isAbsolute(configured) ? configured : path.join(workspaceRoot, configured);
	}
	// Eclipse запоминает абсолютные пути проектов. На хосте и в контейнере они разные.
	const dir = settings.dockerImage === undefined ? DEFAULT_WORKSPACE_DIR : 'edt-workspace-docker';
	return path.resolve(workspaceRoot, edtStagingRoot(workspaceRoot, buildPath), dir);
}

/** Что запускаем. */
export interface EdtCommand {
	/** Имя команды `1cedtcli`: import, export, validate. */
	command: string;
	/** Аргументы команды. */
	args: string[];
	/** Название задачи для панели терминала. */
	title: string;
	/** Каталог рабочей области EDT. */
	workspaceDir: string;
	/** Каталог запуска процесса. */
	cwd: string;
	/** Вывод шагов команды: общий терминал или фон; без него задача очищает терминал. */
	output?: TaskOutputChain;
	/** Установка этого запуска. Без неё берётся `edt.version` проекта. */
	installation?: EdtInstallation;
}

/**
 * Что сказать, когда у 1С:EDT нет той Java, которую требует её `1cedt.ini`.
 *
 * @param edtVersion - Версия установки, например `2026.2`
 * @param required - Старший номер Java
 * @returns Текст для пользователя
 */
export function edtJavaRequiredMessage(edtVersion: string, required: number, found: readonly number[] = []): string {
	const version = edtVersion.trim() === '' ? '' : ` ${edtVersion.trim()}`;
	const available = found.length > 0 ? ` На машине есть Java ${found.join(' и ')}.` : '';
	return `1С:EDT${version} нужна Java ${required}.${available}`;
}

/**
 * Готовит Java для `1cedtcli`.
 *
 * Ключ `-vm` в команде `1cedtcli` отдаёт в Java, свою Java он читает из ini.
 * Общий `1cedt.ini` не меняется. Заданная Java пишется в копию ini.
 * Пустая настройка оставляет Java из установки EDT.
 *
 * @param installation - Установка, чей `1cedtcli` запускается
 * @param configured - `edt.java`: путь к java.exe
 * @returns Путь к копии ini либо текст отказа
 */
function javaForEdtCli(installation: EdtInstallation, configured: string): { error?: string; iniFile?: string } {
	const iniPath = path.join(path.dirname(installation.cli), '1cedt.ini');
	const ini = readOptional(iniPath);
	const chosen = configuredJavaBin(configured);
	if (chosen.error) {
		return { error: chosen.error };
	}
	if (ini === undefined) {
		return chosen.bin ? { iniFile: writePrivateIni(installation.cli, '', chosen.bin) } : {};
	}
	const bin = chosen.bin ?? (vmFromIni(ini) ? undefined : javaBinFromStarter(ini));
	if (bin) {
		return { iniFile: writePrivateIni(installation.cli, ini, bin) };
	}
	if (vmFromIni(ini)) {
		return {};
	}
	const required = requiredJavaFeature(ini);
	if (required === undefined) {
		return {};
	}
	const preferences = readOptional(path.join(edtStartDataDirectory(), 'preferences.json'));
	const found = preferences === undefined ? [] : recordedJavaFeatures(preferences);
	return { error: edtJavaRequiredMessage(installation.version, required, found) };
}

/** Каталог `bin` из настройки. Пустая настройка не выбирает Java. */
function configuredJavaBin(configured: string): { bin?: string; error?: string } {
	const value = configured.trim();
	if (value === '') {
		return {};
	}
	if (value.includes('${')) {
		return { error: 'Укажите полный путь к java.exe для команд 1С:EDT.' };
	}
	const bin = javaBin(value);
	if (!javaExists(bin)) {
		return { error: 'Файл Java для команд 1С:EDT не найден.' };
	}
	return { bin };
}

/** Каталог `bin` версии из `-Dosgi.requiredJavaVersion`, если стартер её записал и файл есть. */
function javaBinFromStarter(ini: string): string | undefined {
	const preferences = readOptional(path.join(edtStartDataDirectory(), 'preferences.json'));
	const exe = launcherJava(ini, preferences, true);
	return exe === undefined ? undefined : path.dirname(exe);
}

/** Каталог `bin`: от исполняемого файла берётся его каталог. */
function javaBin(vmPath: string): string {
	const base = path.basename(vmPath).toLowerCase();
	if (base === 'java' || base === 'java.exe' || base === 'javaw' || base === 'javaw.exe') {
		return path.dirname(vmPath);
	}
	return vmPath;
}

/** Есть ли в каталоге `java` или `javaw`. */
function javaExists(bin: string): boolean {
	const java = javaExecutable(bin, process.platform, true);
	const javaw = javaExecutable(bin, process.platform, false);
	return fs.existsSync(java) || fs.existsSync(javaw);
}

/** Копия `1cedt.ini` с `-vm` во временном каталоге. Общий файл установки не меняется. */
function writePrivateIni(cli: string, ini: string, bin: string): string {
	const file = path.join(os.tmpdir(), '1c-platform-tools', 'edt-ini', `${cli.replace(/[^\w.+-]+/g, '_')}.ini`);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, iniSetVm(ini, bin));
	return file;
}

/** Текст файла либо undefined, если файла нет. */
function readOptional(filePath: string): string | undefined {
	try {
		return fs.readFileSync(filePath, 'utf8');
	} catch {
		return undefined;
	}
}

/**
 * Собирает аргументы запуска `1cedtcli`.
 *
 * Порядок важен: рабочая область и общие параметры идут до `-command`, всё
 * после него достаётся самой команде. Лаунчер отдаёт JVM всё от первого
 * `-vmargs` до `-command`: второй `-vmargs` дошёл бы до Java буквально.
 * Java задаёт `-vm` в ini. Свой ini передаётся через `-ini-file`, ключ `-vm` в команду не ставится.
 */
export function buildEdtArgs(request: EdtCommand, settings: EdtSettings, iniFile?: string): string[] {
	const args = [
		...(iniFile ? ['-ini-file', iniFile] : []),
		'-data',
		request.workspaceDir,
		'-timeout',
		String(settings.timeoutSeconds),
	];
	if (settings.vmargs.length > 0) {
		args.push('-vmargs', ...settings.vmargs);
	}
	args.push('-command', request.command, ...request.args);
	return args;
}

/**
 * Имя проекта EDT.
 *
 * Рабочая область знает проект по имени из `.project`, а оно не обязано
 * совпадать с именем каталога: проект `УчетАрхитектора-02-04` спокойно лежит в
 * каталоге `архидок-edt`. Без файла остаётся имя каталога.
 *
 * @param projectDir - Каталог проекта
 */
export function edtProjectName(projectDir: string): string {
	return declaredProjectName(projectDir) ?? path.basename(projectDir);
}

function declaredProjectName(projectDir: string): string | undefined {
	try {
		const description = fs.readFileSync(path.join(projectDir, '.project'), 'utf-8');
		return description.match(/<name>([^<]+)<\/name>/)?.[1]?.trim() || undefined;
	} catch {
		return undefined;
	}
}

/**
 * Eclipse хранит внешний каталог в .location как URI с длиной в байтах (DataOutput.writeUTF).
 * Без .location проект находится в самой рабочей области под своим именем.
 */
function registeredDirectory(record: string, local: string, dockerRoot?: string): string | undefined {
	const file = path.join(record, '.location');
	if (!fs.existsSync(file)) {
		return local;
	}
	try {
		const data = fs.readFileSync(file);
		const prefix = 'URI//';
		const start = data.indexOf(prefix);
		const lengthBytes = 2;
		if (start < lengthBytes) {
			return undefined;
		}
		const end = start + data.readUInt16BE(start - lengthBytes);
		if (end > data.length) {
			return undefined;
		}
		const url = data.toString('utf8', start + prefix.length, end);
		if (dockerRoot) {
			const directory = fileURLToPath(url, { windows: false });
			if (directory !== CONTAINER_WORKSPACE && !directory.startsWith(CONTAINER_WORKSPACE + '/')) {
				return undefined;
			}
			return path.join(dockerRoot, path.posix.relative(CONTAINER_WORKSPACE, directory));
		}
		return fileURLToPath(url);
	} catch {
		return undefined;
	}
}

/** Каталог регистраций проектов Eclipse, включая проекты вне рабочей области. */
export function edtProjectsDir(workspaceDir: string): string {
	return path.join(workspaceDir, '.metadata', '.plugins', 'org.eclipse.core.resources', '.projects');
}

/** В разных каталогах могут лежать одноимённые проекты. */
function projectRegistration(projectDir: string, workspaceDir: string, name: string, root: string | undefined): EdtRunResult | undefined {
	const record = path.join(edtProjectsDir(workspaceDir), name);
	if (!fs.existsSync(record)) {
		return undefined;
	}
	const dockerRoot = root && VRunnerManager.getInstance().getDockerImage(root) ? root : undefined;
	const directory = registeredDirectory(record, path.join(workspaceDir, name), dockerRoot);
	if (!directory || directoryKey(directory) !== directoryKey(projectDir)) {
		const error = directory
			? `Проект «${name}» подключён к 1С:EDT из другого каталога.`
			: `Не удалось определить каталог проекта «${name}» в 1С:EDT.`;
		return { exitCode: 1, error };
	}
	return { exitCode: 0 };
}

/** Проверка для меню не запускает EDT и не показывает ошибок регистрации. */
export function isEdtProjectRegistered(projectDir: string, workspaceDir: string, root = currentRoot()): boolean {
	return projectRegistration(projectDir, workspaceDir, edtProjectName(projectDir), root)?.exitCode === 0;
}

/**
 * Отключает проект от рабочей области, файлы на диске остаются: выгрузку EDT
 * импортирует только в проект, которого в рабочей области ещё нет.
 *
 * @param projectDir - Каталог проекта EDT
 * @param workspaceDir - Каталог рабочей области
 * @param cwd - Каталог запуска
 * @param output - Вывод шагов команды
 * @returns Итог отключения; успех, если проекта в рабочей области не было
 */
export async function detachProject(
	projectDir: string,
	workspaceDir: string,
	cwd: string,
	output?: TaskOutputChain
): Promise<EdtRunResult> {
	const projectName = declaredProjectName(projectDir);
	if (!projectName) {
		// При первом импорте в пустой каталог отключать ещё нечего.
		if (!isEdtProject(projectDir) && !fs.existsSync(path.join(projectDir, '.project'))) {
			return { exitCode: 0 };
		}
		return notStarted('Не удалось определить имя проекта 1С:EDT.', output?.background === true);
	}
	const registration = projectRegistration(projectDir, workspaceDir, projectName, cwd);
	if (!registration) {
		return { exitCode: 0 };
	}
	if (registration.error) {
		return notStarted(registration.error, output?.background === true);
	}
	return runEdtCommand({
		command: 'delete',
		args: ['-y', 'true', projectName],
		title: `EDT: отключение ${projectName}`,
		workspaceDir,
		cwd,
		output,
	});
}

/**
 * Подключает проект к рабочей области, если он ещё не подключён.
 *
 * Команды над проектом обращаются к нему по имени, а имя знает только рабочая
 * область: на свежей области любая из них не нашла бы проект.
 *
 * @param projectDir - Каталог проекта EDT
 * @param workspaceDir - Каталог рабочей области
 * @param cwd - Каталог запуска
 * @param output - Вывод шагов команды
 * @returns Итог подключения; успех, если проект уже был подключён
 */
export async function ensureProjectRegistered(
	projectDir: string,
	workspaceDir: string,
	cwd: string,
	output?: TaskOutputChain
): Promise<EdtRunResult> {
	const projectName = edtProjectName(projectDir);
	const registration = projectRegistration(projectDir, workspaceDir, projectName, cwd);
	if (registration) {
		return registration.error ? notStarted(registration.error, output?.background === true) : registration;
	}

	return runEdtCommand({
		command: 'import',
		args: ['--project', projectDir],
		title: `EDT: подключение проекта ${projectName}`,
		workspaceDir,
		cwd,
		output,
	});
}

/** Пути команд EDT, в отличие от имён проектов, должны быть видны внутри контейнера. */
export function edtDockerArgs(request: EdtCommand, settings: EdtSettings): { args: string[]; mounts: DockerMount[] } | { error: string } {
	const root = request.cwd;
	const mounts = edtDockerMounts(root, request.workspaceDir);
	const visible = [{ host: root, container: CONTAINER_WORKSPACE }, ...mounts];
	const workspaceDir = containerPath(request.workspaceDir, visible)!;
	// Обрабатываем только пары ключ-значение команды. Имена проектов и vmargs передаём как есть.
	const args = [...request.args];
	for (let i = 0; i + 1 < args.length; i += 2) {
		if (!['--project', '--configuration-files', '--file'].includes(args[i])) { continue; }
		const host = path.resolve(root, args[i + 1]);
		const mapped = containerPath(host, visible);
		if (!mapped) {
			return { error: `Путь недоступен 1C:EDT в Docker: ${host}. Выберите каталог внутри проекта.` };
		}
		args[i + 1] = mapped;
	}
	return { args: buildEdtArgs({ ...request, workspaceDir, args }, settings), mounts };
}

/**
 * Выполняет команду EDT задачей VS Code, а команду, которую ждёт вызывающий, - в фоне.
 *
 * Пока идёт одна команда, вторая ждёт: `1cedtcli` не делит рабочую область.
 * Отказ запущенной команды виден в терминале задачи, у фоновой - в журнале;
 * сообщением показывается только причина, по которой задача не запустилась.
 *
 * @param request - Команда и её аргументы
 * @returns Код возврата процесса и причина неудачи
 */
export async function runEdtCommand(request: EdtCommand): Promise<EdtRunResult> {
	const background = request.output?.background === true;
	const io = request.output?.io;
	if (io?.token?.isCancellationRequested) {
		return { exitCode: 1 };
	}
	// 1cedtcli работает над исходным кодом проекта, а путь к нему задают настройки edt.*
	if (!ensureWorkspaceTrusted(`EDT ${request.command}`)) {
		return { exitCode: 1, error: WORKSPACE_TRUST_REQUIRED };
	}

	const vrunner = VRunnerManager.getInstance();
	const environmentProblem = vrunner.environmentProblem();
	if (environmentProblem) {
		if (!background) {
			vrunner.offerLaunchFix(environmentProblem);
		}
		log.warn(environmentProblem);
		return { exitCode: 1, error: environmentProblem };
	}

	const settings = readEdtSettings(request.cwd);
	const tool = request.installation ?? resolveEdtCli(settings);
	if ('error' in tool) {
		return notStarted(tool.error, background);
	}

	// Рабочую область 1cedtcli не делит: следующая команда ждёт, пока закончится текущая
	while (running) {
		await running.catch(() => undefined);
	}
	if (io?.token?.isCancellationRequested) {
		return { exitCode: 1 };
	}

	if (editorHoldsWorkspace(request.workspaceDir)) {
		return notStarted(EDT_WORKSPACE_BUSY_MESSAGE, background);
	}

	let buildRun: () => CommandRun;
	if ('image' in tool) {
		const plan = edtDockerArgs(request, settings);
		if ('error' in plan) {
			return notStarted(plan.error, background);
		}
		const { root, options } = vrunner.dockerProject(request.cwd, plan.mounts);
		buildRun = () => dockerCommandRun(containerName =>
			buildDockerCommand(tool.image, plan.args, root, PROCESS_HOST_SHELL, { ...options, containerName, entrypoint: '1cedtcli' })
		);
		log.info(`EDT в Docker (${tool.image}): ${request.command}`);
	} else {
		const java = javaForEdtCli(tool, settings.java);
		if (java.error) {
			return notStarted(java.error, background);
		}
		const args = buildEdtArgs(request, settings, java.iniFile);
		buildRun = () => ({ command: buildProcessCommand(tool.cli, args) });
		log.info(`EDT ${tool.version}: ${request.command}`);
	}

	let output = '';
	let cancelled = false;
	const onOutput = io?.onOutput ?? ((chunk: string) => { output = outputTail(output + chunk); });
	const env = vrunner.launchEnv();
	if (background) {
		const { command, onCancel, onCancelled } = buildRun();
		running = runCancellableCommand(command, { cwd: request.cwd, env, token: io?.token, onOutput, onCancel, onCancelled })
			.then((result) => {
				cancelled = result.cancelled;
				return result.exitCode >= 0 ? result.exitCode : 1;
			});
	} else {
		running = new Promise<number>((resolve) => {
			const task = createVRunnerTask({
				name: request.title,
				command: () => {
					const run = buildRun();
					return {
						...run,
						onCancel: () => {
							cancelled = true;
							return run.onCancel?.();
						},
					};
				},
				cwd: request.cwd,
				env,
				definition: { type: EDT_TASK_TYPE, command: request.command },
				exitCallback: resolve,
				appendOutput: request.output?.append(),
				onOutput,
			});
			void vscode.tasks.executeTask(task);
		});
	}

	try {
		const exitCode = await running;
		if (io) {
			return { exitCode };
		}
		// Терминала у фоновой команды нет: вывод остаётся только в журнале
		if (background && output.trim() !== '') {
			log.info(`Вывод «${request.title}»:\n${output.trim()}`);
		}
		if (exitCode !== 0) {
			const line = edtErrorLine(output);
			log.warn(`EDT ${request.command}: код возврата ${exitCode}${line === undefined ? '' : `: ${line}`}`);
		}
		const result = edtRunResult(exitCode, output, cancelled);
		if (background && request.command === 'project-info' && exitCode === 0) {
			result.stdout = output.trim();
		}
		return result;
	} finally {
		running = undefined;
	}
}

/**
 * Итог команды, для которой процесс не запускался. Причину показывает окно, у фоновой
 * команды окна нет: причина уходит вызывающему и в журнал.
 */
function notStarted(error: string, background: boolean): EdtRunResult {
	if (background) {
		log.warn(error);
	} else {
		void vscode.window.showErrorMessage(error);
	}
	return { exitCode: 1, error };
}
