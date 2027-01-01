import * as vscode from 'vscode';
import * as path from 'node:path';
import { BaseCommand } from './baseCommand';
import { buildCommand, buildProcessCommand, joinCommands, detectShellType, PROCESS_HOST_SHELL } from '../utils/commandUtils';
import { createVRunnerTask } from '../features/tasks/vrunnerTask';
import { findFreePort, isRemoteEnvironment, openLocalUrl } from '../shared/remoteEnv';
import { showComponentError } from '../shared/githubToken';
import {
	getXUnitTestsCommandName,
	getSyntaxCheckCommandName,
	getValidateEdtCommandName,
	getVanessaTestsCommandName,
	getAllureReportCommandName,
	getBuildTestEpfCommandName,
	getDecompileTestEpfCommandName,
	getYAxUnitTestsCommandName,
	getVanessaSessionStartCommandName
} from '../features/tools/commandNames';
import { parseSessionOutput, prepareVanessaSession } from '../features/testing/vanessaSession';
import { closeVanessaManager, openSessionDebuggerUrl, readManagerSettings, startVanessaRun, vanessaRunControl } from '../features/testing/vanessaPanelSession';
import { isAgentOptions } from '../shared/agentGate';
import type { TestingController } from '../features/testing/testController';
import { findOpenVanessaManager, vanessaProfileIdentity, vanessaSessionButton } from '../features/testing/vanessaSessionControls';
import { configuredDebugServerUrl, TEST_DEBUG_ADDRESS_REQUIRED } from '../features/debug/debugServerAddress';
import { activeOnecDebugSession } from '../features/testing/debugTestRun';
import { uniqueResultDirs, type DeclaredResultDir } from '../utils/allureResults';
import { configurationScope } from '../shared/activeConfiguration';
import { VRUNNER_FEATURES, isAtLeast } from '../shared/vrunnerVersion';
import type { CommandExecutionOptions, StructuredCommandResult, SyntaxCheckError } from '../shared/commandExecutionTypes';
import { BUILD_SUBDIRS } from '../shared/pathDefaults';
import { CONVENTIONAL_PATHS } from '../shared/projectPaths';
import * as fs from 'node:fs/promises';
import { resolveConfigPath, reportsXunitFromEnv, extractJUnitPathFromReportsXunit, extractAllurePathFromReportsXunit, vanessaReportTarget, vanessaResultDirs, vanessaSettingsPathFromEnv, syntaxCheckJUnitPathFromEnv, syntaxCheckAllurePathsFromEnv, yaxunitSectionFromEnv, YaxunitProfileSection } from '../features/testing/projectTestConfig';
import { locateSyntaxCheckFiles, parseSyntaxCheckFindings, toSyntaxCheckErrors, SyntaxCheckFinding } from '../features/diagnostics/syntaxCheckJUnit';
import { resolveMetadataInRoots } from '../features/tools/terminalLinks';
import { resolveProjectLayout, type SourceRoot } from '../shared/projectLayout';
import { readRunSummary, formatRunSummary, RunReportFormat } from '../features/testing/runReportSummary';
import { runCancellableCommand } from '../shared/cancellableProcess';
import { allureJavaHome, ensureAllure } from '../shared/allureComponent';
import { formatLaunchPreface } from '../features/testing/launchPreface';
import { openMutationReport, runMutationTesting } from '../features/testing/mutatos/mutatosCommand';
import { runOneScriptTests } from '../features/testing/oneScriptTestsRun';
import { logger } from '../shared/logger';

const log = logger.scope('testing');

const NL = '\n';
const VA_SESSION_REQUIRED = 'Для выбранного проекта и профиля нет готового сеанса VA. Проверьте профиль и откройте сеанс VA.';

/** Порт, с которого ищется свободный для отчёта Allure в удалённом окружении. */
const DEFAULT_ALLURE_PORT = 8090;

/** Цель отчёта прогона: путь и формат. */
interface RunReportTarget {
	path: string;
	format: RunReportFormat;
}

/** Убирает BOM в начале JSON-файла. */
function stripBom(text: string): string {
	return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Файл .feature активного редактора. */
function activeFeaturePath(): string | undefined {
	const file = vscode.window.activeTextEditor?.document.uri;
	return file?.scheme === 'file' && file.fsPath.toLowerCase().endsWith('.feature') ? file.fsPath : undefined;
}

/** Ответ команды сеанса с разобранным итогом vanessa-runner в data. */
function withSessionData(result: StructuredCommandResult): StructuredCommandResult {
	const data = parseSessionOutput(`${result.stdout}\n${result.stderr}`);
	return data ? { ...result, data } : result;
}

/**
 * Команды для тестирования
 *
 * Предоставляет методы для запуска различных типов тестов:
 * XUnit тесты, синтаксический контроль, Vanessa тесты и генерация Allure отчетов
 */
export class TestCommands extends BaseCommand {
	/**
	 * @param context - Контекст расширения и кэш загружаемых компонентов
	 * @param testing - Контроллер текущего дерева тестов
	 */
	constructor(
		private readonly context: vscode.ExtensionContext | undefined,
		private readonly testing: Pick<TestingController, 'observeVanessaRun' | 'runYaxunitSession'>
	) {
		super();
		if (context) {
			vanessaSessionButton.watch(context, this.vrunner);
		}
	}

	/**
	 * Настройки vanessa-runner для прогона: явный settingsFile вызова либо
	 * активный профиль.
	 */
	private async readRunSettings(
		opts?: CommandExecutionOptions
	): Promise<{ settings: Record<string, unknown>; schema: 'v2' | 'v3' }> {
		if (opts?.settingsFile) {
			// Схема определяется по самому файлу: он может быть другого формата, чем активный профиль
			return this.vrunner.readSettingsLayers(opts.settingsFile);
		}
		return this.vrunner.readActiveSettings();
	}

	/**
	 * Секция YAxUnit активного профиля.
	 *
	 * Конфиг берётся из секции профиля. Схемы 2 и 3 читаются одинаково.
	 *
	 * @param opts - Опции выполнения (нужны для выбора файла настроек)
	 * @returns Секция профиля и путь конфига, как он записан в профиле
	 */
	private async yaxunitRunConfig(
		opts: CommandExecutionOptions | undefined
	): Promise<{ profile: YaxunitProfileSection; configPath?: string }> {
		const { settings, schema } = await this.readRunSettings(opts);
		const profile = yaxunitSectionFromEnv(settings, schema);
		return { profile, configPath: profile.configPath };
	}

	/**
	 * Путь jUnit-отчёта прогона по конфигурации проекта.
	 *
	 * vanessa: файл из vanessasettings, если ключ задан и файл читается;
	 * xunit: путь генератора jUnit из reportsxunit, если он задан;
	 * yaxunit: reportPath готового конфига, без конфига report-path секции.
	 * Названный файл, которого нет, отчёта не даёт.
	 *
	 * @returns Абсолютный путь к файлу/каталогу отчёта или undefined
	 */
	private async resolveRunReportTarget(
		framework: 'vanessa' | 'xunit' | 'yaxunit',
		opts?: CommandExecutionOptions
	): Promise<RunReportTarget | undefined> {
		const workspaceRoot = this.vrunner.getWorkspaceRoot();
		if (!workspaceRoot) {
			return undefined;
		}
		if (framework === 'yaxunit') {
			const { profile, configPath } = await this.yaxunitRunConfig(opts);
			if (!configPath) {
				return profile.report
					? { path: resolveConfigPath(profile.report, workspaceRoot), format: 'junit' }
					: undefined;
			}
			const parsed = await this.readJsonObject(resolveConfigPath(configPath, workspaceRoot));
			const reportPath = parsed?.['reportPath'];
			return typeof reportPath === 'string' && reportPath.length > 0
				? { path: resolveConfigPath(reportPath, workspaceRoot), format: 'junit' }
				: undefined;
		}
		const { settings, schema } = await this.readRunSettings(opts);
		if (framework === 'xunit') {
			const reportsXunit = reportsXunitFromEnv(settings, schema);
			const junitRel = reportsXunit ? extractJUnitPathFromReportsXunit(reportsXunit) : undefined;
			return junitRel ? { path: resolveConfigPath(junitRel, workspaceRoot), format: 'junit' } : undefined;
		}
		return this.vanessaReportTargetOf(vanessaSettingsPathFromEnv(settings, schema), workspaceRoot);
	}

	/**
	 * Отчёт, который Vanessa Automation пишет по файлу настроек.
	 *
	 * @param vaSettingsRel - Файл настроек, как он записан в профиле
	 * @param workspaceRoot - Корень проекта
	 */
	private async vanessaReportTargetOf(
		vaSettingsRel: string | undefined,
		workspaceRoot: string
	): Promise<RunReportTarget | undefined> {
		if (!vaSettingsRel) {
			return undefined;
		}
		const vaParams = await this.readJsonObject(resolveConfigPath(vaSettingsRel, workspaceRoot));
		if (!vaParams) {
			return undefined;
		}
		const target = vanessaReportTarget(vaParams, workspaceRoot);
		return target ? { path: target.path, format: target.format } : undefined;
	}

	/** Настройки прогона, как в панели тестирования. */
	private async launchPreface(ids: readonly string[]): Promise<string | undefined> {
		const root = this.vrunner.getWorkspaceRoot();
		if (!root) {
			return undefined;
		}
		const text = await formatLaunchPreface(this.vrunner, root, ids);
		if (text) {
			log.info(text);
		}
		return text;
	}

	/** JSON-объект файла настроек. Файла нет или он не разбирается: undefined. */
	private async readJsonObject(filePath: string): Promise<Record<string, unknown> | undefined> {
		try {
			return JSON.parse(stripBom(await fs.readFile(filePath, 'utf8'))) as Record<string, unknown>;
		} catch {
			return undefined;
		}
	}

	/**
	 * Создаёт каталог отчёта перед прогоном: vanessa-automation и генераторы
	 * jUnit не создают каталоги сами и молча пропускают выгрузку отчёта.
	 *
	 * @param framework - Фреймворк прогона (vanessa: путь — каталог, иначе файл)
	 * @param reportPath - Путь отчёта из конфигурации
	 */
	private async ensureReportDir(
		framework: 'vanessa' | 'xunit' | 'yaxunit',
		target: RunReportTarget | undefined
	): Promise<void> {
		if (!target) {
			return;
		}
		const dir = framework === 'vanessa' ? target.path : path.dirname(target.path);
		try {
			await fs.mkdir(dir, { recursive: true });
		} catch {
			// каталог не создался — прогон сам сообщит об отсутствии отчёта
		}
	}

	/**
	 * Дополняет структурированный результат прогона фактическим результатом
	 * тестов из jUnit-отчёта.
	 *
	 * Код возврата vrunner не отражает результат тестов, поэтому: упавшие
	 * тесты, отсутствующий или устаревший отчёт дают success: false. Сводка
	 * добавляется в stdout и в поле tests.
	 */
	private async withRunReport(
		result: StructuredCommandResult | void,
		framework: 'vanessa' | 'xunit' | 'yaxunit',
		startedAtMs: number,
		opts?: CommandExecutionOptions,
		resolvedTarget?: RunReportTarget
	): Promise<StructuredCommandResult | void> {
		if (opts?.wait !== true || result === undefined) {
			return result;
		}
		const target = resolvedTarget ?? await this.resolveRunReportTarget(framework, opts);
		if (!target) {
			return {
				...result,
				success: false,
				stderr: [result.stderr, 'Путь отчёта прогона (jUnit или Cucumber JSON) не настроен в конфигурации проекта; результат тестов неизвестен.']
					.filter(Boolean).join(NL),
			};
		}
		const stats = await readRunSummary(target.path, startedAtMs, target.format);
		if (!stats) {
			return {
				...result,
				success: false,
				stderr: [result.stderr, `Отчёт прогона не найден или не обновился (ожидался: ${target.path}); результат тестов неизвестен.`]
					.filter(Boolean).join(NL),
			};
		}
		const testsGreen = stats.failed === 0 && stats.errors === 0 && stats.total > 0;
		return {
			...result,
			success: result.success && testsGreen,
			stdout: [result.stdout, formatRunSummary(stats)].filter(Boolean).join(NL),
			tests: stats,
		};
	}

	/**
	 * Запускает XUnit тесты
	 *
	 * Выполняет команду vrunner xunit для запуска модульных тестов в формате XUnit.
	 *
	 * @returns Промис, который разрешается после запуска команды
	 */
	async runXUnit(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		const commandName = getXUnitTestsCommandName();
		const startedAtMs = Date.now();
		const reportTarget = await this.resolveRunReportTarget('xunit', opts);
		await this.ensureReportDir('xunit', reportTarget);
		const result = await this.runIntent(
			{ kind: 'test.xunit' },
			opts, commandName.title, undefined, commandName.id,
			{ preface: await this.launchPreface(['xunit']) }
		);
		return this.withRunReport(result, 'xunit', startedAtMs, opts, reportTarget);
	}

	/**
	 * Абсолютный путь к jUnit-отчёту синтаксического контроля.
	 *
	 * Только путь из секции syntax-check. Ключа нет: где искать отчёт, неизвестно.
	 *
	 * @param opts - Опции выполнения (нужны для выбора файла настроек)
	 * @param workspaceRoot - Корень проекта
	 * @returns Абсолютный путь к файлу отчёта или undefined
	 */
	private async syntaxCheckJUnitPath(
		opts: CommandExecutionOptions | undefined,
		workspaceRoot: string
	): Promise<string | undefined> {
		const { settings, schema } = await this.readRunSettings(opts);
		const rel = syntaxCheckJUnitPathFromEnv(settings, schema);
		return rel ? resolveConfigPath(rel, workspaceRoot) : undefined;
	}

	/**
	 * Создаёт каталог jUnit-отчёта синтаксического контроля перед прогоном.
	 *
	 * vanessa-runner 3 не создаёт каталог сам и завершается ошибкой записи
	 * отчёта, а `build` в проектах не хранится в репозитории.
	 *
	 * @param opts - Опции выполнения (нужны для выбора файла настроек)
	 */
	private async ensureSyntaxCheckReportDir(opts?: CommandExecutionOptions): Promise<void> {
		const workspaceRoot = this.vrunner.getWorkspaceRoot();
		if (!workspaceRoot) {
			return;
		}
		const reportPath = await this.syntaxCheckJUnitPath(opts, workspaceRoot);
		if (!reportPath) {
			return;
		}
		try {
			await fs.mkdir(path.dirname(reportPath), { recursive: true });
		} catch {
			// каталог не создался: прогон сам сообщит об отсутствии отчёта
		}
	}

	/**
	 * Запускает синтаксический контроль.
	 *
	 * При вызове без аргументов (из UI) запускает vrunner syntax-check в терминале.
	 * При вызове с { wait: true } выполняет синхронно и возвращает StructuredCommandResult
	 * — используется MCP-агентами в автономном цикле «проверка → фикс → проверка».
	 * В синхронном режиме к результату добавляется разбор jUnit-отчёта: агент
	 * получает адреса ошибок, а не простыню stdout.
	 *
	 * @param opts — опции выполнения; при wait: true — синхронный режим без диалогов
	 * @returns void в UI-режиме, StructuredCommandResult при wait: true
	 */
	async runSyntaxCheck(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		const commandName = getSyntaxCheckCommandName();
		await this.ensureSyntaxCheckReportDir(opts);
		const startedAtMs = Date.now();
		const result = await this.runIntent(
			{ kind: 'validate.syntaxCheck' },
			opts, commandName.title, undefined, commandName.id,
			{ preface: await this.launchPreface(['syntax-check']) }
		);
		if (!result || !opts?.wait) {
			return result;
		}

		const workspaceRoot = this.vrunner.getWorkspaceRoot();
		const reportPath = workspaceRoot && await this.syntaxCheckJUnitPath(opts, workspaceRoot);
		if (!workspaceRoot || !reportPath) {
			return result;
		}
		const errors = await this.readSyntaxCheckErrors(reportPath, workspaceRoot, startedAtMs);
		if (!errors) {
			// В начале stdout: последнюю строку вывода пайплайн показывает как причину сбоя
			return {
				...result,
				stdout: [
					`Отчёт синтаксического контроля не найден, не обновился или повреждён (ожидался: ${reportPath}); список ошибок неизвестен.`,
					result.stdout,
				].filter(Boolean).join(NL),
			};
		}
		return errors.length > 0 ? { ...result, errors } : result;
	}

	/**
	 * Проверяет проект средствами EDT.
	 *
	 * Проверку выполняет 1cedtcli, поэтому нужна установленная EDT; каталог
	 * проекта берётся у активной конфигурации.
	 *
	 * @param opts - Опции выполнения
	 */
	async runEdtValidate(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		const version = await this.vrunner.getVRunnerVersion();
		if (version !== undefined && !isAtLeast(version, VRUNNER_FEATURES.cli3)) {
			return this.reportUnavailable(
				'Проверка проекта EDT в vanessa-runner 2.x доступна только командой edt-validate ' +
				'из файла настроек: обновите раннер до 3.x.',
				opts
			);
		}

		const workspaceRoot = this.ensureWorkspace();
		if (!workspaceRoot) {
			return;
		}

		const scope = await configurationScope(workspaceRoot);
		const project = scope.configuration;
		if (!project || project.format !== 'edt') {
			return this.reportUnavailable(
				'Проверка выполняется над проектом EDT, а активная конфигурация в другом формате.',
				opts
			);
		}

		const commandName = getValidateEdtCommandName();
		const relativeSource = path.relative(workspaceRoot, project.dir).split(path.sep).join('/');
		return this.runIntent(
			{ kind: 'validate.edt', src: relativeSource || undefined },
			opts, commandName.title, undefined, commandName.id
		);
	}

	/**
	 * Читает ошибки синтаксического контроля из jUnit-отчёта.
	 *
	 * Проверка могла упасть до записи отчёта. Файл старше запуска остался от
	 * прошлой проверки: его ошибки могли уже исправить.
	 *
	 * Адрес файла ищется по корням раскладки правилами формата каждого корня:
	 * в проекте EDT модуль лежит в src и без Ext.
	 *
	 * @param reportPath - Абсолютный путь отчёта
	 * @param workspaceRoot - Корень проекта
	 * @param startedAtMs - Время старта проверки
	 * @returns Список ошибок; undefined, если отчёта этой проверки нет или он не разобрался
	 */
	private async readSyntaxCheckErrors(
		reportPath: string,
		workspaceRoot: string,
		startedAtMs: number
	): Promise<SyntaxCheckError[] | undefined> {
		let findings: SyntaxCheckFinding[];
		try {
			if ((await fs.stat(reportPath)).mtimeMs < startedAtMs) {
				return undefined;
			}
			findings = parseSyntaxCheckFindings(await fs.readFile(reportPath, 'utf8'));
		} catch {
			return undefined;
		}

		const roots = await this.syntaxCheckRoots(workspaceRoot);
		const located = await locateSyntaxCheckFiles(
			findings,
			(metadataPath) => resolveMetadataInRoots(metadataPath, roots),
			workspaceRoot
		);
		const configuration = (await this.paths())?.configuration ?? { dir: CONVENTIONAL_PATHS.cf, format: 'designer' as const };

		return toSyntaxCheckErrors(findings, located, configuration);
	}

	/** Корни исходников рабочей области: конфигурация, расширения и прочие конфигурации. */
	private async syntaxCheckRoots(workspaceRoot: string): Promise<SourceRoot[]> {
		try {
			const layout = await resolveProjectLayout(workspaceRoot);
			return [
				...(layout.configuration ? [layout.configuration] : []),
				...layout.extensions,
				...layout.testExtensions,
				...layout.others,
			];
		} catch {
			return [];
		}
	}

	/**
	 * Запускает Vanessa тесты
	 *
	 * Выполняет команду vrunner vanessa для запуска функциональных тестов в формате Vanessa.
	 *
	 * @param mode - Режим запуска тестов. В настоящее время не используется и всегда равен 'normal'.
	 *               Зарезервировано для будущих расширений (например, 'smoke', 'full', 'integration').
	 * @returns Промис, который разрешается после запуска команды
	 */
	async runVanessa(
		mode: 'normal' = 'normal',
		opts?: CommandExecutionOptions
	): Promise<StructuredCommandResult | void> {
		const commandName = getVanessaTestsCommandName(mode);
		const startedAtMs = Date.now();
		const reportTarget = await this.resolveRunReportTarget('vanessa', opts);
		await this.ensureReportDir('vanessa', reportTarget);
		const result = await this.runIntent(
			{ kind: 'test.vanessa' },
			opts, commandName.title, undefined, commandName.id,
			{ preface: await this.launchPreface(['vanessa']) }
		);
		return this.withRunReport(result, 'vanessa', startedAtMs, opts, reportTarget);
	}

	/**
	 * Открывает сеанс Vanessa Automation с сервером MCP. Сценарии потом выполняются в
	 * нём без запуска 1С.
	 *
	 * @param opts - Опции выполнения; при wait: true ответ приходит, когда Vanessa Automation ответила
	 * @returns void в UI-режиме, StructuredCommandResult при wait: true
	 */
	async startVanessaSession(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		try {
			return await vanessaSessionButton.transition(this.vrunner, () => this.openVanessaManager(opts));
		} catch (error) {
			return this.sessionRefusal(opts, error instanceof Error ? error.message : String(error));
		}
	}

	/** Закрывает менеджер и клиент активного профиля. */
	async closeVanessaSession(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		try {
			return await vanessaSessionButton.transition(this.vrunner, async () => {
				const manager = await findOpenVanessaManager(this.vrunner);
				if (manager) {
					await closeVanessaManager(manager);
				}
				return { success: true, exitCode: 0, stdout: '', stderr: '' };
			});
		} catch (error) {
			return this.sessionRefusal(opts, error instanceof Error ? error.message : String(error));
		}
	}

	private async openVanessaManager(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		const workspaceRoot = this.vrunner.getWorkspaceRoot();
		const problem = await this.vanessaSessionProblem(workspaceRoot);
		if (problem || !workspaceRoot) {
			return this.sessionRefusal(opts, problem);
		}
		const debugSession = activeOnecDebugSession(workspaceRoot);
		const debuggerUrl = opts?.testDebuggerUrl ?? (debugSession && configuredDebugServerUrl(debugSession.configuration));
		if (debugSession && !debuggerUrl) {
			return this.sessionRefusal(opts, TEST_DEBUG_ADDRESS_REQUIRED);
		}
		let launch;
		try {
			const { settings } = await this.readRunSettings(opts);
			const outDir = resolveConfigPath(this.vrunner.getOutPath(), workspaceRoot);
			const env = this.vrunner.launchEnv();
			const identity = vanessaProfileIdentity(workspaceRoot, this.vrunner, env, opts);
			launch = await prepareVanessaSession(
				settings, env, workspaceRoot, outDir, debuggerUrl, identity
			);
		} catch (error) {
			return this.sessionRefusal(opts, error instanceof Error ? error.message : String(error));
		}
		const commandName = getVanessaSessionStartCommandName();
		const { debuggerUrl: writtenUrl, ...sessionLaunch } = launch;
		const result = await this.runIntent(
			{ kind: 'test.vanessaSessionStart', ...sessionLaunch },
			{ ...opts, wait: true }, commandName.title, undefined, commandName.id
		);
		if (!result?.success) {
			return this.sessionRefusal(opts, result?.stderr || result?.stdout || 'Не удалось открыть сеанс VA.');
		}
		const endpoint = /Сеанс Vanessa Automation (?:уже )?запущен:\s*(https?:\/\/\S+)/i.exec(result.stdout)?.[1];
		try {
			if (!endpoint || !sessionLaunch.vanessaSettings) {
				throw new Error('Не удалось определить адрес или настройки сеанса VA.');
			}
			const live = await readManagerSettings(endpoint);
			const source = live.launch_file?.path;
			if (!live.ok || !source || path.relative(sessionLaunch.vanessaSettings, source) !== '') {
				throw new Error('На порту VA открыт менеджер с другими настройками. Закройте его или выберите другой порт в профиле ИБ.');
			}
			if (debuggerUrl && !openSessionDebuggerUrl(live, debuggerUrl, [source])) {
				throw new Error('Менеджер VA открыт с другим адресом отладки. Закройте его и повторите Debug Test.');
			}
		} catch (error) {
			return this.sessionRefusal(opts, error instanceof Error ? error.message : String(error));
		}
		return { ...result, data: { endpoint, vanessaSettings: sessionLaunch.vanessaSettings, debuggerUrl: writtenUrl } };
	}

	/**
	 * Выполняет файл .feature или один его сценарий в открытом сеансе Vanessa Automation.
	 *
	 * Из палитры берётся файл активного редактора. Агент получает runId
	 * сразу после приёма прогона или итог и сводку отчёта при ожидании.
	 *
	 * @param opts - Опции выполнения: featurePath, scenario; при wait: true синхронный режим
	 * @returns Агенту возвращается результат или причина отказа при любом значении wait
	 */
	async runVanessaSession(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		const workspaceRoot = this.vrunner.getWorkspaceRoot();
		const problem = await this.vanessaSessionProblem(workspaceRoot);
		if (problem || !workspaceRoot) {
			return this.sessionRefusal(opts, problem);
		}
		const featurePath = isAgentOptions(opts) ? opts?.featurePath?.trim() : activeFeaturePath();
		if (!featurePath) {
			return this.sessionRefusal(opts, isAgentOptions(opts) ? 'Передайте путь к файлу .feature в featurePath.' : 'Откройте файл .feature.');
		}
		const scenario = opts?.scenario?.trim();
		if (opts?.scenario !== undefined && !scenario) {
			return this.sessionRefusal(opts, 'Укажите имя сценария или уберите scenario для запуска файла целиком.');
		}
		const debug = activeOnecDebugSession(workspaceRoot);
		const testDebuggerUrl = debug && configuredDebugServerUrl(debug.configuration);
		if (debug && !testDebuggerUrl) {
			return this.sessionRefusal(opts, TEST_DEBUG_ADDRESS_REQUIRED);
		}
		try {
			const manager = await findOpenVanessaManager(this.vrunner, { ...opts, testDebuggerUrl });
			if (!manager) {
				return this.sessionRefusal(opts, VA_SESSION_REQUIRED);
			}
			const file = path.resolve(workspaceRoot, featurePath);
			if (path.extname(file).toLowerCase() !== '.feature' || !(await fs.stat(file)).isFile()) {
				return this.sessionRefusal(opts, 'Укажите файл .feature.');
			}
			const reportTarget = await this.vanessaReportTargetOf(manager.settingsFile, workspaceRoot);
			await this.ensureReportDir('vanessa', reportTarget);
			const startedAtMs = Date.now();
			const runId = await startVanessaRun(manager, file, scenario);
			const control = vanessaRunControl(manager);
			return await this.testing.observeVanessaRun({
				root: workspaceRoot, file, scenario, runId, startedAtMs, report: reportTarget, wait: opts?.wait === true,
				status: () => control.status(runId),
				stop: () => control.stop(runId),
			});
		} catch (error) {
			return this.sessionRefusal(opts, error instanceof Error ? error.message : String(error));
		}
	}

	/**
	 * Состояние открытого сеанса Vanessa Automation и результаты последнего прогона.
	 *
	 * @param opts - Профиль и необязательный runId для сверки последнего прогона
	 */
	async vanessaSessionStatus(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		return this.controlVanessaSession('status', opts);
	}

	/**
	 * Останавливает выполнение сценариев в открытом сеансе Vanessa Automation.
	 *
	 * @param opts - Профиль и необязательный runId для сверки перед остановкой
	 */
	async stopVanessaSession(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		return this.controlVanessaSession('stop', opts);
	}

	private async controlVanessaSession(
		action: 'status' | 'stop', opts?: CommandExecutionOptions
	): Promise<StructuredCommandResult | void> {
		const problem = await this.vanessaSessionProblem(this.vrunner.getWorkspaceRoot());
		if (problem) {
			return this.sessionRefusal(opts, problem);
		}
		const runId = opts?.runId?.trim();
		if (opts?.runId !== undefined && !runId) {
			return this.sessionRefusal(opts, 'Укажите runId из ответа о запуске сценария.');
		}
		const manager = await findOpenVanessaManager(this.vrunner, opts);
		if (!manager) {
			return this.sessionRefusal(opts, VA_SESSION_REQUIRED);
		}
		const result = await vanessaRunControl(manager)[action](runId);
		if (!result.success) {
			return this.sessionRefusal(opts, result.stderr);
		}
		if (isAgentOptions(opts)) {
			return action === 'status' ? withSessionData(result) : result;
		}
		log.info(result.stdout);
		logger.show();
	}

	/** Почему сеанс Vanessa Automation недоступен; undefined, если доступен. */
	private async vanessaSessionProblem(workspaceRoot: string | undefined): Promise<string | undefined> {
		if (!workspaceRoot) {
			return 'Откройте рабочую область с проектом 1С';
		}
		const version = await this.vrunner.getVRunnerVersion();
		if (version === undefined || !isAtLeast(version, VRUNNER_FEATURES.vanessaSession)) {
			return 'Открытый сеанс Vanessa Automation есть в vanessa-runner 3.1.';
		}
		return undefined;
	}

	/** wait управляет ожиданием результата, отказ до приёма нужен агенту в обоих режимах. */
	private sessionRefusal(opts: CommandExecutionOptions | undefined, message = 'Откройте рабочую область с проектом 1С'): StructuredCommandResult | void {
		if (isAgentOptions(opts)) {
			return this.executionError(message);
		}
		void vscode.window.showErrorMessage(message);
	}

	/**
	 * Запускает внешнюю обработку/отчёт в Предприятии через vrunner run
	 *
	 * Выполняет vrunner run --execute <epf> --command <параметры /C> под активным
	 * профилем (или явным settingsFile). Сценарий — служебные шаги инициализации:
	 * загрузка фикстур, служебные EPF и т.п.
	 *
	 * @param opts — опции выполнения: execute (путь к EPF/ERF), command (строка /C),
	 *               settingsFile, ibConnection; при wait: true — синхронный режим
	 * @returns void в UI-режиме, StructuredCommandResult при wait: true
	 */
	async runEnterpriseProcessor(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		const workspaceRoot = this.ensureWorkspace();
		if (!workspaceRoot) {
			if (opts?.wait === true) {
				return this.executionError('Откройте рабочую область с проектом 1С');
			}
			return;
		}

		const execute = typeof opts?.execute === 'string' && opts.execute.trim() !== '' ? opts.execute.trim() : undefined;
		const commandParam = typeof opts?.command === 'string' && opts.command.trim() !== '' ? opts.command.trim() : undefined;
		if (!execute && !commandParam) {
			const message = 'Укажите execute (путь к EPF/ERF) или command (строка параметров /C)';
			if (opts?.wait === true) {
				return this.executionError(message);
			}
			vscode.window.showErrorMessage(message);
			return;
		}

		const connectionArgs = await this.vrunner.getIbConnectionParam(opts?.ibConnection);
		return this.runIntent(
			{ kind: 'run.enterprise', execute, command: commandParam, common: connectionArgs },
			opts, 'Запуск обработки в Предприятии', undefined, '1c-platform-tools.epf.run'
		);
	}

	/**
	 * Запускает мутационное тестирование OneScript через mutatos из зависимостей проекта.
	 *
	 * @param opts — опции выполнения; при wait: true ответ приходит после прогона
	 * @returns void в UI-режиме, StructuredCommandResult при wait: true
	 */
	async runMutationTesting(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		return runMutationTesting(this.vrunner, opts);
	}

	/**
	 * Прогоняет тесты OneScript проекта раннером панели тестирования и движком проекта.
	 *
	 * @param opts - Опции выполнения
	 * @returns void в UI-режиме, StructuredCommandResult при wait: true
	 */
	async runOneScriptTests(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		const root = this.ensureWorkspace();
		if (!root) {
			return this.rejectIfWait(opts, 'Откройте рабочую область с проектом OneScript');
		}
		if (!(await this.ensureLocalOscriptForExecution(opts))) {
			return this.rejectIfWait(opts, 'OneScript (oscript) или opm не найдены');
		}
		return runOneScriptTests(this.vrunner, root, opts);
	}

	/**
	 * Открывает HTML-отчёт мутационного тестирования во внешнем браузере.
	 */
	async openMutationReport(): Promise<void> {
		return openMutationReport(this.vrunner);
	}

	/**
	 * @param opts Путь к Module.bsl и необязательный список методов.
	 * @returns Промис, который разрешается результатом запуска для агента.
	 */
	async runYaxunitSession(opts?: CommandExecutionOptions): Promise<StructuredCommandResult> {
		const root = this.getExecutionCwd(opts);
		if (!root || !opts?.modulePath || typeof opts.modulePath !== 'string') {
			return this.executionError('Укажите modulePath в проекте 1С.');
		}
		if (opts.wait === false || opts.settingsFile !== undefined || opts.ibConnection !== undefined) {
			return this.executionError('Запуск в сеансе YAxUnit использует активный профиль и требует wait: true.');
		}
		try {
			return await this.testing.runYaxunitSession(root, opts.modulePath, opts.methods);
		} catch (error) {
			return this.executionError(error instanceof Error ? error.message : String(error));
		}
	}

	/**
	 * Запускает тесты YAxUnit
	 *
	 * Готовый конфиг берётся только из секции yaxunit активного профиля.
	 * На vanessa-runner 2 это run --command RunUnitTests=<конфиг> с опциями
	 * секции, на 3 команда test yaxunit, секцию профиля раннер читает сам.
	 *
	 * Предварительно в ИБ должны быть загружены расширение-движок YAXUNIT
	 * и тестовое расширение (с отключённым безопасным режимом).
	 *
	 * @param opts — опции выполнения; при wait: true — синхронный режим
	 * @returns void в UI-режиме, StructuredCommandResult при wait: true
	 */
	async runYAxUnit(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		const workspaceRoot = this.ensureWorkspace();
		if (!workspaceRoot) {
			if (opts?.wait === true) {
				return this.executionError('Откройте рабочую область с проектом 1С');
			}
			return;
		}

		const { profile, configPath } = await this.yaxunitRunConfig(opts);
		// --settings активного профиля подставляет planIntent; здесь — только явный
		// адрес ИБ из вызова MCP (перекрывает ИБ профиля), иначе пусто.
		const connectionArgs = await this.vrunner.getIbConnectionParam(opts?.ibConnection);
		const yaxCmd = getYAxUnitTestsCommandName();
		const startedAtMs = Date.now();
		const reportTarget = await this.resolveRunReportTarget('yaxunit', opts);
		await this.ensureReportDir('yaxunit', reportTarget);
		const result = await this.runIntent(
			{
				kind: 'test.yaxunit',
				configPath,
				ordinaryApp: profile.ordinaryApp,
				exitCodePath: profile.exitCodePath,
				additional: profile.additional,
				noWait: profile.noWait,
				common: connectionArgs,
			},
			opts, yaxCmd.title, undefined, yaxCmd.id,
			{ preface: await this.launchPreface(['yaxunit']) }
		);
		return this.withRunReport(result, 'yaxunit', startedAtMs, opts, reportTarget);
	}

	/**
	 * Собирает тестовые обработки из исходников в бинарники
	 *
	 * Выполняет vrunner compileepf tests/epf build/out/tests/epf:
	 * разобранные исходники тестовых обработок (tests/epf) собираются в .epf
	 * в каталог результатов сборки (build/out/tests/epf) — собранные артефакты
	 * не попадают в git. vrunner кэширует сборку и пересобирает только
	 * изменённые обработки.
	 *
	 * @param opts — опции выполнения; при wait: true — синхронный режим
	 * @returns void в UI-режиме, StructuredCommandResult при wait: true
	 */
	async buildTestEpf(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		const sourcesPath = await this.testProcessorsContainer();
		const binariesPath = path.join(this.vrunner.getOutPath(), BUILD_SUBDIRS.testsEpf);
		const ibConnectionParam = await this.vrunner.getIbConnectionParam();
		const buildEpfCmd = getBuildTestEpfCommandName();
		return this.runIntent(
			{ kind: 'epf.build', src: sourcesPath, out: binariesPath, common: ibConnectionParam },
			opts, buildEpfCmd.title, binariesPath, buildEpfCmd.id
		);
	}

	/**
	 * Разбирает бинарники тестовых обработок в исходники
	 *
	 * Выполняет vrunner decompileepf tests tests/epf:
	 * .epf из каталога тестов раскладываются в исходники (tests/epf) —
	 * удобно для первичного переноса существующих бинарных тестов под контроль версий.
	 *
	 * @param opts — опции выполнения; при wait: true — синхронный режим
	 * @returns void в UI-режиме, StructuredCommandResult при wait: true
	 */
	async decompileTestEpf(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		const sourcesPath = await this.testProcessorsContainer();
		const binariesPath = CONVENTIONAL_PATHS.tests;
		const ibConnectionParam = await this.vrunner.getIbConnectionParam();
		const decompileEpfCmd = getDecompileTestEpfCommandName();
		return this.runIntent(
			{ kind: 'epf.decompile', input: binariesPath, out: sourcesPath, common: ibConnectionParam },
			opts, decompileEpfCmd.title, sourcesPath, decompileEpfCmd.id
		);
	}

	/**
	 * Каталоги результатов из профиля. У файлового отчёта берётся его каталог.
	 *
	 * @param workspaceRoot - Корень workspace
	 * @returns Абсолютные пути существующих непустых каталогов
	 */
	private async declaredResultDirs(workspaceRoot: string): Promise<string[]> {
		const declared: Array<{ value: string; kind: 'file' | 'dir'; run?: string; junit?: boolean }> = [];
		const { settings, schema } = await this.vrunner.readActiveSettings();

		const reportsXunit = reportsXunitFromEnv(settings, schema);
		if (reportsXunit) {
			const junit = extractJUnitPathFromReportsXunit(reportsXunit);
			if (junit) {
				declared.push({ value: junit, kind: 'file', run: 'xunit', junit: true });
			}
			const allure = extractAllurePathFromReportsXunit(reportsXunit);
			if (allure) {
				declared.push({ value: allure, kind: 'file', run: 'xunit' });
			}
		}

		const syntaxJUnit = syntaxCheckJUnitPathFromEnv(settings, schema);
		if (syntaxJUnit) {
			declared.push({ value: syntaxJUnit, kind: 'file', run: 'syntax-check', junit: true });
		}
		for (const value of syntaxCheckAllurePathsFromEnv(settings, schema)) {
			declared.push({ value, kind: 'dir', run: 'syntax-check' });
		}

		const vaSettingsRel = vanessaSettingsPathFromEnv(settings, schema);
		if (vaSettingsRel) {
			const vaParams = await this.readJsonObject(resolveConfigPath(vaSettingsRel, workspaceRoot));
			if (vaParams) {
				for (const dir of vanessaResultDirs(vaParams, workspaceRoot)) {
					declared.push({ value: dir, kind: 'dir' });
				}
			}
		}

		const yaxunit = yaxunitSectionFromEnv(settings, schema);
		const yaxunitConfig = yaxunit.configPath
			? await this.readJsonObject(resolveConfigPath(yaxunit.configPath, workspaceRoot))
			: undefined;
		const yaxunitReport = typeof yaxunitConfig?.['reportPath'] === 'string' && yaxunitConfig['reportPath'].length > 0
			? yaxunitConfig['reportPath']
			: yaxunit.configPath ? undefined : yaxunit.report;
		if (yaxunitReport) {
			declared.push({ value: yaxunitReport, kind: 'file' });
		}

		const found: DeclaredResultDir[] = [];
		for (const { value, kind, run, junit } of declared) {
			const dir = kind === 'file'
				? path.dirname(resolveConfigPath(value, workspaceRoot))
				: resolveConfigPath(value, workspaceRoot);
			const names = await fs.readdir(dir).catch(() => undefined);
			if (names && names.length > 0) {
				found.push({ dir, run, junit });
			}
		}
		return uniqueResultDirs(found);
	}

	/**
	 * Получает пути к результатам тестов для Allure
	 *
	 * Каталоги из профиля и постоянные каталоги отчётов OneScript и 1bdd.
	 *
	 * @param workspaceRoot - Корень workspace
	 * @param outPath - Каталог результатов сборки
	 * @returns Массив путей к результатам тестов (относительно workspace)
	 */
	private async getAllureResultPaths(workspaceRoot: string, outPath: string): Promise<string[]> {
		const absoluteDirs = new Set<string>(await this.declaredResultDirs(workspaceRoot));
		for (const name of [BUILD_SUBDIRS.onescript, '1bdd']) {
			const dir = path.resolve(workspaceRoot, outPath, name);
			const names = await fs.readdir(dir).catch(() => undefined);
			if (names && names.length > 0) {
				absoluteDirs.add(dir);
			}
		}
		return [...absoluteDirs].map((dir) => path.relative(workspaceRoot, dir));
	}

	/**
	 * Формирует команду для генерации Allure отчета
	 *
	 * @param allurePath - Путь к исполняемому файлу allure
	 * @param resultPaths - Пути к результатам тестов
	 * @param outputPath - Путь для сохранения отчета
	 * @param shellType - Тип оболочки терминала
	 * @returns Строка команды для генерации отчета
	 */
	private buildAllureGenerateCommand(
		allurePath: string,
		resultPaths: string[],
		outputPath: string,
		shellType: ReturnType<typeof detectShellType>
	): string {
		const args = [
			'generate',
			...resultPaths,
			'-c',
			'-o',
			outputPath
		];
		return buildCommand(allurePath, args, shellType);
	}

	/**
	 * Формирует команду для открытия Allure отчета
	 *
	 * @param allurePath - Путь к исполняемому файлу allure
	 * @param reportPath - Путь к сгенерированному отчету
	 * @param shellType - Тип оболочки терминала
	 * @returns Строка команды для открытия отчета
	 */
	private buildAllureOpenCommand(
		allurePath: string,
		reportPath: string,
		shellType: ReturnType<typeof detectShellType>
	): string {
		return buildCommand(allurePath, ['open', reportPath], shellType);
	}

	/**
	 * Формирует Allure отчет из результатов тестирования
	 *
	 * Выполняет `allure generate` по каталогам из профиля. При ожидании возвращает путь к отчёту без запуска браузера.
	 *
	 * @returns Промис, который разрешается после запуска команд
	 */
	async generateAllureReport(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		const workspaceRoot = this.getExecutionCwd(opts);
		if (!workspaceRoot) {
			return this.missingWorkspace(opts);
		}

		const outPath = this.vrunner.getOutPath();
		const commandName = getAllureReportCommandName();
		const allureResultPaths = await this.getAllureResultPaths(workspaceRoot, outPath);
		if (allureResultPaths.length === 0) {
			const message = `Результаты тестов не найдены в «${outPath}». ` +
				'Сначала выполните прогон тестов (Vanessa, xUnit, YAxUnit или синтаксический контроль).';
			if (opts?.wait) {
				return this.executionError(message);
			}
			void vscode.window.showWarningMessage(message);
			return;
		}
		const outputPath = path.join(outPath, 'allure-report');
		let allurePath: string;
		try {
			allurePath = this.context
				? await ensureAllure(this.context, workspaceRoot)
				: this.vrunner.getAllurePath();
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			if (opts?.wait) {
				return this.executionError(`Не удалось подготовить Allure: ${message}`);
			}
			void showComponentError(`Не удалось подготовить Allure: ${message}`);
			return;
		}
		const javaHome = this.context ? await allureJavaHome(this.context, workspaceRoot) : undefined;
		const env = javaHome ? { JAVA_HOME: javaHome } : undefined;
		const generateArgs = ['generate', ...allureResultPaths, '-c', '-o', outputPath];
		if (opts?.wait) {
			const result = await runCancellableCommand(buildProcessCommand(allurePath, generateArgs), { cwd: workspaceRoot, env });
			return result.success ? { ...result, artifact: outputPath } : result;
		}
		if (this.vrunner.shouldUseTasks()) {
			// В удалённом окружении браузера рядом с allure нет: фиксируем порт,
			// чтобы открыть отчёт у пользователя через проброс
			const port = isRemoteEnvironment() ? await findFreePort(DEFAULT_ALLURE_PORT) : undefined;
			const openArgs = port === undefined
				? ['open', outputPath]
				: ['open', outputPath, '-h', 'localhost', '-p', String(port)];
			const command = joinCommands(
				[buildProcessCommand(allurePath, generateArgs), buildProcessCommand(allurePath, openArgs)],
				PROCESS_HOST_SHELL
			);
			await vscode.tasks.executeTask(createVRunnerTask({
				name: commandName.title,
				command,
				cwd: workspaceRoot,
				env,
				preface: await this.launchPreface(['vanessa', 'xunit', 'yaxunit', 'syntax-check']),
			}));
			if (port !== undefined) {
				await openLocalUrl(`http://localhost:${port}/`);
			}
			return;
		}

		const shellType = detectShellType();

		const generateCommand = this.buildAllureGenerateCommand(
			allurePath,
			allureResultPaths,
			outputPath,
			shellType
		);
		const openCommand = this.buildAllureOpenCommand(allurePath, outputPath, shellType);
		const fullCommand = joinCommands([generateCommand, openCommand], shellType);

		/* eslint-disable no-restricted-syntax -- execution.useTasks === false: терминал выбран пользователем */
		const terminal = vscode.window.createTerminal({
			name: commandName.title,
			cwd: workspaceRoot,
			env,
		});

		terminal.sendText(fullCommand);
		terminal.show();
		/* eslint-enable no-restricted-syntax */
	}
}
