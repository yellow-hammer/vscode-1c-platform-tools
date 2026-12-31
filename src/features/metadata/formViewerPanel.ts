/**
 * Просмотр управляемой формы: дерево элементов, данные формы и схематичное превью.
 *
 * Модель формы читает md-sparrow. Оформление команд дополняем из того же снимка формы.
 *
 * @module formViewerPanel
 */

import * as path from 'node:path';
import * as fs from 'node:fs/promises';
import * as vscode from 'vscode';
import { XMLParser } from 'fast-xml-parser';
import { formSheetPreviews } from '../spreadsheet/formSpreadsheet';
import { readSpreadsheet } from '../spreadsheet/readSpreadsheet';
import { ensureMdSparrowRuntime } from './mdSparrowBootstrap';
import { runMdSparrowParamsRead, type MdSparrowParams } from './mdSparrowParams';
import { mdSparrowFileReader, type MdSparrowFileReader } from './mdSparrowFileInfo';
import { logger } from '../../shared/logger';
import { ensureBslModuleFile } from './bslModuleFile';
import { PROPERTY_PALETTE_VIEW_ID } from '../properties/propertyPaletteView';
import type {
	PropertyControlKind,
	PropertyGroup,
	PropertyPaletteState,
	PropertyPaletteViewProvider,
	PropertyRow,
} from '../properties/propertyPaletteView';
import { PROPERTY_GROUP_ORDER, enumValueLabel, propertyGroupName, propertyLabel } from './formItemPropertySpec';
import { beginOpenPanel, endOpenPanel, revealOpenPanel, renamedContentTitle, trackOpenContentPanel } from '../editors/openPanels';
import { registerFormPanel } from '../editors/formPanels';
import { edtRootOf, findConfigurationXmlAbove } from './dcsTargets';
import { pickDumpFormat } from './dumpFormatPick';
import {
	affectsFormDocument, applyFormChanges, beginFormEditing, canDiscardFormChanges, createBlankFormPrototype, discardFormChanges, formReadonlyReason,
	isFormDocumentDirty, registerFormCompanionSaves, saveFormDocument, withFormSnapshot, type FormCompanionChange,
} from './formEditingDocument';
import { ensureMdObjectKindLabels, mdObjectKindLabels } from './metadataObjectPropertiesPanel';
import {
	FORM_DATA_TABS, FORM_ITEM_KINDS, acceptsFormItem, canChangeStructure, dataOperation, editedFormValueType, findFormAttribute,
	formDataProperties, formItemNames, formItemsUsingData, formNameConflict, formTables, formTypeLabel, formValueTypes,
	hasFormColumns, isFormTable, itemFits, itemLocation,
	nextFormName, pickFormValueType, resolvePlacement, type FormDataTab, type FormItemKindOption, type FormPlacement, type FormRequest, type FormSelection,
} from './formEditing';
import { formEventChoices, formHandlerProcedures, formHandlerStub, type FormEventChoice, type FormEventContext } from './formEvents';
import { loadDcsQueryModel } from './dcsQueryOps';
import { editFormList, type ListSettingsChange } from './formListEditor';
import { dynamicListEdits, dynamicListTableError, dynamicListTableName, dynamicListTableNames, isDynamicList, type FormDynamicList } from './formDynamicList';
import { formDataTree, pickFormDataPath } from './formDataPaths';
import { FORM_INTERFACE_GROUP_LABELS, formInterfaceOperation, type FormInterfaceItem } from './formCommandInterface';
import {
	formAppearanceChange, formAppearanceSummary, formAppearanceVariants, isFormAppearanceKind,
	pickFormAppearanceProperty, type FormStructuredProperty,
} from './formAppearanceProperties';
import { runMdSparrowMutation } from './mdSparrowMutationQueue';
import {
	formContentFileOf, formModuleNextTo, formOwnerFileOf, formatOfFile, helpDirectoryOf, objectDirectoryOf,
} from '../../shared/objectPaths';
import { declaredMethodName, declaresMethod } from '../../shared/bslDeclaration';

/** Обработчик события формы или элемента. */
export interface FormEventDto {
	name?: string;
	handler?: string;
	callType?: string;
}

/** Свойство вида элемента формы из словаря md-sparrow. */
export interface FormItemPropertySpecDto {
	name: string;
	kind: string;
	defaultValue?: string;
	values?: string[];
	/** Редактируемые поля составного значения, которые формат умеет записать. */
	fields?: string[];
	/** Свойство записано атрибутом стартового тега: точечная запись его не меняет. */
	attribute?: boolean;
}

interface FormItemPropertyChange {
	itemId?: string;
	property: string;
	value?: string | null;
	structuredValue?: FormStructuredProperty;
}

/** Словарь: вид элемента формы -> состав его свойств. */
export type FormItemPropertyDictionary = Record<string, FormItemPropertySpecDto[]>;

/** Элемент формы с вложенными элементами. */
export interface FormItemDto {
	type?: string;
	attached?: boolean;
	name?: string;
	id?: string;
	title?: string;
	dataPath?: string;
	additionSource?: string;
	group?: string;
	showTitle?: string;
	titleLocation?: string;
	representation?: string;
	visible?: boolean;
	enabled?: boolean;
	readOnly?: boolean;
	width?: string;
	height?: string;
	horizontalStretch?: string;
	verticalStretch?: string;
	/** Представление значения списка выбора: текст рядом с переключателем и флажком. */
	choicePresentation?: string;
	events?: FormEventDto[];
	items?: FormItemDto[];
	/** Свойства, записанные в файле: имя узла XML -> значение. */
	properties?: Record<string, string>;
	structuredProperties?: Record<string, FormStructuredProperty>;
}

/** Реквизит формы; у реквизита-таблицы заполнены колонки. */
export interface FormValueType {
	types?: string[];
	typeSets?: string[];
	typeIds?: string[];
	stringQualifiers?: { length?: string; allowedLength?: string };
	numberQualifiers?: { digits?: string; fractionDigits?: string; allowedSign?: string };
	dateQualifiers?: { dateFractions?: string };
	binaryDataQualifiers?: { length?: string; allowedLength?: string };
}

export interface FormAttributeDto {
	name?: string;
	title?: string;
	type?: FormValueType;
	main?: boolean;
	savedData?: boolean;
	columns?: FormAttributeDto[];
	/** Основная таблица динамического списка: по её полям идут пути к данным списка. */
	mainTable?: string;
	dynamicList?: FormDynamicList;
}

/** Содержимое формы, как его отдаёт md-sparrow. */
export interface FormContentDto {
	sheetPreviews?: Record<string, string>;
	commandAppearance?: Record<string, { representation?: string; picture?: FormStructuredProperty }>;
	title?: string;
	/**
	 * Свойства самой формы, записанные в корне файла: имя узла XML -> значение.
	 *
	 * Положение командной панели, автозаголовок и режим сохранения данных записаны у корня, а не у
	 * элемента, поэтому приходят отдельно от свойств элементов.
	 */
	properties?: Record<string, string>;
	structuredProperties?: Record<string, FormStructuredProperty>;
	/** Команды, исключённые из состава формы. */
	excludedCommands?: string[];
	commandInterface?: FormInterfaceItem[];
	items?: FormItemDto[];
	attributes?: FormAttributeDto[];
	commands?: { name?: string; title?: string; toolTip?: string; action?: string }[];
	parameters?: { name?: string; type?: FormValueType; key?: boolean }[];
	events?: FormEventDto[];
}

/** Параметры открытия просмотра формы. */
export interface OpenFormViewerParams {
	/** Файл содержимого формы: элементы, реквизиты, команды. */
	formXmlFsPath: string;
	/** Модуль формы рядом с содержимым. */
	moduleFsPath: string;
	/** Заголовок вкладки: имя формы с владельцем. */
	title: string;
	cwd: string;
	cfgPath?: string;
	schemaFlag?: string;
	/** Панель «Свойства»: показывает выделенный элемент формы. */
	propertyPalette?: PropertyPaletteViewProvider;
	prototype?: boolean;
	ownerFile?: string;
}

/**
 * Открывает подчинённую форму из дерева или панели свойств.
 *
 * @param params Владелец, имя формы и параметры редактора
 * @param form Вид и путь содержимого из состава объекта
 * @returns Завершается после открытия редактора или сообщения об обычной форме
 */
export async function openObjectFormViewer(
	params: Omit<OpenFormViewerParams, 'formXmlFsPath' | 'moduleFsPath'> & { objectXml: string; name: string },
	form?: { formType?: unknown; contentFile?: unknown }
): Promise<void> {
	if (form?.formType === 'ORDINARY') {
		void vscode.window.showInformationMessage(`Обычная форма «${params.name}» открывается в конфигураторе.`);
		return;
	}
	const formXml = typeof form?.contentFile === 'string' && form.contentFile
		? path.join(objectDirectoryOf(params.objectXml), form.contentFile)
		: formContentFileOf(params.objectXml, params.name);
	await openFormViewer({ ...params, ownerFile: params.objectXml, formXmlFsPath: formXml, moduleFsPath: formModuleNextTo(formXml) });
}

const log = logger.scope('metadata');

/** Состав свойств элементов зависит только от версии формата, поэтому читаем его один раз за сеанс. */
const itemPropertyDictionaryCache = new Map<string, FormItemPropertyDictionary>();

async function loadItemPropertyDictionary(
	runtime: Awaited<ReturnType<typeof ensureMdSparrowRuntime>>,
	schema: string,
	cwd: string,
	formXml: string
): Promise<FormItemPropertyDictionary | undefined> {
	// В EDT доступный состав зависит от Runtime-Version проекта.
	const cacheKey = `${runtime.jarPath}|${runtime.releaseTag ?? ''}|${schema || cwd}`;
	const cached = itemPropertyDictionaryCache.get(cacheKey);
	if (cached) {
		return cached;
	}
	const result = await runMdSparrowParamsRead(runtime, {
		op: 'cf-form-item-properties', schemaVersion: schema, formXml: schema ? undefined : formXml,
	}, { cwd });
	if (result.exitCode !== 0) {
		log.warn(`состав свойств элементов формы недоступен: ${result.stderr.trim() || `код ${result.exitCode}`}`);
		return undefined;
	}
	try {
		const dictionary = JSON.parse(result.stdout.trim()) as FormItemPropertyDictionary;
		itemPropertyDictionaryCache.set(cacheKey, dictionary);
		return dictionary;
	} catch (e) {
		log.warn(`состав свойств элементов формы не разобран: ${e instanceof Error ? e.message : String(e)}`);
		return undefined;
	}
}

/** Кнопка набора, которым платформа наполняет командную панель. */
export interface StandardCommandDto {
	/** Имя команды без приставки; не задано, если назвать команду не вышло. */
	command?: string;
	/** Подпись, когда команду назвать не вышло; иначе она берётся из словаря подписей. */
	label?: string;
	/** Как платформа рисует кнопку: `Text` или `Picture`. */
	representation?: string;
	/** Кнопка по умолчанию. */
	defaultButton?: boolean;
	/** Кнопка раскрывает подменю. */
	submenu?: boolean;
	/** Кнопка стоит после записанных кнопок панели, а не перед ними. */
	afterOwnButtons?: boolean;
}

/** Что платформа знает про стандартные команды формы: подписи, сторона панели и наборы. */
export interface StandardCommandsDto {
	/** Имя команды без приставки -> подпись, которую ставит платформа. */
	labels?: Record<string, string>;
	/** То же для стандартных команд таблицы: у них своя приставка и свои подписи. */
	tableLabels?: Record<string, string>;
	/** Команды у правого края панели, в том порядке, в каком они там идут. */
	atRight?: string[];
	/** Вид главного реквизита формы -> кнопки, которыми платформа наполнит её панель. */
	autoCommandBar?: Record<string, StandardCommandDto[]>;
	/** Вид данных таблицы -> кнопки, которыми платформа наполнит панель самой таблицы. */
	tableCommandBar?: Record<string, StandardCommandDto[]>;
}

/** Стандартные команды задаёт платформа, а не файл, поэтому читаем их один раз за сеанс. */
const standardCommandCache = new Map<string, StandardCommandsDto>();

/**
 * Стандартные команды формы от md-sparrow.
 *
 * Кнопка без своего заголовка подписана тем, как платформа называет команду, на которую та
 * ссылается, а часть таких кнопок платформа держит у правого края панели. Ни того, ни другого в
 * файле формы нет, поэтому и подписи, и стороны приходят из библиотеки.
 */
async function loadStandardCommands(
	runtime: Awaited<ReturnType<typeof ensureMdSparrowRuntime>>,
	cwd: string
): Promise<StandardCommandsDto> {
	const key = runtime.jarPath + '|' + (runtime.releaseTag ?? '');
	const cached = standardCommandCache.get(key);
	if (cached) {
		return cached;
	}
	const result = await runMdSparrowParamsRead(runtime, { op: 'cf-form-standard-commands' }, { cwd });
	if (result.exitCode !== 0) {
		log.warn('стандартные команды недоступны: кнопки останутся подписаны именами элементов');
		return {};
	}
	try {
		const commands = JSON.parse(result.stdout.trim()) as StandardCommandsDto;
		standardCommandCache.set(key, commands);
		return commands;
	} catch (e) {
		log.warn(`стандартные команды не разобраны: ${e instanceof Error ? e.message : String(e)}`);
		return {};
	}
}

const ERR_PREVIEW = 400;
const WRITABLE_FORM_OBJECTS = new Set([
	'CatalogObject', 'DocumentObject', 'ExchangePlanObject', 'ChartOfAccountsObject', 'ChartOfCalculationTypesObject',
	'ChartOfCharacteristicTypesObject', 'BusinessProcessObject', 'TaskObject', 'InformationRegisterRecordManager',
	'ConstantSet', 'ConstantsSet',
]);

export const FORM_EDITOR_VIEW_TYPE = '1c-platform-tools.formEditor';
const requestedForms = new Map<string, OpenFormViewerParams>();
type FormEventTarget = Extract<FormSelection, { kind: 'form' | 'item' }>;
type FormEventAction = 'open' | 'create' | 'assign';

/** Открывает содержимое формы в штатном редакторе VS Code. */
export async function openFormViewer(params: OpenFormViewerParams): Promise<void> {
	if (revealOpenPanel('form', params.formXmlFsPath) || !beginOpenPanel('form', params.formXmlFsPath)) {
		return;
	}
	requestedForms.set(params.formXmlFsPath, params);
	try {
		await vscode.commands.executeCommand('vscode.openWith', vscode.Uri.file(params.formXmlFsPath), FORM_EDITOR_VIEW_TYPE, {
			preview: false,
		});
	} catch (error) {
		log.error(`форма не открыта: ${errorText(error)}`);
		void vscode.window.showErrorMessage('Не удалось открыть форму.');
	} finally {
		endOpenPanel('form', params.formXmlFsPath);
	}
}

/** Регистрирует редактор, включая открытие файла формы из проводника. */
export function registerFormEditor(
	context: vscode.ExtensionContext, propertyPalette?: PropertyPaletteViewProvider
): vscode.Disposable {
	const editor = vscode.window.registerCustomEditorProvider(FORM_EDITOR_VIEW_TYPE, {
		async resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): Promise<void> {
			const file = document.uri.fsPath;
			const requested = requestedForms.get(file);
			requestedForms.delete(file);
			try {
				const edt = formatOfFile(file) === 'edt';
				const config = requested?.cfgPath ?? (edt
					? await edtRootOf(file).then((root) => root && path.join(root, 'Configuration', 'Configuration.mdo'))
					: await findConfigurationXmlAbove(file));
				const directory = edt ? path.dirname(file) : path.dirname(path.dirname(file));
				await resolveFormEditor(context, document, panel, {
					formXmlFsPath: file,
					moduleFsPath: formModuleNextTo(file),
					title: path.basename(directory),
					cwd: config ? path.dirname(config) : path.dirname(file),
					propertyPalette,
					...requested,
					cfgPath: config,
				});
			} catch (error) {
				log.error(`форма не прочитана: ${errorText(error)}`);
				void vscode.window.showErrorMessage(`Не удалось прочитать форму. ${errorText(error)}`.slice(0, ERR_PREVIEW));
				panel.dispose();
			}
		},
	}, { webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: false });
	const prototype = vscode.commands.registerCommand('1c-platform-tools.metadata.newFormPrototype', async () => {
		try {
			const runtime = await ensureMdSparrowRuntime(context);
			const { file, config } = await runMdSparrowMutation(() => createBlankFormPrototype(runtime));
			await openFormViewer({
				formXmlFsPath: file, moduleFsPath: formModuleNextTo(file), title: 'Набросок формы',
				cwd: path.dirname(config), cfgPath: config, propertyPalette, prototype: true,
			});
		} catch (error) {
			log.error(`набросок формы: ${errorText(error)}`);
			void vscode.window.showErrorMessage(`Не удалось создать набросок формы. ${errorText(error)}`.slice(0, ERR_PREVIEW));
		}
	});
	return vscode.Disposable.from(editor, prototype, registerFormCompanionSaves());
}

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

async function resolveFormEditor(
	context: vscode.ExtensionContext,
	document: vscode.TextDocument,
	panel: vscode.WebviewPanel,
	params: OpenFormViewerParams
): Promise<void> {
	const file = params.formXmlFsPath;
	const runtime = await ensureMdSparrowRuntime(context);
	const schema = await formSchemaFlag(context, params, mdSparrowFileReader(runtime));
	if (schema === undefined) {
		panel.dispose();
		return;
	}
	const pictureRoot = params.cfgPath && formatOfFile(file) !== 'edt'
		? vscode.Uri.file(path.join(path.dirname(params.cfgPath), 'CommonPictures')) : undefined;
	const pictures = new Map<string, string | undefined>();
	const read = async (snapshot: string) => {
		const model = await readFormContent(runtime, snapshot, schema, params.cwd);
		const sheets = (model.attributes ?? []).flatMap(a => a.name && a.type?.types?.includes('mxl:SpreadsheetDocument') ? [a.name] : []);
		if ((model.commands?.length || sheets.length) && formatOfFile(file) !== 'edt') {
			try {
				const xml = await fs.readFile(snapshot, 'utf8');
				if (model.commands?.length) {
					model.commandAppearance = formCommandAppearance(xml);
				}
				if (sheets.length) {
					model.sheetPreviews = await formSheetPreviews(xml, sheets,
						template => readSpreadsheet(runtime, template, schema, params.cwd),
						(name, error) => log.warn(`Не удалось прочитать лист ${name}: ${errorText(error)}`));
				}
			} catch (error) {
				log.warn(`Не удалось прочитать оформление формы: ${errorText(error)}`);
			}
		}
		if (pictureRoot) {
			await resolveFormPictures(panel.webview, pictureRoot, model, pictures);
		}
		return model;
	};
	await beginFormEditing(document);
	const readBuffer = () => withFormSnapshot(document, document.getText(), read);
	let contentVersion = document.version;
	const readConfiguration = (op: 'cf-configuration-properties-get' | 'cf-list-ref-types' | 'cf-list-all-child-objects') =>
		params.cfgPath ? runMdSparrowParamsRead(runtime, {
			op, configurationXml: params.cfgPath, schemaVersion: schema,
		}, { cwd: params.cwd }) : undefined;
	const [initial, dictionary, { getTitles, isSection, structure, objectXml }, readonlyReason, catalog, configuration] = await Promise.all([
		document.isDirty ? readBuffer() : read(file),
		loadItemPropertyDictionary(runtime, schema, params.cwd, file),
		loadTitleSource(runtime, params, schema),
		params.prototype ? undefined : formReadonlyReason(runtime, file, params.cwd),
		readFormItemKinds(runtime, file, schema, params.cwd),
		readConfiguration('cf-configuration-properties-get'),
		ensureMdObjectKindLabels(runtime, params.cwd),
	]);
	const compatibilityMode: string | undefined = configuration?.exitCode === 0
		? (JSON.parse(configuration.stdout) as { compatibilityMode?: string }).compatibilityMode : undefined;
	let content = initial;
	let selection: FormSelection | undefined = { kind: 'form' };
	const palette = params.propertyPalette;
	const kinds = mdObjectKindLabels();
	const webviewRoot = vscode.Uri.joinPath(context.extensionUri, 'resources', 'webview');
	panel.webview.options = { enableScripts: true, localResourceRoots: pictureRoot ? [webviewRoot, pictureRoot] : [webviewRoot] };
	panel.title = params.title;
	const isOpen = trackOpenContentPanel('form', file, panel, (newFile, name) => {
		const column = panel.viewColumn;
		panel.dispose();
		if (column) {
			void openFormViewer({
				...params,
				formXmlFsPath: newFile,
				moduleFsPath: formModuleNextTo(newFile),
				title: renamedContentTitle(params.title, name),
			});
		}
	});
	registerFormPanel(panel);

	const projected = new Map<string, string[]>();
	const listFields = (query: string) => {
		let names = projected.get(query);
		if (!names) {
			const parsed = loadDcsQueryModel(context.extensionPath).autofillSelection(query, isSection);
			names = 'fields' in parsed ? parsed.fields.map((field) => field.name) : [];
			projected.set(query, names);
		}
		return names;
	};
	const attributeTree = (titles: ReturnType<typeof getTitles>) => formDataTree(content.attributes ?? [], content.items ?? [],
		titles.dataPathTitles, titles.dataPathTypes, titles.tableKinds, listFields);
	const viewModel = () => {
		const titles = getTitles(content);
		return {
			title: params.title, formTitle: content.title ?? '', content, layoutDefaults: layoutDefaults(dictionary),
			pictureUris: Object.fromEntries(pictures),
			attributeTree: attributeTree(titles),
			...titles, readonlyReason,
			containerKinds: catalog && [...new Set(catalog.flatMap((kind) => kind.parents ?? []))],
			itemKindLabels: catalog && Object.fromEntries(catalog.map(({ type, label }) => [type, label])),
			dirty: isFormDocumentDirty(document), canDiscard: canDiscardFormChanges(document), version: contentVersion,
			typeLabels: Object.fromEntries(allDataTypes(content, titles).map((value) => [value, formTypeLabel(value, kinds)])),
			interfaceGroupLabels: FORM_INTERFACE_GROUP_LABELS,
			events: formEventChoices(content.events, eventContextFor()),
		};
	};
	const publish = () => {
		if (isOpen()) {
			void panel.webview.postMessage({ type: 'content', model: viewModel(), selection });
		}
	};
	const refreshDocument = async () => {
		if (contentVersion === document.version || !isOpen()) {
			return;
		}
		const version = document.version;
		// При повторе VS Code сообщает о тексте раньше, чем обновляет isDirty.
		const next = await readBuffer();
		if (!isOpen() || document.version !== version) {
			throw new Error('Форма изменилась во время чтения. Повторите действие.');
		}
		contentVersion = version;
		content = next;
	};
	const mutate = async (
		operations: readonly MdSparrowParams[], version = contentVersion, companion?: FormCompanionChange, settings?: ListSettingsChange
	): Promise<string[]> => {
		if (readonlyReason !== undefined || !isOpen()) {
			throw new Error(readonlyReason ?? 'Форма закрыта.');
		}
		if (operations.length === 0 && !settings && !companion) {
			return [];
		}
		const result = await applyFormChanges(document, runtime, schema, params.cwd, operations, version, read, isOpen, companion, settings);
		content = result.content;
		contentVersion = document.version;
		return result.answers;
	};
	const saveDocument = async () => {
		await saveFormDocument(document);
		// После автосохранения буфер уже чистый, повторного события сохранения не будет.
		publish();
	};
	const applyRootProperties = (
		edits: Readonly<Record<string, string>>, save: boolean | undefined, targetVersion: number, onApplied: () => void
	) => runMdSparrowMutation(async () => {
		await refreshDocument();
		if (targetVersion !== contentVersion) {
			throw new Error('Форма изменилась. Выберите её снова.');
		}
		if (Object.keys(edits).length > 0) {
			if (!catalog) {
				throw new Error('Обновите компонент метаданных для редактирования свойств формы.');
			}
			await mutate(itemPropertyOperations({
				type: 'Form', properties: content.properties, structuredProperties: content.structuredProperties,
			}, dictionary, edits, []));
		}
		onApplied();
		if (save) {
			await saveDocument();
		}
		publish();
		return true;
	});

	const pickType = async (current?: FormValueType, allowDynamicList = false): Promise<FormValueType | undefined> => {
		const types = await readConfiguration('cf-list-ref-types');
		if (types && types.exitCode !== 0) {
			throw new Error('Не удалось прочитать список типов конфигурации.');
		}
		return pickFormValueType(types?.exitCode === 0 ? JSON.parse(types.stdout) as Record<string, string[]> : {},
			kinds, current, allowDynamicList);
	};
	const pickDynamicListTable = async (current = ''): Promise<string | undefined> => {
		const result = await readConfiguration('cf-list-all-child-objects');
		const tables = result?.exitCode === 0 ? dynamicListTableNames(JSON.parse(result.stdout) as Record<string, string[]>) : [];
		const choice = await vscode.window.showQuickPick([
			{ label: 'Без основной таблицы', value: '' },
			{ label: 'Указать вручную…', value: undefined },
			...tables.map((table) => ({ label: dynamicListTableName(table, kinds), value: table })),
		], { title: 'Основная таблица' });
		if (!choice || choice.value !== undefined) {
			return choice?.value;
		}
		const entered = await vscode.window.showInputBox({
			title: 'Основная таблица', value: dynamicListTableName(current, kinds), placeHolder: 'Справочник.Номенклатура', validateInput: dynamicListTableError,
		});
		return entered === undefined ? undefined : dynamicListTableName(entered, kinds, true);
	};
	const dataEntry = (target: Extract<FormSelection, { kind: FormDataTab }>) =>
		target.kind === 'attributes' ? findFormAttribute(content, target.name)
			: content[target.kind]?.find((entry) => entry.name === target.name);

	const eventContextFor = (item?: FormItemDto): FormEventContext => {
		if (item) {
			return {
				type: item.type,
				compatibilityMode,
				extendedMultipleValues: item.properties?.ExtendedEditMultipleValues === 'true',
				dynamicList: item.type === 'Table' && item.dataPath !== undefined
					&& isDynamicList(findFormAttribute(content, item.dataPath)?.type),
			};
		}
		const kind = mainAttributeKind(content);
		const writableObject = WRITABLE_FORM_OBJECTS.has(kind);
		return { type: 'Form', compatibilityMode, formKind: (kind === 'ReportObject' || kind === 'ExternalReportObject') ? 'report' : writableObject ? 'object' : undefined };
	};

	const editPaletteList = (
		targetVersion: () => number, item: FormItemDto
	) => async (key: string, value: string) => {
		const spec = itemSpecs(item, dictionary).find(({ name }) => name === key);
		if (key.endsWith('DataPath') && spec && item.id) {
			if (targetVersion() !== document.version) {
				throw new Error('Форма изменилась. Выберите свойство снова.');
			}
			const titles = getTitles(content);
			const tree = attributeTree(titles);
			const path = await pickFormDataPath(tree, value, Boolean(value && editableSpec(spec)));
			return path === undefined ? undefined : { value: path, summary: path || 'Выбрать…' };
		}
		if (spec && isFormAppearanceKind(spec.kind) && editableSpec(spec)) {
			if (targetVersion() !== document.version) {
				throw new Error('Форма изменилась. Выберите свойство снова.');
			}
			return pickFormAppearanceProperty(spec.kind, propertyLabel(key), spec.values, spec.fields, value, !schema);
		}
		return undefined;
	};

	const paletteEventAction = (
		target: FormEventTarget, version: () => number, setVersion: () => void, properties: () => PropertyPaletteState
	) => (key: string, action: string, value?: string) => runMdSparrowMutation(async () => {
		if (action === 'revealData' && value) {
			if (version() !== document.version || selection !== target) {
				throw new Error('Форма изменилась. Выберите свойство снова.');
			}
			const [root, ...fields] = value.split('.');
			const attribute = content.attributes?.find((entry) => entry.name === root);
			if (fields.length && attribute?.main && objectXml && readsOwner(attribute, structure)
				&& !attribute.dynamicList?.customQuery && !findFormAttribute(content, value)) {
				await vscode.commands.executeCommand('1c-platform-tools.metadata.revealInTree', vscode.Uri.file(objectXml), fields);
			} else {
				let nodes = attributeTree(getTitles(content));
				for (const part of value.split('.')) {
					const node = nodes.find((entry) => entry.name === part);
					if (!node) {
						throw new Error('Реквизит формы не найден.');
					}
					nodes = node.children;
				}
				panel.reveal(panel.viewColumn);
				await panel.webview.postMessage({ type: 'revealData', name: value, keepDraft: palette?.hasDraft });
			}
			return undefined;
		}
		if (!key.startsWith('event.') || (action !== 'open' && action !== 'create' && action !== 'assign')) {
			return undefined;
		}
		await refreshDocument();
		if (version() !== contentVersion || selection !== target) {
			throw new Error('Форма изменилась. Выберите событие снова.');
		}
		if (await editEvent(target, key.slice('event.'.length), action)) {
			setVersion();
			publish();
			return properties();
		}
		return undefined;
	});

	const showSelection = () => {
		if (!palette) {
			return;
		}
		const target = selection;
		let targetVersion = contentVersion;
		if (target?.kind === 'item') {
			const item = findItemById(content.items ?? [], target.id);
			if (item) {
				let itemName = item.name;
				const canChooseSource = catalog?.some((kind) => kind.requiresSourceTable);
				const properties = (value: FormItemDto) => formItemProperties(value, dictionary, !readonlyReason,
					eventContextFor(value), canChooseSource ? formTables(content.items ?? []) : []);
				const refreshVersion = () => { targetVersion = contentVersion; };
				palette.show(file, properties(item), readonlyReason ? undefined : (edits, save) =>
					runMdSparrowMutation(async () => {
						await refreshDocument();
						const current = findItemById(content.items ?? [], target.id);
						if (targetVersion !== contentVersion || !current || current.name !== itemName || current.type !== item.type) {
							throw new Error('Элемент изменился. Выберите его снова.');
						}
						await mutate(itemPropertyOperations(current, dictionary, edits, formItemNames(content.items ?? [])));
						targetVersion = contentVersion;
						const updated = findItemById(content.items ?? [], target.id) ?? {};
						itemName = updated.name;
						if (save) {
							await saveDocument();
						}
						publish();
						return properties(updated);
					}), undefined, editPaletteList(() => targetVersion, item),
					paletteEventAction(target, () => targetVersion, refreshVersion,
						() => properties(findItemById(content.items ?? [], target.id) ?? item)));
				return;
			}
		} else if (target?.kind === 'form') {
			const rootProperties = () => formItemProperties({ type: 'Form', name: content.title || params.title,
				properties: content.properties, structuredProperties: content.structuredProperties, events: content.events },
				dictionary, !readonlyReason, eventContextFor());
			const refreshVersion = () => { targetVersion = contentVersion; };
			palette.show(file, rootProperties(), readonlyReason ? undefined : async (edits, save) => {
				await applyRootProperties(edits, save, targetVersion, refreshVersion);
				return rootProperties();
			}, undefined, editPaletteList(() => targetVersion, { type: 'Form' }),
				paletteEventAction(target, () => targetVersion, refreshVersion, rootProperties));
			return;
		} else if (target && target.kind !== 'binding' && 'name' in target) {
			const entry = dataEntry(target);
			if (entry) {
				let dataTarget = target;
				const applyDataEdits = (edits: Readonly<Record<string, string>>, save?: boolean, settings?: ListSettingsChange) =>
					runMdSparrowMutation(async () => {
						await refreshDocument();
						if (targetVersion !== contentVersion || !dataEntry(dataTarget)) {
							throw new Error('Состав формы изменился.');
						}
						const { operations, name } = dataPropertyOperations(content, dataTarget, edits);
						await mutate(operations, targetVersion, undefined, settings);
						targetVersion = contentVersion;
						if (save) {
							await saveDocument();
						}
						const next: typeof target = { ...dataTarget, name };
						if (selection === dataTarget) {
							selection = next;
						}
						dataTarget = next;
						publish();
						const saved = dataEntry(next);
						return saved && formDataProperties(target.kind, saved, kinds);
					});
				palette.show(file, formDataProperties(target.kind, entry, kinds), readonlyReason ? undefined : applyDataEdits, async (edits) => {
						const source = dynamicListEdits(edits);
						if (edits.type === undefined && !source) {
							return undefined;
						}
						const current = dataEntry(dataTarget) ?? entry;
						const type = edits.type === undefined
							? ('type' in current ? current.type : undefined) : JSON.parse(edits.type) as FormValueType;
						const existing = dataTarget.kind === 'attributes'
							? findFormAttribute(content, dataTarget.name)?.dynamicList : undefined;
						return formDataProperties(dataTarget.kind, { ...current, type, dynamicList: {
							...existing,
							customQuery: source?.customQuery ?? existing?.customQuery,
						} }, kinds);
					}, async (key, value, draft) => {
						if ((key === 'dynamicList.queryText' || key === 'dynamicList.settings') && dataTarget.kind === 'attributes') {
							const attribute = findFormAttribute(content, dataTarget.name);
							const tree = attributeTree(getTitles(content)).find((node) => node.path === dataTarget.name);
							const queryMode = key === 'dynamicList.queryText';
							const result = await editFormList(context, runtime, document, dataTarget.name, queryMode ? 'query' : 'settings',
								queryMode ? value : draft['dynamicList.queryText'] ?? attribute?.dynamicList?.queryText ?? '',
								tree?.children.map((node) => node.name) ?? [], schema);
							if (result && selection === dataTarget && !readonlyReason) {
								if ('query' in result) {
									await applyDataEdits({ ...draft, [key]: result.query });
								} else {
									await applyDataEdits(draft, false, result.settings);
								}
								showSelection();
								await vscode.commands.executeCommand('1c-platform-tools.properties.show');
							}
							return undefined;
						}
						if (key === 'dynamicList.mainTable') {
							const table = await pickDynamicListTable(value);
							return table === undefined ? undefined : { value: table, summary: dynamicListTableName(table, kinds) || 'Выбрать' };
						}
						if (key !== 'type') {
							return undefined;
						}
						const type = await pickType(JSON.parse(value || '{}') as FormValueType,
							dataTarget.kind === 'attributes' && !dataTarget.name.includes('.'));
						return type && {
							value: JSON.stringify(type),
							summary: formValueTypes(type).map((kind) => formTypeLabel(kind, kinds)).join(', '),
					};
				}, async (key, action) => {
					if (key !== 'action' || dataTarget.kind !== 'commands' || !['open', 'create', 'assign'].includes(action)) {
						return undefined;
					}
					return runMdSparrowMutation(async () => {
						await refreshDocument();
						if (targetVersion !== contentVersion || selection !== dataTarget) {
							throw new Error('Команда изменилась. Выберите её снова.');
						}
						if (await editCommandHandler(dataTarget.name, targetVersion, action as FormEventAction)) {
							targetVersion = contentVersion;
							publish();
							return formDataProperties('commands', dataEntry(dataTarget) ?? entry, kinds);
						}
						return undefined;
					});
				});
				return;
			}
		}
		if (target?.kind !== 'binding') {
			selection = undefined;
		}
		palette.clear(file);
	};

	const updateSelection = (next?: FormSelection) => {
		selection = next;
		showSelection();
		publish();
	};
	async function focusNewName() {
		if (palette) {
			await vscode.commands.executeCommand(PROPERTY_PALETTE_VIEW_ID + '.focus');
			palette.focusProperty(file, 'name');
		}
	}
	async function editEvent(target: FormEventTarget, eventKey?: string, action?: FormEventAction): Promise<boolean> {
		const version = contentVersion;
		const item = target.kind === 'item' ? findItemById(content.items ?? [], target.id) : undefined;
		if (target.kind === 'item' && !item) {
			throw new Error('В дереве больше нет выбранного элемента.');
		}
		const context = eventContextFor(item);
		const choices = formEventChoices(target.kind === 'form' ? content.events : item?.events, context);
		if (choices.length === 0) {
			void vscode.window.showInformationMessage('Нет доступных событий элемента.');
			return false;
		}
		const event = eventKey
			? choices.find((option) => option.key === eventKey)
			: await vscode.window.showQuickPick(choices, { title: 'События', matchOnDescription: true });
		if (!event) {
			return false;
		}
		const defaultName = event.callType ? event.name : event.nativeName;
		return editHandler({
			title: event.label,
			current: event.handler,
			suggestedName: `${item?.name ?? ''}${defaultName}`,
			stub: (name) => event.callType ? undefined : formHandlerStub(name, { ...context, event: event.name }),
			apply: (handler, companion) => mutate([{
				op: 'cf-form-event-set', itemId: item?.id, event: event.name, handler, callType: event.callType,
			}], version, companion),
		}, action);
	}

	async function editCommandHandler(name: string, version: number, action?: FormEventAction): Promise<boolean> {
		const command = content.commands?.find((entry) => entry.name === name);
		if (!command) { return false; }
		return editHandler({
			title: command.title || name, current: command.action, suggestedName: name,
			stub: formHandlerStub,
			apply: (handler, companion) => mutate([dataOperation('commands', 'set', { name }, { action: handler })], version, companion),
		}, action);
	}
	async function editHandler(options: {
		title: string;
		current?: string;
		suggestedName: string;
		stub: (handler: string) => string | undefined;
		apply: (handler: string, companion?: FormCompanionChange) => Promise<string[]>;
	}, direct?: FormEventAction): Promise<boolean> {
		const reason = readonlyReason ?? await formReadonlyReason(runtime, file, params.cwd);
		const choices: { label: string; action: 'open' | 'choose' | 'create' | 'server' | 'serverNoContext' | 'clear'; description?: string }[] = [];
		if (options.current) {
			choices.push({ label: 'Открыть процедуру', action: 'open', description: options.current });
		}
		if (!reason) {
			choices.push({ label: 'Назначить существующую процедуру', action: 'choose' });
			const example = options.stub('Обработчик');
			if (example) {
				choices.push({ label: 'Создать процедуру', action: 'create' });
				if (example.startsWith('&НаКлиенте\n')) {
					choices.push({ label: 'Создать на клиенте и на сервере', action: 'server' },
						{ label: 'Создать на клиенте и на сервере без контекста', action: 'serverNoContext' });
				}
			}
			if (options.current) {
				choices.push({ label: 'Снять назначение', action: 'clear' });
			}
		}
		if (choices.length === 0) {
			return false;
		}
		const action = direct === 'open' || direct === 'create'
			? choices.find((choice) => choice.action === direct)?.action
			: (await vscode.window.showQuickPick(choices, { title: options.title }))?.action;
		switch (action) {
			case 'open':
				await openFormModuleAt(params.moduleFsPath, options.current, panel.viewColumn, false);
				return false;
			case 'clear':
				await options.apply('');
				return true;
			case 'choose': {
				const module = await formModuleDocument(params.moduleFsPath, false);
				const procedures = module ? formHandlerProcedures(module.getText()) : [];
				if (procedures.length === 0) {
					void vscode.window.showInformationMessage('В модуле формы нет процедур.');
					return false;
				}
				const picked = await vscode.window.showQuickPick(procedures.map(({ name }) => ({ label: name })), {
					title: 'Процедура модуля формы',
				});
				if (!picked || !module) {
					return false;
				}
				if (!formHandlerProcedures(module.getText()).some(({ name }) => name === picked.label)) {
					throw new Error('Список процедур изменился. Выберите процедуру снова.');
				}
				if (module.isDirty) {
					const saved = await fs.readFile(params.moduleFsPath, 'utf8');
					if (!formHandlerProcedures(saved).some(({ name }) => name === picked.label)) {
						throw new Error('Сначала сохраните модуль с новой процедурой.');
					}
				}
				const changed = options.current !== picked.label;
				if (changed) {
					await options.apply(picked.label);
				}
				await openFormModuleAt(params.moduleFsPath, picked.label, panel.viewColumn, false);
				return changed;
			}
			case 'server':
			case 'serverNoContext':
			case 'create': {
				const existing = await formModuleDocument(params.moduleFsPath, false);
				const names = existing?.getText().split(/\r?\n/).flatMap((line) => declaredMethodName(line) ?? []) ?? [];
				const base = options.current ?? options.suggestedName;
				const name = formNameConflict(base, names) ? nextFormName(base, names) : base;
				let stub = name && options.stub(name);
				if (!name || !stub) {
					return false;
				}
				if (action === 'server' || action === 'serverNoContext') {
					const serverBase = name + 'НаСервере';
					const serverName = formNameConflict(serverBase, names) ? nextFormName(serverBase, names) : serverBase;
					const directive = action === 'server' ? '&НаСервере' : '&НаСервереБезКонтекста';
					stub = stub.replace('\n\t\n', '\n\t' + serverName + '();\n')
						+ ['','', directive, 'Процедура ' + serverName + '()', '\t', 'КонецПроцедуры'].join('\n');
				}
				const module = existing ?? await formModuleDocument(params.moduleFsPath, true);
				if (!module) {
					return false;
				}
				const before = module.getText();
				if (findHandlerLine(before, name) >= 0) {
					throw new Error('Процедура с таким именем уже есть в модуле.');
				}
				const eol = module.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
				const after = before + (before.trim() ? eol + eol : '') + stub.replaceAll('\n', eol) + eol;
				await options.apply(name, { document: module, version: module.version, before, after });
				await openFormModuleAt(params.moduleFsPath, name, panel.viewColumn, false);
				return true;
			}
			default: return false;
		}
	}

	const refresh = () => void runMdSparrowMutation(async () => {
		if (contentVersion === document.version) {
			return;
		}
		await refreshDocument();
		if (isOpen() && palette?.owner === file) {
			showSelection();
		}
		publish();
	}).catch((error: unknown) => {
		if (isOpen()) {
			void panel.webview.postMessage({ type: 'formError', message: errorText(error).slice(0, ERR_PREVIEW) });
		}
	});
	const changes = vscode.workspace.onDidChangeTextDocument((event) => {
		if (event.document === document && event.contentChanges.length > 0) {
			refresh();
		} else if (affectsFormDocument(document, event.document)) {
			publish();
		}
	});
	const saves = vscode.workspace.onDidSaveTextDocument((saved) => {
		if (affectsFormDocument(document, saved)) {
			publish();
		}
	});
	panel.onDidDispose(() => {
		changes.dispose();
		saves.dispose();
		palette?.clear(file);
	});
	panel.onDidChangeViewState(({ webviewPanel }) => {
		if (webviewPanel.active && selection && palette?.owner !== file) {
			showSelection();
		}
	});

	panel.webview.onDidReceiveMessage((message: FormRequest) => {
		if (message?.type === 'ready') {
			if (panel.active) {
				showSelection();
			}
			publish();
			if (contentVersion !== document.version) {
				refresh();
			}
			return;
		}
		if (message?.type === 'contextEvents') {
			if (message.version !== contentVersion) { return; }
			const target = message.selection;
			const item = target.kind === 'item' ? findItemById(content.items ?? [], target.id) : undefined;
			if (target.kind !== 'form' && !item) { return; }
			const eventContext = eventContextFor(item);
			const choices = formEventChoices(item ? item.events : content.events, eventContext).map((choice) => ({
				key: choice.key, handler: choice.handler, canCreate: choice.canCreate && !readonlyReason,
				nativeName: choice.nativeName,
			}));
			void panel.webview.postMessage({ type: 'contextEvents', seq: message.seq, choices });
			return;
		}
		if (message?.type === 'select' || message?.type === 'showProperties') {
			if (message.version !== contentVersion) {
				publish();
				return;
			}
			selection = message.selection;
			showSelection();
			if (message.type === 'showProperties') {
				if (typeof message.focusKey === 'string') {
					palette?.focusProperty(file, message.focusKey);
				}
				void vscode.commands.executeCommand(`${PROPERTY_PALETTE_VIEW_ID}.focus`);
			}
			return;
		}
		if (message?.type === 'save' || message?.type === 'saveRequested') {
			void runMdSparrowMutation(saveDocument).catch((error: unknown) => {
				void vscode.window.showErrorMessage(errorText(error));
			});
			return;
		}
		void runMdSparrowMutation(async () => {
			if (!isOpen()) {
				return;
			}
			await refreshDocument();
			const version = document.version;
			if (message?.version !== undefined && message.version !== version) {
				publish();
				throw new Error('Форма изменилась. Повторите действие.');
			}
			const apply = (operations: readonly MdSparrowParams[]) => {
				if (document.version !== version) {
					throw new Error('Форма изменилась во время правки. Повторите действие.');
				}
				return mutate(operations, version);
			};
			switch (message?.type) {
				case 'discard': {
					if (readonlyReason || !canDiscardFormChanges(document)) {
						publish();
						return;
					}
					const discarded = await discardFormChanges(document, isOpen, async (filePath) => {
						const action = 'Отменить изменения';
						const answer = await vscode.window.showWarningMessage(
							'Вернуть форму к последнему сохранению?',
							{ modal: true, detail: 'Отменятся только несохранённые правки этого файла, включая правки в текстовом редакторе.\n\n' + filePath },
							action,
						);
						return answer === action;
					});
					if (discarded) {
						await refreshDocument();
						updateSelection({ kind: 'form' });
					}
					return;
				}
				case 'editCommandInterface': {
					if (!content.commandInterface || readonlyReason) {
						return;
					}
					const titles = getTitles(content);
					const op = await formInterfaceOperation(message.edit, {
						runtime, cwd: params.cwd, cfgPath: params.cfgPath, schemaVersion: schema,
						ownerCommands: titles.interfaceCommands, dataPaths: titles.dataPathTitles, items: content.commandInterface,
						knownDataPaths: Object.keys(titles.dataPathTypes),
					});
					if (op) {
						await apply([op]);
						publish();
					}
					return;
				}
				case 'addItem': {
					const placement = resolvePlacement(content, catalog, message.target?.kind === 'item' ? message.target.id : undefined);
					const operations = await pickNewItem(content, placement, catalog);
					if (operations) {
						const [id] = await apply([operations]);
						updateSelection({ kind: 'item', id });
						await focusNewName();
					}
					return;
				}
				case 'moveItem': {
					const item = requireStructuralItem(content, message.id);
					const placement = resolvePlacement(content, catalog, message.target, message.position);
					if (placement.parentId === item.id || placement.beforeId === item.id
						|| (placement.parentId && itemLocation(item.items ?? [], placement.parentId))) {
						return;
					}
					const kind = catalog?.find((option) => option.type === item.type);
					if (kind && !acceptsFormItem(kind, placement.parent)
						|| !kind && !itemFits(item.type ?? '', placement.parent)) {
						throw new Error('Элемент нельзя поместить в этот раздел.');
					}
					await apply([{ op: 'cf-form-item-move', itemId: item.id, parentId: placement.parentId, beforeId: placement.beforeId }]);
					updateSelection({ kind: 'item', id: message.id });
					return;
				}
				case 'addData': {
					const operation = prepareNewData(content, message.tab, message.parent);
					if (operation) {
						await apply([operation]);
						updateSelection({ kind: message.tab, name: operation.name! });
						await focusNewName();
					}
					return;
				}
				case 'delete': {
					const target = message.selection;
					if (target.kind === 'item') {
						requireStructuralItem(content, target.id);
						await apply([{ op: 'cf-form-item-delete', itemId: target.id }]);
					} else if (target.kind !== 'form' && target.kind !== 'binding' && dataEntry(target)) {
						const linked = formItemsUsingData(content.items ?? [], target.kind, target.name);
						if (linked.length > 0) {
							const remove = 'Удалить вместе с элементами';
							const confirmed = await vscode.window.showWarningMessage(
								`Удалить «${target.name}» и элементы формы, которые его используют?`, { modal: true }, remove,
							);
							if (confirmed !== remove) {
								return;
							}
						}
						await apply([
							...linked.map((itemId): MdSparrowParams => ({ op: 'cf-form-item-delete', itemId })),
							dataOperation(target.kind, 'delete', { name: target.name }),
						]);
					}
					updateSelection();
					return;
				}
				case 'placeAttribute': {
					const placement = resolvePlacement(content, catalog, message.target, message.position);
					const operation = placeFormAttribute(content, getTitles(content), message.path, placement, catalog);
					const [id] = await apply([operation]);
					updateSelection({ kind: 'item', id });
					return;
				}
				case 'placeCommand': {
					const placement = resolvePlacement(content, catalog, message.target, message.position);
					const button = catalog?.find((kind) => kind.type === 'Button');
					const command = content.commands?.find((entry) => entry.name === message.name);
					if (!button || !acceptsFormItem(button, placement.parent) || !command?.name) {
						throw new Error('В этом месте нельзя разместить кнопку команды.');
					}
					const names = formItemNames(content.items ?? []);
					const name = formNameConflict(command.name, names) ? nextFormName(command.name, names) : command.name;
					const [id] = await apply([{
						op: 'cf-form-item-add', parentId: placement.parentId, beforeId: placement.beforeId,
						payloadJson: JSON.stringify({ type: 'Button', name, commandName: `Form.Command.${command.name}` }),
					}]);
					updateSelection({ kind: 'item', id });
					return;
				}
				case 'openModule':
				case 'openHandler': {
					const handler = message.type === 'openHandler' ? message.handler : undefined;
					const reason = readonlyReason ?? await formReadonlyReason(runtime, file, params.cwd);
					await openFormModuleAt(params.moduleFsPath, handler, panel.viewColumn, !handler && !reason);
					return;
				}
				case 'editEvent': {
					const target = message.selection;
					if (target.kind === 'commands') {
						if (await editCommandHandler(target.name, version, message.action)) { updateSelection(target); }
					} else if (target.kind === 'item' || target.kind === 'form') {
						if (await editEvent(target, message.eventKey, message.action)) {
							updateSelection(target);
						}
					}
					return;
				}
			}
		}).catch((error: unknown) => {
			if (isOpen()) {
				void vscode.window.showErrorMessage(errorText(error).slice(0, ERR_PREVIEW));
			}
		}).finally(() => {
			if (isOpen()) {
				void panel.webview.postMessage({ type: 'operationDone' });
			}
		});
	});
	if (isOpen()) {
		panel.webview.html = await loadFormViewerHtml(panel.webview, context.extensionUri, viewModel());
	}
}

/**
 * Подписи кнопок: имя команды -> её синоним.
 *
 * Команда формы подписывается своим заголовком, команда объекта - синонимом из его структуры,
 * а стандартную команду называет сама платформа. Имя команды в кнопке записано ссылкой:
 * `Form.Command.<Имя>`, `<Вид>.<Объект>.Command.<Имя>` или `Form.StandardCommand.<Имя>`.
 *
 * Стандартная команда таблицы идёт через сам элемент - `Form.Item.<Таблица>.StandardCommand.<Имя>` -
 * и подписана иначе, чем одноимённая команда формы. Имя таблицы в ключ не берём: подпись у команды
 * одна на все таблицы, а превью приводит имя команды к тому же виду.
 *
 * @param standardCommands Подписи стандартных команд формы от md-sparrow: в файле формы их нет.
 * @param tableCommands Подписи стандартных команд таблицы оттуда же.
 */
export function commandTitles(
	structure: OwnerStructureDto,
	formCommands: readonly { name?: string; title?: string }[] = [],
	standardCommands: Record<string, string> = {},
	tableCommands: Record<string, string> = {}
): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [name, label] of Object.entries(standardCommands)) {
		out[`Form.StandardCommand.${name}`] = label;
	}
	for (const [name, label] of Object.entries(tableCommands)) {
		out[`Form.Item.StandardCommand.${name}`] = label;
	}
	for (const command of formCommands) {
		if (command.name && command.title) {
			out[`Form.Command.${command.name}`] = command.title;
		}
	}
	for (const [name, synonym] of Object.entries(structure.commandSynonyms ?? {})) {
		out[`Command.${name}`] = synonym;
	}
	return out;
}

/**
 * Имена команд, кнопки которых платформа держит у правого края панели.
 *
 * Своего выравнивания у такой кнопки нет, а умолчание у панели левое: правый край ей задаёт то,
 * что команда стандартная. Набор приходит от md-sparrow, здесь к именам добавляется приставка,
 * с которой они записаны в кнопке.
 */
export function commandsAtRight(standardCommands: StandardCommandsDto = {}): string[] {
	return (standardCommands.atRight ?? []).map((name) => `Form.StandardCommand.${name}`);
}

/**
 * Вид главного реквизита формы: по нему платформа набирает командную панель.
 *
 * Вид объекта-владельца тут ни при чём: форма обработки с главным реквизитом-справочником
 * получает набор справочника. Тип записан ссылкой на конфигурацию: `cfg:CatalogObject.Валюты`.
 */
export function mainAttributeKind(content: FormContentDto): string {
	const type = content.attributes?.find((attribute) => attribute.main)?.type?.types?.[0] ?? '';
	const name = type.startsWith('cfg:') ? type.slice('cfg:'.length) : '';
	const dot = name.indexOf('.');
	return dot < 0 ? name : name.slice(0, dot);
}

/**
 * Чем платформа наполнит командную панель формы.
 *
 * Набор идёт по виду главного реквизита, а команды, которые форма положила своими кнопками,
 * из него выпадают: их платформа второй раз не набирает. Вид без снятого набора остаётся пустым,
 * и превью помечает панель тем, что её наполняет платформа, не называя команд.
 *
 * Справку платформа ставит там, где у объекта записана справочная информация. Объект без неё
 * кнопки не получает, а неизвестный ответ её оставляет: у общей формы объекта-владельца нет.
 * Форма списка справку показывает и без неё: у списка справка идёт не от объекта.
 */
export function autoCommandBarButtons(
	content: FormContentDto,
	standardCommands: StandardCommandsDto = {},
	ownerHasHelp: boolean | undefined = undefined
): StandardCommandDto[] {
	const kind = mainAttributeKind(content);
	const set = standardCommands.autoCommandBar?.[kind] ?? [];
	const placed = placedStandardCommands(content.items ?? []);
	return set
		.filter((button) => !button.command || !placed.has(button.command))
		.filter((button) => button.command !== 'Help' || ownerHasHelp !== false || kind === 'DynamicList');
}

/**
 * Версия схемы описывает выгрузку конфигуратора; у проекта EDT её место занимает
 * метамодель, и md-sparrow берёт её из своей сборки.
 */
async function formSchemaFlag(
	context: vscode.ExtensionContext, params: OpenFormViewerParams, reader: MdSparrowFileReader
): Promise<string | undefined> {
	if (formatOfFile(params.formXmlFsPath) === 'edt') {
		return '';
	}
	// Файл внешнего отчёта или обработки может лежать рядом с выгрузкой другой версии.
	const { schemaVersion } = await reader.metadata(params.formXmlFsPath);
	if (schemaVersion) {
		return schemaVersion;
	}
	return params.cfgPath
		? (await reader.metadata(params.cfgPath)).schemaVersion
		: params.schemaFlag || pickDumpFormat(context, 'Формат выгрузки формы');
}

/**
 * Записана ли у объекта-владельца справочная информация.
 *
 * Кнопку справки платформа ставит в командную панель только объекту со справкой; в исходниках
 * та лежит каталогом рядом с объектом. У формы без объекта-владельца ответа нет.
 */
async function ownerHasHelp(objectXml: string | undefined): Promise<boolean | undefined> {
	if (!objectXml) {
		return undefined;
	}
	const help = helpDirectoryOf(objectXml);
	try {
		return (await fs.stat(help)).isDirectory();
	} catch {
		return false;
	}
}

/**
 * Снят ли набор для этой формы.
 *
 * Набор бывает пустым и у снятого вида: например у обработки без справочной информации в нём не
 * остаётся ни одной кнопки. Превью помечает панель только там, где набор не снят вовсе, поэтому
 * пустой набор и неизвестный вид приходится различать.
 */
export function knowsAutoCommandBar(
	content: FormContentDto,
	standardCommands: StandardCommandsDto = {}
): boolean {
	return Boolean(standardCommands.autoCommandBar?.[mainAttributeKind(content)]);
}

/**
 * Пути к данным, по которым лежат таблицы со своим набором команд.
 *
 * Панель такой таблицы платформа наполняет своим набором, и набор этот идёт по виду данных
 * таблицы, а не по главному реквизиту формы. У динамического списка вид записан типом реквизита
 * формы, у табличной части типа нет вовсе, и её приходится называть здесь: в структуре объекта она
 * лежит своим списком.
 */
export function tableDataKinds(
	structure: OwnerStructureDto,
	mainAttribute: string,
	formAttributes: readonly FormAttributeDto[] = []
): Record<string, string> {
	const out: Record<string, string> = {};
	for (const attribute of formAttributes) {
		if (attribute.name && attribute.type?.types?.[0] === 'cfg:DynamicList') {
			out[attribute.name] = 'DynamicList';
		}
	}
	if (!mainAttribute || !readsOwner(formAttributes.find((attribute) => attribute.name === mainAttribute), structure)) {
		return out;
	}
	for (const section of structure.tabularSections ?? []) {
		if (section.name) {
			out[`${mainAttribute}.${section.name}`] = 'ObjectTablePart';
		}
	}
	return out;
}

/** Стандартные команды, которые форма положила своими кнопками. */
function placedStandardCommands(items: readonly FormItemDto[]): Set<string> {
	const placed = new Set<string>();
	const walk = (nodes: readonly FormItemDto[]) => {
		for (const item of nodes) {
			const command = item.properties?.CommandName ?? '';
			if (command.startsWith('Form.StandardCommand.')) {
				placed.add(command.slice('Form.StandardCommand.'.length));
			}
			walk(item.items ?? []);
		}
	};
	walk(items);
	return placed;
}

/**
 * Подписи полей формы: читает структуру объекта-владельца.
 *
 * Формы без владельца (общие) и объекты, которых md-sparrow не разбирает, просто остаются без
 * подписей: поле подпишется именем элемента, как и раньше.
 */
interface FormTitles {
	dataPathTitles: Record<string, string>;
	dataPathTypes: Record<string, string[]>;
	commandTitles: Record<string, string>;
	interfaceCommands: Record<string, string>;
	commandsAtRight: string[];
	autoCommandBar: StandardCommandDto[];
	tableCommandBar: Record<string, StandardCommandDto[]>;
	tableKinds: Record<string, string>;
	autoCommandBarKnown: boolean;
}

async function loadTitleSource(
	runtime: Awaited<ReturnType<typeof ensureMdSparrowRuntime>>,
	params: OpenFormViewerParams,
	schema: string
) {
	const objectXml = params.ownerFile ?? formOwnerFileOf(params.formXmlFsPath);
	const [result, standardCommands, hasHelp] = await Promise.all([
		objectXml && runMdSparrowParamsRead(
			runtime, { op: 'cf-md-object-structure-get', objectXml,
				schemaVersion: formatOfFile(objectXml) === 'edt' ? '' : schema }, { cwd: params.cwd }
		),
		loadStandardCommands(runtime, params.cwd),
		ownerHasHelp(objectXml),
	]);
	let structure: OwnerStructureDto = {};
	if (result && result.exitCode === 0) {
		try {
			structure = JSON.parse(result.stdout) as OwnerStructureDto;
		} catch {
			log.warn('форма: структура объекта не разобрана, подписи останутся именами элементов');
		}
	}
	const ownerKind = structure.kind ? structure.kind.charAt(0).toUpperCase() + structure.kind.slice(1) : '';
	const interfaceCommands = ownerKind && structure.internalName ? Object.fromEntries(
		(structure.commands ?? []).map((name) => [
			`${ownerKind}.${structure.internalName}.Command.${name}`, structure.commandSynonyms?.[name] || name,
		]),
	) : {};
	const isSection = (table: string, name: string) => {
		const [kind, object, tail] = table.split('.');
		if (!object || tail) {
			return false;
		}
		const kinds = [ownerKind, mdObjectKindLabels()[ownerKind]?.replaceAll(' ', '')];
		if (object.toUpperCase() !== structure.internalName?.toUpperCase() || !kinds.some((item) => item?.toUpperCase() === kind.toUpperCase())) {
			return null;
		}
		return (structure.tabularSections ?? []).some((section) => section.name?.toUpperCase() === name.toUpperCase());
	};
	const getTitles = (content: FormContentDto): FormTitles => {
		const main = content.attributes?.find((attribute) => attribute.main)?.name ?? '';
		return {
			dataPathTitles: dataPathTitles(structure, main, content.attributes),
			dataPathTypes: dataPathTypes(structure, main, content.attributes),
			commandTitles: commandTitles(structure, content.commands, standardCommands.labels, standardCommands.tableLabels),
			interfaceCommands,
			commandsAtRight: commandsAtRight(standardCommands),
			autoCommandBar: autoCommandBarButtons(content, standardCommands, hasHelp),
			tableCommandBar: standardCommands.tableCommandBar ?? {},
			tableKinds: tableDataKinds(structure, main, content.attributes),
			autoCommandBarKnown: knowsAutoCommandBar(content, standardCommands),
		};
	};
	return { getTitles, isSection, structure, objectXml };
}

function allDataTypes(content: FormContentDto, titles: FormTitles): string[] {
	const attributes = (content.attributes ?? []).flatMap((attribute) => [attribute, ...(attribute.columns ?? [])]);
	return [...new Set([
		...[...attributes, ...(content.parameters ?? [])].flatMap((entry) => formValueTypes(entry.type)),
		...Object.values(titles.dataPathTypes).flat(),
	])];
}

function requireStructuralItem(content: FormContentDto, id: string): FormItemDto {
	const item = findItemById(content.items ?? [], id);
	if (!item || !canChangeStructure(item)) {
		throw new Error('Состав этого элемента изменить нельзя.');
	}
	return item;
}

function formNameError(text: string, names: Iterable<string>, previous?: string): string | undefined {
	if (!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(text)) {
		return 'Введите имя 1С.';
	}
	return formNameConflict(text, names, previous) ? 'Это имя уже занято.' : undefined;
}

async function pickNewItem(
	content: FormContentDto, placement: FormPlacement, catalog: readonly FormItemKindOption[] | undefined
): Promise<MdSparrowParams | undefined> {
	const tables = formTables(content.items ?? []);
	const definitions: readonly FormItemKindOption[] = catalog ?? FORM_ITEM_KINDS;
	const options = definitions.filter((option) => acceptsFormItem(option, placement.parent)
		&& (!option.requiresSourceTable || tables.length > 0))
		.map((definition) => ({ label: definition.label, definition }));
	const choice = await vscode.window.showQuickPick(options, { title: 'Добавить элемент формы' });
	if (!choice) {
		return undefined;
	}
	const names = formItemNames(content.items ?? []);
	const name = nextFormName(choice.definition.name, names);
	const additionSource = choice.definition.requiresSourceTable
		? (await vscode.window.showQuickPick(tables, { title: 'Таблица-источник' }))?.value : undefined;
	if (choice.definition.requiresSourceTable && !additionSource) {
		return undefined;
	}
	return {
		op: 'cf-form-item-add', parentId: placement.parentId, beforeId: placement.beforeId,
		payloadJson: JSON.stringify(choice.definition.kind
			? { [choice.definition.kind]: name } : { type: choice.definition.type, name, additionSource }),
	};
}

function prepareNewData(
	content: FormContentDto,
	tab: FormDataTab,
	parent?: string
): MdSparrowParams | undefined {
	const config = Object.hasOwn(FORM_DATA_TABS, tab) ? FORM_DATA_TABS[tab] : undefined;
	if (!config) {
		return undefined;
	}
	const table = tab === 'attributes' && parent ? findFormAttribute(content, parent) : undefined;
	if (parent && (!hasFormColumns(table?.type) || parent.includes('.'))) {
		throw new Error('Выберите реквизит типа «Таблица значений» или «Дерево значений».');
	}
	const entries = parent ? table?.columns : content[tab];
	const names = (entries ?? []).map((entry) => entry.name ?? '');
	const name = nextFormName(parent ? 'Колонка' : config.name, names);
	const type = tab === 'commands' ? undefined : { types: ['xs:string'] };
	const fullName = parent ? `${parent}.${name}` : name;
	return dataOperation(tab, 'add', { name: fullName }, { name: fullName, type });
}

function dataPropertyOperations(
	content: FormContentDto,
	target: Extract<FormSelection, { kind: FormDataTab }>,
	edits: Readonly<Record<string, string>>
): { operations: MdSparrowParams[]; name: string } {
	const operations: MdSparrowParams[] = [];
	const requestedName = edits.name?.trim();
	const parent = target.name.slice(0, target.name.lastIndexOf('.') + 1);
	const name = requestedName ? parent + requestedName : target.name;
	if (edits.name !== undefined) {
		const entries = parent ? findFormAttribute(content, parent.slice(0, -1))?.columns : content[target.kind];
		const problem = formNameError(requestedName ?? '', (entries ?? []).map((entry) => entry.name ?? ''), target.name.slice(parent.length));
		if (problem) {
			throw new Error(problem);
		}
		if (requestedName && name !== target.name) {
			operations.push(dataOperation(target.kind, 'rename', { oldName: target.name, newName: requestedName }));
		}
	}
	const currentType = target.kind === 'attributes' ? findFormAttribute(content, target.name)?.type
		: content.parameters?.find((entry) => entry.name === target.name)?.type;
	const type = target.kind === 'commands' ? undefined : editedFormValueType(currentType, edits);
	const payload = target.kind === 'commands' ? { title: edits.title, toolTip: edits.toolTip, action: edits.action?.trim() }
		: { title: target.kind === 'attributes' ? edits.title : undefined,
			main: target.kind === 'attributes' && edits.main !== undefined ? edits.main === 'true' : undefined,
			savedData: target.kind === 'attributes' && edits.savedData !== undefined ? edits.savedData === 'true' : undefined,
			type,
			dynamicList: target.kind === 'attributes' && isDynamicList(type ?? currentType) ? dynamicListEdits(edits) : undefined,
			key: target.kind === 'parameters' && edits.key !== undefined ? edits.key === 'true' : undefined };
	if (Object.values(payload).some((value) => value !== undefined)) {
		operations.push(dataOperation(target.kind, 'set', { name }, payload));
	}
	return { operations, name };
}

function itemPropertyOperations(
	item: FormItemDto, dictionary: FormItemPropertyDictionary | undefined, edits: Readonly<Record<string, string>>,
	names: readonly string[]
): MdSparrowParams[] {
	const specs = itemSpecs(item, dictionary);
	const operations: MdSparrowParams[] = [];
	const changes = Object.entries(edits).flatMap<FormItemPropertyChange>(([property, value]) => {
		if (property === 'name' && canChangeStructure(item)) {
			const name = value.trim();
			const problem = formNameError(name, names, item.name);
			if (problem) {
				throw new Error(problem);
			}
			if (name !== item.name) {
				operations.push({ op: 'cf-form-item-rename', itemId: item.id, newName: name });
			}
			return [];
		}
		if (property === 'AdditionSourceTable' && canChangeStructure(item) && isFormAddition(item)) {
			operations.push({ op: 'cf-form-item-bind', itemId: item.id, dataPath: value });
			return [];
		}
		const spec = specs.find((candidate) => candidate.name === property);
		if (spec && item.id && property === 'DataPath' && value.trim()) {
			operations.push({ op: 'cf-form-item-bind', itemId: item.id, dataPath: value.trim() });
			return [];
		}
		if (!spec || !editableSpec(spec, item.structuredProperties?.[property])) {
			throw new Error(`Свойство «${propertyLabel(property)}» доступно только для просмотра.`);
		}
		if (isFormAppearanceKind(spec.kind)) {
			return [{ itemId: item.id, property, ...formAppearanceChange(spec.kind, spec.values, value) }];
		}
		if (spec.values?.length && value !== '' && !spec.values.includes(value)) {
			throw new Error(`Выберите значение свойства «${propertyLabel(property)}» из списка.`);
		}
		return [{ itemId: item.id, property, value: isDefaultValue(specs, property, value) ? undefined : value }];
	});
	if (changes.length > 0) {
		operations.push({ op: 'cf-form-item-properties-set', payloadJson: JSON.stringify(changes) });
	}
	return operations;
}

function placeFormAttribute(
	content: FormContentDto, titles: FormTitles, dataPath: string, placement: FormPlacement, catalog: readonly FormItemKindOption[] | undefined
): MdSparrowParams {
	const entry = findFormAttribute(content, dataPath);
	const columns = new Set((entry?.columns ?? []).flatMap((column) => column.name ? [`${dataPath}.${column.name}`] : []));
	const table = isFormTable(entry?.type) || Object.hasOwn(titles.tableKinds, dataPath);
	if (!entry && !Object.hasOwn(titles.dataPathTitles, dataPath) && !Object.hasOwn(titles.dataPathTypes, dataPath) && !table) {
		throw new Error('Путь к данным формы больше не существует.');
	}
	if (table) {
		const prefix = `${dataPath}.`;
		for (const candidate of [...Object.keys(titles.dataPathTitles), ...Object.keys(titles.dataPathTypes)]) {
			if (candidate.startsWith(prefix) && !candidate.slice(prefix.length).includes('.')) {
				columns.add(candidate);
			}
		}
	}
	const type = table ? 'Table' : (entry?.type?.types ?? titles.dataPathTypes[dataPath])?.includes('xs:boolean') ? 'CheckBoxField' : 'InputField';
	const definition: FormItemKindOption | undefined = (catalog ?? FORM_ITEM_KINDS).find((option) => option.type === type);
	if (!definition || !acceptsFormItem(definition, placement.parent)) {
		throw new Error('Выберите подходящую группу или таблицу для реквизита.');
	}
	const used = new Set(formItemNames(content.items ?? []).map((name) => name.toLowerCase()));
	const nameForPath = (value: string) => {
		const base = value.replaceAll('.', '');
		const name = used.has(base.toLowerCase()) ? nextFormName(base, used) : base;
		used.add(name.toLowerCase());
		return name;
	};
	const name = nameForPath(dataPath);
	return {
		op: 'cf-form-item-add', parentId: placement.parentId, beforeId: placement.beforeId,
		payloadJson: JSON.stringify({ ...(definition.kind ? { [definition.kind]: name } : { type, name }), dataPath,
			items: table ? [...columns].map((column) => ({ input: nameForPath(column), dataPath: column })) : undefined,
		}),
	};
}

/** Каталог учитывает формат и версию открытой формы. */
async function readFormItemKinds(
	runtime: Awaited<ReturnType<typeof ensureMdSparrowRuntime>>, file: string, schemaVersion: string, cwd: string
): Promise<FormItemKindOption[] | undefined> {
	const result = await runMdSparrowParamsRead(runtime, { op: 'cf-form-item-kinds', formXml: file, schemaVersion }, { cwd });
	if (result.exitCode !== 0) {
		const reason = result.stderr.trim() || result.stdout.trim();
		// Выпущенные версии без каталога умеют создавать семь первоначальных видов.
		if (reason.includes('неизвестный read op: cf-form-item-kinds')
			|| reason.includes('Чтение "cf-form-item-kinds" в формате 1С:EDT пока не поддержано')) {
			return undefined;
		}
		throw new Error(reason || 'Не удалось прочитать виды элементов формы.');
	}
	return JSON.parse(result.stdout) as FormItemKindOption[];
}

/** В cf-form-content-get нет представления и картинки самой команды. */
function formCommandAppearance(xml: string): NonNullable<FormContentDto['commandAppearance']> {
	const parser = new XMLParser({
		ignoreAttributes: false, attributeNamePrefix: '@', removeNSPrefix: true,
		parseTagValue: false, processEntities: false, isArray: (_, path) => path === 'Form.Commands.Command',
		stopNodes: ['Form.ChildItems', 'Form.AutoCommandBar', 'Form.Attributes'],
	});
	const parsed: { Form?: { Commands?: { Command?: { '@name'?: string; Representation?: string; Picture?: { Ref?: string } }[] } } } = parser.parse(xml);
	const result: NonNullable<FormContentDto['commandAppearance']> = {};
	for (const command of parsed.Form?.Commands?.Command ?? []) {
		const reference = command.Picture?.Ref;
		const match = reference?.match(/^(CommonPicture|StdPicture)\.(.+)$/);
		if (command['@name'] && (command.Representation || match)) {
			result['Form.Command.' + command['@name']] = {
				representation: command.Representation,
				picture: match ? { variant: match[1] === 'CommonPicture' ? 'common' : 'standard', reference: match[2] } : undefined,
			};
		}
	}
	return result;
}

async function readFormContent(
	runtime: Awaited<ReturnType<typeof ensureMdSparrowRuntime>>,
	formXmlFsPath: string,
	schema: string,
	cwd: string
): Promise<FormContentDto> {
	const result = await runMdSparrowParamsRead(
		runtime,
		{ op: 'cf-form-content-get', formXml: formXmlFsPath, schemaVersion: schema },
		{ cwd }
	);
	if (result.exitCode !== 0) {
		throw new Error(result.stderr.trim() || result.stdout.trim() || `код ${result.exitCode}`);
	}
	try {
		return JSON.parse(result.stdout.trim()) as FormContentDto;
	} catch (e) {
		log.error(`форма: некорректный JSON от md-sparrow: ${e instanceof Error ? e.message : String(e)}`);
		throw new Error('ответ md-sparrow по форме не разобран');
	}
}

/** Элемент формы по идентификатору: он уникален среди элементов формы. */
function findItemById(items: FormItemDto[], itemId: string): FormItemDto | undefined {
	for (const item of items) {
		if (item.id === itemId) {
			return item;
		}
		const nested = findItemById(item.items ?? [], itemId);
		if (nested) {
			return nested;
		}
	}
	return undefined;
}

/** Значение совпало со значением по умолчанию: в файле такого свойства быть не должно. */
function isDefaultValue(specs: FormItemPropertySpecDto[], property: string, value: string): boolean {
	return value === '' || value === (specs.find((spec) => spec.name === property)?.defaultValue ?? '');
}

/** Вид элемента формы по-русски: то же название, что в дереве элементов. */
const ITEM_KIND_LABELS: Record<string, string> = {
	Form: 'Форма',
	UsualGroup: 'Группа',
	ColumnGroup: 'Группа колонок',
	Pages: 'Страницы',
	Page: 'Страница',
	InputField: 'Поле ввода',
	LabelField: 'Поле надписи',
	LabelDecoration: 'Надпись',
	PictureDecoration: 'Картинка',
	CheckBoxField: 'Поле флажка',
	RadioButtonField: 'Поле переключателя',
	PictureField: 'Поле картинки',
	RepresentableDocumentField: 'Поле отображаемого документа',
	Table: 'Таблица',
	Button: 'Кнопка',
	ButtonGroup: 'Группа кнопок',
	CommandBar: 'Командная панель',
	AutoCommandBar: 'Командная панель',
	ContextMenu: 'Контекстное меню',
	Popup: 'Подменю',
	ExtendedTooltip: 'Расширенная подсказка',
	SearchStringAddition: 'Строка поиска',
	SearchControlAddition: 'Управление поиском',
	ViewStatusAddition: 'Состояние просмотра',
};

function controlKind(kind: string): PropertyControlKind {
	switch (kind) {
		case 'boolean':
			return 'boolean';
		case 'number':
			return 'number';
		case 'enum':
			return 'select';
		case 'localString':
		case 'formattedString':
			return 'multiline';
		case 'color':
		case 'font':
		case 'picture':
			return 'list';
		default:
			return 'text';
	}
}

/** Редактируемые свойства и варианты, которые md-sparrow умеет писать точечно. */
function editableSpec(spec: FormItemPropertySpecDto, current?: FormStructuredProperty): boolean {
	if (isFormAppearanceKind(spec.kind)) {
		return spec.attribute !== true && current?.variant !== 'unsupported'
			&& formAppearanceVariants(spec.kind, spec.values).length > 0;
	}
	return spec.attribute !== true && spec.kind !== 'complex' && spec.name !== 'id'
		&& (spec.kind !== 'enum' || Boolean(spec.values?.length));
}

function itemSpecs(item: FormItemDto, dictionary?: FormItemPropertyDictionary): FormItemPropertySpecDto[] {
	const type = item.type ?? '';
	const specs = [...(dictionary && Object.hasOwn(dictionary, type) ? dictionary[type] : [])];
	const known = new Set(specs.map((spec) => spec.name));
	for (const name of Object.keys(item.properties ?? {})) {
		if (!known.has(name)) {
			specs.push({ name, kind: 'string', attribute: true });
			known.add(name);
		}
	}
	if (item.id !== undefined && item.name && !known.has('name') && item.type !== 'Form') {
		specs.unshift({ name: 'name', kind: 'string', attribute: true });
	}
	return specs;
}

/**
 * Свойства элемента формы для панели «Свойства».
 *
 * Состав берём из словаря формата: в файле лежат только изменённые свойства, а показывать нужно
 * весь набор вида элемента - со значениями по умолчанию там, где в файле ничего нет.
 */
export function formItemProperties(
	item: FormItemDto,
	dictionary?: FormItemPropertyDictionary,
	withEventActions = false,
	eventContext: FormEventContext = { type: item.type },
	sourceTables: readonly { label: string; value: string }[] = []
): PropertyPaletteState {
	const written = item.properties ?? {};
	const specs = itemSpecs(item, dictionary);

	const byGroup = new Map<string, PropertyRow[]>();
	if (isFormAddition(item) && (item.additionSource !== undefined || sourceTables.length > 0)) {
		byGroup.set('Данные', [{
			key: 'AdditionSourceTable', label: 'Таблица-источник', value: item.additionSource,
			kind: 'select', options: [...sourceTables], readonly: !canChangeStructure(item) || !sourceTables.length,
		}]);
	}
	for (const spec of specs) {
		if (isFormAddition(item) && (spec.name === 'AdditionSource' || spec.name === 'Source')) {
			continue;
		}
		const value = spec.name === 'name' ? item.name : spec.name === 'id' ? item.id
			: (Object.hasOwn(written, spec.name) ? written[spec.name] : undefined) ?? spec.defaultValue;
		const binding = spec.name === 'DataPath' && Boolean(item.id);
		const navigation = spec.name === 'DataPath' || spec.name === 'FooterDataPath';
		const dataPath = navigation || spec.name.endsWith('DataPath') && editableSpec(spec);
		const structured = item.structuredProperties?.[spec.name];
		const appearance = isFormAppearanceKind(spec.kind) ? spec.kind : undefined;
		const row: PropertyRow = {
			key: spec.name,
			label: propertyLabel(spec.name),
			kind: dataPath ? 'list' : controlKind(spec.kind),
			actions: navigation ? [{ id: 'revealData', label: '↗', title: 'Перейти к объекту' }] : undefined,
			value: binding ? item.dataPath || value : appearance ? structured && JSON.stringify(structured) : value || undefined,
			summary: dataPath ? (binding && item.dataPath) || value || 'Выбрать…' : appearance && formAppearanceSummary(appearance, structured, value),
			readonly: spec.name === 'name' ? !canChangeStructure(item) : !binding && !editableSpec(spec, structured),
			hint: !structured && written[spec.name] === undefined ? `${spec.name}, по умолчанию` : spec.name,
			options: appearance ? undefined : spec.values?.map((constant) => ({ value: constant, label: enumValueLabel(spec.name, constant) })),
		};
		const group = propertyGroupName(spec.name);
		byGroup.set(group, [...(byGroup.get(group) ?? []), row]);
	}
	const events = formEventChoices(item.events, eventContext);
	if (events.length > 0) {
		byGroup.set('События', events.map((event) => ({
			key: `event.${event.key}`,
			label: event.label,
			kind: 'text',
			value: event.handler,
			readonly: !withEventActions,
			hint: event.name,
			actions: [
				...(event.handler ? [{
					id: 'open', label: event.handler, title: `Открыть процедуру «${event.handler}»`, link: true,
				}] : []),
				...(!event.handler && event.canCreate ? [{
					id: 'create', label: 'Создать', title: `Создать обработчик «${event.label}»`, requiresEditable: true,
				}] : []),
				{ id: 'assign', label: '…', title: `Назначение обработчика «${event.label}»`, requiresEditable: true },
			],
		})));
	}

	const groups: PropertyGroup[] = [];
	for (const name of PROPERTY_GROUP_ORDER) {
		const rows = byGroup.get(name);
		if (rows && rows.length > 0) {
			groups.push({ title: name, rows });
		}
	}
	return {
		title: item.name || ITEM_KIND_LABELS[item.type ?? ''] || 'Элемент формы',
		subtitle: ITEM_KIND_LABELS[item.type ?? ''] ?? item.type,
		deferredSave: withEventActions,
		groups,
	};
}

function isFormAddition(item: FormItemDto): boolean {
	return item.type === 'SearchStringAddition' || item.type === 'ViewStatusAddition' || item.type === 'SearchControlAddition';
}

/** Возвращает текущий буфер модуля, включая несохранённые изменения. */
async function formModuleDocument(moduleFsPath: string, create: boolean): Promise<vscode.TextDocument | undefined> {
	const uri = vscode.Uri.file(moduleFsPath);
	const open = vscode.workspace.textDocuments.find((document) => document.uri.toString() === uri.toString());
	if (open) {
		return open;
	}
	if (create) {
		if (await ensureBslModuleFile(moduleFsPath) === 'binary') {
			throw new Error('Модуль формы защищён паролем и хранится двоичным.');
		}
	} else {
		try {
			await fs.access(moduleFsPath);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
				return undefined;
			}
			throw error;
		}
	}
	return vscode.workspace.openTextDocument(uri);
}

/** Открывает модуль формы и ставит курсор на записанный обработчик. */
async function openFormModuleAt(
	moduleFsPath: string,
	handler: string | undefined,
	column: vscode.ViewColumn | undefined,
	create: boolean
): Promise<void> {
	const doc = await formModuleDocument(moduleFsPath, create);
	if (!doc) {
		void vscode.window.showInformationMessage('Нет текстового модуля формы.');
		return;
	}
	const editor = await vscode.window.showTextDocument(doc, { preview: false, viewColumn: column });
	if (!handler) {
		return;
	}
	const line = findHandlerLine(doc.getText(), handler);
	if (line < 0) {
		void vscode.window.showWarningMessage(`Процедура «${handler}» не найдена в модуле формы.`);
		return;
	}
	const position = new vscode.Position(line, 0);
	editor.selection = new vscode.Selection(position, position);
	editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenter);
}

/** Номер строки объявления процедуры или функции обработчика (-1, если не нашли). */
export function findHandlerLine(moduleText: string, handler: string): number {
	const lines = moduleText.split(/\r?\n/);
	return lines.findIndex((line) => declaresMethod(line, handler));
}

/** Ссылки на общие картинки берём из модели md-sparrow, файлы загружаются самим WebView. */
async function resolveFormPictures(
	webview: vscode.Webview, root: vscode.Uri, model: FormContentDto, cache: Map<string, string | undefined>
): Promise<void> {
	const names = new Set<string>();
	const add = (picture?: FormStructuredProperty) => {
		if (picture?.variant === 'common' && picture.reference && /^[\p{L}_][\p{L}\p{N}_]*$/u.test(picture.reference)) {
			names.add(picture.reference);
		}
	};
	for (const command of Object.values(model.commandAppearance ?? {})) {
		add(command.picture);
	}
	const collect = (nodes: FormItemDto[]) => {
		for (const item of nodes) {
			for (const name of ['Picture', 'ChoiceButtonPicture', 'HeaderPicture', 'FooterPicture']) {
				add(item.structuredProperties?.[name]);
			}
			if (item.items) {
				collect(item.items);
			}
		}
	};
	collect(model.items ?? []);
	for (const name of names) {
		if (cache.has(name)) {
			continue;
		}
		const ext = vscode.Uri.joinPath(root, name, 'Ext');
		const files: vscode.Uri[] = [];
		for (const folder of [ext, vscode.Uri.joinPath(ext, 'Picture')]) {
			try {
				for (const entry of await fs.readdir(folder.fsPath, { withFileTypes: true })) {
					if (entry.isFile() && /^Picture\.(png|svg|gif|jpe?g|bmp|ico)$/i.test(entry.name)) {
						files.push(vscode.Uri.joinPath(folder, entry.name));
					}
				}
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
					log.debug(`Не удалось прочитать каталог картинок ${folder.fsPath}: ${errorText(error)}`);
				}
			}
		}
		if (files.length > 1) {
			log.warn(`Для общей картинки ${name} найдено несколько файлов в ${ext.fsPath}`);
		}
		cache.set(name, files.length === 1 ? webview.asWebviewUri(files[0]).toString() : undefined);
	}
}

interface FormViewerViewModel {
	pictureUris?: Record<string, string | undefined>;
	containerKinds?: string[];
	itemKindLabels?: Record<string, string>;
	dirty?: boolean;
	canDiscard?: boolean;
	version?: number;
	typeLabels?: Record<string, string>;
	events?: FormEventChoice[];
	title: string;
	formTitle: string;
	content: FormContentDto;
	/** Умолчания раскладки по видам элементов: в файле лежит только изменённое. */
	layoutDefaults: LayoutDefaults;
	/** Путь к данным -> синоним реквизита: платформа подписывает поле им. */
	dataPathTitles: Record<string, string>;
	/** Путь к данным объекта -> типы реквизита: по ним платформа даёт полю кнопку выбора. */
	dataPathTypes: Record<string, string[]>;
	/** Имя команды -> её синоним: кнопку без заголовка платформа подписывает им. */
	commandTitles: Record<string, string>;
	/** Имена команд, кнопки которых платформа держит у правого края командной панели. */
	commandsAtRight: string[];
	/** Кнопки, которыми платформа наполнит командную панель самой формы. */
	autoCommandBar: StandardCommandDto[];
	/** Вид данных таблицы -> кнопки, которыми платформа наполнит панель самой таблицы. */
	tableCommandBar: Record<string, StandardCommandDto[]>;
	/** Путь к данным таблицы -> вид её данных: по нему берётся набор панели. */
	tableKinds: Record<string, string>;
	/** Снят ли набор панели формы: пустой набор и неснятый вид рисуются по-разному. */
	autoCommandBarKnown: boolean;
	/** Причина, по которой форма открыта только на просмотр; пусто - правка доступна. */
	readonlyReason?: string;
}

/** Реквизит объекта-владельца: имя, синоним и тип значения. */
interface OwnerAttributeDto {
	name?: string;
	synonym?: string;
	type?: FormValueType;
}

/** Структура объекта-владельца: нужны имена, синонимы и типы реквизитов. */
interface OwnerStructureDto {
	kind?: string;
	internalName?: string;
	commands?: string[];
	attributes?: OwnerAttributeDto[];
	/** Синонимы полей данных: измерения, ресурсы, признаки учёта. */
	childSynonyms?: Record<string, string>;
	tabularSections?: {
		name?: string;
		synonym?: string;
		attributes?: OwnerAttributeDto[];
		standardAttributeSynonyms?: Record<string, string>;
	}[];
	standardAttributeSynonyms?: Record<string, string>;
	commandSynonyms?: Record<string, string>;
}

/**
 * Главный реквизит читает самого владельца формы, а не чужую таблицу.
 *
 * Основная таблица есть только у динамического списка: список над другим объектом подписывать
 * синонимами владельца нельзя, имена полей у них совпадают случайно.
 */
function readsOwner(mainAttribute: FormAttributeDto | undefined, structure: OwnerStructureDto): boolean {
	const table = mainAttribute?.mainTable;
	if (!table) {
		return true;
	}
	return Boolean(structure.internalName) && table.endsWith(`.${structure.internalName}`);
}

/**
 * Подписи полей по пути к данным.
 *
 * Без заголовка платформа подписывает поле синонимом реквизита, а не его именем: у справочника
 * валют `Объект.Code` показывается как «Цифровой код». Синонимы стандартных реквизитов лежат
 * рядом с обычными, поэтому берутся из той же структуры; у табличной части они свои, и колонка
 * по `Объект.<ТЧ>.LineNumber` подписывается ими, а не именем элемента.
 *
 * Колонки динамического списка идут по полям его основной таблицы, поэтому синонимы объекта
 * подходят им, только когда список читает самого владельца формы.
 *
 * @param mainAttribute Имя главного реквизита формы: с него начинается путь к данным объекта.
 */
export function dataPathTitles(
	structure: OwnerStructureDto,
	mainAttribute: string,
	formAttributes: readonly FormAttributeDto[] = []
): Record<string, string> {
	const out: Record<string, string> = {};
	// Реквизиты самой формы: путь к данным начинается с их имени.
	for (const attribute of formAttributes) {
		if (attribute.name && attribute.title) {
			out[attribute.name] = attribute.title;
		}
		for (const column of attribute.columns ?? []) {
			if (attribute.name && column.name && column.title) {
				out[`${attribute.name}.${column.name}`] = column.title;
			}
		}
	}
	if (!mainAttribute || !readsOwner(formAttributes.find((attribute) => attribute.name === mainAttribute), structure)) {
		return out;
	}
	for (const attribute of structure.attributes ?? []) {
		if (attribute.name && attribute.synonym) {
			out[`${mainAttribute}.${attribute.name}`] = attribute.synonym;
		}
	}
	for (const [name, synonym] of Object.entries(structure.childSynonyms ?? {})) {
		out[`${mainAttribute}.${name}`] = synonym;
	}
	for (const [name, synonym] of Object.entries(structure.standardAttributeSynonyms ?? {})) {
		out[`${mainAttribute}.${name}`] = synonym;
	}
	for (const section of structure.tabularSections ?? []) {
		if (!section.name) {
			continue;
		}
		if (section.synonym) {
			out[`${mainAttribute}.${section.name}`] = section.synonym;
		}
		for (const [name, synonym] of Object.entries(section.standardAttributeSynonyms ?? {})) {
			out[`${mainAttribute}.${section.name}.${name}`] = synonym;
		}
		for (const column of section.attributes ?? []) {
			if (column.name && column.synonym) {
				out[`${mainAttribute}.${section.name}.${column.name}`] = column.synonym;
			}
		}
	}
	return out;
}

/**
 * Типы реквизитов объекта по пути к данным.
 *
 * Кнопку выбора и календарь платформа даёт полю по типу реквизита, а не по его имени. Типы
 * реквизитов самой формы лежат в её содержимом, а типы за путём `Объект.<Реквизит>` приходят
 * только из структуры объекта-владельца.
 *
 * @param mainAttribute Имя главного реквизита формы: с него начинается путь к данным объекта.
 */
export function dataPathTypes(
	structure: OwnerStructureDto,
	mainAttribute: string,
	formAttributes: readonly FormAttributeDto[] = []
): Record<string, string[]> {
	const out: Record<string, string[]> = {};
	if (!mainAttribute || !readsOwner(formAttributes.find((attribute) => attribute.name === mainAttribute), structure)) {
		return out;
	}
	for (const attribute of structure.attributes ?? []) {
		const types = formValueTypes(attribute.type);
		if (attribute.name && types.length > 0) {
			out[`${mainAttribute}.${attribute.name}`] = types;
		}
	}
	for (const section of structure.tabularSections ?? []) {
		for (const column of section.attributes ?? []) {
			const types = formValueTypes(column.type);
			if (section.name && column.name && types.length > 0) {
				out[`${mainAttribute}.${section.name}.${column.name}`] = types;
			}
		}
	}
	return out;
}

/** Вид элемента -> имя свойства -> значение по умолчанию. */
export type LayoutDefaults = Record<string, Record<string, string>>;

/** Свойства, от которых зависит вид превью; остальные умолчания webview не нужны. */
const LAYOUT_PROPERTIES = [
	'Group',
	'PagesRepresentation',
	'Representation',
	'ShowTitle',
	'TitleLocation',
	// Объединение: у группы со снятым заголовок встаёт слева в строку, а не сверху.
	'United',
	// Выравнивание в группе: по нему подписи и поля соседей встают в общие колонки.
	'ChildrenAlign',
	// Сквозное выравнивание: группы-соседи с ним ставят подписи в одну общую колонку.
	'ThroughAlign',
	// Растяжение: по нему свободное место строки и свободная высота формы достаются элементу.
	'HorizontalStretch',
	'VerticalStretch',
	// Командная панель: кнопка по умолчанию, состав подменю «Еще» и положение панели таблицы.
	'DefaultButton',
	'Hyperlink',
	'LocationInCommandBar',
	'Autofill',
	// Источник команд: с ним обычная панель и группа кнопок наполняются стандартными командами.
	'CommandSource',
	'CommandBarLocation',
	// Выравнивание кнопок: у автоматической панели своё свойство, у обычной своё.
	'HorizontalAlign', 'VerticalAlign', 'GroupHorizontalAlign', 'GroupVerticalAlign',
	'Shape', 'Check', 'OnlyInAllActions', 'ScrollOnCompress',
	'ToolTipRepresentation', 'ShowMonthsPanel', 'WidthInMonths', 'HeightInMonths',
	'ShowHeaders', 'ShowGrid', 'ViewScalingMode', 'ShowRowAndColumnNames',
	'FixingInTable', 'AutoCellHeight', 'AutoMaxRowsCount', 'MaxRowsCount',
	'ChildItemsWidth', 'HorizontalSpacing', 'VerticalSpacing', 'ShowLeftMargin',
	'Behavior', 'Collapsed', 'ControlRepresentation', 'AutoMaxWidth', 'AutoMaxHeight',
	'HeaderHorizontalAlign', 'FooterHorizontalAlign', 'ShowInHeader', 'ShowInFooter',
	'PictureSize', 'Orientation', 'ShowPercent', 'Wrap', 'ChoiceButtonRepresentation',
	'RadioButtonType', 'CheckBoxType', 'EqualItemsWidth', 'Hiperlink',
	'HorizontalLocation',
	// Служебные части таблицы: строка поиска, состояние просмотра и управление поиском.
	'SearchStringLocation',
	'ViewStatusLocation',
	'Header', 'HeaderHeight', 'Footer', 'FooterHeight',
	'HorizontalLines', 'VerticalLines', 'UseAlternationRowColor',
	'HorizontalScrollBar', 'VerticalScrollBar', 'HeightControlVariant',
	'ChangeRowSet', 'ChangeRowOrder', 'ReadOnly', 'Enabled',
	'SearchControlLocation',
	// Кнопки поля ввода: платформа рисует их справа от поля.
	'ChoiceButton',
	'ChoiceListButton',
	'DropListButton',
	'CreateButton',
	'OpenButton',
	'ClearButton',
	'SpinButton',
];

/**
 * Умолчания раскладки из словаря формата.
 *
 * Платформа пишет в файл только изменённые свойства, поэтому без умолчаний превью раскладывало бы
 * группу без записанной группировки вертикально, а платформа кладёт её элементы в строку.
 */
export function layoutDefaults(dictionary?: FormItemPropertyDictionary): LayoutDefaults {
	const out: LayoutDefaults = {};
	for (const [type, specs] of Object.entries(dictionary ?? {})) {
		const byName: Record<string, string> = {};
		for (const spec of specs) {
			if (LAYOUT_PROPERTIES.includes(spec.name) && spec.defaultValue !== undefined && spec.defaultValue !== '') {
				byName[spec.name] = spec.defaultValue;
			}
		}
		if (Object.keys(byName).length > 0) {
			out[type] = byName;
		}
	}
	return out;
}

async function loadFormViewerHtml(
	webview: vscode.Webview,
	extensionUri: vscode.Uri,
	viewModel: FormViewerViewModel
): Promise<string> {
	const templatePath = vscode.Uri.joinPath(extensionUri, 'resources', 'webview', 'form-viewer.html');
	const template = await fs.readFile(templatePath.fsPath, 'utf8');
	const cssUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'resources', 'webview', 'form-viewer.css'));
	const jsUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'resources', 'webview', 'form-viewer.js'));
	const nonce = createNonce();
	const initialJson = JSON.stringify(viewModel).replaceAll('<', String.raw`\u003c`);
	return template
		.replaceAll('{{CSP_SOURCE}}', () => webview.cspSource)
		.replaceAll('{{NONCE}}', () => nonce)
		.replaceAll('{{CSS_URI}}', () => cssUri.toString())
		.replaceAll('{{JS_URI}}', () => jsUri.toString())
		.replaceAll('{{INITIAL_JSON}}', () => initialJson)
		.replaceAll('{{FORM_TITLE}}', () => escapeHtml(viewModel.formTitle || viewModel.title));
}

function createNonce(): string {
	const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
	let nonce = '';
	for (let i = 0; i < 32; i += 1) {
		nonce += alphabet[Math.floor(Math.random() * alphabet.length)];
	}
	return nonce;
}

function escapeHtml(text: string): string {
	return text
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;');
}
