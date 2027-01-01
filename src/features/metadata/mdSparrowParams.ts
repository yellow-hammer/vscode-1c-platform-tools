/**
 * Надёжный канал команд md-sparrow через UTF-8 JSON-файл (изменения и чтение).
 *
 * На Windows лаунчер `java.exe` декодирует `argv` через ANSI-кодовую страницу ОС
 * (её расширение не контролирует, а `-Dsun.jnu.encoding` на это не влияет — свойство read-only),
 * поэтому кириллические имена и пути, переданные как опции/аргументы, превращаются в `?`.
 * Здесь все строковые значения (пути, имена, JSON-payload) уходят в UTF-8 JSON, а в `argv`
 * остаётся только ASCII-путь к самому файлу параметров (`os.tmpdir()` ASCII во всех реальных
 * конфигурациях: кириллическое имя пользователя возможно лишь на cp1251, где argv и так не искажается).
 *
 * - `runMdSparrowParamsMutation` → подкоманда `apply-mutation` (мутации, set, scaffold);
 * - `runMdSparrowParamsRead` → подкоманда `read-json` (свойства/структура/дерево/граф/списки), JSON в stdout.
 *
 * @module mdSparrowParams
 */

import * as os from 'node:os';
import * as path from 'node:path';
import * as fs from 'node:fs/promises';
import * as vscode from 'vscode';
import { runMdSparrow, type MdSparrowRunResult } from './mdSparrowRunner';
import { cachedByFiles, forgetCachedReads, runtimeSalt } from './mdSparrowCache';
import { notifyMetadataFileMoved, notifyMetadataFilesChanged, notifyMetadataSupportChanged, type MetadataFileMove } from './metadataFileChanges';
import type { MdSparrowRuntime } from './mdSparrowBootstrap';
import { projectConfiguration } from '../../shared/projectConfiguration';
import { formDescriptorFileOf, objectDirectoryOf, renamedObjectFileOf, templateDescriptorFileOf } from '../../shared/objectPaths';

/** Операция; значения совпадают с именами одиночных подкоманд md-sparrow. */
export type MdSparrowOp =
	// изменения (apply-mutation)
	| 'cf-md-object-delete'
	| 'cf-md-object-rename'
	| 'cf-md-object-duplicate'
	| 'cf-md-attribute-add'
	| 'cf-md-attribute-rename'
	| 'cf-md-attribute-delete'
	| 'cf-md-attribute-duplicate'
	| 'cf-md-tabular-section-add'
	| 'cf-md-tabular-section-rename'
	| 'cf-md-tabular-section-delete'
	| 'cf-md-tabular-section-duplicate'
	| 'cf-md-tabular-attribute-add'
	| 'cf-md-tabular-attribute-rename'
	| 'cf-md-tabular-attribute-delete'
	| 'cf-md-tabular-attribute-duplicate'
	| 'cf-md-attribute-reorder'
	| 'cf-md-tabular-section-reorder'
	| 'cf-md-tabular-attribute-reorder'
	| 'cf-md-enum-value-add'
	| 'cf-md-enum-value-rename'
	| 'cf-md-enum-value-delete'
	| 'cf-md-enum-value-duplicate'
	| 'cf-md-enum-value-reorder'
	| 'cf-md-accounting-flag-add'
	| 'cf-md-accounting-flag-rename'
	| 'cf-md-accounting-flag-delete'
	| 'cf-md-accounting-flag-reorder'
	| 'cf-md-ext-dimension-accounting-flag-add'
	| 'cf-md-ext-dimension-accounting-flag-rename'
	| 'cf-md-ext-dimension-accounting-flag-delete'
	| 'cf-md-ext-dimension-accounting-flag-reorder'
	| 'cf-md-dimension-add'
	| 'cf-md-dimension-rename'
	| 'cf-md-dimension-delete'
	| 'cf-md-dimension-duplicate'
	| 'cf-md-dimension-reorder'
	| 'cf-md-resource-add'
	| 'cf-md-resource-rename'
	| 'cf-md-resource-delete'
	| 'cf-md-resource-duplicate'
	| 'cf-md-resource-reorder'
	| 'external-artifact-rename'
	| 'external-artifact-delete'
	| 'external-artifact-duplicate'
	| 'external-artifact-add'
	| 'external-artifact-properties-set'
	| 'cf-md-command-add'
	| 'cf-md-command-rename'
	| 'cf-md-command-delete'
	| 'cf-md-command-reorder'
	| 'cf-md-object-set'
	| 'cf-md-object-inheritance-reset'
	| 'cf-md-object-patch'
	| 'cf-configuration-properties-set'
	| 'configuration-version-set'
	| 'bsp-external-version-set'
	| 'bsp-library-version-set'
	| 'bsp-external-versions-get'
	| 'bsp-libraries-get'
	| 'cf-form-item-properties-set'
	| 'cf-form-item-add'
	| 'cf-form-item-delete'
	| 'cf-form-item-rename'
	| 'cf-form-item-move'
	| 'cf-form-item-bind'
	| 'cf-form-attribute-borrow'
	| 'cf-form-attribute-add'
	| 'cf-form-attribute-delete'
	| 'cf-form-attribute-rename'
	| 'cf-form-attribute-set'
	| 'cf-form-command-add'
	| 'cf-form-command-delete'
	| 'cf-form-command-rename'
	| 'cf-form-command-set'
	| 'cf-form-parameter-add'
	| 'cf-form-parameter-delete'
	| 'cf-form-parameter-rename'
	| 'cf-form-parameter-set'
	| 'cf-form-event-set'
	| 'cf-form-command-interface-edit'
	| 'init-empty-cf'
	| 'init-empty-cfe'
	| 'add-md-object'
	// чтение (read-json)
	| 'cf-md-object-get'
	| 'cf-md-object-inheritance-get'
	| 'cf-enum-labels'
	| 'cf-format-versions'
	| 'cf-md-object-enums'
	| 'cf-list-ref-types'
	| 'cf-md-object-structure-get'
	| 'cf-form-attribute-borrow-files'
	| 'cf-form-content-get'
	| 'cf-form-list-schema'
	| 'cf-form-list-settings-preview'
	| 'cf-form-item-properties'
	| 'cf-form-item-kinds'
	| 'cf-form-standard-commands'
	| 'cf-form-global-commands'
	| 'external-artifact-properties-get'
	| 'cf-configuration-properties-get'
	| 'cf-list-child-objects'
	| 'cf-list-all-child-objects'
	| 'cfe-borrow-object'
	| 'cf-form-add'
	| 'cf-form-compile'
	| 'cf-md-form-delete'
	| 'cf-md-form-rename'
	| 'cf-md-template-rename'
	| 'cf-md-template-delete'
	| 'cf-md-exchange-plan-content-get'
	| 'cf-md-predefined-get'
	| 'cf-md-child-choice-get'
	| 'cf-md-additional-indexes-get'
	| 'cf-md-characteristics-get'
	| 'cf-md-standard-attributes-get'
	| 'cf-md-characteristics-options'
	| 'cf-object-composition-get'
	| 'cf-filter-criterion-fields'
	| 'cf-md-exchange-plan-content-set'
	| 'cf-md-predefined-set'
	| 'cf-md-child-choice-set'
	| 'cf-md-additional-indexes-set'
	| 'cf-md-characteristics-set'
	| 'cf-md-standard-attributes-set'
	| 'cf-object-composition-set'
	| 'cf-list-catalogs'
	| 'cf-md-subsystem-tree'
	| 'cf-md-subsystem-command-interface-get'
	| 'cf-md-subsystem-command-visibility-set'
	| 'cf-role-rights-get'
	| 'cf-role-rights-set'
	| 'cf-object-rights-get'
	| 'cf-object-rights-set'
	| 'cf-support-get'
	| 'cf-support-object-get'
	| 'cf-support-object-states'
	| 'cf-support-object-mode-set'
	| 'cf-support-element-mode-set'
	| 'cf-support-remove'
	| 'cf-md-subsystem-command-placement-set'
	| 'cf-md-subsystem-command-order-set'
	| 'cf-md-subsystem-subsystems-order-set'
	| 'cf-md-subsystem-groups-order-set'
	| 'cf-dcs-info'
	| 'cf-job-schedule-get'
	| 'cf-job-schedule-set'
	| 'cf-spreadsheet-get'
	| 'cf-spreadsheet-set-cell'
	| 'cf-dcs-set-query'
	| 'cf-dcs-add-calculated-field'
	// правки схемы компоновки
	| 'cf-dcs-add-data-set'
	| 'cf-dcs-remove-data-set'
	| 'cf-dcs-rename-data-set'
	| 'cf-dcs-set-data-set-props'
	| 'cf-dcs-add-field'
	| 'cf-dcs-set-field'
	| 'cf-dcs-remove-field'
	| 'cf-dcs-add-link'
	| 'cf-dcs-set-link'
	| 'cf-dcs-remove-link'
	| 'cf-dcs-set-calculated-field'
	| 'cf-dcs-remove-calculated-field'
	| 'cf-dcs-add-total-field'
	| 'cf-dcs-set-total-field'
	| 'cf-dcs-remove-total-field'
	| 'cf-dcs-add-parameter'
	| 'cf-dcs-set-parameter'
	| 'cf-dcs-remove-parameter'
	// варианты настроек схемы компоновки
	| 'cf-dcs-settings-info'
	| 'cf-dcs-add-settings-variant'
	| 'cf-dcs-remove-settings-variant'
	| 'cf-dcs-set-settings-variant-props'
	| 'cf-dcs-add-structure-item'
	| 'cf-dcs-remove-structure-item'
	| 'cf-dcs-move-structure-item'
	| 'cf-dcs-set-group-fields'
	| 'cf-dcs-set-user-field'
	| 'cf-dcs-set-user-setting'
	| 'cf-dcs-set-selection'
	| 'cf-dcs-set-order'
	| 'cf-dcs-set-filter'
	| 'cf-dcs-set-parameter-value'
	| 'cf-dcs-add-appearance-item'
	| 'cf-dcs-set-appearance-item'
	| 'cf-dcs-remove-appearance-item'
	// автозаполнение полей, строгая проверка схемы (read-json) и макеты владельца
	| 'cf-dcs-autofill-fields'
	| 'cf-dcs-validate'
	| 'cf-dcs-template-add'
	| 'cf-dcs-template-remove'
	// словарь окна «Тип значения» (read-json)
	| 'cf-dcs-type-dictionary'
	| 'cf-metadata-file-info'
	| 'cf-template-content-kind'
	// таблицы языка запросов объекта (read-json)
	| 'cf-md-query-tables'
	// пакет операций (apply-mutation, поле operations)
	| 'batch'
	| 'project-metadata-tree'
	| 'onescript-library'
	| 'cf-md-graph'
	| 'cf-validate-dump';

/** Параметры команды; сериализуются в UTF-8 JSON и читаются `apply-mutation`/`read-json`. */
export interface MdSparrowParams {
	op: MdSparrowOp;
	configurationXml?: string;
	objectXml?: string;
	/** Версия файла objectXml, по которой подготовлена правка. */
	expectedSha256?: string;
	moduleFile?: string;
	moduleFiles?: string[];
	/** Файл содержимого формы: `Ext/Form.xml` в выгрузке конфигуратора, `Form.form` в проекте EDT. */
	formXml?: string;
	itemId?: string;
	parentId?: string;
	beforeId?: string;
	event?: string;
	handler?: string;
	callType?: string;
	artifactsRoot?: string;
	targetCfRoot?: string;
	/** Каталог проверяемой выгрузки: src/cf или каталог расширения. */
	cfRoot?: string;
	/** Каталог создаваемого расширения (init-empty-cfe). */
	targetCfeRoot?: string;
	/** Configuration.xml расширяемой конфигурации: источник режимов совместимости. */
	mainConfigurationXml?: string;
	/** Формат новых исходников: `designer` или `edt`. */
	format?: 'designer' | 'edt';
	/** Версия платформы в манифесте проекта EDT без базовой конфигурации. */
	runtimeVersion?: string;
	/** Префикс имён объектов расширения. */
	namePrefix?: string;
	/** Назначение расширения: patch, customization или add-on. */
	purpose?: string;
	projectRoot?: string;
	oneScriptExcludedDirs?: string[];
	/** Каталоги исходников относительно projectRoot; пусто — стандартные src/cf, src/cfe, src/epf, src/erf. */
	cfDir?: string;
	cfeDir?: string;
	epfDir?: string;
	erfDir?: string;
	/** Точные каталоги расширений и внешних объектов: заменяют перечисление подкаталогов общих каталогов. */
	cfeDirs?: string[];
	epfDirs?: string[];
	erfDirs?: string[];
	tag?: string;
	/** Отбор команд подсистемы по правам ролей. */
	roles?: string[];
	name?: string;
	oldName?: string;
	newName?: string;
	sourceName?: string;
	tabularSection?: string;
	/** Набор данных схемы компоновки (cf-dcs-*). */
	dataSet?: string;
	/** Путь к данным поля схемы компоновки (cf-dcs-*). */
	dataPath?: string;
	/** Вариант настроек схемы компоновки: имя среди прямых детей корня (cf-dcs-*). */
	variant?: string;
	/** Номер элемента схемы, у которого в формате нет ключа: связи и ресурсы. */
	index?: number;
	/** Источник данных нового набора (cf-dcs-add-data-set). */
	dataSource?: string;
	/** Версия схемы в формате `V2_20` (как флаг `-v`). */
	schemaVersion?: string;
	type?: string;
	kind?: string;
	synonym?: string;
	synonymEmpty?: boolean;
	autoName?: boolean;
	/** Заполнить MainDataCompositionSchema владельца новым макетом: только у видов с этим свойством (cf-dcs-template-add). */
	makeMain?: boolean;
	/** Строгая проверка схемы компоновки: XSD с поправками «как пишет платформа» (cf-dcs-validate). */
	strict?: boolean;
	/** Язык имён видов, таблиц и стандартных реквизитов в ответе (cf-md-query-tables); по умолчанию ru. */
	lang?: 'ru' | 'en';
	/** Отпечаток прочитанных правил поддержки: правка поверх устаревшего снимка отклоняется. */
	expectedGeneration?: string;
	/** Полезная нагрузка для set-операций: JSON DTO как строка. */
	payloadJson?: string;
	/** Не смотреть на правила поддержки: правка идёт так, будто поставки нет. */
	ignoreSupport?: boolean;
	/**
	 * Операции пакета (`op: 'batch'`): идут по порядку в одном сеансе записи, первый отказ отменяет
	 * весь пакет. `ignoreSupport` и `dryRun` задаются только у пакета, внутри операций это отказ.
	 */
	operations?: MdSparrowParams[];
}

/**
 * Учитывать ли поддержку поставщика: настройка расширения, по умолчанию включена.
 *
 * Когда её выключают, выгрузка правится так, будто поставки нет: библиотека не отказывает в
 * правке запрещённых объектов, а дерево не показывает признаков поддержки.
 *
 * @param cwd - Рабочий каталог операции с метаданными
 */
export function supportEnabled(cwd: string | undefined): boolean {
	return projectConfiguration(cwd).get<boolean>('metadata.supportEnabled') !== false;
}

function withSupportSetting(params: MdSparrowParams, cwd: string | undefined): MdSparrowParams {
	return supportEnabled(cwd) ? params : { ...params, ignoreSupport: true };
}

/**
 * Проверяет, разрешает ли поставщик правку объекта.
 *
 * @param runtime - Запуск md-sparrow
 * @param objectXml - Путь объекта или его содержимого
 * @param cwd - Рабочий каталог
 * @param fallback - Сообщение, если запрет пришёл без причины
 * @returns Промис, который разрешается причиной запрета или undefined
 */
export async function supportReadonlyReason(
	runtime: MdSparrowRuntime,
	objectXml: string,
	cwd: string,
	fallback: string
): Promise<string | undefined> {
	if (!supportEnabled(cwd)) {
		return undefined;
	}
	const result = await runMdSparrowParamsRead(runtime, { op: 'cf-support-object-get', objectXml }, { cwd });
	if (result.exitCode !== 0) {
		return undefined;
	}
	const state = JSON.parse(result.stdout) as { editable?: boolean; reason?: string };
	return state.editable === false ? state.reason || fallback : undefined;
}

/** Сквозной счётчик имён params-файлов: параллельные вызовы в одну миллисекунду не должны делить файл. */
let paramsFileSeq = 0;

async function writeParamsAndRun(
	runtime: MdSparrowRuntime,
	command: 'apply-mutation' | 'read-json',
	params: MdSparrowParams,
	options?: {
		cwd?: string;
		token?: vscode.CancellationToken;
	}
): Promise<MdSparrowRunResult> {
	paramsFileSeq += 1;
	const tmpPath = path.join(os.tmpdir(), `md-sparrow-${command}-${Date.now()}-${process.pid}-${paramsFileSeq}.json`);
	await fs.writeFile(tmpPath, JSON.stringify(params), 'utf8');
	try {
		return await runMdSparrow(runtime, [command, '--params', tmpPath], { ...options, label: `${command} ${params.op}` });
	} finally {
		await fs.unlink(tmpPath).catch(() => undefined);
	}
}

/**
 * Выполняет изменение метаданных через `apply-mutation --params <utf8-json>`.
 *
 * Удачная правка сообщает о файлах из своих параметров: открытые панели перечитывают их,
 * а панель переименованного или удалённого объекта уходит вслед за ним.
 *
 * @param runtime Среда выполнения md-sparrow (java + jar).
 * @param params Параметры операции (op и поля); пути, имена и payload идут в JSON, не в argv.
 * @param options cwd и токен отмены, как у {@link runMdSparrow}.
 */
export async function runMdSparrowParamsMutation(
	runtime: MdSparrowRuntime,
	params: MdSparrowParams,
	options?: {
		cwd?: string;
		token?: vscode.CancellationToken;
	}
): Promise<MdSparrowRunResult> {
	const operations = params.operations ?? [params];
	const moves = operations.flatMap(movedFilesOf);
	const affected = [...moves];
	for (const { op, objectXml, configurationXml } of operations) {
		if (!objectXml) {
			continue;
		}
		if (op === 'external-artifact-rename' || op === 'external-artifact-delete') {
			// md-sparrow переносит или удаляет весь каталог, имя которого может отличаться от имени XML.
			affected.push({ from: path.dirname(objectXml), directory: true });
		} else if (op === 'cf-md-object-rename' || op === 'cf-md-object-delete') {
			affected.push({ from: objectDirectoryOf(objectXml), directory: true });
			if (configurationXml) {
				affected.push({ from: configurationXml });
			}
		}
	}
	if (affected.length > 0) {
		const unsaved = vscode.workspace.textDocuments.find((document) => {
			if (!document.isDirty || document.uri.scheme !== 'file') {
				return false;
			}
			return affected.some((move) => {
				const relative = path.relative(move.from, document.uri.fsPath);
				return relative === '' || (move.directory && relative !== '..'
					&& !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
			});
		});
		if (unsaved) {
			return {
				exitCode: 2,
				stdout: '',
				stderr: `Сначала сохраните или отмените правки в файле «${path.basename(unsaved.fileName)}».`,
			};
		}
	}
	// Правка меняет файлы: прочитанное в этом сеансе больше не годится
	forgetCachedReads();
	const payload = withSupportSetting(params, options?.cwd);
	const result = await writeParamsAndRun(runtime, 'apply-mutation', payload, options);
	if (result.exitCode === 0) {
		if (params.configurationXml && params.op.startsWith('cf-support-')) {
			notifyMetadataSupportChanged(params.configurationXml);
		}
		const files = changedFilesOf(params);
		for (const move of moves) {
			notifyMetadataFileMoved(move);
			files.push(move.from, move.to);
		}
		notifyMetadataFilesChanged(files);
	}
	return result;
}

/**
 * Файлы правки вместе с файлами операций пакета, без повторов: иначе открытая панель перечитывала
 * бы один файл на каждую операцию.
 */
function changedFilesOf(params: MdSparrowParams): Array<string | undefined> {
	const files = [params.objectXml, params.configurationXml, params.formXml, params.moduleFile];
	for (const operation of params.operations ?? []) {
		files.push(operation.objectXml, operation.configurationXml, operation.formXml, operation.moduleFile);
	}
	return [...new Set(files)];
}

/** Пути описания и содержимого после переименования или удаления. */
function movedFilesOf(params: MdSparrowParams): MetadataFileMove[] {
	const { objectXml, op, newName } = params;
	if (!objectXml) {
		return [];
	}
	if (op === 'cf-md-object-rename' && newName) {
		return [{ from: objectXml, to: renamedObjectFileOf(objectXml, newName) }];
	}
	if (op === 'cf-md-object-delete') {
		return [{ from: objectXml }];
	}
	const form = op === 'cf-md-form-rename' || op === 'cf-md-form-delete';
	const template = op === 'cf-md-template-rename' || op === 'cf-md-template-delete';
	const name = newName ? params.oldName : params.name;
	if ((!form && !template) || !name) {
		return [];
	}
	const descriptor = form ? formDescriptorFileOf : templateDescriptorFileOf;
	const from = descriptor(objectXml, name);
	const folder = path.join(objectDirectoryOf(objectXml), form ? 'Forms' : 'Templates');
	const directory: MetadataFileMove = {
		from: path.join(folder, name),
		to: newName ? path.join(folder, newName) : undefined,
		directory: true,
	};
	return from ? [{ from, to: newName ? descriptor(objectXml, newName) : undefined }, directory] : [directory];
}

/**
 * Выполняет чтение метаданных через `read-json --params <utf8-json>`; результат — JSON в `stdout`.
 *
 * @param runtime Среда выполнения md-sparrow (java + jar).
 * @param params Параметры операции (op и поля); пути идут в JSON, не в argv.
 * @param options cwd и токен отмены, как у {@link runMdSparrow}.
 */
export async function runMdSparrowParamsRead(
	runtime: MdSparrowRuntime,
	params: MdSparrowParams,
	options?: {
		cwd?: string;
		token?: vscode.CancellationToken;
	}
): Promise<MdSparrowRunResult> {
	const payload = withSupportSetting(params, options?.cwd);
	const read = () => writeParamsAndRun(runtime, 'read-json', payload, options);
	if (!CACHED_READS.has(params.op)) {
		return read();
	}
	return cachedByFiles(
		`${params.op}|${params.objectXml ?? params.configurationXml ?? params.formXml ?? ''}`,
		dependenciesOf(params),
		[await runtimeSalt(runtime), JSON.stringify(payload)],
		read,
		(result) => result.exitCode === 0 && result.stdout.length <= CACHED_ANSWER_LIMIT,
		directoriesOf(params)
	);
}

/**
 * Ответы, которые зависят только от названного файла и правил поддержки его корня.
 *
 * Панель свойств зовёт их на каждый объект, а каждый запуск это ещё и старт JVM.
 */
const CACHED_READS: ReadonlySet<string> = new Set([
	'cf-metadata-file-info',
	'cf-md-object-get',
	'cf-md-object-structure-get',
	'cf-configuration-properties-get',
	'cf-md-object-enums',
	'cf-enum-labels',
	'cf-format-versions',
	'cf-list-child-objects',
	'cf-list-ref-types',
	'cf-md-subsystem-tree',
]);

/** Каталоги, описания в которых меняют ответ: состав подсистем лежит файлами рядом. */
export function directoriesOf(params: MdSparrowParams): string[] {
	if (params.op !== 'cf-md-subsystem-tree' || !params.configurationXml) {
		return [];
	}
	// В проекте EDT описание конфигурации лежит в своём каталоге, а подсистемы уровнем выше
	const objects = params.configurationXml.toLowerCase().endsWith('.mdo')
		? path.dirname(path.dirname(params.configurationXml))
		: path.dirname(params.configurationXml);
	return [path.join(objects, 'Subsystems')];
}

/** Ответ крупнее этого в памяти не держим: панель читает его заново. */
const CACHED_ANSWER_LIMIT = 4_000_000;

/** Сколько уровней вверх искать правила поставки: описание объекта лежит в подкаталогах корня. */
const SUPPORT_LEVELS = 5;

/** Файлы, от которых зависит ответ: сам файл, его каталог и правила поставки корня. */
function dependenciesOf(params: MdSparrowParams): string[] {
	const file = params.objectXml ?? params.configurationXml ?? params.formXml;
	if (!file) {
		return [];
	}
	const files = [file, path.dirname(file)];
	let directory = path.dirname(file);
	for (let level = 0; level < SUPPORT_LEVELS; level += 1) {
		files.push(path.join(directory, 'Ext', 'ParentConfigurations.bin'));
		files.push(path.join(directory, 'Configuration', 'Configuration.distr'));
		const parent = path.dirname(directory);
		if (parent === directory) {
			break;
		}
		directory = parent;
	}
	return files;
}
