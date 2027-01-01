import * as vscode from 'vscode';
import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import * as fs from 'node:fs/promises';
import { BaseCommand, INFOBASE_BUSY, type OutputTarget } from './baseCommand';
import type { VRunnerExecutionResult } from '../shared/vrunnerManager';
import {
	getInitializeExtensionsFromIbCommandName,
	getLoadExtensionFromSrcCommandName,
	getLoadExtensionIncrementFromSrcCommandName,
	getLoadExtensionFromCfeCommandName,
	getLoadExtensionFromFilesByListCommandName,
	getDumpExtensionToSrcCommandName,
	getDumpExtensionIncrementToSrcCommandName,
	getDumpExtensionToCfeCommandName,
	getBuildExtensionCommandName,
	getBuildTestExtensionsCommandName,
	getDumpTestExtensionsCommandName,
	getDecompileTestExtensionsCommandName,
	getAddYaxunitCommandName,
	getAddVanessaMcpCommandName,
	getLoadTestExtensionsCommandName,
	getDecompileExtensionCommandName,
	getUpdateExtensionsInInfobaseCommandName,
	type CommandNameAndTitle
} from '../features/tools/commandNames';
import { vanessaRunnerEpf, EPF_NAMES, EPF_COMMANDS } from '../shared/constants';
import { assertFilesSaved } from '../shared/assertFilesSaved';
import { logger } from '../shared/logger';
import type { CommandGroup } from '../shared/commandGroups';
import {
	cfeStem,
	emptySelectionSource,
	filterCfeFilesBySelection,
	findExtension,
	normalizeConfiguredExtensions,
	selectionKey,
	type ExtensionNames,
	type ExtensionScope
} from '../features/extensions/extensionSelection';
import { resolveExtensionNameFromSrc } from '../features/extensions/extensionNames';
import { pickExtensions } from '../features/extensions/extensionPicker';
import { projectConfiguration } from '../shared/projectConfiguration';
import { projectMemento } from '../shared/projectState';
import { parseInfobaseExtensionsList } from '../features/extensions/infobaseExtensionsList';
import {
	isUsableExtensionFolderName,
	resolveDumpTargets,
	type ExtensionDumpTarget
} from '../features/extensions/extensionDumpTargets';
import {
	cfeFileEntries,
	designerTestCatalogNames,
	extensionEntries,
	newExtensionDir,
	NO_PLACE_FOR_EDT_EXTENSION,
	vacantExtensionEntries,
	type ExtensionEntry
} from '../features/extensions/extensionRoots';
import { decideUpdateDb } from '../features/configuration/updateDbDecision';
import type { CommandExecutionOptions, StructuredCommandResult } from '../shared/commandExecutionTypes';
import { additionalPath, type VRunnerIntent } from '../shared/vrunnerCli';
import { BUILD_SUBDIRS } from '../shared/pathDefaults';
import { CONVENTIONAL_PATHS } from '../shared/projectPaths';
import { VRUNNER_FEATURES, isAtLeast } from '../shared/vrunnerVersion';
import { resolveProjectLayout } from '../shared/projectLayout';
import { showTextTask } from '../features/tasks/vrunnerTask';
import { CONVERTED_CONFIGURATION_DIR, convertSourcesWithEdt, designerExtensionBase } from '../features/edt/edtConvert';
import { EDT_NOT_FOUND_MESSAGE, readEdtSettings, resolveEdt } from '../features/edt/edtRunner';
import { readSourceProperty } from '../features/metadata/sourceProperties';
import { downloadMatchesAsset, fetchJson, githubHeaders, resolveGithubToken, showStatus, streamDownload } from '../shared/githubReleaseLoader';
import { installExtensionLicenses } from '../features/testing/extensionLicenses';
import {
	latestExtensionRelease,
	parseExtensionReleases,
	releasesUrl,
	VANESSA_MCP,
	YAXUNIT,
	type ExtensionRelease,
	type ReleasedExtension
} from '../features/testing/extensionReleases';

/** Цель выгрузки, у которой каталог уже известен. */
type PlacedDumpTarget = ExtensionDumpTarget & { dir: string };

const log = logger.scope('commands');

/** Подсказка, когда релизы расширения недоступны. */
function offlineHint(extension: ReleasedExtension): string {
	return `${extension.label} не загружен: GitHub недоступен. Скачайте файл расширения из ` +
		`https://github.com/${extension.owner}/${extension.repo}/releases, положите его в каталог сборки ` +
		'тестовых расширений и выполните «Разобрать тестовые расширения».';
}

/**
 * Выбор версии расширения: последний стабильный релиз первым, остальные от новых к старым.
 *
 * @param extension - Расширение
 * @param releases - Релизы с файлом расширения
 * @returns Выбранный релиз либо undefined при отмене
 */
async function pickExtensionRelease(
	extension: ReleasedExtension,
	releases: readonly ExtensionRelease[]
): Promise<ExtensionRelease | undefined> {
	const latest = latestExtensionRelease(releases);
	const ordered = latest ? [latest, ...releases.filter((release) => release !== latest)] : [...releases];
	const picked = await vscode.window.showQuickPick(
		ordered.map((release) => ({
			label: release.tag,
			description: release === latest ? 'последний стабильный' : release.prerelease ? 'предварительный' : undefined,
			detail: release.assetName,
			release,
		})),
		{ title: `Версия ${extension.label}`, placeHolder: 'Релиз, который добавить в тестовые расширения' }
	);
	return picked?.release;
}

/** Текст о созданных каталогах и расширениях, которых нет в базе. */
function catalogsCreatedText(dirs: readonly string[], unknown: readonly string[]): string {
	const lines = dirs.length === 0
		? ['ИНФОРМАЦИЯ - Выбранные расширения уже есть в проекте']
		: dirs.map(catalogCreatedLine);
	for (const name of unknown) {
		lines.push(`ИНФОРМАЦИЯ - В информационной базе нет расширения '${name}'`);
	}
	return lines.join('\n');
}

/** Строка о созданном каталоге расширения. */
function catalogCreatedLine(dir: string): string {
	const name = path.posix.basename(dir);
	return `ИНФОРМАЦИЯ - ✓ Создан каталог расширения '${name}': ${dir}`;
}

/**
 * Команды для работы с расширениями конфигурации
 * 
 * Предоставляет методы для загрузки, выгрузки, сборки и разбора расширений конфигурации 1С
 */
export class ExtensionsCommands extends BaseCommand {
	constructor(private readonly context: vscode.ExtensionContext) {
		super();
	}

	/**
	 * Выполняет команду vrunner для всех расширений
	 *
	 * Команды для всех расширений выполняются одной последовательной задачей
	 * через executeVRunnerCommandsInSequence (с учётом Docker и режима задач/терминала).
	 *
	 * @param buildIntent - Функция, которая строит намерение vrunner для одного расширения
	 * @param commandName - Название команды для отображения
	 * @param scope - Расширения решения или тестовые
	 * @returns Промис, который разрешается после запуска всех команд
	 */
	protected async executeForAllExtensions(
		buildIntent: (extension: ExtensionEntry) => VRunnerIntent,
		commandName: string,
		opts?: CommandExecutionOptions,
		commandId?: string,
		scope: ExtensionScope = 'solution'
	): Promise<StructuredCommandResult | void> {
		const selected = await this.chooseExtensions(opts, scope);
		if (!Array.isArray(selected)) {
			return selected;
		}
		// Через общий путь, а не своим планированием: он же освобождает базу
		// на время команд конфигуратора и возвращает её после
		return this.runExtensionBatch(selected.map(buildIntent), opts, commandName, commandId);
	}

	/**
	 * Расширения, с которыми выполнить команду: проверки окружения и выбор.
	 *
	 * @param scope - Расширения решения или тестовые
	 * @returns Выбранные расширения, результат агенту либо undefined после сообщения или отмены
	 */
	private async chooseExtensions(
		opts: CommandExecutionOptions | undefined,
		scope: ExtensionScope
	): Promise<ExtensionEntry[] | StructuredCommandResult | undefined> {
		const workspaceRoot = this.getExecutionCwd(opts);
		if (!workspaceRoot) {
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
		{
			const gate = await this.settingsGate(opts);
			if (gate) {
				return gate === 'blocked' ? undefined : gate;
			}
		}

		const extensions = await this.requireExtensions(scope, opts);
		if (!Array.isArray(extensions)) {
			return extensions;
		}

		const selected = await this.selectExtensions(extensions, opts, scope);
		if (!Array.isArray(selected)) {
			return selected;
		}
		if (selected.length === 0) {
			return this.reportEmptySelection(
				`${scope === 'tests' ? 'Тестовых расширений' : 'Расширений'} ${emptySelectionSource(scope, opts)} в рабочей области нет`,
				opts
			);
		}
		return selected;
	}

	/**
	 * Сообщает, что от заданного списка не осталось ни одного расширения: агенту
	 * результатом, пользователю окном.
	 */
	private reportEmptySelection(
		message: string,
		opts: CommandExecutionOptions | undefined
	): StructuredCommandResult | undefined {
		log.info(message);
		if (opts?.wait === true) {
			return this.executionError(message);
		}
		void vscode.window.showInformationMessage(message);
		return undefined;
	}

	/**
	 * Расширения области из раскладки: каталог, имя каталога и имя из метаданных.
	 *
	 * @param scope - Расширения решения или тестовые
	 */
	private async layoutExtensions(scope: ExtensionScope): Promise<ExtensionEntry[]> {
		return extensionEntries(await this.paths(), scope);
	}

	/**
	 * Расширения области; без них команда сообщает, что делать нечего.
	 *
	 * Пустой каталог — не сбой загрузки: кнопка показывает сообщение, прогон
	 * цепочки получает успех. Иначе шаг «Загрузить расширения» обрывает
	 * развёртывание базы, в которой расширений нет.
	 *
	 * @returns Список, успех с пояснением для цепочки либо undefined после сообщения в UI
	 */
	private async requireExtensions(
		scope: ExtensionScope,
		opts: CommandExecutionOptions | undefined
	): Promise<ExtensionEntry[] | StructuredCommandResult | undefined> {
		const extensions = await this.layoutExtensions(scope);
		if (extensions.length > 0) {
			return extensions;
		}
		const message = `${scope === 'tests' ? 'Тестовых расширений' : 'Расширений'} в рабочей области нет`;
		log.info(message);
		if (opts?.wait === true) {
			return { success: true, exitCode: 0, stdout: message, stderr: '' };
		}
		vscode.window.showInformationMessage(message);
		return undefined;
	}

	/**
	 * Выбор расширений, с которыми выполнить команду.
	 *
	 * В UI-режиме показывает quickpick с чекбоксами: изначально отмечены все
	 * (либо ранее сохранённое подмножество). Выбор запоминается для проекта и
	 * подставляется при следующем запуске любой команды расширений. Если
	 * отмечены все — фильтр сбрасывается, чтобы новые расширения подхватывались
	 * автоматически.
	 *
	 * В режиме wait (MCP) quickpick не показывается — применяется сохранённый
	 * выбор (или все расширения, если выбор не задан).
	 *
	 * @param extensions - Все доступные расширения
	 * @param opts - Параметры выполнения (режим wait)
	 * @returns Выбранные расширения, ошибка явного списка или undefined при отмене
	 */
	private async selectExtensions<T extends ExtensionNames>(
		extensions: readonly T[],
		opts?: CommandExecutionOptions,
		scope: ExtensionScope = 'solution'
	): Promise<T[] | StructuredCommandResult | undefined> {
		// В явном запросе каждое имя обязательно. Сохранённый выбор может устареть при смене ветки.
		const requested = normalizeConfiguredExtensions(opts?.extensions);
		const missing = requested.filter((name) => !findExtension(extensions, name));
		if (missing.length > 0) {
			const available = extensions.map((extension) => selectionKey(extension, extensions));
			return this.reportExportPrepareFailure(
				`Не найдены расширения: ${missing.join(', ')}. Доступны: ${available.join(', ')}.`, opts, 'error'
			);
		}
		return pickExtensions(extensions, projectMemento(), opts, scope);
	}

	/**
	 * Выбор файлов *.cfe по выбранным расширениям (см. {@link selectExtensions}).
	 *
	 * Файл зовётся по каталогу расширения, поэтому в окне он подписан как само
	 * расширение и подходит под тот же сохранённый выбор.
	 *
	 * @param cfeFiles - Все доступные файлы *.cfe
	 * @param opts - Параметры выполнения (режим wait)
	 * @param scope - Область расширений: решение или тестовые
	 * @returns Выбранные файлы, ошибка явного списка или undefined при отмене
	 */
	private async selectCfeFiles(
		cfeFiles: string[],
		opts?: CommandExecutionOptions,
		scope: ExtensionScope = 'solution'
	): Promise<string[] | StructuredCommandResult | undefined> {
		const entries = cfeFileEntries(cfeFiles, await this.layoutExtensions(scope));
		const selected = await this.selectExtensions(entries, opts, scope);
		if (!Array.isArray(selected)) {
			return selected;
		}
		return filterCfeFilesBySelection(cfeFiles, selected.map((entry) => entry.folder));
	}

	/**
	 * Куда разложить `*.cfe`: в каталог расширения раскладки под его именем из
	 * метаданных, а без такого в новый каталог по имени файла.
	 *
	 * @param workspaceRoot - Корень рабочей области
	 * @param cfeFile - Имя файла
	 * @param roots - Расширения области
	 * @param scope - Область
	 * @returns Имя и каталог либо undefined, когда новому расширению нет места
	 */
	private async cfeTarget(
		workspaceRoot: string,
		cfeFile: string,
		roots: readonly ExtensionEntry[],
		scope: ExtensionScope
	): Promise<{ extensionName: string; out: string } | undefined> {
		const stem = cfeStem(cfeFile);
		const root = findExtension(roots, stem);
		if (root) {
			return { extensionName: root.name, out: root.dir };
		}
		const out = await newExtensionDir(workspaceRoot, await this.paths(), stem, scope);
		if (out === undefined) {
			return undefined;
		}
		return { extensionName: await resolveExtensionNameFromSrc(path.join(workspaceRoot, out), stem), out };
	}

	/**
	 * Сообщает, почему выгрузку из ИБ нельзя начать: агенту — структурой,
	 * пользователю — коротким окном.
	 */
	private reportExportPrepareFailure(
		message: string,
		opts: CommandExecutionOptions | undefined,
		level: 'info' | 'error'
	): StructuredCommandResult | undefined {
		if (opts?.wait === true) {
			return this.executionError(message);
		}
		if (level === 'error') {
			void vscode.window.showErrorMessage(message);
		} else {
			void vscode.window.showInformationMessage(message);
		}
		return undefined;
	}

	/**
	 * Читает имена установленных расширений из информационной базы.
	 *
	 * В 3.x — `infobase extensions list --json`. В 2.x — выгрузка всех
	 * расширений конфигуратором (`-AllExtensions`) и имена каталогов.
	 */
	private async listExtensionNamesFromInfobase(
		workspaceRoot: string,
		opts: CommandExecutionOptions | undefined
	): Promise<{ names: string[] } | { error: string; level: 'info' | 'error' }> {
		const version = await this.vrunner.getVRunnerVersion();
		const viaDesigner = version === undefined || !isAtLeast(version, VRUNNER_FEATURES.cli3);
		const listDir = this.pathForCmd(path.join(this.vrunner.getOutPath(), `cfe-ib-list-${randomUUID()}`));
		const listAbs = path.resolve(workspaceRoot, listDir);

		if (viaDesigner) {
			try {
				await fs.mkdir(listAbs, { recursive: true });
			} catch (error) {
				log.error(`Каталог списка расширений: ${(error as Error).message}`);
				return { error: 'Не удалось прочитать список расширений из базы', level: 'error' };
			}
		}

		const read = () => this.runExtensionsListCommand(workspaceRoot, listDir, listAbs, viaDesigner, opts);
		try {
			if (opts?.wait === true) {
				return await read();
			}
			return await vscode.window.withProgress(
				{ location: vscode.ProgressLocation.Notification, title: 'Читаю список расширений из базы' },
				read
			);
		} finally {
			if (viaDesigner) {
				// Выгрузка ради имён весит столько же, сколько сами расширения
				await fs.rm(listAbs, { recursive: true, force: true }).catch((error: Error) => {
					log.debug(`Каталог списка расширений не удалён: ${error.message}`);
				});
			}
		}
	}

	/**
	 * Выполняет команду списка расширений и разбирает её результат.
	 *
	 * @param listDir - Каталог выгрузки для vrunner 2.x
	 * @param listAbs - Он же абсолютным путём
	 * @param viaDesigner - Список снимается конфигуратором (vanessa-runner 2.x)
	 */
	private async runExtensionsListCommand(
		workspaceRoot: string,
		listDir: string,
		listAbs: string,
		viaDesigner: boolean,
		opts: CommandExecutionOptions | undefined
	): Promise<{ names: string[] } | { error: string; level: 'info' | 'error' }> {
		const ibConnectionParam = await this.vrunner.getIbConnectionParam();
		const intent: VRunnerIntent = {
			kind: 'infobase.listExtensions',
			json: true,
			out: listDir,
			common: ibConnectionParam
		};
		const steps = await this.vrunner.planIntent(intent, opts?.settingsFile, opts?.ibConnection);
		this.vrunner.consumePlanNotices();
		if (steps.length !== 1) {
			return { error: 'Не удалось прочитать список расширений из базы', level: 'error' };
		}

		const window = await this.openInfobaseWindow([intent], opts);
		if (window === 'blocked') {
			return { error: INFOBASE_BUSY, level: 'error' };
		}

		let result: VRunnerExecutionResult;
		try {
			result = await this.vrunner.executeVRunner(steps[0], { cwd: workspaceRoot });
		} finally {
			await window.restore?.();
		}

		if (!result.success) {
			log.error(
				`Список расширений из ИБ: ${(result.stderr || result.stdout).trim().slice(0, 500)}`
			);
			return { error: 'Не удалось прочитать список расширений из базы', level: 'error' };
		}

		try {
			const names = viaDesigner
				? await this.extensionNamesFromDumpDir(listAbs)
				: parseInfobaseExtensionsList(`${result.stdout}\n${result.stderr}`);
			if (!Array.isArray(names)) {
				log.error(names.error);
				return { error: names.error, level: 'error' };
			}
			log.info(
				names.length > 0
					? `Из информационной базы: ${names.join(', ')}`
					: 'В информационной базе нет расширений'
			);
			return { names };
		} catch (error) {
			log.error(`Список расширений из ИБ: ${(error as Error).message}`);
			return { error: 'Не удалось разобрать список расширений из базы', level: 'error' };
		}
	}

	/** Имена расширений — подкаталоги выгрузки `-AllExtensions`. */
	private async extensionNamesFromDumpDir(dir: string): Promise<string[]> {
		const entries = await fs.readdir(dir, { withFileTypes: true });
		return entries
			.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
			.map((entry) => entry.name);
	}

	/**
	 * Имена для выгрузки, когда в исходниках ещё нет каталогов:
	 * настройка `cfe.selected` или список из информационной базы.
	 */
	private async namesWhenSourcesEmpty(
		workspaceRoot: string,
		opts: CommandExecutionOptions | undefined
	): Promise<string[] | StructuredCommandResult | undefined> {
		const configured = normalizeConfiguredExtensions(
			projectConfiguration(workspaceRoot).get('cfe.selected')
		);
		if (configured.length > 0) {
			return configured;
		}

		const listed = await this.listExtensionNamesFromInfobase(workspaceRoot, opts);
		if ('error' in listed) {
			return this.reportExportPrepareFailure(listed.error, opts, listed.level);
		}
		if (listed.names.length === 0) {
			return this.reportExportPrepareFailure(
				'В информационной базе нет расширений',
				opts,
				'info'
			);
		}
		const selected = await this.selectExtensions(
			listed.names.map((name) => ({ folder: name, name })),
			opts
		);
		return Array.isArray(selected) ? selected.map((extension) => extension.name) : selected;
	}

	/**
	 * Подбирает каталоги для выгрузки. Создание идёт в шаге соответствующего расширения.
	 *
	 * @returns Цели с каталогами, результат ошибки для агента или undefined после сообщения в UI
	 */
	private async placeDumpTargets(
		workspaceRoot: string,
		targets: readonly ExtensionDumpTarget[],
		opts: CommandExecutionOptions | undefined
	): Promise<PlacedDumpTarget[] | StructuredCommandResult | undefined> {
		const paths = await this.paths();
		const placed: PlacedDumpTarget[] = [];
		for (const target of targets) {
			const dir = target.dir ?? await newExtensionDir(workspaceRoot, paths, target.folder, 'solution');
			if (dir === undefined) {
				return this.reportExportPrepareFailure(NO_PLACE_FOR_EDT_EXTENSION, opts, 'error');
			}
			placed.push({ ...target, dir });
		}
		return placed;
	}

	/**
	 * Собирает цели выгрузки из ИБ: расширения решения из раскладки, пустые
	 * каталоги под расширения, которых в раскладке ещё нет, и, если каталогов
	 * нет совсем, имена из настройки, параметра или самой базы.
	 */
	private async prepareTargetsForIbExport(
		workspaceRoot: string,
		opts: CommandExecutionOptions | undefined
	): Promise<ExtensionDumpTarget[] | StructuredCommandResult | undefined> {
		const paths = await this.paths();
		const disk = extensionEntries(paths, 'solution');
		const placeholders = await vacantExtensionEntries(
			workspaceRoot,
			paths,
			[...disk, ...extensionEntries(paths, 'tests')]
		);
		const known = [...disk, ...placeholders];
		// Явные имена от агента задают цели сами: среди них могут быть расширения
		// базы, каталога под которые ещё нет, и отбор по диску их бы потерял
		const explicit = normalizeConfiguredExtensions(opts?.extensions);
		let selected: string[] | StructuredCommandResult | undefined;
		if (explicit.length > 0) {
			selected = explicit;
		} else if (known.length > 0) {
			// Ключ выбора, а не имя каталога: одноимённые каталоги различаются путём
			selected = (await pickExtensions(known, projectMemento(), opts))?.map((extension) => selectionKey(extension, known));
		} else {
			selected = await this.namesWhenSourcesEmpty(workspaceRoot, opts);
		}
		if (selected === undefined || !Array.isArray(selected)) {
			return selected;
		}
		if (selected.length === 0) {
			return this.reportEmptySelection(
				`Расширений ${emptySelectionSource('solution', opts)} в рабочей области нет`,
				opts
			);
		}

		const targets = resolveDumpTargets(known, selected);
		// Существующий каталог бывает вложенным, проверка имени только для новых
		const invalid = targets.find((target) => target.dir === undefined && !isUsableExtensionFolderName(target.folder));
		if (invalid !== undefined) {
			return this.reportExportPrepareFailure(
				`Нельзя создать каталог «${invalid.folder}»`,
				opts,
				'error'
			);
		}
		return targets;
	}

	/** Группирует пути из objlist по каталогам расширений. Пути полные или относительно workspace. */
	private pathsByExtensionFromObjlist(
		workspaceRoot: string,
		extensions: readonly ExtensionEntry[],
		lines: readonly string[]
	): Map<string, string[]> {
		const byExtension = new Map<string, string[]>();
		for (const line of lines) {
			const fullPath = this.resolveObjlistLine(workspaceRoot, line);
			for (const extension of extensions) {
				const extFullPath = path.resolve(workspaceRoot, extension.dir);
				if (this.pathUnderBase(extFullPath, fullPath)) {
					const rel = this.relativePathSlash(extFullPath, fullPath);
					const list = byExtension.get(extension.dir) ?? [];
					if (!list.includes(rel)) {
						list.push(rel);
						byExtension.set(extension.dir, list);
					}
					break;
				}
			}
		}
		return byExtension;
	}

	/**
	 * Частичная загрузка расширений из objlist.txt. Временный список удаляется по завершении обработки расширения.
	 */
	async loadFromFilesByList(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		const reject = this.rejectIfWait(
			opts,
			'Частичная загрузка расширений по objlist выполняется в несколько шагов. Параметр wait: true недоступен'
		);
		if (reject) {
			return reject;
		}

		const workspaceRoot = this.ensureWorkspace();
		if (!workspaceRoot || !(await this.ensureOscriptForExecution(opts))) {
			return;
		}
		if (!(await this.vrunner.ensureProfileSettingsFile(true))) {
			return;
		}

		const buildPath = this.vrunner.getOutPath();
		const buildFullPath = path.resolve(workspaceRoot, buildPath);

		const lines = await this.readObjlist(workspaceRoot);
		if (!lines) {
			return;
		}

		const extensions = await this.requireExtensions('solution', opts);
		if (!Array.isArray(extensions)) {
			return;
		}
		// Список объектов знает раскладку выгрузки: проекту EDT его не подать
		if (extensions.some((extension) => extension.format === 'edt')) {
			return this.reportUnavailable(
				'Загрузка по objlist.txt работает только с выгрузкой конфигуратора, а расширения в формате 1С:EDT.',
				opts
			);
		}

		const selected = await this.selectExtensions(extensions, opts);
		if (!Array.isArray(selected)) {
			return selected;
		}
		if (selected.length === 0) {
			return this.reportEmptySelection(
				`Расширений ${emptySelectionSource('solution', opts)} в рабочей области нет`,
				opts
			);
		}

		const pathsByExtension = this.pathsByExtensionFromObjlist(workspaceRoot, selected, lines);
		if (pathsByExtension.size === 0) {
			log.info('В objlist.txt нет путей в каталогах расширений');
			vscode.window.showInformationMessage('В objlist.txt нет путей из каталогов расширений.');
			return;
		}

		const updateDb = await decideUpdateDb(opts);
		if (updateDb === undefined) {
			return;
		}

		if (!(await this.ensureDirectoryExists(buildFullPath, `Ошибка при создании каталога ${buildPath}`))) {
			return;
		}

		const ibConnectionParam = await this.vrunner.getIbConnectionParam();
		const commandName = getLoadExtensionFromFilesByListCommandName();
		const listFilePrefix = this.pathForCmd(buildPath) + '/';
		const runId = randomUUID();

		const intents: VRunnerIntent[] = [];
		const batch: CommandGroup[] = [];
		for (const extension of selected) {
			const relativePaths = pathsByExtension.get(extension.dir);
			if (relativePaths === undefined) {
				continue;
			}
			const listFileName = `extension-partial-load-${runId}-${batch.length}.txt`;
			const listFilePath = path.join(buildFullPath, listFileName);
			// Конфигуратору и обновлению БД нужно имя расширения из метаданных,
			// а не имя каталога исходников
			const additionalParam = `/LoadConfigFromFiles ${additionalPath(this.pathForCmd(extension.dir))} -Extension ${extension.name} -listFile ${additionalPath(listFilePrefix + listFileName)} -partial`;
			intents.push({ kind: 'run.designer', additional: additionalParam, common: ibConnectionParam });
			if (updateDb) {
				intents.push({ kind: 'infobase.updateExtension', extensionName: extension.name, common: ibConnectionParam });
			}
			batch.push({
				end: intents.length,
				prepare: async () => {
					await fs.writeFile(listFilePath, relativePaths.join('\n'), 'utf8');
					return { exitCode: 0 };
				},
				cleanup: async () => {
					await fs.rm(listFilePath, { force: true });
					return { exitCode: 0 };
				},
			});
		}

		if (intents.length === 0) {
			return;
		}

		await this.runPlanned(intents, {
			cwd: workspaceRoot,
			name: commandName.title,
			appendOverrides: false,
			settingsFile: opts?.settingsFile,
			ibConnection: opts?.ibConnection,
			batch,
		});
	}

	/**
	 * Конвертирует исходный код расширения между форматами EDT и конфигуратора.
	 *
	 * Конвертирует сама 1С:EDT. Расширение выбирается среди расширений активной
	 * конфигурации; проекту расширения нужен базовый проект: у проекта EDT он
	 * берётся из раскладки, выгрузке конфигуратора служит проект, в который
	 * конвертировалась конфигурация.
	 *
	 * @param opts - Опции выполнения
	 */
	async convertExtensionSources(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		const workspaceRoot = this.ensureWorkspace();
		if (!workspaceRoot) {
			return;
		}
		if (!resolveEdt(readEdtSettings(workspaceRoot))) {
			return this.reportUnavailable(EDT_NOT_FOUND_MESSAGE, opts);
		}

		const extensions = (await this.activeExtensions()).map((extension) => ({
			...extension,
			folder: path.basename(extension.dir),
		}));
		if (extensions.length === 0) {
			return this.reportUnavailable('В рабочей области нет исходного кода расширений.', opts);
		}

		const wanted = opts?.extensions?.[0];
		let selected = wanted !== undefined
			? findExtension(extensions, wanted)
			: extensions.length === 1 ? extensions[0] : undefined;
		if (!selected && wanted === undefined && opts?.wait !== true) {
			selected = (await vscode.window.showQuickPick(
				extensions.map((extension) => ({ label: extension.name, description: extension.dir, extension })),
				{ title: 'Расширение для конвертации', placeHolder: 'Исходный код какого расширения конвертировать' }
			))?.extension;
			if (!selected) {
				return;
			}
		}
		if (!selected) {
			return this.reportUnavailable(
				wanted === undefined
					? 'Расширений несколько: укажите нужное параметром extensions.'
					: `Расширения «${wanted}» нет среди расширений активной конфигурации.`,
				opts
			);
		}

		const absolute = (dir: string) => path.resolve(workspaceRoot, dir);
		let baseProjectDir: string | undefined;
		if (selected.format === 'edt') {
			const base = (await this.edtBaseProjectResolver(workspaceRoot))(selected.dir);
			baseProjectDir = base === undefined ? undefined : absolute(base);
		} else {
			const layout = await resolveProjectLayout(workspaceRoot);
			const edtConfigurations = [...(layout.configuration ? [layout.configuration] : []), ...layout.others]
				.filter((root) => root.format === 'edt')
				.map((root) => root.dir);
			baseProjectDir = designerExtensionBase(
				absolute(path.join(this.vrunner.getOutPath(), CONVERTED_CONFIGURATION_DIR)),
				edtConfigurations
			);
			if (baseProjectDir === undefined) {
				return this.reportUnavailable(
					'Проекту расширения в формате EDT нужен базовый проект: сначала конвертируйте исходный код конфигурации.',
					opts
				);
			}
		}

		const outputPath = path.join(this.vrunner.getOutPath(), 'cfe-converted', selected.name);

		const converted = await convertSourcesWithEdt(
			workspaceRoot,
			{
				sourceDir: absolute(selected.dir),
				format: selected.format,
				outputPath: absolute(outputPath),
				baseProjectDir,
			},
			opts?.wait === true
		);
		return this.edtCommandResult(converted, outputPath, opts);
	}

	/** Загрузить выбранные расширения целиком или только изменения. */
	async loadFromSrc(
		mode: 'load' | 'loadIncrement' = 'load',
		opts?: CommandExecutionOptions
	): Promise<StructuredCommandResult | void> {
		if (!this.getExecutionCwd(opts)) {
			return this.missingWorkspace(opts);
		}
		const increment = mode === 'loadIncrement';
		if (increment && !(await this.vrunner.supportsVRunnerFeature('cli3'))) {
			return this.reportUnavailable('Для загрузки изменений расширений нужен vanessa-runner 3 или новее.', opts);
		}
		const ibConnectionParam = await this.vrunner.getIbConnectionParam();
		const commandName = increment ? getLoadExtensionIncrementFromSrcCommandName() : getLoadExtensionFromSrcCommandName();

		const updateDb = await decideUpdateDb(opts);
		if (updateDb === undefined) {
			return;
		}

		return this.executeForAllExtensions(
			(extension) => ({
				kind: 'cfe.loadFromSrc',
				src: extension.dir,
				extensionName: extension.name,
				increment,
				updateDb,
				common: ibConnectionParam,
			}),
			commandName.title,
			opts,
			commandName.id
		);
	}

	/**
	 * Обновляет расширения в ИБ: для каждого расширения раскладки
	 * выполняется `vrunner updateext <имя>`. Симметрично команде «Обновить
	 * конфигурацию в ИБ» (vrunner updatedb) для основной конфигурации.
	 */
	async updateInInfobase(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		const ibConnectionParam = await this.vrunner.getIbConnectionParam();
		const commandName = getUpdateExtensionsInInfobaseCommandName();

		return this.executeForAllExtensions(
			(extension) => ({ kind: 'infobase.updateExtension', extensionName: extension.name, common: ibConnectionParam }),
			commandName.title,
			opts,
			commandName.id
		);
	}

	/**
	 * Загружает расширение из .cfe файла в информационную базу
	 * 
	 * Находит все файлы .cfe в папке сборки и для каждого выполняет команду загрузки
	 * через EPF обработку vanessa-runner.
	 * 
	 * @returns Промис, который разрешается после запуска команд
	 */
	async loadFromCfe(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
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
		{
			const gate = await this.settingsGate(opts);
			if (gate) {
				return gate === 'blocked' ? undefined : gate;
			}
		}

		const buildPath = this.vrunner.getOutPath();
		const cfePath = path.resolve(cwd, buildPath, BUILD_SUBDIRS.cfe);

		if (opts?.wait === true) {
			try {
				const stats = await fs.stat(cfePath);
				if (!stats.isDirectory()) {
					return this.executionError(`Каталог ${buildPath}/cfe не найден`);
				}
			} catch {
				return this.executionError(`Каталог ${buildPath}/cfe не найден`);
			}
		} else if (!(await this.checkDirectoryExists(cfePath, `Папка ${buildPath}/cfe не является директорией`))) {
			return;
		}

		const cfeFiles = await this.getFilesByExtension(cfePath, '.cfe', `Ошибка при чтении папки ${buildPath}/cfe`);
		if (cfeFiles.length === 0) {
			if (opts?.wait === true) {
				return this.executionError(`В каталоге ${buildPath}/cfe нет файлов .cfe`);
			}
			log.info(`В папке ${buildPath}/cfe не найдено файлов .cfe`);
			vscode.window.showInformationMessage(`В папке ${buildPath}/cfe не найдено файлов .cfe`);
			return;
		}

		const selectedCfeFiles = await this.selectCfeFiles(cfeFiles, opts);
		if (!Array.isArray(selectedCfeFiles)) {
			return selectedCfeFiles;
		}
		if (selectedCfeFiles.length === 0) {
			return this.reportEmptySelection(
				`В каталоге ${buildPath}/cfe нет файлов .cfe расширений ${emptySelectionSource('solution', opts)}`,
				opts
			);
		}

		const ibConnectionParam = await this.vrunner.getIbConnectionParam();
		const commandName = getLoadExtensionFromCfeCommandName();
		// В 3.x обработка загрузки расширения переименована (параметр Путь= прежний).
		await this.vrunner.getVRunnerVersion();
		const epfPath = vanessaRunnerEpf(
			this.vrunner.getActiveSettingsSchema() === 'v3'
				? EPF_NAMES.LOAD_EXTENSION_V3
				: EPF_NAMES.LOAD_EXTENSION
		);
		const intents = selectedCfeFiles.map((cfeFile) => {
			const cfeFilePath = path.join(buildPath, BUILD_SUBDIRS.cfe, cfeFile);
			const commandParam = EPF_COMMANDS.LOAD_EXTENSION(cfeFilePath);
			return { kind: 'run.enterprise' as const, command: commandParam, execute: epfPath, common: ibConnectionParam };
		});

		return this.runExtensionBatch(intents, opts, commandName.title, commandName.id);
	}

	/**
	 * Общие проверки перед выгрузкой из ИБ: корень проекта, oscript, файл настроек.
	 *
	 * @returns Путь проекта, результат ошибки для агента или undefined
	 */
	private async beginIbExport(
		opts: CommandExecutionOptions | undefined
	): Promise<string | StructuredCommandResult | undefined> {
		const cwd = this.getExecutionCwd(opts);
		if (!cwd) {
			if (opts?.wait === true) {
				return this.executionError(
					'Укажите projectPath или откройте рабочую область с проектом 1С'
				);
			}
			this.ensureWorkspace();
			return undefined;
		}
		if (!(await this.ensureOscriptForExecution(opts))) {
			return opts?.wait === true
				? this.executionError('OneScript (oscript) или opm не найдены')
				: undefined;
		}
		const gate = await this.settingsGate(opts);
		if (gate) {
			return gate === 'blocked' ? undefined : gate;
		}
		return cwd;
	}

	/**
	 * Каталоги расширений базы, которых в проекте ещё нет.
	 *
	 * Существующий каталог и каталог из tests/cfe не меняются.
	 */
	private async catalogsFromNames(
		workspaceRoot: string,
		container: string,
		names: readonly string[],
		unknown: readonly string[],
		opts: CommandExecutionOptions | undefined
	): Promise<{ text: string } | { error: string; level: 'info' | 'error'; quiet?: boolean }> {
		const invalid = names.find((name) => !isUsableExtensionFolderName(name));
		if (invalid !== undefined) {
			return { error: `Нельзя создать каталог «${invalid}»`, level: 'error' };
		}

		const paths = await this.paths();
		const known = [
			...extensionEntries(paths, 'solution'),
			...extensionEntries(paths, 'tests'),
		];
		const dirs: string[] = [];
		for (const name of names) {
			if (findExtension(known, name) !== undefined) {
				continue;
			}
			const dir = path.join(container, name).split(path.sep).join('/');
			try {
				await fs.stat(path.resolve(workspaceRoot, dir));
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
					log.error(`Каталоги расширений: ${(error as Error).message}`);
					return { error: `Не удалось проверить каталог «${dir}»`, level: 'error' };
				}
				dirs.push(dir);
			}
		}

		for (const dir of dirs) {
			const absolute = path.resolve(workspaceRoot, dir);
			if (!(await this.ensureDirectoryForExecution(absolute, opts, `Ошибка при создании папки ${dir}`))) {
				return { error: `Не удалось создать каталог ${dir}`, level: 'error', quiet: true };
			}
		}
		return { text: catalogsCreatedText(dirs, unknown) };
	}

	/**
	 * Создаёт каталоги расширений, которые есть в базе и отсутствуют в проекте.
	 *
	 * Человеку сначала предлагается каталог, агент пишет в src/cfe. Каталоги из
	 * tests/cfe и уже известные расширения не затрагиваются.
	 *
	 * @param opts - Опции выполнения
	 * @returns Результат агенту либо undefined после сообщения в UI
	 */
	async initializeFromIb(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		const workspaceRoot = await this.beginIbExport(opts);
		if (workspaceRoot === undefined || typeof workspaceRoot !== 'string') {
			return workspaceRoot;
		}

		const container = opts?.wait === true
			? CONVENTIONAL_PATHS.cfe
			: await this.pickOutputPath(CONVENTIONAL_PATHS.cfe, 'Каталог расширений');
		if (container === undefined) {
			return;
		}

		const commandName = getInitializeExtensionsFromIbCommandName();
		const listed = await this.listExtensionNamesFromInfobase(workspaceRoot, opts);
		if ('error' in listed) {
			return this.reportExportPrepareFailure(listed.error, opts, listed.level);
		}
		if (listed.names.length === 0) {
			return this.reportExportPrepareFailure('В информационной базе нет расширений', opts, 'info');
		}

		const paths = await this.paths();
		const testCatalogs = new Set(
			(await designerTestCatalogNames(workspaceRoot, paths)).map((name) => name.toLowerCase())
		);
		const ib = listed.names
			.filter((name) => !testCatalogs.has(name.toLowerCase()))
			.map((name) => ({ folder: name, name }));
		if (ib.length === 0) {
			return this.reportExportPrepareFailure('В информационной базе нет расширений', opts, 'info');
		}
		// При создании каталогов имена, которых нет в базе, перечисляет catalogsFromNames.
		const selected = await pickExtensions(ib, projectMemento(), opts);
		if (selected === undefined) {
			return;
		}
		if (selected.length === 0) {
			return this.reportEmptySelection(
				`Расширений ${emptySelectionSource('solution', opts)} в базе нет`,
				opts
			);
		}

		const requested = normalizeConfiguredExtensions(opts?.extensions);
		const unknown = requested.filter((wanted) => findExtension(
			listed.names.map((name) => ({ folder: name, name })),
			wanted
		) === undefined);
		const settled = await this.catalogsFromNames(
			workspaceRoot,
			container,
			selected.map((extension) => extension.name),
			unknown,
			opts
		);
		if ('error' in settled) {
			if (settled.quiet) {
				return opts?.wait === true ? this.executionError(settled.error) : undefined;
			}
			return this.reportExportPrepareFailure(settled.error, opts, settled.level);
		}
		log.info(settled.text);
		if (opts?.wait === true) {
			return { success: true, exitCode: 0, stdout: settled.text, stderr: '' };
		}
		await showTextTask(commandName.title, settled.text, workspaceRoot);
		return undefined;
	}

	/**
	 * Выгружает расширения из информационной базы в исходники
	 *
	 * Если в раскладке уже есть расширения, выгружает выбранные в их каталоги:
	 * у проекта EDT это сам проект. Пустые каталоги, заведённые под расширения
	 * базы, тоже участвуют. Если каталогов нет совсем, берёт имена из
	 * информационной базы, заводит каталоги и выгружает в них.
	 *
	 * @returns Промис, который разрешается после запуска команд
	 */
	async dumpToSrc(
		mode: 'dump' | 'dumpIncrement',
		opts?: CommandExecutionOptions
	): Promise<StructuredCommandResult | void> {
		const started = await this.beginIbExport(opts);
		if (started === undefined || typeof started !== 'string') {
			return started;
		}

		const prepared = await this.prepareTargetsForIbExport(started, opts);
		if (prepared === undefined || !Array.isArray(prepared)) {
			return prepared;
		}
		const placed = await this.placeDumpTargets(started, prepared, opts);
		if (placed === undefined || !Array.isArray(placed)) {
			return placed;
		}

		const ibConnectionParam = await this.vrunner.getIbConnectionParam();
		const increment = mode === 'dumpIncrement';
		const sync = increment && await this.vrunner.supportsVRunnerFeature('syncDump');
		const commandName = increment ? getDumpExtensionIncrementToSrcCommandName() : getDumpExtensionToSrcCommandName();
		return this.runExtensionBatch(
			placed.map((target) => ({
				kind: 'cfe.dumpIbToSrc' as const,
				extensionName: target.extensionName,
				out: target.dir,
				sync,
				common: ibConnectionParam
			})),
			opts,
			commandName.title,
			commandName.id,
			{ prepare: async (index) => {
				await fs.mkdir(path.join(started, placed[index].dir), { recursive: true });
			} }
		);
	}

	/**
	 * Выгружает расширение из информационной базы в .cfe файл
	 *
	 * Если в исходниках есть каталоги, выгружает выбранные, включая пустые
	 * каталоги под расширения базы. Если каталогов нет совсем, берёт имена
	 * из информационной базы: для *.cfe папки исходников не нужны.
	 *
	 * @returns Промис, который разрешается после запуска команд
	 */
	async dumpToCfe(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		const started = await this.beginIbExport(opts);
		if (started === undefined || typeof started !== 'string') {
			return started;
		}

		const prepared = await this.prepareTargetsForIbExport(started, opts);
		if (prepared === undefined || !Array.isArray(prepared)) {
			return prepared;
		}

		// Файл зовётся по каталогу, как и у сборки: одно расширение, один файл
		const directory = path.join(this.vrunner.getOutPath(), BUILD_SUBDIRS.cfe);
		const outputs = await this.resolveOutputs(
			prepared.map((target): OutputTarget => ({
				label: `расширения «${target.extensionName}»`,
				type: 'cfe',
				directory,
				name: target.folder,
				variables: { name: target.extensionName, folder: target.folder },
				unavailable: { version: 'версию расширения из базы прочитать нельзя' },
			})),
			opts,
			true
		);
		if (!Array.isArray(outputs)) {
			return outputs;
		}

		const ibConnectionParam = await this.vrunner.getIbConnectionParam();
		const commandName = getDumpExtensionToCfeCommandName();
		return this.runExtensionBatch(
			prepared.map((target, index) => ({
				kind: 'cfe.unloadIbToCfe' as const,
				extensionName: target.extensionName,
				out: outputs[index],
				common: ibConnectionParam
			})),
			opts,
			commandName.title,
			commandName.id,
			{ artifacts: outputs }
		);
	}

	/**
	 * Собирает .cfe файл из исходников
	 * 
	 * Для каждого расширения раскладки выполняет команду `compileexttocfe`.
	 * Исходники расширений компилируются в бинарные .cfe файлы в папку сборки,
	 * файл зовётся по каталогу расширения.
	 * 
	 * @returns Промис, который разрешается после запуска команд
	 */
	async compile(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		const selected = await this.chooseExtensions(opts, 'solution');
		if (!Array.isArray(selected)) {
			return selected;
		}
		const workspaceRoot = this.vrunner.getWorkspaceRoot();
		const directory = path.join(this.vrunner.getOutPath(), BUILD_SUBDIRS.cfe);
		const outputs = await this.resolveOutputs(
			selected.map((extension): OutputTarget => ({
				label: `расширения «${extension.name}»`,
				type: 'cfe',
				directory,
				name: extension.folder,
				variables: { folder: extension.folder },
				lazy: workspaceRoot
					? {
							name: () => readSourceProperty(this.context, workspaceRoot, extension, 'name'),
							version: () => readSourceProperty(this.context, workspaceRoot, extension, 'version'),
						}
					: undefined,
			})),
			opts,
			true
		);
		if (!Array.isArray(outputs)) {
			return outputs;
		}

		const commandName = getBuildExtensionCommandName();
		return this.runExtensionBatch(
			selected.map((extension, index) => ({
				kind: 'cfe.buildCfe' as const,
				src: extension.dir,
				out: outputs[index],
				extensionName: extension.name,
			})),
			opts,
			commandName.title,
			commandName.id,
			{ artifacts: outputs }
		);
	}

	/**
	 * Загружает тестовые расширения в ИБ из исходников.
	 *
	 * Тестовые расширения живут отдельно от решения (`tests/cfe`,
	 * по умолчанию `tests/cfe`): сам YAxUnit и расширение с тестами - обычные
	 * подкаталоги там же. Показывается тот же выбор, что и у расширений
	 * решения, поэтому можно подключить только тесты или только инструмент.
	 *
	 * @param opts - Опции выполнения
	 * @returns void в UI-режиме, StructuredCommandResult при wait: true
	 */
	async loadTestsFromSrc(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		const ibConnectionParam = await this.vrunner.getIbConnectionParam();
		const commandName = getLoadTestExtensionsCommandName();

		return this.executeForAllExtensions(
			(extension) => ({
				kind: 'cfe.loadFromSrc',
				src: extension.dir,
				extensionName: extension.name,
				updateDb: true,
				common: ibConnectionParam,
			}),
			commandName.title,
			opts,
			commandName.id,
			'tests'
		);
	}

	/**
	 * Собирает тестовые расширения из исходников в *.cfe.
	 *
	 * Как и у тестовых обработок, собранное кладётся в каталог результатов
	 * сборки и в репозиторий не попадает.
	 *
	 * @param opts - Опции выполнения
	 * @returns void в UI-режиме, StructuredCommandResult при wait: true
	 */
	async buildTests(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		const commandName = getBuildTestExtensionsCommandName();
		const buildPath = this.vrunner.getOutPath();

		return this.executeForAllExtensions(
			(extension) => ({
				kind: 'cfe.buildCfe',
				src: extension.dir,
				out: path.join(buildPath, BUILD_SUBDIRS.testsCfe, `${extension.folder}.cfe`),
				extensionName: extension.name,
			}),
			commandName.title,
			opts,
			commandName.id,
			'tests'
		);
	}

	/**
	 * Выгружает установленные тестовые расширения из ИБ в исходники.
	 *
	 * Нужно для первичного переноса существующего расширения с тестами под
	 * контроль версий - как «Разобрать unit тесты» у обработок.
	 *
	 * @param opts - Опции выполнения
	 * @returns void в UI-режиме, StructuredCommandResult при wait: true
	 */
	async dumpTestsToSrc(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		const ibConnectionParam = await this.vrunner.getIbConnectionParam();
		const commandName = getDumpTestExtensionsCommandName();

		return this.executeForAllExtensions(
			(extension) => ({
				kind: 'cfe.dumpIbToSrc',
				extensionName: extension.name,
				out: extension.dir,
				common: ibConnectionParam,
			}),
			commandName.title,
			opts,
			commandName.id,
			'tests'
		);
	}

	/**
	 * Разбирает собранные тестовые *.cfe в исходники.
	 *
	 * Берёт файлы из каталога сборки тестовых расширений и раскладывает каждый
	 * в свой подкаталог корня тестов (`tests/cfe`). Разбирается сам файл, а не то, что
	 * установлено в ИБ: так подключают полученный со стороны YAxUnit.cfe.
	 *
	 * @param opts - Опции выполнения
	 * @returns void в UI-режиме, StructuredCommandResult при wait: true
	 */
	async decompileTests(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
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
		{
			const gate = await this.settingsGate(opts);
			if (gate) {
				return gate === 'blocked' ? undefined : gate;
			}
		}

		const buildPath = this.vrunner.getOutPath();
		const buildDir = path.join(buildPath, BUILD_SUBDIRS.testsCfe);
		const cfeBuildPath = path.resolve(cwd, buildDir);

		if (opts?.wait === true) {
			try {
				const stats = await fs.stat(cfeBuildPath);
				if (!stats.isDirectory()) {
					return this.executionError(`Каталог ${buildDir} не найден`);
				}
			} catch {
				return this.executionError(`Каталог ${buildDir} не найден`);
			}
		} else if (!(await this.checkDirectoryExists(cfeBuildPath, `Папка ${buildDir} не является директорией`))) {
			return;
		}

		const cfeFiles = await this.getFilesByExtension(cfeBuildPath, '.cfe', `Ошибка при чтении папки ${buildDir}`);
		if (cfeFiles.length === 0) {
			if (opts?.wait === true) {
				return this.executionError(`В каталоге ${buildDir} нет файлов .cfe`);
			}
			log.info(`В папке ${buildDir} не найдено файлов .cfe`);
			vscode.window.showInformationMessage(`В папке ${buildDir} не найдено файлов .cfe`);
			return;
		}

		const selectedCfeFiles = await this.selectCfeFiles(cfeFiles, opts, 'tests');
		if (!Array.isArray(selectedCfeFiles)) {
			return selectedCfeFiles;
		}
		if (selectedCfeFiles.length === 0) {
			return this.reportEmptySelection(
				`В каталоге ${buildDir} нет файлов .cfe тестовых расширений ${emptySelectionSource('tests', opts)}`,
				opts
			);
		}

		const ibConnectionParam = await this.vrunner.getIbConnectionParam();
		const commandName = getDecompileTestExtensionsCommandName();
		const roots = await this.layoutExtensions('tests');
		const intents: VRunnerIntent[] = [];
		for (const cfeFile of selectedCfeFiles) {
			const target = await this.cfeTarget(cwd, cfeFile, roots, 'tests');
			if (target === undefined) {
				return this.reportExportPrepareFailure(NO_PLACE_FOR_EDT_EXTENSION, opts, 'error');
			}
			intents.push({
				kind: 'cfe.decompileCfeFile',
				file: this.pathForCmd(path.join(buildDir, cfeFile)),
				extensionName: target.extensionName,
				out: this.pathForCmd(target.out),
				common: ibConnectionParam,
			});
		}

		return this.runExtensionBatch(intents, opts, commandName.title, commandName.id);
	}

	/**
	 * Добавляет YAxUnit в тестовые расширения.
	 *
	 * @param opts - Опции выполнения
	 * @returns void в UI-режиме, StructuredCommandResult при wait: true
	 */
	addYaxunit(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		return this.addReleasedExtension(YAXUNIT, getAddYaxunitCommandName(), opts);
	}

	/**
	 * Добавляет MCP Vanessa Automation в тестовые расширения.
	 *
	 * Скачивает client_mcp.cfe из релиза и разбирает в исходники, как YAxUnit.
	 * В базу расширение загружает «Загрузить тестовые расширения».
	 *
	 * @param opts - Опции выполнения
	 * @returns void в UI-режиме, StructuredCommandResult при wait: true
	 */
	addVanessaMcp(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		return this.addReleasedExtension(VANESSA_MCP, getAddVanessaMcpCommandName(), opts);
	}

	/**
	 * Скачивает файл расширения из релиза в каталог сборки тестовых расширений и
	 * разбирает его в исходный код, как «Разобрать тестовые расширения». В базу
	 * расширение загружает «Загрузить тестовые расширения».
	 *
	 * Версию выбирают из списка релизов; вызов агентом берёт последний стабильный релиз.
	 *
	 * @param extension - Расширение и его репозиторий
	 * @param commandName - Команда, от имени которой идёт разборка
	 * @param opts - Опции выполнения
	 * @returns void в UI-режиме, StructuredCommandResult при wait: true
	 */
	private async addReleasedExtension(
		extension: ReleasedExtension,
		commandName: CommandNameAndTitle,
		opts?: CommandExecutionOptions
	): Promise<StructuredCommandResult | void> {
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
		{
			const gate = await this.settingsGate(opts);
			if (gate) {
				return gate === 'blocked' ? undefined : gate;
			}
		}

		const cfeFile = `${extension.extensionName}.cfe`;
		// Место проверяется до загрузки: без него скачанный файл некуда разобрать
		const target = await this.cfeTarget(cwd, cfeFile, await this.layoutExtensions('tests'), 'tests');
		if (target === undefined) {
			return this.reportExportPrepareFailure(NO_PLACE_FOR_EDT_EXTENSION, opts, 'error');
		}

		const headers = githubHeaders(resolveGithubToken());
		let releases: ExtensionRelease[];
		try {
			releases = parseExtensionReleases(await fetchJson(releasesUrl(extension), headers), extension);
		} catch (error) {
			log.warn(`Список релизов ${extension.label} не получен: ${String(error)}`);
			return this.reportExportPrepareFailure(offlineHint(extension), opts, 'error');
		}
		if (releases.length === 0) {
			return this.reportExportPrepareFailure(`В релизах ${extension.label} не найден файл расширения *.cfe.`, opts, 'error');
		}
		const release = opts === undefined ? await pickExtensionRelease(extension, releases) : latestExtensionRelease(releases);
		if (release === undefined) {
			return;
		}

		const buildPath = this.vrunner.getOutPath();
		const cfePath = path.resolve(cwd, buildPath, BUILD_SUBDIRS.testsCfe, cfeFile);
		// Файл заменяется только скачанным целиком: оборванная загрузка не портит прежний
		const partPath = `${cfePath}.${randomUUID()}.part`;
		const status = showStatus(`Загрузка ${extension.label} ${release.tag}…`);
		try {
			await streamDownload(release.assetUrl, partPath, { ...headers, Accept: 'application/octet-stream' });
			const matches = await downloadMatchesAsset(partPath, release);
			if (!matches) {
				const message = matches === false
					? `Скачанный файл ${release.assetName} не совпадает с релизом. Проверьте сеть и прокси.`
					: `Не удалось проверить ${release.assetName}. В релизе нет контрольной суммы и размера файла.`;
				log.warn(`${extension.label} ${release.tag}: ${message}`);
				return this.reportExportPrepareFailure(message, opts, 'error');
			}
			await fs.rename(partPath, cfePath);
		} catch (error) {
			log.warn(`${extension.label} ${release.tag} не загружен: ${String(error)}`);
			return this.reportExportPrepareFailure(offlineHint(extension), opts, 'error');
		} finally {
			status.dispose();
			await fs.rm(partPath, { force: true }).catch(() => undefined);
		}
		log.info(`${extension.label} ${release.tag} загружен в ${cfePath}`);

		const intent: VRunnerIntent = {
			kind: 'cfe.decompileCfeFile',
			file: this.pathForCmd(path.join(buildPath, BUILD_SUBDIRS.testsCfe, cfeFile)),
			extensionName: target.extensionName,
			out: this.pathForCmd(target.out),
			common: await this.vrunner.getIbConnectionParam(),
		};
		const notices: string[] = [];
		const result = await this.runExtensionBatch([intent], opts, commandName.title, commandName.id, {
			finish: async succeeded => {
				if (!succeeded) {
					return {};
				}
				try {
					await installExtensionLicenses(cwd, extension, release.tag, this.context.extensionPath, assertFilesSaved);
				} catch (error) {
					log.warn(`Лицензия ${extension.label} ${release.tag} не сохранена: ${String(error)}`);
					const message = `Не удалось сохранить лицензию ${extension.label}. Проверьте причину в журнале 1C: Platform Tools и повторите добавление.`;
					if (opts?.wait === true) {
						notices.push(message);
					} else {
						void vscode.window.showWarningMessage(message);
					}
				}
				return {};
			},
		});
		return this.appendNotices(result, notices);
	}

	/**
	 * Разбирает собранные *.cfe решения в исходники.
	 *
	 * Берёт файлы из каталога сборки расширений и раскладывает каждый в свой
	 * каталог. Разбирается сам файл, а не расширение, установленное в базе.
	 *
	 * @param opts - Опции выполнения
	 * @returns void в UI-режиме, StructuredCommandResult при wait: true
	 */
	async decompile(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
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
		{
			const gate = await this.settingsGate(opts);
			if (gate) {
				return gate === 'blocked' ? undefined : gate;
			}
		}

		const buildPath = this.vrunner.getOutPath();
		const cfeBuildPath = path.resolve(cwd, buildPath, BUILD_SUBDIRS.cfe);

		if (opts?.wait === true) {
			try {
				const stats = await fs.stat(cfeBuildPath);
				if (!stats.isDirectory()) {
					return this.executionError(`Каталог ${buildPath}/cfe не найден`);
				}
			} catch {
				return this.executionError(`Каталог ${buildPath}/cfe не найден`);
			}
		} else if (!(await this.checkDirectoryExists(cfeBuildPath, `Папка ${buildPath}/cfe не является директорией`))) {
			return;
		}

		const cfeFiles = await this.getFilesByExtension(cfeBuildPath, '.cfe', `Ошибка при чтении папки ${buildPath}/cfe`);
		if (cfeFiles.length === 0) {
			if (opts?.wait === true) {
				return this.executionError(`В каталоге ${buildPath}/cfe нет файлов .cfe`);
			}
			log.info(`В папке ${buildPath}/cfe не найдено файлов .cfe`);
			vscode.window.showInformationMessage(`В папке ${buildPath}/cfe не найдено файлов .cfe`);
			return;
		}

		const selectedCfeFiles = await this.selectCfeFiles(cfeFiles, opts);
		if (!Array.isArray(selectedCfeFiles)) {
			return selectedCfeFiles;
		}
		if (selectedCfeFiles.length === 0) {
			return this.reportEmptySelection(
				`В каталоге ${buildPath}/cfe нет файлов .cfe расширений ${emptySelectionSource('solution', opts)}`,
				opts
			);
		}

		const ibConnectionParam = await this.vrunner.getIbConnectionParam();
		const commandName = getDecompileExtensionCommandName();
		const roots = await this.layoutExtensions('solution');
		const intents: VRunnerIntent[] = [];
		for (const cfeFile of selectedCfeFiles) {
			const target = await this.cfeTarget(cwd, cfeFile, roots, 'solution');
			if (target === undefined) {
				return this.reportExportPrepareFailure(NO_PLACE_FOR_EDT_EXTENSION, opts, 'error');
			}
			intents.push({
				kind: 'cfe.decompileCfeFile',
				file: this.pathForCmd(path.join(buildPath, BUILD_SUBDIRS.cfe, cfeFile)),
				extensionName: target.extensionName,
				out: this.pathForCmd(target.out),
				common: ibConnectionParam,
			});
		}

		return this.runExtensionBatch(intents, opts, commandName.title, commandName.id);
	}
}
