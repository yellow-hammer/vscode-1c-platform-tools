import { CONVENTIONAL_PATHS } from '../shared/projectPaths';
import * as path from 'node:path';
import * as fs from 'node:fs/promises';
import * as vscode from 'vscode';
import { BaseCommand, type OutputTarget } from './baseCommand';
import {
	getLoadConfigurationFromSrcCommandName,
	getLoadConfigurationFromCfCommandName,
	getDumpConfigurationToSrcCommandName,
	getDumpConfigurationIncrementToSrcCommandName,
	getDumpConfigurationToCfCommandName,
	getDumpConfigurationToDistCommandName,
	getBuildConfigurationCommandName,
	getDecompileConfigurationCommandName,
	getLoadConfigurationIncrementFromSrcCommandName,
	getLoadConfigurationFromFilesByListCommandName
} from '../features/tools/commandNames';
import { configurationScope } from '../shared/activeConfiguration';
import { CONVERTED_CONFIGURATION_DIR, convertSourcesWithEdt } from '../features/edt/edtConvert';
import {
	EDT_NOT_FOUND_MESSAGE,
	edtWorkspaceDir,
	readEdtSettings,
	resolveEdt,
} from '../features/edt/edtRunner';
import { logger } from '../shared/logger';
import { decideUpdateDb } from '../features/configuration/updateDbDecision';
import type { CommandExecutionOptions, StructuredCommandResult } from '../shared/commandExecutionTypes';
import { readSourceProperty } from '../features/metadata/sourceProperties';
import type { EdtRunnerArgs } from '../shared/vrunnerCli/intents';

const log = logger.scope('commands');

/** Загрузка изменений проекта EDT есть только у vanessa-runner 3. */
const EDT_INCREMENT_NEEDS_V3 = 'Загрузка изменений проекта EDT есть в vanessa-runner 3.';

/** Почему у файла из базы нет имени и версии. */
const INFOBASE_PROPERTIES_UNKNOWN = 'имя и версию конфигурации из базы прочитать нельзя';

/**
 * Команды для работы с конфигурацией
 */
export class ConfigurationCommands extends BaseCommand {
	constructor(private readonly context: vscode.ExtensionContext) {
		super();
	}

	/**
	 * Файл конфигурации, собранной из исходного кода.
	 *
	 * @param name - Имя файла по умолчанию
	 */
	private async sourceConfigurationTarget(name: string): Promise<OutputTarget> {
		const workspaceRoot = this.vrunner.getWorkspaceRoot();
		const root = (await this.paths())?.configuration;
		return {
			label: 'конфигурации',
			type: 'cf',
			directory: this.vrunner.getOutPath(),
			name,
			variables: {
				folder: root && workspaceRoot ? path.basename(path.resolve(workspaceRoot, root.dir)) : undefined,
			},
			lazy: root && workspaceRoot
				? {
						name: () => readSourceProperty(this.context, workspaceRoot, root, 'name'),
						version: () => readSourceProperty(this.context, workspaceRoot, root, 'version'),
					}
				: undefined,
		};
	}

	/**
	 * Файл конфигурации, выгруженной из базы.
	 *
	 * @param name - Имя файла по умолчанию
	 */
	private infobaseConfigurationTarget(name: string): OutputTarget {
		return {
			label: 'конфигурации из информационной базы',
			type: 'cf',
			directory: this.vrunner.getOutPath(),
			name,
			variables: {},
			unavailable: { name: INFOBASE_PROPERTIES_UNKNOWN, version: INFOBASE_PROPERTIES_UNKNOWN },
		};
	}

	/** Инициализировать базу, загрузить конфигурацию целиком или загрузить изменения. */
	async loadFromSrc(
		mode: 'init' | 'load' | 'loadIncrement' = 'load',
		opts?: CommandExecutionOptions
	): Promise<StructuredCommandResult | void> {
		const workspaceRoot = this.getExecutionCwd(opts);
		if (!workspaceRoot) {
			return this.missingWorkspace(opts);
		}
		const src = await this.requireCfPath(opts);
		if (typeof src !== 'string') {
			return src;
		}
		const common = await this.vrunner.getIbConnectionParam();
		if (mode === 'init') {
			const command = getLoadConfigurationFromSrcCommandName(mode);
			return this.runIntent({ kind: 'infobase.init', src, common }, opts, command.title, undefined, command.id);
		}

		const increment = mode === 'loadIncrement';
		const gitIncrement = increment && !(await this.vrunner.supportsVRunnerFeature('cli3'));
		let edt: EdtRunnerArgs | undefined;
		if (increment && (await this.paths())?.configuration?.format === 'edt') {
			if (gitIncrement) {
				return this.reportUnavailable(EDT_INCREMENT_NEEDS_V3, opts);
			}
			const settings = readEdtSettings(workspaceRoot);
			const installation = resolveEdt(settings);
			if (!installation) {
				return this.reportUnavailable(EDT_NOT_FOUND_MESSAGE, opts);
			}
			edt = {
				cli: installation.cli,
				workspace: edtWorkspaceDir(workspaceRoot, this.vrunner.getOutPath(), settings),
				timeoutSeconds: settings.timeoutSeconds,
				vmargs: settings.vmargs,
			};
		}

		const updateDb = await decideUpdateDb(opts);
		if (updateDb === undefined) {
			return;
		}
		// Только update-dev --git-increment в 2.x читает SHA. В 3.x раннер ведёт свой индекс.
		if (gitIncrement && updateDb) {
			const prepared = await this.prepareGitIncrement(path.join(workspaceRoot, src), opts);
			if (prepared !== true) {
				return prepared;
			}
		}
		const command = increment ? getLoadConfigurationIncrementFromSrcCommandName() : getLoadConfigurationFromSrcCommandName();
		return this.runIntent(
			{ kind: 'cf.loadFromSrc', src, increment, edt, updateDb, common },
			opts, command.title, undefined, command.id
		);
	}

	async loadFromCf(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		if (!this.getExecutionCwd(opts)) {
			return this.missingWorkspace(opts);
		}
		const buildPath = this.vrunner.getOutPath();
		const cfFilePath = path.join(buildPath, '1Cv8.cf');
		const ibConnectionParam = await this.vrunner.getIbConnectionParam();
		const loadFromCfCmd = getLoadConfigurationFromCfCommandName();
		const updateDb = await decideUpdateDb(opts);
		if (updateDb === undefined) {
			return;
		}
		return this.runIntent(
			{ kind: 'cf.loadFileToIb', file: cfFilePath, updateDb, common: ibConnectionParam },
			opts, loadFromCfCmd.title, undefined, loadFromCfCmd.id
		);
	}

	async dumpToSrc(
		mode: 'dump' | 'dumpIncrement',
		opts?: CommandExecutionOptions
	): Promise<StructuredCommandResult | void> {
		if (!this.getExecutionCwd(opts)) {
			return this.missingWorkspace(opts);
		}
		const increment = mode === 'dumpIncrement';
		if (increment) {
			const edt = await this.refuseEdtConfiguration(opts);
			if (edt !== null) {
				return edt;
			}
		}

		const srcPath = (await this.activeCfPath()) ?? CONVENTIONAL_PATHS.cf;
		const sync = increment && await this.vrunner.supportsVRunnerFeature('syncDump');
		const common = await this.vrunner.getIbConnectionParam();
		const command = increment ? getDumpConfigurationIncrementToSrcCommandName() : getDumpConfigurationToSrcCommandName();
		return this.runIntent(
			{ kind: 'cf.dumpIbToSrc', out: srcPath, sync, common },
			opts, command.title, undefined, command.id
		);
	}

	async dumpToCf(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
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

		const outputs = await this.resolveOutputs([this.infobaseConfigurationTarget('1Cv8')], opts, true);
		if (!Array.isArray(outputs)) {
			return outputs;
		}
		const [outputPath] = outputs;
		const ibConnectionParam = await this.vrunner.getIbConnectionParam();
		const dumpToCfCmd = getDumpConfigurationToCfCommandName();
		return this.runIntent(
			{ kind: 'cf.unloadIbToCf', out: outputPath, common: ibConnectionParam },
			opts,
			dumpToCfCmd.title,
			outputPath,
			dumpToCfCmd.id
		);
	}

	async dumpToDist(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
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

		const outputs = await this.resolveOutputs([this.infobaseConfigurationTarget('1Cv8dist')], opts, true);
		if (!Array.isArray(outputs)) {
			return outputs;
		}
		const [outputPath] = outputs;
		const ibConnectionParam = await this.vrunner.getIbConnectionParam();
		const dumpToDistCmd = getDumpConfigurationToDistCommandName();
		return this.runIntent(
			{ kind: 'cf.makeDist', out: outputPath, common: ibConnectionParam },
			opts,
			dumpToDistCmd.title,
			outputPath,
			dumpToDistCmd.id
		);
	}

	async compile(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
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

		const srcPath = await this.requireCfPath(opts);
		if (typeof srcPath !== 'string') {
			return srcPath;
		}
		const outputs = await this.resolveOutputs([await this.sourceConfigurationTarget('1Cv8')], opts, true);
		if (!Array.isArray(outputs)) {
			return outputs;
		}
		const [outputPath] = outputs;
		const buildCmd = getBuildConfigurationCommandName();
		return this.runIntent(
			{ kind: 'cf.build', src: srcPath, out: outputPath },
			opts, buildCmd.title, outputPath, buildCmd.id
		);
	}

	/**
	 * Конвертирует исходный код конфигурации между форматами EDT и конфигуратора.
	 *
	 * Конвертирует сама 1С:EDT: формат источника известен из раскладки, результат
	 * пишется в другом формате.
	 *
	 * @param opts - Опции выполнения
	 */
	async convertSources(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		const workspaceRoot = this.ensureWorkspace();
		if (!workspaceRoot) {
			return;
		}
		if (!resolveEdt(readEdtSettings(workspaceRoot))) {
			return this.reportUnavailable(EDT_NOT_FOUND_MESSAGE, opts);
		}

		const source = (await configurationScope(workspaceRoot)).configuration;
		if (!source) {
			return this.reportUnavailable('В рабочей области нет исходного кода конфигурации.', opts);
		}

		const suffix = source.format === 'edt' ? 'cf-designer' : CONVERTED_CONFIGURATION_DIR;
		const outputPath = path.join(this.vrunner.getOutPath(), suffix);

		const converted = await convertSourcesWithEdt(
			workspaceRoot,
			{
				sourceDir: source.dir,
				format: source.format,
				outputPath: path.resolve(workspaceRoot, outputPath),
			},
			opts?.wait === true
		);
		return this.edtCommandResult(converted, outputPath, opts);
	}

	async decompile(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		const buildPath = this.vrunner.getOutPath();
		const inputPath = path.join(buildPath, '1Cv8.cf');
		const srcPath = (await this.activeCfPath()) ?? CONVENTIONAL_PATHS.cf;
		const decompileCmd = getDecompileConfigurationCommandName();
		return this.runIntent(
			{ kind: 'cf.decompileFile', file: inputPath, out: srcPath },
			opts, decompileCmd.title, undefined, decompileCmd.id
		);
	}

	private async prepareGitIncrement(
		src: string,
		opts?: CommandExecutionOptions
	): Promise<true | StructuredCommandResult | void> {
		const file = path.join(src, 'lastUploadedCommit.txt');
		let sha = opts?.sha;
		if (sha === undefined) {
			if (opts !== undefined) {
				return this.executionError('Для загрузки изменений в vanessa-runner 2.x передайте sha.');
			}
			const previous = await fs.readFile(file, 'utf8').catch(() => '');
			sha = await vscode.window.showInputBox({
				prompt: 'Введите SHA коммита для инкрементальной загрузки',
				placeHolder: 'Оставьте пустым для полной загрузки',
				value: previous.trim(),
				ignoreFocusOut: true
			});
			if (sha === undefined) {
				return;
			}
		}
		try {
			await fs.writeFile(file, sha.trim(), 'utf8');
			return true;
		} catch (error) {
			log.error(`Не удалось записать SHA в ${file}: ${(error as Error).message}`);
			return this.reportUnavailable('Не удалось записать SHA. Проверьте доступ к каталогу исходников.', opts);
		}
	}

	async loadFromFilesByList(opts?: CommandExecutionOptions): Promise<StructuredCommandResult | void> {
		const reject = this.rejectIfWait(
			opts,
			'Загрузка по objlist.txt требует подготовки списка в UI; wait: true недоступен'
		);
		if (reject) {
			return reject;
		}

		const workspaceRoot = this.ensureWorkspace();
		if (!workspaceRoot || !(await this.ensureOscriptAvailable())) {
			return;
		}

		const lines = await this.readObjlist(workspaceRoot);
		if (!lines) {
			return;
		}

		const srcPath = await this.requireCfPath(opts);
		if (typeof srcPath !== 'string') {
			return srcPath;
		}
		const edt = await this.refuseEdtConfiguration(opts);
		if (edt !== null) {
			return edt;
		}
		const configFullPath = path.resolve(workspaceRoot, srcPath);
		const configRelativePaths: string[] = [];
		for (const line of lines) {
			const fullPath = this.resolveObjlistLine(workspaceRoot, line);
			if (this.pathUnderBase(configFullPath, fullPath)) {
				const rel = this.relativePathSlash(configFullPath, fullPath);
				if (!configRelativePaths.includes(rel)) {
					configRelativePaths.push(rel);
				}
			}
		}

		if (configRelativePaths.length === 0) {
			log.info(`В objlist.txt нет путей в каталоге конфигурации ${srcPath}`);
			vscode.window.showInformationMessage(
				`В objlist.txt нет путей из каталога конфигурации ${srcPath}. Для расширений используйте команду «Загрузить из objlist.txt» в разделе «Расширения».`
			);
			return;
		}

		const buildPath = this.vrunner.getOutPath();
		const buildFullPath = path.join(workspaceRoot, buildPath);
		if (!(await this.ensureDirectoryExists(buildFullPath, `Ошибка при создании каталога ${buildPath}`))) {
			return;
		}

		const listFileName = 'objlist-config.txt';
		const listFilePath = path.join(buildFullPath, listFileName);
		if (!(await this.writeListFile(listFilePath, configRelativePaths, `Список конфигурации ${listFilePath}`))) {
			return;
		}

		const listFileForCmd = this.pathForCmd(buildPath) + '/' + listFileName;
		const ibConnectionParam = await this.vrunner.getIbConnectionParam();
		const loadByListCmd = getLoadConfigurationFromFilesByListCommandName();
		const updateDb = await decideUpdateDb(opts);
		if (updateDb === undefined) {
			return;
		}
		return this.runIntent(
			{
				kind: 'cf.loadFromSrc',
				src: this.pathForCmd(srcPath),
				listFile: listFileForCmd,
				updateDb,
				common: ibConnectionParam,
			},
			opts, loadByListCmd.title, undefined, loadByListCmd.id
		);
	}
}
