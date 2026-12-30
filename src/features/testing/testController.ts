import * as vscode from 'vscode';
import * as path from 'node:path';
import * as fs from 'node:fs/promises';
import { VRunnerManager } from '../../shared/vrunnerManager';
import { runCancellableCommand, CancellableProcessResult } from '../../shared/cancellableProcess';
import { logger } from '../../shared/logger';
import { EdtCommandError } from '../edt/edtRunner';
import { signalCommandSucceeded } from '../tasks/taskFinishSignal';
import { TestFrameworkAdapter, RunUnit, AdapterRunPlan, AdapterRunStep, FileTreeLocation, type TestFrameworkId } from './frameworkAdapter';
import { DiscoveredFile } from './parsers/parserTypes';
import { frameworkRootId, fileItemId } from './testItemIds';
import {
	directoryNodeId,
	directoryNodeFsPath,
	directorySortKey,
	fileSortKey,
	caseSortKey
} from './treeLayout';
import { buildCaseDescriptors } from './caseResolver';
import { mapResults, KnownCase } from './testResultMapper';
import { parseJUnitXml, JUnitCase } from './parsers/junitParser';
import { parseCucumberJson } from './parsers/cucumberParser';
import { ReportTarget } from './projectTestConfig';
import { YaxunitSessions } from './yaxunitSession';
import { selectYaxunitModule } from './yaxunitModule';
import { RunQueue } from './runQueue';
import { routeReportCases, RoutableFile } from './batchRouter';
import { BUILD_SUBDIRS, DEFAULT_PATHS } from '../../shared/pathDefaults';
import { formatLaunchPreface } from './launchPreface';
import { hasProjectFile } from '../../shared/projectLayout';
import { projectConfiguration } from '../../shared/projectConfiguration';
import {
	currentRoot,
	runWithProject,
	sameProjectRoot,
	type ProjectScanRoot
} from '../../shared/workspaceProjects';
import { findProjectFiles, isOutsideScanRoot, projectScanRootOf } from '../artifacts/projectScan';
import { ensureWorkspaceTrusted } from '../../shared/workspaceTrust';
import { environmentLabel } from '../../shared/environments';
import { resolveOneScriptRunner, type OneScriptRunner } from './adapters/onescriptAdapter';
import { activeOnecDebugSession, ensureOnecDebugSession } from './debugTestRun';
import { finishVanessaRun, type VanessaMcpRun } from './vanessaMcpRun';
import { runPanelSession, startVanessaRun, vanessaCancellationMessage, vanessaRunControl } from './vanessaPanelSession';
import { vanessaSessionButton } from './vanessaSessionControls';
import { runsVanessaAutomation, vanessaRunnerPath, type OpenVanessaManager } from './vanessaSession';
import { isAtLeast, VRUNNER_FEATURES } from '../../shared/vrunnerVersion';
import type { StructuredCommandResult } from '../../shared/commandExecutionTypes';

const log = logger.scope('testing');

/** Раннер тестов OneScript проекта дерева: по нему выбираются пункты меню узлов. */
const ONESCRIPT_RUNNER_CONTEXT = '1c-platform-tools.test.onescriptRunner';

/**
 * Показывает раннер проекта в контексте окна.
 *
 * @param runner - Раннер или undefined, когда дерева нет
 */
function setOneScriptRunnerContext(runner: OneScriptRunner | undefined): void {
	void vscode.commands.executeCommand('setContext', ONESCRIPT_RUNNER_CONTEXT, runner);
}

/** Показывает кнопку YA вместе с корнем YAxUnit. Без набора действие недоступно. */
function setYaxunitSessionContext(enabled: boolean | undefined): void {
	const mode = enabled === undefined ? undefined : enabled ? 'on' : 'off';
	void vscode.commands.executeCommand('setContext', '1c-platform-tools.yaxunitSession', mode);
}

const runTag = new vscode.TestTag('1cpt:run');
const debugTag = new vscode.TestTag('1cpt:debug');
const oneUnitTag = new vscode.TestTag('1cpt:oneunit');

function fileOnly(id: TestFrameworkId, runner: OneScriptRunner): boolean {
	return id === 'xunit' || (id === 'onescript' && runner === '1testrunner');
}

function supportsOnecDebug(id: TestFrameworkId): boolean {
	return id === 'xunit' || id === 'yaxunit' || id === 'vanessa';
}

function onecDebugPaused(root: string): boolean {
	const frame = vscode.debug.activeStackItem;
	return !!frame && 'frameId' in frame && frame.session.id === activeOnecDebugSession(root)?.id;
}

/** VS Code определяет доступные действия по тегам самой строки, без наследования от родителя. */
function profileTags(id: TestFrameworkId, runner: OneScriptRunner, isCase = false): vscode.TestTag[] {
	const tags = [new vscode.TestTag(frameworkRootId(id))];
	if (isCase && fileOnly(id, runner)) {
		return tags;
	}
	tags.push(runTag);
	if (supportsOnecDebug(id)) {
		tags.push(debugTag);
	}
	if (id === 'onescript' && runner === 'oneunit') {
		tags.push(oneUnitTag);
	}
	return tags;
}

const oneUnitProfileTags = new Set(profileTags('onescript', 'oneunit').map(tag => tag.id));

function sourceTags(item: vscode.TestItem): vscode.TestTag[] {
	return item.tags.filter(tag => !oneUnitProfileTags.has(tag.id));
}

/**
 * Сегменты пути, исключаемые при поиске тестовых файлов
 *
 * Берутся из настройки test.exclude проекта (по аналогии с artifacts.exclude
 * и todo.exclude); .git исключается всегда.
 *
 * @param root - Корень проекта
 */
function getExcludeSegments(root: string): string[] {
	const configured = projectConfiguration(root).get<string[]>('test.exclude');
	const segments = Array.isArray(configured)
		? configured.filter((segment): segment is string => typeof segment === 'string' && segment.length > 0)
		: ['oscript_modules', 'build'];
	return [...new Set([...segments, '.git'])];
}

function sameRoot(left: string | undefined, right: string | undefined): boolean {
	return left === undefined || right === undefined ? left === right : sameProjectRoot(left, right);
}

/** Параметры {@link TestingController}. */
export interface TestingControllerOptions {
	yaxunit?: YaxunitSessions;
	/** Идентификатор контроллера панели тестирования. */
	id?: string;
	/** Каталоги, которые проекту не принадлежат. */
	scanRootOf?: (root: string) => Promise<ProjectScanRoot>;
}

/** Максимальный размер хвоста вывода в сообщении об ошибке запуска */
const ERROR_OUTPUT_TAIL_LENGTH = 4096;

/** Задержка дебаунса пересборки дерева (мс) — схлопывает массовые файловые события */
const REBUILD_DEBOUNCE_MS = 400;

type TestRunOutcome = 'passed' | 'failed' | 'skipped';

function testRunOutcome(result: CancellableProcessResult, cases: readonly JUnitCase[]): TestRunOutcome {
	if (!result.success || cases.some((item) => item.status === 'failed' || item.status === 'error')) {
		return 'failed';
	}
	return cases.some((item) => item.status === 'passed') ? 'passed' : 'skipped';
}

/**
 * Подсказка при падении прогона из-за отсутствующего раннера
 *
 * Типичная ситуация: зависимости проекта не установлены (пустой
 * oscript_modules/bin), раннер не найден ни локально, ни в PATH.
 */
function missingRunnerHint(result: { stdout: string; stderr: string; exitCode: number }): string {
	const output = result.stdout + result.stderr;
	const notFound =
		result.exitCode === 9009 ||
		result.exitCode === 127 ||
		/is not recognized|не является внутренней|command not found/i.test(output);
	if (!notFound) {
		return '';
	}
	return (
		'\nПохоже, раннер тестов не найден. Установите зависимости проекта ' +
		'(команда «Установить зависимости» или opm install --dev -l) ' +
		'либо укажите путь к раннеру в настройке test.path.onescriptRunner или test.path.onebdd.'
	);
}

/**
 * Подсказка при падении прогона из-за неустановленных зависимостей проекта
 *
 * oscript-раннер не находит библиотеку, которую #Использует тест, если
 * зависимости проекта не установлены — сообщение раннера «Библиотека не найдена:
 * 'irac'». Это общая проблема прогона (затрагивает все файлы), а не конкретного теста.
 */
function missingDependencyHint(result: { stdout: string; stderr: string }): string {
	const match = /Библиотека не найдена:?\s*['"«]?([\wа-яёА-ЯЁ.\-]+)/i.exec(result.stdout + result.stderr);
	if (!match) {
		return '';
	}
	return (
		`\nНе найдена библиотека «${match[1]}», которую используют тесты. ` +
		'Похоже, зависимости проекта не установлены. Выполните «Установить зависимости» ' +
		'(opm install --dev -l) и повторите прогон.'
	);
}

/**
 * Запись о тестовом файле в дереве
 */
interface FileEntry {
	item: vscode.TestItem;
	adapter: TestFrameworkAdapter;
	/**
	 * Разобрано ли содержимое файла (кейсы загружены в children)
	 *
	 * При обнаружении узел-файл создаётся пустым (resolved = false); кейсы
	 * парсятся лениво в resolveFile — при разворачивании, запуске или изменении.
	 */
	resolved: boolean;
}

/** Файл запроса: целиком или подмножество кейсов, с отбором по тегам OneUnit. */
interface RequestUnit {
	entry: FileEntry;
	/** Только выбранные элементы дерева. Имена для раннера могут совпадать у разных наборов параметров. */
	items: vscode.TestItem[];
	/** Имена выбранных кейсов; undefined — весь файл */
	caseNames?: string[];
	/** Теги OneUnit, которыми отобраны тесты файла */
	tags?: string[];
	/** Прогон в открытом сеансе Vanessa Automation */
	session?: OpenVanessaManager;
	/** Адрес сервера отладки для клиента этого прогона */
	debuggerUrl?: string;
}

/**
 * Выполняет шаг плана, который не запускает процесс.
 *
 * Результат приводится к виду процесса, чтобы обработка ошибок в прогоне
 * осталась одна на все виды шагов.
 *
 * @param step - Шаг с действием
 * @returns Результат в форме результата процесса
 */
async function runActionStep(step: AdapterRunStep): Promise<CancellableProcessResult> {
	try {
		await step.run?.();
		return { success: true, stdout: '', stderr: '', exitCode: 0, cancelled: false };
	} catch (error) {
		return {
			success: false,
			stdout: '',
			stderr: error instanceof Error ? error.message : String(error),
			exitCode: error instanceof EdtCommandError ? error.exitCode : 1,
			cancelled: false,
		};
	}
}

/**
 * Контроллер панели тестирования VS Code для тестов 1С
 *
 * Владеет vscode.TestController: строит дерево «фреймворк → файл → кейс»,
 * следит за файлами тестов и выполняет прогоны через адаптеры фреймворков.
 */
export class TestingController implements vscode.Disposable {
	private readonly controller: vscode.TestController;
	private readonly queue = new RunQueue();
	private readonly yaxunit?: YaxunitSessions;
	private readonly disposables: vscode.Disposable[] = [];
	private watchers: vscode.FileSystemWatcher[] = [];
	/** fileItemId → запись */
	private readonly files = new Map<string, FileEntry>();
	private oneScriptRunner: OneScriptRunner = '1testrunner';
	/**
	 * caseItemId → имя метода для точечного запуска (только когда отличается от label).
	 *
	 * Параметризованные кейсы («[ibcmd]») в отчёте зовутся отображаемым именем
	 * набора значений, а раннеру для `-m` нужна сама процедура. Матчинг результатов
	 * идёт по label, запуск — по этому имени.
	 */
	private readonly caseMethodNames = new Map<string, string>();
	/**
	 * caseItemId → имя группы (контейнера параметризованного теста).
	 *
	 * Различает одноимённые наборы значений разных процедур («[ibcmd]») при
	 * сопоставлении с отчётом (по вложенному testsuite) и показывается подписью в дереве.
	 */
	private readonly caseGroupNames = new Map<string, string>();
	/**
	 * fileItemId → заголовок файла из разбора: имя Функционала, модуль YAxUnit с расширением.
	 *
	 * Отчёт называет файл так, а не именем файла, — по заголовку кейсы общего
	 * отчёта раскладываются обратно по узлам-файлам.
	 */
	private readonly fileLabels = new Map<string, string>();
	private runCounter = 0;
	/** Таймер дебаунса пересборки */
	private rebuildTimer: ReturnType<typeof setTimeout> | undefined;
	/** Цепочка пересборок: гарантирует, что rebuild не выполняется конкурентно */
	private rebuildChain: Promise<void> = Promise.resolve();
	/** Число активных прогонов: пока > 0, структура дерева заморожена */
	private activeRuns = 0;
	/** Запрошен ли пересбор во время прогона (выполнится после его завершения) */
	private rebuildPending = false;
	/** Проект, для которого строится дерево */
	private projectRoot: string | undefined;
	/** Проект, чьи файлы сейчас в дереве */
	private treeRoot: string | undefined;
	private readonly scanRootOf: (root: string) => Promise<ProjectScanRoot>;

	constructor(
		private readonly adapters: TestFrameworkAdapter[],
		private readonly vrunner: VRunnerManager,
		private readonly isProjectRef: { current: boolean },
		options: TestingControllerOptions = {}
	) {
		this.projectRoot = currentRoot();
		this.yaxunit = options.yaxunit;
		if (this.yaxunit) {
			this.disposables.push(this.yaxunit, this.yaxunit.onDidChange(() => this.showLaunch()));
		}
		this.scanRootOf = options.scanRootOf ?? projectScanRootOf;
		this.controller = vscode.tests.createTestController(options.id ?? '1c-platform-tools-tests', '1С: Тесты');
		// Ручной Refresh выполняет пересборку и ждёт её (спиннер в панели)
		this.controller.refreshHandler = () => this.enqueueRebuild();
		// Ленивое раскрытие: при разворачивании узла-файла парсим его кейсы;
		// item === undefined — запрос корней (например, после перезагрузки окна)
		this.controller.resolveHandler = (item) => {
			if (!item) {
				return this.enqueueRebuild();
			}
			const entry = this.files.get(item.id);
			if (entry) {
				return this.resolveFile(entry);
			}
		};

		this.controller.createRunProfile(
			'Запуск',
			vscode.TestRunProfileKind.Run,
			(request, token) => this.runHandler(request, token),
			true,
			runTag
		);
		this.controller.createRunProfile(
			'Запуск по тегам OneUnit',
			vscode.TestRunProfileKind.Run,
			(request, token) => this.runHandler(request, token, (units, root) => this.selectByTags(units, root)),
			false,
			oneUnitTag
		);
		this.controller.createRunProfile(
			'Отладка',
			vscode.TestRunProfileKind.Debug,
			(request, token) => this.runHandler(request, token, undefined, true),
			true,
			debugTag
		);

		this.disposables.push(
			this.controller,
			this.vrunner.onDidChangeActiveEnvProfile(() => this.showLaunch()),
			this.vrunner.onDidChangeActiveEnvironment(() => this.showLaunch())
		);
	}

	/**
	 * Подпись корня: профиль у тестов через vanessa-runner и окружение проекта.
	 *
	 * @param adapter - Фреймворк корня
	 */
	private launchDescription(adapter: TestFrameworkAdapter): string | undefined {
		const root = this.treeRoot ?? this.projectRoot;
		if (root === undefined) {
			return undefined;
		}
		return runWithProject(root, () => {
			const { profile, environment } = this.vrunner.launchSummary();
			const hasEnvironment = environment.files.length > 0 || environment.id !== undefined;
			const state = adapter.id === 'yaxunit' ? this.yaxunit?.state(root) : undefined;
			if (state) {
				setYaxunitSessionContext(state.enabled);
			}
			const parts = [
				state?.description ?? '',
				adapter.usesVanessaRunner ? `профиль: ${profile.label}` : '',
				hasEnvironment ? `окружение: ${environmentLabel(environment.id, environment.files)}` : '',
			].filter(Boolean);
			return parts.length > 0 ? parts.join(', ') : undefined;
		});
	}

	/** Обновляет подпись профиля и окружения у корней дерева. */
	private showLaunch(): void {
		for (const adapter of this.adapters) {
			const item = this.controller.items.get(frameworkRootId(adapter.id));
			if (item) {
				item.description = this.launchDescription(adapter);
			}
		}
	}

	/**
	 * Настройки прогона и тесты, которые не начинаются.
	 *
	 * @param root - Корень проекта прогона
	 * @param units - Единицы прогона
	 * @returns Настройки для вывода, единицы к прогону и отказы
	 */
	private launchForRun(
		root: string,
		units: RequestUnit[]
	): Promise<{ header?: string; units: RequestUnit[]; refused: { unit: RequestUnit; problem: string }[] }> {
		return runWithProject(root, async () => {
			const profileProblem = this.vrunner.profileProblem();
			const environmentProblem = this.vrunner.environmentProblem();
			const allowed: RequestUnit[] = [];
			const refused: { unit: RequestUnit; problem: string }[] = [];
			for (const unit of units) {
				const problem = (unit.entry.adapter.usesVanessaRunner ? profileProblem : undefined) ?? environmentProblem;
				if (problem === undefined) {
					allowed.push(unit);
				} else {
					refused.push({ unit, problem });
				}
			}
			const frameworkIds = allowed
				.filter((unit) => unit.entry.adapter.usesVanessaRunner)
				.map((unit) => unit.entry.adapter.id);
			return {
				header: allowed.length ? await formatLaunchPreface(this.vrunner, root, frameworkIds) : undefined,
				units: allowed,
				refused,
			};
		});
	}

	/** Переключает обычный запуск на строке YAxUnit для текущего проекта и профиля. */
	public setYaxunitMode(enabled: boolean): void {
		const root = this.treeRoot;
		if (root && this.yaxunit && sameRoot(root, this.projectRoot) && ensureWorkspaceTrusted('прогон тестов')) {
			runWithProject(root, () => this.yaxunit?.setEnabled(root, enabled));
		}
	}

	/**
	 * @param root Проект вызова MCP, в том числе указанный через projectPath.
	 * @param modulePath Путь к Module.bsl.
	 * @param methods Выбранные процедуры.
	 * @returns Промис, который разрешается результатом общего с панелью прогона.
	 */
	public async runYaxunitSession(root: string, modulePath: string, methods?: string[]): Promise<StructuredCommandResult> {
		await this.rebuildChain;
		const uri = vscode.Uri.file(path.resolve(root, modulePath));
		const entry = sameRoot(root, this.treeRoot) && sameRoot(root, this.projectRoot)
			? this.files.get(fileItemId('yaxunit', uri.toString())) : undefined;
		const key = runWithProject(root, () => this.yaxunit?.key(root));
		this.activeRuns++;
		try {
			if (entry) {
				await this.resolveFile(entry, true);
			}
			const items = entry ? this.leafItems(entry.item).filter(item =>
				!methods || methods.includes(this.caseMethodNames.get(item.id) ?? item.label)) : [];
			const unit = entry && items.length ? { entry, items, caseNames: methods } : undefined;
			const run = unit ? this.controller.createTestRun(new vscode.TestRunRequest(items), 'YAxUnit (MCP)') : undefined;
			const cancellation = new vscode.CancellationTokenSource();
			try {
				return await this.queue.enqueue(() => runWithProject(root, () =>
					this.executeYaxunit(root, uri.fsPath, methods, key, run?.token ?? cancellation.token, run, unit)));
			} finally {
				run?.end();
				cancellation.dispose();
			}
		} finally {
			this.activeRuns--;
			this.flushPendingRebuild();
		}
	}

	private async executeYaxunit(
		root: string, file: string, methods: string[] | undefined, key: string | undefined, token: vscode.CancellationToken,
		run?: vscode.TestRun, unit?: RequestUnit
	): Promise<StructuredCommandResult> {
		const items = unit?.items ?? [];
		const output = (text: string) => run?.appendOutput(text.trimEnd().replace(/\r?\n/g, '\r\n') + '\r\n',
			undefined, items.length === 1 ? items[0] : undefined);
		try {
			const problem = this.vrunner.profileProblem() ?? this.vrunner.environmentProblem();
			if (problem) {
				throw new Error(problem);
			}
			for (const item of items) {
				run?.started(item);
			}
			const selected = await selectYaxunitModule(root, file, methods);
			const sessions = this.yaxunit;
			if (!sessions || sessions.key(root) !== key || token.isCancellationRequested) {
				throw new Error('Запуск YAxUnit отменён. Проверьте выбранный профиль.');
			}
			const { cases, source } = await this.vrunner.runOnThisMachine(() => sessions.run(root, selected, token, output));
			if (run && unit) {
				this.applyResults(run, unit, cases);
			}
			const failed = cases.filter(c => c.status === 'failed' || c.status === 'error');
			const passed = cases.filter(c => c.status === 'passed').length;
			const success = !failed.length && passed > 0;
			const stdout = 'YAxUnit · ' + passed + '/' + cases.length;
			return {
				success, exitCode: success ? 0 : 1, stdout,
				stderr: failed.map(c => c.name + ': ' + (c.message ?? c.status)).join('\n'),
				data: { source, modulePath: path.relative(root, file), total: cases.length, passed, cases },
			};
		} catch (error) {
			const stderr = error instanceof Error ? error.message : String(error);
			if (run && token.isCancellationRequested) {
				this.skipBeforeResult(run, items, stderr);
			} else if (run) {
				this.markErrored(run, items, stderr);
			}
			return { success: false, exitCode: 1, stdout: '', stderr };
		}
	}

	/** Корень проекта, для которого строится дерево */
	public get root(): string | undefined {
		return this.projectRoot;
	}

	/**
	 * Показывает запуск агента в том же дереве, не запуская сценарий повторно.
	 * При wait: false агент сразу получает runId и может работать с отладчиком.
	 */
	public async observeVanessaRun(request: VanessaMcpRun): Promise<StructuredCommandResult> {
		const { root, file, runId, scenario } = request;
		await this.rebuildChain;
		if (!this.treeRoot && sameRoot(root, this.projectRoot)) {
			await this.enqueueRebuild();
		}
		const entry = sameRoot(root, this.treeRoot) && sameRoot(root, this.projectRoot)
			? this.files.get(fileItemId('vanessa', vscode.Uri.file(file).toString()))
			: undefined;
		if (entry) {
			await this.resolveFile(entry);
		}
		const selected = scenario && entry ? this.leafItems(entry.item).find(item => item.label === scenario) : undefined;
		const tracked = entry && this.files.get(entry.item.id) === entry && (!scenario || selected) ? entry : undefined;
		if (request.wait) {
			return this.publishVanessaRun(request, tracked, selected);
		}
		if (tracked) {
			void this.publishVanessaRun(request, tracked, selected).catch(error => log.warn(String(error)));
		}
		const accepted = { runId, isRunning: true };
		return { success: true, exitCode: 0, stdout: JSON.stringify(accepted), stderr: '', data: accepted };
	}

	private async publishVanessaRun(
		request: VanessaMcpRun, entry?: FileEntry, selected?: vscode.TestItem
	): Promise<StructuredCommandResult> {
		const { root, runId } = request;
		const target = entry && (selected ?? entry.item);
		const run = target && this.controller.createTestRun(new vscode.TestRunRequest([target]), `VA (MCP) · ${target.label}`);
		const items = target ? this.leafItems(target) : [];
		if (run) {
			this.activeRuns++;
		}
		try {
			if (run) {
				run.appendOutput(`VA (MCP) · runId ${runId}\r\n`, undefined, items.length === 1 ? items[0] : undefined);
				for (const item of items) {
					run.started(item);
				}
			}
			const { result, cases, cancelled } = await finishVanessaRun(request, run?.token, () => onecDebugPaused(root));
			if (run && entry) {
				if (cancelled) {
					this.skipBeforeResult(run, items, await vanessaCancellationMessage(result.stdout, request.file, request.scenario));
				} else if (cases.length) {
					this.applyResults(run, { entry, items }, cases);
				} else {
					this.markErrored(run, items, 'Нет свежего отчёта VA. Проверьте настройки Cucumber JSON или jUnit.');
				}
			}
			return result;
		} catch (error) {
			if (run) {
				this.markErrored(run, items, error instanceof Error ? error.message : String(error));
			}
			throw error;
		} finally {
			if (run) {
				run.end();
				this.activeRuns--;
				this.flushPendingRebuild();
			}
		}
	}

	/**
	 * Отбор тестов OneScript по узлу дерева: файл набора, у кейса ещё его метод.
	 *
	 * У параметризованного кейса метод это процедура теста, а не имя набора значений.
	 *
	 * @param item - Узел дерева
	 * @returns Корень проекта дерева и отбор; undefined для узлов других фреймворков, каталогов и корня
	 */
	public oneScriptSelection(item: vscode.TestItem): { root: string; file: string; method?: string } | undefined {
		const root = this.treeRoot;
		if (!root) {
			return undefined;
		}
		const file = this.files.get(item.id);
		if (file) {
			return file.adapter.id === 'onescript' && file.item.uri ? { root, file: file.item.uri.fsPath } : undefined;
		}
		const parent = item.parent ? this.files.get(item.parent.id) : undefined;
		if (parent?.adapter.id !== 'onescript' || !parent.item.uri) {
			return undefined;
		}
		return { root, file: parent.item.uri.fsPath, method: this.caseMethodNames.get(item.id) ?? item.label };
	}

	/**
	 * Переключает дерево на другой проект
	 *
	 * @param root - Корень выбранного проекта
	 */
	public setProject(root: string | undefined): void {
		if (sameRoot(root, this.projectRoot)) {
			return;
		}
		this.projectRoot = root;
		this.scheduleRebuild();
	}

	/**
	 * Планирует пересборку дерева с дебаунсом
	 *
	 * Массовые файловые события (git checkout, переименование каталога)
	 * схлопываются в одну пересборку. Сами пересборки сериализованы
	 * через enqueueRebuild и никогда не выполняются конкурентно.
	 *
	 * Во время прогона дерево заморожено: пересбор откладывается до его
	 * завершения, иначе items.replace в rebuild сбрасывает дерево прямо под
	 * результатами и панель «прыгает».
	 */
	public scheduleRebuild(): void {
		if (this.activeRuns > 0) {
			this.rebuildPending = true;
			return;
		}
		if (this.rebuildTimer) {
			clearTimeout(this.rebuildTimer);
		}
		this.rebuildTimer = setTimeout(() => {
			this.rebuildTimer = undefined;
			void this.enqueueRebuild();
		}, REBUILD_DEBOUNCE_MS);
	}

	/**
	 * Ставит пересборку в очередь (сериализация против гонок конкурентного rebuild)
	 *
	 * Во время прогона пересбор откладывается (см. scheduleRebuild): защищает
	 * как от прямого вызова (ручной Refresh), так и от таймера дебаунса,
	 * сработавшего уже после старта прогона.
	 *
	 * @returns Промис завершения именно этой пересборки
	 */
	public enqueueRebuild(): Promise<void> {
		if (this.activeRuns > 0) {
			this.rebuildPending = true;
			return Promise.resolve();
		}
		const result = this.rebuildChain.then(() => this.rebuild());
		// Глушим ошибку в хвосте, чтобы цепочка продолжала жить
		this.rebuildChain = result.catch((error) => {
			log.error(`Пересборка дерева тестов не удалась: ${(error as Error).message}`);
		});
		return result;
	}

	/**
	 * Ставит мутацию дерева (upsert/remove одного файла) в общую цепочку
	 *
	 * Использует ту же цепочку, что и rebuild: события watcher и пересборка
	 * выполняются строго последовательно, без гонок на this.files/controller.
	 *
	 * Во время прогона структура дерева заморожена: мутацию не применяем,
	 * а лишь помечаем необходимость пересбора после завершения прогона.
	 */
	private enqueueMutation(mutation: () => Promise<void>): void {
		if (this.activeRuns > 0) {
			this.rebuildPending = true;
			return;
		}
		this.rebuildChain = this.rebuildChain.then(mutation).catch((error) => {
			log.warn(`Мутация дерева тестов не удалась: ${(error as Error).message}`);
		});
	}

	/**
	 * Полный пересбор дерева: повторное обнаружение файлов и пересоздание watcher'ов
	 *
	 * Не вызывать напрямую из обработчиков событий — используйте scheduleRebuild
	 * (дебаунс) или enqueueRebuild (сериализация).
	 */
	private async rebuild(): Promise<void> {
		// Если проект больше не 1С (или workspace закрыт) — единственный случай,
		// когда дерево обнуляется. Во всех остальных случаях обновляем дифом:
		// findFiles на большой конфигурации идёт ~1.5 с, и всё это время прежнее
		// дерево остаётся видимым (раньше items.replace([]) очищал его сразу).
		const root = this.projectRoot;
		if (
			!this.isProjectRef.current ||
			!root ||
			!projectConfiguration(root).get<boolean>('test.panelEnabled', true)
		) {
			this.clearTree();
			return;
		}

		await runWithProject(root, () => this.discover(root));
	}

	/**
	 * Обнаружение файлов проекта и диф дерева
	 *
	 * @param root - Корень проекта; адаптеры читают его как текущий корень
	 */
	private async discover(root: string): Promise<void> {
		const scanRoot = await this.scanRootOf(root);
		const excludeSegments = getExcludeSegments(root);
		const startedAt = Date.now();

		// Каждый (адаптер, glob) — отдельный поиск, поиски и классификацию
		// запускаем параллельно — БЕЗ мутаций дерева.
		// Дерево обновляется ниже единым последовательным дифом, чтобы пользователь
		// не видел «прыгающие» узлы во время refresh.
		const enabled = await Promise.all(this.adapters.map((adapter) => adapter.isEnabled()));
		const jobs = (
			await Promise.all(
				this.adapters
					.filter((_, index) => enabled[index])
					.map(async (adapter) => {
						const globs = await adapter.getIncludeGlobs();
						return globs.map((glob) => ({ adapter, glob }));
					})
			)
		).flat();

		const discovered = await Promise.all(
			jobs.map(async ({ adapter, glob }) => {
				const uris = await findProjectFiles(scanRoot, glob, excludeSegments);
				const classified = await Promise.all(
					uris.map(async (uri) => ({ uri, location: await this.classifyTestFile(adapter, uri, scanRoot) }))
				);
				return { adapter, glob, classified };
			})
		);

		if (!sameRoot(root, this.projectRoot)) {
			return;
		}

		// Диф-апдейт: новые/изменившиеся узлы upsert'ятся, исчезнувшие удаляются.
		// addFileNode идемпотентен — для существующей записи обновит лишь label/sort,
		// но сохранит и сам узел, и уже загруженные дети (resolved=true).
		this.disposeWatchers();

		// Дерево другого проекта собирается заново
		if (!sameRoot(root, this.treeRoot)) {
			this.files.clear();
			this.controller.items.replace([]);
			setYaxunitSessionContext(undefined);
			this.treeRoot = root;
		}
		const runner = resolveOneScriptRunner(root).kind;
		if (runner !== this.oneScriptRunner) {
			// При смене раннера заново определяем действия, в том числе у уже раскрытых методов.
			this.oneScriptRunner = runner;
			const refresh = (item: vscode.TestItem) => {
				const isCase = item.parent !== undefined && this.files.has(item.parent.id);
				item.tags = [...profileTags('onescript', runner, isCase), ...sourceTags(item)];
				item.children.forEach(refresh);
			};
			const branch = this.controller.items.get(frameworkRootId('onescript'));
			if (branch) {
				refresh(branch);
			}
		}
		setOneScriptRunnerContext(runner);

		const nextFileIds = new Set<string>();
		for (const { adapter, glob, classified } of discovered) {
			for (const { uri, location } of classified) {
				if (location) {
					nextFileIds.add(fileItemId(adapter.id, uri.toString()));
					this.addFileNode(adapter, location, uri);
				}
			}

			const watcher = vscode.workspace.createFileSystemWatcher(
				new vscode.RelativePattern(vscode.Uri.file(root), glob)
			);
			// Мутации дерева сериализуем через ту же цепочку, что и rebuild,
			// чтобы события watcher и пересборка не переплетались на this.files
			watcher.onDidCreate((uri) => this.enqueueFileMutation(root, () => this.registerFile(adapter, uri, scanRoot)));
			watcher.onDidChange((uri) => this.enqueueFileMutation(root, () => this.onFileChanged(adapter, uri, scanRoot)));
			watcher.onDidDelete((uri) => this.enqueueFileMutation(root, async () => this.removeFile(adapter, uri)));
			this.watchers.push(watcher);
		}

		// Удаляем файлы, которых больше нет (стёрты с диска или, для широкого glob,
		// перестали быть тестовыми). Снимок this.files обязателен — removeFile мутирует
		for (const entry of [...this.files.values()]) {
			if (!nextFileIds.has(entry.item.id) && entry.item.uri) {
				this.removeFile(entry.adapter, entry.item.uri);
			}
		}

		log.debug(`Дерево тестов построено: файлов ${this.files.size} за ${Date.now() - startedAt} мс`);
	}

	/**
	 * Полностью очищает дерево (используется только при потере проекта/workspace)
	 */
	private clearTree(): void {
		this.disposeWatchers();
		this.files.clear();
		this.controller.items.replace([]);
		this.treeRoot = undefined;
		setYaxunitSessionContext(undefined);
		setOneScriptRunnerContext(undefined);
	}

	/**
	 * Мутация по событию watcher проекта: выполняется с корнем этого проекта,
	 * пока в дереве его файлы
	 *
	 * @param root - Корень проекта watcher'а
	 * @param mutation - Изменение дерева
	 */
	private enqueueFileMutation(root: string, mutation: () => Promise<void>): void {
		this.enqueueMutation(async () => {
			if (sameRoot(root, this.treeRoot)) {
				await runWithProject(root, mutation);
			}
		});
	}

	/**
	 * Регистрирует/обновляет узел-файл в дереве (точечно, для событий watcher)
	 *
	 * Если файл не тестовый (исключён или не прошёл проверку широкого glob) —
	 * удаляет узел. Полный разбор кейсов всё равно откладывается до resolveFile.
	 */
	private async registerFile(adapter: TestFrameworkAdapter, uri: vscode.Uri, scanRoot: ProjectScanRoot): Promise<void> {
		const location = await this.classifyTestFile(adapter, uri, scanRoot);
		if (!location) {
			this.removeFile(adapter, uri);
			return;
		}
		this.addFileNode(adapter, location, uri);
	}

	/**
	 * Определяет, тестовый ли файл, и его положение в дереве (без мутаций дерева)
	 *
	 * Для большинства адаптеров содержимое не читается — glob сам признак теста.
	 * Адаптеры с широким glob (isTestFile, например YAxUnit) читаются здесь,
	 * чтобы отсеять нетестовые файлы (иначе дерево заполнят все общие модули);
	 * вызывается параллельно для всех файлов при пересборке.
	 *
	 * @returns Положение файла в дереве либо undefined, если файл не тестовый
	 */
	private async classifyTestFile(
		adapter: TestFrameworkAdapter,
		uri: vscode.Uri,
		scanRoot: ProjectScanRoot
	): Promise<FileTreeLocation | undefined> {
		if (isOutsideScanRoot(scanRoot, uri.fsPath, getExcludeSegments(scanRoot.root))) {
			return undefined;
		}

		if (adapter.isTestFile) {
			let content: string;
			try {
				const bytes = await vscode.workspace.fs.readFile(uri);
				content = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
			} catch (error) {
				log.warn(`Не удалось прочитать ${uri.fsPath}: ${(error as Error).message}`);
				return undefined;
			}
			if (!adapter.isTestFile(content)) {
				return undefined;
			}
		}

		return adapter.describeFileLocation(uri, scanRoot.root);
	}

	/**
	 * Добавляет (или обновляет) пустой узел-файл в дерево — без разбора содержимого
	 *
	 * Узел получает canResolveChildren = true; кейсы парсятся лениво в resolveFile
	 * (при разворачивании/запуске/изменении). Заголовок — из раскладки адаптера
	 * или имени файла. Только синхронные мутации дерева (вызывать последовательно).
	 */
	private addFileNode(
		adapter: TestFrameworkAdapter,
		location: FileTreeLocation,
		uri: vscode.Uri
	): void {
		const parent = this.ensureDirectoryChain(adapter, uri, location.segments);
		const id = fileItemId(adapter.id, uri.toString());
		const label = location.label ?? path.basename(uri.fsPath);
		let entry = this.files.get(id);

		if (!entry) {
			const item = this.controller.createTestItem(id, label, uri);
			item.tags = profileTags(adapter.id, this.oneScriptRunner);
			// Дети (кейсы) подгружаются лениво в resolveFile
			item.canResolveChildren = true;
			parent.children.add(item);
			entry = { item, adapter, resolved: false };
			this.files.set(id, entry);
		} else {
			entry.item.label = label;
		}
		// Ключ сортировки по пути: внутри каталога файлы идут после подкаталогов
		// и по имени (числовые префиксы задают порядок запуска), а плоский список
		// в Test Explorer повторяет обход дерева
		entry.item.sortText = fileSortKey(location.segments, label);
	}

	/**
	 * Разбирает файл и заполняет его кейсы (ядро ленивого резолвера)
	 *
	 * Вызывается при разворачивании узла (resolveHandler), перед запуском
	 * (resolveForRun) и при изменении содержимого (force). Идемпотентен:
	 * повторный вызов без force ничего не делает.
	 *
	 * @param entry - Запись файла в дереве
	 * @param force - Перечитать и пересобрать кейсы, даже если файл уже разобран
	 */
	private async resolveFile(entry: FileEntry, force = false): Promise<void> {
		if (entry.resolved && !force) {
			return;
		}
		const uri = entry.item.uri;
		if (!uri) {
			return;
		}

		entry.item.busy = true;
		try {
			let discovered: DiscoveredFile | undefined;
			try {
				const bytes = await vscode.workspace.fs.readFile(uri);
				const content = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
				discovered = entry.adapter.parseFile(content, uri);
			} catch (error) {
				log.warn(`Не удалось прочитать ${uri.fsPath}: ${(error as Error).message}`);
				discovered = undefined;
			}

			// Дерево могло быть пересобрано за время чтения — запись устарела,
			// её узел уже отсоединён; новый узел резолвится по запросу заново
			if (this.files.get(entry.item.id) !== entry) {
				return;
			}

			// Заголовок узла-файла остаётся именем файла — так в дереве сохраняется
			// порядок запуска по числовым префиксам, а имя не «прыгает» при
			// разворачивании. Строку объявления (например, «Функционал:» для
			// .feature) используем лишь для позиции гуттер-кнопки запуска.
			if (discovered?.labelLine !== undefined) {
				entry.item.range = new vscode.Range(discovered.labelLine, 0, discovered.labelLine, 0);
			}
			if (discovered?.label) {
				this.fileLabels.set(entry.item.id, discovered.label);
			} else {
				this.fileLabels.delete(entry.item.id);
			}

			const fileKey = entry.item.sortText ?? '';
			const descriptors = buildCaseDescriptors(entry.adapter.id, uri.toString(), discovered?.cases ?? []);
			const children = descriptors.map((descriptor) => {
				const child = this.controller.createTestItem(descriptor.id, descriptor.name, uri);
				child.range = new vscode.Range(descriptor.line, 0, descriptor.line, 0);
				// Префикс ключом файла: кейсы держатся под своим файлом и в плоском списке
				child.sortText = caseSortKey(fileKey, descriptor.sortText);
				child.tags = [
					...profileTags(entry.adapter.id, this.oneScriptRunner, true),
					...(descriptor.tags ?? []).map(tag => new vscode.TestTag(tag))
				];
				// Параметризованный кейс: запоминаем имя процедуры для точечного запуска
				if (descriptor.methodName && descriptor.methodName !== descriptor.name) {
					this.caseMethodNames.set(descriptor.id, descriptor.methodName);
				} else {
					this.caseMethodNames.delete(descriptor.id);
				}
				// Имя контейнера — подписью в дереве (различает одноимённые «[ibcmd]»)
				// и для сопоставления одноимённых кейсов по группе
				if (descriptor.groupName) {
					child.description = descriptor.groupName;
					this.caseGroupNames.set(descriptor.id, descriptor.groupName);
				} else {
					this.caseGroupNames.delete(descriptor.id);
				}
				return child;
			});
			entry.item.children.replace(children);
			entry.resolved = true;
			// Кейсы загружены — повторно резолвить не нужно (изменения ловит watcher)
			entry.item.canResolveChildren = false;
		} finally {
			entry.item.busy = false;
		}
	}

	/**
	 * Реакция на изменение содержимого файла
	 *
	 * Прошлые результаты затронутого файла помечаются устаревшими
	 * (invalidateTestResults): VS Code приглушает их сразу, не дожидаясь нового
	 * прогона. Затем гарантируется регистрация узла (для широкого glob — заодно
	 * отсев, если файл перестал быть тестовым) и перечитываются кейсы, если файл
	 * уже был разобран. Неразобранные узлы остаются ленивыми — перечитаются при
	 * разворачивании.
	 */
	private async onFileChanged(adapter: TestFrameworkAdapter, uri: vscode.Uri, scanRoot: ProjectScanRoot): Promise<void> {
		const id = fileItemId(adapter.id, uri.toString());
		const existing = this.files.get(id);
		if (existing) {
			this.controller.invalidateTestResults(existing.item);
		}
		await this.registerFile(adapter, uri, scanRoot);
		const entry = this.files.get(id);
		if (entry?.resolved) {
			await this.resolveFile(entry, true);
		}
	}

	/**
	 * Удаляет файл из дерева; опустевшие каталоги и корень фреймворка тоже удаляются
	 */
	private removeFile(adapter: TestFrameworkAdapter, uri: vscode.Uri): void {
		const id = fileItemId(adapter.id, uri.toString());
		const entry = this.files.get(id);
		if (!entry || !this.files.delete(id)) {
			return;
		}

		let current: vscode.TestItem | undefined = entry.item;
		while (current) {
			const parent: vscode.TestItem | undefined = current.parent;
			if (parent) {
				parent.children.delete(current.id);
				current = parent.children.size === 0 ? parent : undefined;
			} else {
				if (current.children.size === 0) {
					this.controller.items.delete(current.id);
					if (adapter.id === 'yaxunit') {
						setYaxunitSessionContext(undefined);
					}
				}
				current = undefined;
			}
		}
	}

	/**
	 * Возвращает (создавая при необходимости) цепочку узлов-каталогов
	 * между корнем фреймворка и файлом
	 *
	 * @param segments - Сегменты подкаталогов (например ['init'])
	 * @returns Родительский узел для файла
	 */
	private ensureDirectoryChain(
		adapter: TestFrameworkAdapter,
		fileUri: vscode.Uri,
		segments: string[]
	): vscode.TestItem {
		let parent = this.ensureRoot(adapter);
		if (segments.length === 0) {
			return parent;
		}

		// URI каталогов строим от каталога файла вверх, чтобы клик по узлу
		// открывал каталог в проводнике
		for (let i = 0; i < segments.length; i++) {
			const id = directoryNodeId(adapter.id, segments.slice(0, i + 1));
			let dirItem = parent.children.get(id);
			if (!dirItem) {
				const dirFsPath = directoryNodeFsPath(fileUri.fsPath, segments.length, i);
				dirItem = this.controller.createTestItem(id, segments[i], vscode.Uri.file(dirFsPath));
				dirItem.tags = profileTags(adapter.id, this.oneScriptRunner);
				// Ключ сортировки по пути: каталог идёт перед файлами того же
				// родителя, а его поддерево — единым блоком в плоском списке
				dirItem.sortText = directorySortKey(segments.slice(0, i + 1));
				parent.children.add(dirItem);
			}
			parent = dirItem;
		}
		return parent;
	}

	/**
	 * Возвращает (создавая при необходимости) корневой узел фреймворка
	 */
	private ensureRoot(adapter: TestFrameworkAdapter): vscode.TestItem {
		const id = frameworkRootId(adapter.id);
		let root = this.controller.items.get(id);
		if (!root) {
			root = this.controller.createTestItem(id, adapter.label);
			root.tags = profileTags(adapter.id, this.oneScriptRunner);
			root.description = this.launchDescription(adapter);
			this.controller.items.add(root);
		}
		return root;
	}

	/**
	 * Обработчик запуска из Test Explorer
	 *
	 * Группирует выбранные элементы по файлам и ставит прогон в очередь
	 * (прогоны последовательны — одна информационная база). Прогон идёт в
	 * проекте, чьи файлы в дереве на момент запуска.
	 */
	private async runHandler(
		request: vscode.TestRunRequest,
		token: vscode.CancellationToken,
		select?: (units: RequestUnit[], root: string) => Promise<RequestUnit[] | undefined>,
		debug = false
	): Promise<void> {
		const root = this.treeRoot;
		if (!root) {
			return;
		}
		// Тесты исполняются раннером из папки проекта
		if (!ensureWorkspaceTrusted('прогон тестов')) {
			return;
		}
		// Замораживаем структуру дерева на всё время обработки запроса, включая
		// ленивый резолв запрошенных файлов: файловые события (как от самого
		// прогона — сборка обработок, запись отчётов, — так и сторонние) не
		// должны пересобирать дерево под результатами. Накопленный пересбор
		// выполнится после завершения (flushPendingRebuild).
		this.activeRuns += 1;
		try {
			// Лениво обнаруженные узлы-файлы могут быть ещё не разобраны: резолвим
			// детей для всех запрошенных файлов, чтобы прогон видел кейсы
			await this.resolveForRun(request);

			// Команда отладки всех тестов может прийти без списка выбранных узлов.
			const collected = this.collectRunUnits(request).filter(unit => !debug || supportsOnecDebug(unit.entry.adapter.id));
			const units = select ? await select(collected, root) : collected;
			if (units === undefined || units.length === 0) {
				return;
			}

			const run = this.controller.createTestRun(request);

			const launch = await this.launchForRun(root, units);
			const single = units.length === 1 && units[0].entry.adapter.id === 'yaxunit' ? units[0] : undefined;
			// Набор и отладка сохраняют обычный запуск. В сеанс уходит только явно выбранный модуль или его методы.
			const sessionKey = !debug && single && request.include?.length && request.include.every(item =>
				item.id === single.entry.item.id || single.items.some(test => test.id === item.id))
				? runWithProject(root, () => this.yaxunit?.state(root).enabled ? this.yaxunit.key(root) : undefined)
				: undefined;
			// Тесты запускает движок проекта: ниже ВерсияСреды он предупреждает, но не мешает.
			// vanessa-runner в Docker работает движком образа, а не этой машины
			const local = launch.units.some((unit) => !unit.entry.adapter.usesVanessaRunner);
			void runWithProject(root, async () => {
				if (launch.units.length > 0 && (local || !(await this.vrunner.shouldUseDocker()))) {
					await this.vrunner.warnIfEngineUnfit();
				}
			});
			for (const { unit, problem } of launch.refused) {
				this.markErrored(run, unit.items, problem);
			}
			if (launch.units.length === 0) {
				run.end();
				return;
			}
			if (launch.header) {
				const item = launch.units.length === 1 && launch.units[0].items.length === 1 ? launch.units[0].items[0] : undefined;
				run.appendOutput(`${launch.header.replace(/\r?\n/g, '\r\n')}\r\n\r\n`, undefined, item);
				log.info(launch.header);
			}

			for (const unit of launch.units) {
				for (const item of unit.items) {
					run.enqueued(item);
				}
			}

			await this.queue.enqueue(() =>
				runWithProject(root, async () => {
					let passed = false;
					try {
						if (token.isCancellationRequested || !await this.prepareRun(root, launch.units, run, debug)) {
							return;
						}
						if (single && sessionKey && single.entry.item.uri) {
							passed = (await this.executeYaxunit(root, single.entry.item.uri.fsPath, single.caseNames,
								sessionKey, token, run, single)).success;
						} else {
							passed = await this.runUnits(run, launch.units, token, root);
						}
					} catch (error) {
						const message = error instanceof Error ? error.message : String(error);
						this.dropUnits(run, launch.units, [...launch.units], message);
					} finally {
						run.end();
					}
					if (passed && launch.refused.length === 0 && !token.isCancellationRequested) {
						signalCommandSucceeded();
					}
				})
			);
		} finally {
			this.activeRuns -= 1;
			this.flushPendingRebuild();
		}
	}

	/**
	 * Выполняет единицы запроса: батчит полнофайловые прогоны адаптеров,
	 * умеющих прогнать несколько файлов одним процессом, остальное — поштучно
	 *
	 * Батч (один холодный старт раннера вместо N) применяется к ≥2 полнофайловым
	 * единицам одного адаптера без подмножества кейсов. Группируем по каталогу:
	 * файлы одной папки совместимы в одном процессе, а разнородные категории
	 * (например, unit и e2e) не валят друг друга конфликтом регистрации наборов.
	 * Прогон подмножества кейсов и адаптеры без батча идут прежним поштучным путём.
	 * Если адаптер вернул undefined-план (батч недоступен) или батч не дал отчёта,
	 * файлы группы прогоняются поштучно.
	 */
	private async runUnits(
		run: vscode.TestRun,
		units: RequestUnit[],
		token: vscode.CancellationToken,
		root: string
	): Promise<boolean> {
		const batches = new Map<string, RequestUnit[]>();
		const individual: RequestUnit[] = [];
		const outcomes: TestRunOutcome[] = [];

		for (const unit of units) {
			const uri = unit.entry.item.uri;
			if (!unit.caseNames && !unit.session && unit.entry.adapter.buildBatchRunPlan && uri) {
				const groupKey = unit.entry.adapter.batchGroupKey?.(uri) ?? path.dirname(uri.fsPath);
				const key = `${unit.entry.adapter.id} ${groupKey}`;
				const group = batches.get(key);
				if (group) {
					group.push(unit);
				} else {
					batches.set(key, [unit]);
				}
			} else {
				individual.push(unit);
			}
		}

		for (const group of batches.values()) {
			if (token.isCancellationRequested) {
				return false;
			}
			// Один файл проще и не дешевле прогнать обычным путём (без раскладки общего отчёта)
			const outcome = group.length < 2 ? 'fallback' : await this.runBatch(run, group, token, root);
			if (outcome === 'fallback') {
				individual.push(...group);
			} else {
				outcomes.push(outcome);
			}
		}

		for (const unit of individual) {
			if (token.isCancellationRequested) {
				return false;
			}
			outcomes.push(await this.runUnit(run, unit, token, root));
		}
		return outcomes.includes('passed') && !outcomes.includes('failed');
	}

	/**
	 * Все известные дереву файлы одного адаптера.
	 *
	 * По ним адаптер решает, покрывает ли выбор набор целиком: от этого
	 * зависит, можно ли обойтись одним сеансом.
	 *
	 * @param adapter - Адаптер фреймворка
	 * @returns URI обнаруженных файлов
	 */
	private discoveredFilesOf(adapter: TestFrameworkAdapter): vscode.Uri[] {
		const found: vscode.Uri[] = [];
		for (const entry of this.files.values()) {
			if (entry.adapter.id === adapter.id && entry.item.uri) {
				found.push(entry.item.uri);
			}
		}
		return found;
	}

	/**
	 * Прогоняет несколько файлов одним процессом и раскладывает общий отчёт по файлам.
	 * @returns Исход батча или 'fallback', когда файлы нужно прогнать поштучно
	 */
	private async runBatch(
		run: vscode.TestRun,
		units: RequestUnit[],
		token: vscode.CancellationToken,
		root: string
	): Promise<TestRunOutcome | 'fallback'> {
		const adapter = units[0].entry.adapter;
		const entries = units.map((unit) => unit.entry);
		const allLeaves = units.flatMap(unit => unit.items);

		const runUnits: RunUnit[] = [];
		for (const unit of units) {
			if (!unit.entry.item.uri) {
				this.markErrored(run, allLeaves, 'У элемента теста нет привязанного файла');
				return 'failed';
			}
			runUnits.push(this.toRunUnit(unit));
		}

		let reportDir = '';
		if (adapter.usesReportDir !== false) {
			const created = await this.createReportDir(adapter.id, root);
			if (!created) {
				this.markErrored(run, allLeaves, 'Не удалось создать каталог отчёта прогона');
				return 'failed';
			}
			reportDir = created;
		}

		let plan: AdapterRunPlan | undefined;
		let result: CancellableProcessResult;
		try {
			const discovered = this.discoveredFilesOf(adapter);
			plan = await adapter.buildBatchRunPlan!(runUnits, reportDir, discovered);
			if (!plan) {
				await this.cleanupReportDir(reportDir);
				return 'fallback';
			}

			if (plan.reportTarget) {
				await this.ensureConfiguredReportDir(plan.reportTarget, adapter.id);
				await this.clearReportTarget(plan.reportTarget);
			}

			// Вывод общий (один процесс на все файлы) — привязываем к прогону, не к узлу
			const onOutput = (chunk: string) => run.appendOutput(chunk.replaceAll(/(?<!\r)\n/g, '\r\n'));

			for (const item of allLeaves) {
				run.started(item);
			}

			for (const step of plan.prepare ?? []) {
				if (token.isCancellationRequested) {
					await this.cleanupReportDir(reportDir);
					return 'failed';
				}
				run.appendOutput(`--- ${step.title} ---\r\n`);
				const stepResult = step.tool === 'action'
					? await runActionStep(step)
					: await this.executeStep(step.tool, step.args, plan.env, token, onOutput, root);
				if (stepResult.cancelled) {
					await this.cleanupReportDir(reportDir);
					return 'failed';
				}
				if (!stepResult.success) {
					const tail = (stepResult.stdout + '\n' + stepResult.stderr).slice(-ERROR_OUTPUT_TAIL_LENGTH);
					this.markErrored(
						run,
						allLeaves,
						`Шаг «${step.title}» завершился с кодом ${stepResult.exitCode}.\n${tail}`
					);
					await this.cleanupReportDir(reportDir);
					return 'failed';
				}
			}

			result = await this.executeStep(plan.tool, plan.args, plan.env, token, onOutput, root);
		} catch (error) {
			this.markErrored(run, allLeaves, `Ошибка запуска: ${(error as Error).message}`);
			await this.cleanupReportDir(reportDir);
			return 'failed';
		}

		if (result.cancelled) {
			await this.cleanupReportDir(reportDir);
			return 'failed';
		}

		const target: ReportTarget = plan.reportTarget ?? { format: 'junit', path: reportDir };
		let junitCases = await this.readReports(target);
		if (junitCases && adapter.transformReportCases) {
			junitCases = adapter.transformReportCases(junitCases);
		}

		if (junitCases === undefined || junitCases.length === 0) {
			const tail = (result.stdout + '\n' + result.stderr).slice(-ERROR_OUTPUT_TAIL_LENGTH);
			const planHint = plan.noReportHint ? `\n${plan.noReportHint}` : '';
			// Батч применяется только там, где раннер выполняет набор целиком, —
			// поштучный прогон упёрся бы в ту же причину
			this.markErrored(
				run,
				allLeaves,
				`Прогон завершился без отчёта (код возврата ${result.exitCode}).` +
					`${planHint}${missingRunnerHint(result)}${missingDependencyHint(result)}\n${tail}`
			);
			await this.cleanupReportDir(reportDir);
			return 'failed';
		}

		// Раскладываем общий отчёт по файлам (по атрибуту file/classname кейса)
		const routable: RoutableFile[] = entries.map((entry) => ({
			id: entry.item.id,
			fsPath: entry.item.uri!.fsPath,
			label: this.fileLabels.get(entry.item.id)
		}));
		const { byFile, unrouted } = routeReportCases(junitCases, routable);

		for (const unit of units) {
			// Раскладка не дала кейсов файлу (нестандартный формат отчёта) — запасной путь:
			// сопоставляем по именам то, что не разошлось по файлам. Кейсы других файлов
			// сюда не попадают, иначе одноимённый тест получил бы чужой результат
			this.applyResults(run, unit, byFile.get(unit.entry.item.id) ?? unrouted, true);
		}

		// unrouted логируем только если он не «съест» весь отчёт запасным путём выше
		if (byFile.size > 0) {
			for (const orphan of unrouted) {
				run.appendOutput(
					`\r\n[предупреждение] testcase «${orphan.name}» (${orphan.status}) не сопоставлен ни с одним файлом\r\n`
				);
			}
		}

		await this.cleanupReportDir(reportDir);
		return testRunOutcome(result, junitCases);
	}

	/**
	 * Резолвит детей всех файлов, затронутых запросом запуска
	 *
	 * Корень/каталог раскрываются до файлов; кейс пропускается (его файл уже
	 * разобран, раз кейс существует). Без этого запуск нераскрытого файла видел
	 * бы пустой список кейсов.
	 */
	private async resolveForRun(request: vscode.TestRunRequest): Promise<void> {
		const seen = new Set<string>();
		const targets: FileEntry[] = [];

		const visit = (item: vscode.TestItem) => {
			const entry = this.files.get(item.id);
			if (entry) {
				if (!seen.has(entry.item.id)) {
					seen.add(entry.item.id);
					targets.push(entry);
				}
				return;
			}
			// Кейс: его родитель-файл уже разобран (иначе кейса бы не было)
			if (item.parent && this.files.has(item.parent.id)) {
				return;
			}
			item.children.forEach((child) => visit(child));
		};

		const included = request.include ?? [...this.controller.items].map(([, item]) => item);
		for (const item of included) {
			visit(item);
		}

		await Promise.all(targets.map((entry) => this.resolveFile(entry)));
	}

	/**
	 * Выполняет отложенный во время прогона пересбор дерева
	 *
	 * Вызывается после завершения каждого прогона; реальная пересборка
	 * запускается только когда активных прогонов не осталось.
	 */
	private flushPendingRebuild(): void {
		if (this.activeRuns > 0 || !this.rebuildPending) {
			return;
		}
		this.rebuildPending = false;
		this.scheduleRebuild();
	}

	/**
	 * Отбор тестов OneScript по тегам OneUnit: теги выбираются из тех, что есть у
	 * тестов запроса, раннер получает их ключом `-t`. Тесты других фреймворков в
	 * такой прогон не идут.
	 *
	 * @param units - Файлы запроса
	 * @param root - Корень проекта прогона
	 * @returns Файлы с тестами выбранных тегов либо undefined, если прогона не будет
	 */
	private async selectByTags(units: RequestUnit[], root: string): Promise<RequestUnit[] | undefined> {
		const oneScript = units.filter((unit) => unit.entry.adapter.id === 'onescript');
		if (oneScript.length === 0) {
			void vscode.window.showInformationMessage('По тегам запускаются тесты OneScript.');
			return undefined;
		}
		if (resolveOneScriptRunner(root).kind !== 'oneunit') {
			void vscode.window.showWarningMessage('Теги отбирает OneUnit, а в проекте выбран 1testrunner: настройка test.onescriptRunner.');
			return undefined;
		}
		const available = [...new Set(oneScript.flatMap(unit => unit.items)
			.flatMap(item => sourceTags(item).map(tag => tag.id)))].sort((left, right) => left.localeCompare(right));
		if (available.length === 0) {
			void vscode.window.showInformationMessage('У выбранных тестов нет тегов &Тег.');
			return undefined;
		}
		const picked = await vscode.window.showQuickPick(
			available.map((label) => ({ label })),
			{ canPickMany: true, title: 'Запуск по тегам OneUnit', placeHolder: 'Теги тестов' }
		);
		if (!picked || picked.length === 0) {
			return undefined;
		}
		const tags = picked.map((item) => item.label);
		return oneScript
			.map(unit => ({ ...unit, tags, items: unit.items.filter(item => sourceTags(item).some(tag => tags.includes(tag.id))) }))
			.filter(unit => unit.items.length > 0);
	}

	/**
	 * Собирает единицы запуска из запроса: корень/каталог → все файлы внутри,
	 * файл → файл, кейс → родительский файл с подмножеством кейсов
	 */
	private collectRunUnits(
		request: vscode.TestRunRequest
	): RequestUnit[] {
		const excluded = new Set(request.exclude?.map((item) => item.id) ?? []);
		const byFile = new Map<FileEntry, Set<string> | undefined>();
		const addFile = (entry: FileEntry, item?: vscode.TestItem) => {
			if (excluded.has(entry.item.id)) {
				return;
			}
			if (!item) {
				// Явный выбор файла шире выбора отдельных методов.
				byFile.set(entry, undefined);
			} else if (!byFile.has(entry)) {
				byFile.set(entry, new Set([item.id]));
			} else {
				byFile.get(entry)?.add(item.id);
			}
		};

		// Рекурсивный обход: корни фреймворков и каталоги спускаются до файлов
		const visit = (item: vscode.TestItem) => {
			if (excluded.has(item.id)) {
				return;
			}

			const fileEntry = this.files.get(item.id);
			if (fileEntry) {
				addFile(fileEntry);
				return;
			}

			if (item.parent) {
				const parentEntry = this.files.get(item.parent.id);
				if (parentEntry) {
					addFile(parentEntry, item);
					return;
				}
			}

			item.children.forEach((child) => visit(child));
		};

		const included = request.include ?? [...this.controller.items].map(([, item]) => item);
		for (const item of included) {
			visit(item);
		}

		const units: RequestUnit[] = [];
		for (const [entry, ids] of byFile) {
			const leaves = this.leafItems(entry.item);
			// Повтор из истории или запуск упавших может передать метод. Раннер выполнит весь файл.
			if (fileOnly(entry.adapter.id, this.oneScriptRunner)) {
				units.push({ entry, items: leaves });
				continue;
			}
			const items = leaves.filter(item => !excluded.has(item.id) && (!ids || ids.has(item.id)));
			if (!items.length) {
				continue;
			}
			const caseNames = ids || items.length < leaves.length
				? [...new Set(items.map(item => this.caseMethodNames.get(item.id) ?? item.label))]
				: undefined;
			units.push({ entry, items, caseNames });
		}
		return units;
	}

	/**
	 * Единица адаптера из единицы запроса.
	 *
	 * @param unit - Файл запроса
	 */
	private toRunUnit(unit: RequestUnit): RunUnit {
		const fileUri = unit.entry.item.uri;
		if (!fileUri) {
			throw new Error('У элемента теста нет привязанного файла');
		}
		return {
			fileUri,
			...(unit.caseNames ? { caseNames: unit.caseNames } : {}),
			...(unit.tags ? { tags: unit.tags } : {}),
			...(unit.session ? { session: unit.session } : {}),
			...(unit.debuggerUrl ? { debuggerUrl: unit.debuggerUrl } : {}),
		};
	}

	/**
	 * Подключает прогон к отладке 1С: Vanessa через сеанс, xUnit и YAxUnit своим клиентом.
	 *
	 * Тесты, которые к отладке не подключились, из списка прогона убираются.
	 *
	 * @param root - Корень проекта
	 * @param units - Единицы прогона, список меняется
	 * @param run - Прогон панели
	 * @returns false, если запускать больше нечего
	 */
	private async prepareRun(root: string, units: RequestUnit[], run: vscode.TestRun, debug: boolean): Promise<boolean> {
		const onec = units.filter(unit => supportsOnecDebug(unit.entry.adapter.id));
		if (onec.length === 0) {
			return true;
		}
		const connection = debug ? await ensureOnecDebugSession(root) : undefined;
		if (connection && 'problem' in connection) {
			this.skipBeforeResult(run, onec.flatMap(unit => unit.items), connection.problem);
			return false;
		}
		const url = connection?.url;
		for (const unit of onec) {
			if (unit.entry.adapter.id === 'vanessa') {
				continue;
			}
			unit.debuggerUrl = url;
		}
		const vanessa = onec.filter((unit) => unit.entry.adapter.id === 'vanessa');
		if (vanessa.length === 0) {
			return true;
		}
		if (!debug) {
			const { settings, schema } = await this.vrunner.readActiveSettings();
			const version = await this.vrunner.getVRunnerVersion();
			if (!version || !isAtLeast(version, VRUNNER_FEATURES.vanessaSession)
				|| !runsVanessaAutomation(vanessaRunnerPath(settings, schema, this.vrunner.launchEnv()))) {
				this.dropUnits(run, units, vanessa.filter((unit) => unit.caseNames?.length),
					'Для запуска одного сценария выберите Vanessa Automation и vanessa-runner 3.1 или новее. Целиком файл можно запустить с его строки.');
				return units.length > 0;
			}
			if (!await this.vrunner.shouldUseDocker()) {
				const manager = await vanessaSessionButton.forTestRun(this.vrunner);
				for (const unit of vanessa) {
					unit.session = manager;
				}
			}
			return true;
		}
		const started = await vscode.commands.executeCommand<StructuredCommandResult | void>(
			'1c-platform-tools.test.vanessaSessionStart',
			{ wait: true, testDebuggerUrl: url }
		);
		const stdout = started && typeof started === 'object' ? started.stdout : '';
		const stderr = started && typeof started === 'object' ? started.stderr : '';
		const data = started?.success ? started.data as { endpoint?: string; vanessaSettings?: string; debuggerUrl?: string } | undefined : undefined;
		if (!data?.endpoint || !data.vanessaSettings || (url && data.debuggerUrl !== url)) {
			this.dropUnits(run, units, vanessa, (stderr || stdout || 'Сеанс VA не готов к запуску.').trim());
			return units.length > 0;
		}
		for (const unit of vanessa) {
			unit.session = { endpoint: data.endpoint, settingsFile: data.vanessaSettings };
		}
		if (stdout.trim() !== '') {
			run.appendOutput(`${stdout.replaceAll(/(?<!\r)\n/g, '\r\n')}\r\n`);
		}
		return true;
	}

	/**
	 * Помечает единицы ошибкой и убирает их из прогона.
	 *
	 * @param run - Прогон панели
	 * @param units - Весь список прогона
	 * @param failed - Единицы, которые не запускаются
	 * @param message - Текст ошибки
	 */
	private dropUnits(run: vscode.TestRun, units: RequestUnit[], failed: RequestUnit[], message: string): void {
		const failedIds = new Set(failed.map((unit) => unit.entry.item.id));
		for (const unit of failed) {
			this.markErrored(run, unit.items, message);
		}
		const kept = units.filter((unit) => !failedIds.has(unit.entry.item.id));
		units.splice(0, units.length, ...kept);
	}

	/**
	 * Выполняет прогон одной единицы запуска и раскладывает результаты
	 */
	private async runUnit(
		run: vscode.TestRun,
		unit: RequestUnit,
		token: vscode.CancellationToken,
		root: string
	): Promise<TestRunOutcome> {
		const { entry } = unit;
		const adapter = entry.adapter;
		const leaves = unit.items;
		const outputItem = leaves.length === 1 ? leaves[0] : undefined;

		for (const item of leaves) {
			run.started(item);
		}

		const fileUri = entry.item.uri;
		if (!fileUri) {
			this.markErrored(run, leaves, 'У элемента теста нет привязанного файла');
			return 'failed';
		}

		// Временный scratch-каталог нужен не всем адаптерам (OneScript/1bdd
		// пишут в свои постоянные каталоги и задают reportTarget сами)
		let reportDir = '';
		if (adapter.usesReportDir !== false) {
			const created = await this.createReportDir(adapter.id, root);
			if (!created) {
				this.markErrored(run, leaves, 'Не удалось создать каталог отчёта прогона');
				return 'failed';
			}
			reportDir = created;
		}

		try {
			const runUnit = this.toRunUnit(unit);
			const plan = await adapter.buildRunPlan(runUnit, reportDir);

			// Вывод одиночного запуска доступен прямо из строки теста.
			const onOutput = (chunk: string) =>
				run.appendOutput(chunk.replaceAll(/(?<!\r)\n/g, '\r\n'), undefined, outputItem);

			// Подготовительные шаги (например, сборка тестовой обработки)
			for (const step of plan.prepare ?? []) {
				if (token.isCancellationRequested) {
					return 'failed';
				}
				run.appendOutput(`--- ${step.title} ---\r\n`, undefined, outputItem);
				const stepResult = step.tool === 'action'
					? await runActionStep(step)
					: await this.executeStep(step.tool, step.args, plan.env, token, onOutput, root);
				if (stepResult.cancelled) {
					return 'failed';
				}
				if (!stepResult.success) {
					const tail = (stepResult.stdout + '\n' + stepResult.stderr).slice(-ERROR_OUTPUT_TAIL_LENGTH);
					this.markErrored(
						run,
						leaves,
						`Шаг «${step.title}» завершился с кодом ${stepResult.exitCode}.\n${tail}`
					);
					return 'failed';
				}
			}

			const target: ReportTarget = plan.reportTarget ?? { format: 'junit', path: reportDir };
			const cases: JUnitCase[] = [];
			const outcomes: TestRunOutcome[] = [];
			if (plan.reportTarget) {
				await this.ensureConfiguredReportDir(plan.reportTarget, adapter.id);
			}
			const session = plan.sessionControl;
			for (const scenario of session?.scenarios ?? [undefined]) {
				if (token.isCancellationRequested) {
					return 'failed';
				}
				if (plan.reportTarget) {
					await this.clearReportTarget(plan.reportTarget);
				}
				const result = session
					? await runPanelSession(() => startVanessaRun(session.manager, runUnit.fileUri.fsPath, scenario),
						vanessaRunControl(session.manager), token, () => onecDebugPaused(root))
					: await this.executeStep(plan.tool, plan.args, plan.env, token, onOutput, root, plan.onThisMachine);
				if (result.cancelled) {
					if (adapter.id === 'vanessa') {
						const message = await vanessaCancellationMessage(result.stdout, fileUri.fsPath, scenario);
						run.appendOutput(`${message}\r\n`, undefined, outputItem);
						// Оставляем результаты уже выполненных сценариев, остальные будут пропущены.
						this.applyResults(run, unit, cases);
						return 'skipped';
					}
					return 'failed';
				}
				let report = await this.readReports(target);
				if (report && adapter.transformReportCases) {
					report = adapter.transformReportCases(report);
				}
				if (!report?.length) {
					const tail = (result.stdout + '\n' + result.stderr).slice(-ERROR_OUTPUT_TAIL_LENGTH);
					const planHint = plan.noReportHint ? `\n${plan.noReportHint}` : '';
					this.markErrored(
						run,
						leaves,
						`Прогон завершился без отчёта (код возврата ${result.exitCode}).` +
							`${planHint}${missingRunnerHint(result)}${missingDependencyHint(result)}\n${tail}`
					);
					return 'failed';
				}
				if (session && !result.success && !report.some(item => item.status === 'failed' || item.status === 'error')) {
					throw new Error('VA не подтвердила успешный прогон. Проверьте результат в менеджере VA.');
				}
				cases.push(...report);
				outcomes.push(testRunOutcome(result, report));
			}

			this.applyResults(run, unit, cases);
			return outcomes.includes('failed') ? 'failed' : outcomes.includes('passed') ? 'passed' : 'skipped';
		} catch (error) {
			this.markErrored(run, leaves, `Ошибка запуска: ${(error as Error).message}`);
			return 'failed';
		} finally {
			await this.cleanupReportDir(reportDir);
		}
	}

	/**
	 * Выполняет один шаг плана запуска (vrunner или shell-команда)
	 */
	private async executeStep(
		tool: 'vrunner' | 'shell',
		args: string[],
		env: NodeJS.ProcessEnv | undefined,
		token: vscode.CancellationToken | undefined,
		onOutput: ((chunk: string) => void) | undefined,
		root: string,
		onThisMachine = false
	): Promise<CancellableProcessResult> {
		if (tool === 'vrunner') {
			// Планы адаптеров тестирования финальные (параметры профиля уже в них)
			const execute = () => this.vrunner.executeVRunnerCancellable(args, { env, token, onOutput, appendOverrides: false });
			return runWithProject(root, () => (onThisMachine ? this.vrunner.runOnThisMachine(execute) : execute()));
		}
		// Обёртки раннеров запускают oscript по имени: движок задаёт PATH
		const processEnv = await runWithProject(root, () => this.vrunner.oneScriptEnv(env));
		return runCancellableCommand(args[0], {
			cwd: root,
			env: processEnv,
			token,
			onOutput
		});
	}

	/**
	 * Применяет результаты jUnit-отчёта к элементам файла
	 */
	private applyResults(
		run: vscode.TestRun,
		{ entry, items }: Pick<RequestUnit, 'entry' | 'items'>,
		junitCases: JUnitCase[],
		quietUnmatched = false
	): void {
		// В отчёте может быть весь набор. Сопоставляем по полному дереву,
		// чтобы похожее имя соседнего теста не дало выбранному чужой результат.
		const leaves = this.leafItems(entry.item);
		const known: KnownCase[] = leaves.map((item) => ({
			id: item.id,
			caseName: item.label,
			suiteName: this.caseGroupNames.get(item.id)
		}));
		const { results, unmatched } = mapResults(junitCases, known);

		for (const item of items) {
			const mapped = results.get(item.id);
			if (!mapped) {
				// Отсутствует результат запрошенного теста, например после отмены VA.
				run.skipped(item);
				continue;
			}

			switch (mapped.status) {
				case 'passed':
					run.passed(item, mapped.durationMs);
					break;
				case 'skipped':
					run.skipped(item);
					break;
				case 'failed':
				case 'error': {
					const messages = mapped.messages.map((failure) => {
						// При наличии пары ожидаемое/фактическое показываем нативный
						// diff, иначе откатываемся на обычное текстовое сообщение
						const message =
							failure.expected !== undefined && failure.actual !== undefined
								? vscode.TestMessage.diff(failure.text, failure.expected, failure.actual)
								: new vscode.TestMessage(failure.text);
						if (item.uri && item.range) {
							message.location = new vscode.Location(item.uri, item.range.start);
						}
						return message;
					});
					if (mapped.status === 'failed') {
						run.failed(item, messages, mapped.durationMs);
					} else {
						run.errored(item, messages, mapped.durationMs);
					}
					break;
				}
			}
		}

		const outputItem = items.length === 1 ? items[0] : undefined;
		if (items.length < leaves.length) {
			// 1bdd включает в XML пропуски от фильтра. Учитываем только выполненные тесты.
			const selected = new Set(items.map(item => item.id));
			let extra = 0;
			const failures: string[] = [];
			for (const item of leaves) {
				const status = results.get(item.id)?.status;
				if (selected.has(item.id) || !status || status === 'skipped') {
					continue;
				}
				extra++;
				if (status === 'failed' || status === 'error') {
					failures.push(item.label);
				}
			}
			if (extra) {
				const details = failures.length ? ` Ошибки: ${failures.join(', ')}.` : '';
				run.appendOutput(`\r\n${entry.adapter.label}: выполнено тестов вне выбора: ${extra}.${details}\r\n`, undefined, outputItem);
			}
		}

		// В батч-прогоне отчёт общий на набор: кейсы соседних файлов к этому узлу
		// не относятся и в консоль результатов не выводятся
		if (quietUnmatched) {
			for (const orphan of unmatched) {
				log.debug(`батч: testcase «${orphan.name}» (${orphan.status}) не сопоставлен с ${entry.item.id}`);
			}
			return;
		}

		for (const orphan of unmatched) {
			run.appendOutput(
				`\r\n[предупреждение] testcase «${orphan.name}» (${orphan.status}) не сопоставлен с деревом тестов\r\n`,
				undefined,
				outputItem
			);
		}
	}

	/**
	 * Листовые элементы файла: кейсы, а при их отсутствии — сам файл
	 */
	private leafItems(fileItem: vscode.TestItem): vscode.TestItem[] {
		const leaves: vscode.TestItem[] = [];
		fileItem.children.forEach((child) => leaves.push(child));
		return leaves.length > 0 ? leaves : [fileItem];
	}

	private skipBeforeResult(run: vscode.TestRun, items: vscode.TestItem[], message: string): void {
		run.appendOutput(`${message}\r\n`, undefined, items.length === 1 ? items[0] : undefined);
		for (const item of items) {
			run.skipped(item);
		}
	}

	private markErrored(run: vscode.TestRun, items: vscode.TestItem[], message: string): void {
		log.warn(message);
		for (const item of items) {
			run.errored(item, new vscode.TestMessage(message));
		}
	}

	/**
	 * Абсолютный путь к базовому каталогу временных отчётов прогонов
	 *
	 * Подкаталог testapi внутри каталога сборки: копия фильтра YAxUnit,
	 * выбранные обработки xUnit и очистка прерванных прогонов.
	 *
	 * @param root - Корень проекта
	 * @returns Абсолютный путь
	 */
	private reportsBaseDir(root: string): string {
		const out = projectConfiguration(root).get<string>('path.out', DEFAULT_PATHS.out);
		return path.resolve(root, out, BUILD_SUBDIRS.testapi);
	}

	/**
	 * Удаляет базовый каталог отчётов проекта целиком
	 *
	 * Вызывается при старте, чтобы убрать каталоги, оставшиеся от прерванных
	 * прогонов прошлых сессий. Папку без `packagedef` не трогает.
	 */
	public async cleanupAllReports(): Promise<void> {
		if (!this.projectRoot || !hasProjectFile(this.projectRoot)) {
			return;
		}
		const baseDir = this.reportsBaseDir(this.projectRoot);
		try {
			await fs.rm(baseDir, { recursive: true, force: true });
		} catch (error) {
			log.debug(`Очистка каталога отчётов ${baseDir} не удалась: ${(error as Error).message}`);
		}
	}

	/**
	 * Создаёт каталог отчёта прогона внутри workspace
	 *
	 * Каталог внутри workspace обязателен для Docker-режима: контейнер видит
	 * только смонтированную рабочую область.
	 */
	private async createReportDir(adapterId: string, root: string): Promise<string | undefined> {
		const baseDir = this.reportsBaseDir(root);

		this.runCounter += 1;
		const dir = path.join(baseDir, `${adapterId}-${Date.now()}-${this.runCounter}`);

		try {
			await fs.mkdir(dir, { recursive: true });
			return dir;
		} catch (error) {
			log.error(`Не удалось создать каталог отчёта ${dir}: ${(error as Error).message}`);
			return undefined;
		}
	}

	/**
	 * Читает результаты прогона из цели отчёта (файл или каталог)
	 *
	 * Формат junit — *.xml, cucumber — *.json (Vanessa Automation).
	 *
	 * @returns Список testcase; undefined — файлов отчёта нет
	 */
	private async readReports(target: ReportTarget): Promise<JUnitCase[] | undefined> {
		const extension = target.format === 'cucumber' ? '.json' : '.xml';
		const files: string[] = [];

		try {
			const stat = await fs.stat(target.path);
			if (stat.isDirectory()) {
				const names = await fs.readdir(target.path);
				for (const name of names) {
					if (name.toLowerCase().endsWith(extension)) {
						files.push(path.join(target.path, name));
					}
				}
			} else {
				files.push(target.path);
			}
		} catch {
			return undefined;
		}

		if (files.length === 0) {
			return undefined;
		}

		const cases: JUnitCase[] = [];
		for (const file of files) {
			try {
				const content = await fs.readFile(file, 'utf8');
				cases.push(
					...(target.format === 'cucumber' ? parseCucumberJson(content) : parseJUnitXml(content))
				);
			} catch (error) {
				log.warn(`Не удалось разобрать отчёт ${file}: ${(error as Error).message}`);
			}
		}
		return cases;
	}

	/**
	 * Создаёт каталог отчёта из профиля: Vanessa и генераторы jUnit сами его не создают.
	 *
	 * @param target - Цель отчёта
	 * @param framework - Идентификатор фреймворка
	 */
	private async ensureConfiguredReportDir(target: ReportTarget, framework: string): Promise<void> {
		const dir = framework === 'vanessa' ? target.path : path.dirname(target.path);
		try {
			await fs.mkdir(dir, { recursive: true });
		} catch (error) {
			log.warn(`Каталог отчёта ${dir} не создан: ${(error as Error).message}`);
		}
	}

	/**
	 * Удаляет прошлые файлы отчётов в цели перед прогоном
	 *
	 * Устаревший отчёт по тому же пути был бы прочитан как актуальный.
	 */
	private async clearReportTarget(target: ReportTarget): Promise<void> {
		const extension = target.format === 'cucumber' ? '.json' : '.xml';
		try {
			const stat = await fs.stat(target.path);
			if (stat.isDirectory()) {
				const names = await fs.readdir(target.path);
				await Promise.all(
					names
						.filter((name) => name.toLowerCase().endsWith(extension))
						.map((name) => fs.rm(path.join(target.path, name), { force: true }))
				);
			} else {
				await fs.rm(target.path, { force: true });
			}
		} catch {
			// Цели ещё нет — нечего чистить
		}
	}

	private async cleanupReportDir(reportDir: string): Promise<void> {
		if (!reportDir) {
			return;
		}
		try {
			await fs.rm(reportDir, { recursive: true, force: true });
		} catch {
			// Не критично: каталог почистится при следующей активации
		}
	}

	private disposeWatchers(): void {
		for (const watcher of this.watchers) {
			watcher.dispose();
		}
		this.watchers = [];
	}

	public dispose(): void {
		if (this.rebuildTimer) {
			clearTimeout(this.rebuildTimer);
			this.rebuildTimer = undefined;
		}
		this.disposeWatchers();
		for (const disposable of this.disposables) {
			disposable.dispose();
		}
	}
}
