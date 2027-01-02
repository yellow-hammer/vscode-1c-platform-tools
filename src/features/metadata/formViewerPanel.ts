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
import { resolveProjectLayout } from '../../shared/projectLayout';
import { baseFormSource, canDeleteFormItem, inheritedFormContent, type FormDataOrigin } from './formInheritance';
import { metadataHeaderIcon } from './metadataIcons';
import { loadWebviewTemplate, webviewUiScriptUri } from '../../shared/webviewTemplate';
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
	affectsFormDocument, applyFormChanges, beginFormEditing, canDiscardFormChanges, createBlankFormPrototype, discardFormChanges, formReadonlyReason, formReadonlyState,
	isFormDocumentDirty, registerFormCompanionSaves, saveFormDocument, withFormSnapshot, type FormCompanionChange,
} from './formEditingDocument';
import { ensureMdObjectKindLabels, mdObjectKindLabels, readRefTypes } from './metadataObjectPropertiesPanel';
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
import { commandSelection, commandSelectionRow, nestedChange, nestedRow, pickCommandSelection, pickNestedProperty, type FormNestedField } from './formNestedProperties';
import { formDataTree, pickFormDataPath } from './formDataPaths';
import { FORM_INTERFACE_GROUP_LABELS, formInterfaceOperation, type FormInterfaceItem } from './formCommandInterface';
import {
	COMMAND_PICTURES, commandPictureReference, formAppearanceChange, formAppearanceSummary, formAppearanceVariants, isFormAppearanceKind,
	pickFormAppearanceProperty, type FormStructuredProperty,
} from './formAppearanceProperties';
import { picturePreview, type ChoosePicture } from './metadataPicture';
import { runMdSparrowMutation } from './mdSparrowMutationQueue';
import { metadataFileVersion, watchMetadataFile, watchMetadataSupport } from './metadataFileChanges';
import {
	formContentFileOf, formModuleNextTo, formOwnerFileOf, formatOfFile, helpDirectoryOf, objectDirectoryOf, objectFile,
} from '../../shared/objectPaths';
import { declaredMethodName, findHandlerLine } from '../../shared/bslDeclaration';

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
	nestedValue?: ReturnType<typeof nestedChange>;
	commandSet?: ReturnType<typeof commandSelection>;
}

/** Словарь: вид элемента формы -> состав его свойств. */
export type FormItemPropertyDictionary = Record<string, FormItemPropertySpecDto[]>;

/** Элемент формы с вложенными элементами. */
export interface FormItemDto {
	borrowed?: boolean;
	excludedCommands?: string[];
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
	userVisible?: boolean;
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
	nestedProperties?: Record<string, FormNestedField[]>;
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

export interface FormAttributeDto extends FormDataOrigin {
	name?: string;
	title?: string;
	type?: FormValueType;
	main?: boolean;
	required?: boolean;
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
	adopted?: boolean;
	title?: string;
	/** Пути с проверкой заполнения с учётом типов реквизитов текущей формы. */
	requiredPaths?: string[];
	/**
	 * Свойства самой формы, записанные в корне файла: имя узла XML -> значение.
	 *
	 * Положение командной панели, автозаголовок и режим сохранения данных записаны у корня, а не у
	 * элемента, поэтому приходят отдельно от свойств элементов.
	 */
	properties?: Record<string, string>;
	structuredProperties?: Record<string, FormStructuredProperty>;
	nestedProperties?: Record<string, FormNestedField[]>;
	/** Команды, исключённые из состава формы. */
	excludedCommands?: string[];
	commandInterface?: FormInterfaceItem[];
	items?: FormItemDto[];
	attributes?: FormAttributeDto[];
	commands?: (FormDataOrigin & { name?: string; title?: string; toolTip?: string; action?: string; picture?: FormStructuredProperty })[];
	parameters?: (FormDataOrigin & { name?: string; type?: FormValueType; key?: boolean })[];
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
	spreadsheetLabels?: Record<string, string>;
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
	const ownerFile = params.ownerFile ?? formOwnerFileOf(file);
	const ownerVersion = ownerFile && await metadataFileVersion(ownerFile);
	const pictureRoot = params.cfgPath && formatOfFile(file) !== 'edt'
		? vscode.Uri.file(path.join(path.dirname(params.cfgPath), 'CommonPictures')) : undefined;
	const pictures = new Map<string, string | undefined>();
	const readLocal = async (snapshot: string) => {
		const model = await readFormContent(runtime, snapshot, schema, params);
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
	const initialRead = document.isDirty ? withFormSnapshot(document, document.getText(), readLocal) : readLocal(file);
	const baseRead = initialRead.then(async (initial) => {
		if (!initial.adopted) { return; }
		const root = vscode.workspace.getWorkspaceFolder(document.uri)?.uri.fsPath;
		if (!root) { return; }
		try {
			const source = baseFormSource(await resolveProjectLayout(root), file);
			if (!source) { return; }
			const baseParams = { ...params, ...source, ownerFile: formOwnerFileOf(source.formXmlFsPath) };
			const baseSchema = await formSchemaFlag(context, { ...baseParams, schemaFlag: undefined }, mdSparrowFileReader(runtime));
			if (baseSchema === undefined) { return; }
			const base = await readFormContent(runtime, source.formXmlFsPath, baseSchema, baseParams);
			return { base, baseParams, baseSchema };
		} catch (error) {
			log.warn('Не удалось прочитать основную форму: ' + errorText(error));
			return;
		}
	});
	const read = async (snapshot: string) => {
		const local = await readLocal(snapshot);
		const source = await baseRead;
		return source ? inheritedFormContent(local, source.base) : local;
	};
	const readBuffer = () => withFormSnapshot(document, document.getText(), read);
	let contentVersion = document.version;
	const readConfiguration = (op: 'cf-configuration-properties-get' | 'cf-list-all-child-objects') =>
		params.cfgPath ? runMdSparrowParamsRead(runtime, {
			op, configurationXml: params.cfgPath, schemaVersion: schema,
		}, { cwd: params.cwd }) : undefined;
	const [initial, dictionary, { getTitles, previewFields, isSection, loadGlobals, loadPreviewSources, commonPictures, journals, structure, objectXml }, readonlyState, catalog, configuration] = await Promise.all([
		Promise.all([initialRead, baseRead]).then(([local, source]) =>
			source ? inheritedFormContent(local, source.base) : local),
		loadItemPropertyDictionary(runtime, schema, params.cwd, file),
		baseRead.then((source) => loadTitleSource(runtime, params, schema, source)),
		params.prototype ? undefined : formReadonlyState(runtime, file, params.cwd),
		readFormItemKinds(runtime, file, schema, params.cwd),
		readConfiguration('cf-configuration-properties-get'),
		ensureMdObjectKindLabels(runtime, params.cwd),
	]);
	let readonlyReason = readonlyState?.reason;
	let readonlySource = readonlyState?.source;
	const compatibilityMode: string | undefined = configuration?.exitCode === 0
		? (JSON.parse(configuration.stdout) as { compatibilityMode?: string }).compatibilityMode : undefined;
	await loadPreviewSources(initial);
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
	const formData = () => {
		const { ownerTypes, ...titles } = getTitles(content);
		const attributeTree = formDataTree(content.attributes ?? [], content.items ?? [],
			titles.dataPathTitles, ownerTypes, titles.tableKinds, listFields);
		return { titles, attributeTree };
	};
	const bindingTree = () => formData().attributeTree
		.filter((node) => !findFormAttribute(content, node.path)?.inherited)
		.map((node) => ({ ...node, children: node.children.filter((child) => !findFormAttribute(content, child.path)?.inherited) }));
	const viewModel = () => {
		const { titles, attributeTree } = formData();
		return {
			title: params.title, formTitle: content.title ?? '', content, kindLabels: kinds, layoutDefaults: layoutDefaults(dictionary),
			attributeTree,
			...titles, ...previewFields(content, titles.dataPathTypes),
			readonlyReason, readonlySource,
			pictureUris: Object.fromEntries(pictures),
			containerKinds: catalog && [...new Set(catalog.flatMap((kind) => kind.parents ?? []))],
			itemKindLabels: catalog && Object.fromEntries(catalog.map(({ type, label }) => [type, label])),
			dirty: isFormDocumentDirty(document), canDiscard: canDiscardFormChanges(document), version: contentVersion,
			typeLabels: Object.fromEntries(allDataTypes(content, titles).map((value) => [value, formTypeLabel(value, kinds)])),
			interfaceGroupLabels: FORM_INTERFACE_GROUP_LABELS,
			events: formEventChoices(content.events, eventContextFor()),
		};
	};
	let preview: vscode.WebviewPanel | undefined;
	const contentMessage = () => ({ type: 'content', model: viewModel(), selection });
	const publish = () => {
		if (isOpen()) {
			const message = contentMessage();
			void panel.webview.postMessage(message);
			if (preview?.visible) {
				void preview.webview.postMessage(message);
			}
		}
	};
	const refreshDocument = async () => {
		if (contentVersion === document.version || !isOpen()) {
			return;
		}
		const version = document.version;
		// При повторе VS Code сообщает о тексте раньше, чем обновляет isDirty.
		const next = await readBuffer();
		await loadPreviewSources(next);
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
		await loadPreviewSources(content);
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
				type: 'Form', properties: content.properties, structuredProperties: content.structuredProperties, nestedProperties: content.nestedProperties, excludedCommands: content.excludedCommands,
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
		const types = await readRefTypes(runtime, params.cfgPath ?? '', schema, params.cwd);
		return pickFormValueType(types, kinds, current, allowDynamicList);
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
	const pictureSource = params.cfgPath
		? { runtime, configurationXml: params.cfgPath, schemaVersion: schema, cwd: params.cwd } : undefined;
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

	const mobileCommands = (items: FormItemDto[]): { label: string; value: string }[] => items.flatMap((item) => {
		const named = item.name && ['CommandBar', 'Button', 'Popup', 'UsualGroup', 'ButtonGroup'].includes(item.type ?? '')
			? [{ label: item.name, value: item.name }] : [];
		return [...named, ...mobileCommands(item.items ?? [])];
	});

	const nestedOptions = async (field: FormNestedField) => {
		const cfg = params.cfgPath;
		if (field.kind === 'type') {
			const raw = field.value.replace(/^cfg:/, '');
			const family = raw.slice(0, raw.lastIndexOf('.') + 1);
			if (!family) { return []; }
			const refs = await readRefTypes(runtime, cfg ?? '', schema, params.cwd);
			return Object.values(refs).flat().filter((ref) => ref.startsWith('cfg:' + family))
				.map((ref) => ({ label: formTypeLabel(ref, kinds), value: schema ? ref : ref.slice(4) }));
		}
		if (field.kind !== 'reference' || !cfg) { return undefined; }
		const match = /^Enum\.([\p{L}_][\p{L}\p{Nd}_]*)\.EnumValue\./u.exec(field.value);
		if (match) {
			const relative = objectFile(formatOfFile(cfg), 'Перечисление', match[1]);
			if (!relative) { return []; }
			const result = await runMdSparrowParamsRead(runtime, { op: 'cf-md-object-structure-get',
				objectXml: path.join(path.dirname(objectDirectoryOf(cfg)), relative), schemaVersion: schema }, { cwd: params.cwd });
			if (result.exitCode !== 0) { throw new Error('Не удалось прочитать значения перечисления.'); }
			const structure = JSON.parse(result.stdout) as { values?: string[] };
			return (structure.values ?? []).map((label) => ({ label, value: match[0] + label }));
		}
		const [kind, name, extra] = field.value.split('.');
		if (name && !extra) {
			const result = await readConfiguration('cf-list-all-child-objects');
			const objects = result?.exitCode === 0 ? JSON.parse(result.stdout) as Record<string, string[]> : {};
			return (objects[kind] ?? []).map((label) => ({ label, value: kind + '.' + label }));
		}
		return undefined;
	};

	const editPaletteList = (
		targetVersion: () => number, item: FormItemDto
	) => async (key: string, value: string, _edits: unknown, choose: ChoosePicture) => {
		const current = item.id ? findItemById(content.items ?? [], item.id) : content;
		if (key === 'CommandSet' && current) {
			if (targetVersion() !== document.version) { throw new Error('Форма изменилась. Выберите свойство снова.'); }
			const prefix = item.id ? `Form.Item.${item.name}.StandardCommand.` : 'Form.StandardCommand.';
			return pickCommandSelection(prefix, getTitles(content, false, true).standard, current.excludedCommands ?? [], value);
		}
		const fields = nestedFields(current?.nestedProperties, key);
		if (fields?.length) {
			if (targetVersion() !== document.version) {
				throw new Error('Форма изменилась. Выберите свойство снова.');
			}
			const mobile = key === 'MobileDeviceCommandBarContent';
			return pickNestedProperty(propertyLabel(key), fields, value, {
				path: (path) => pickFormDataPath(bindingTree(), path, false),
				options: mobile ? async () => mobileCommands(content.items ?? []) : nestedOptions,
			}, mobile);
		}
		const spec = itemSpecs(item, dictionary).find(({ name }) => name === key);
		if (key.endsWith('DataPath') && spec && item.id) {
			if (targetVersion() !== document.version) {
				throw new Error('Форма изменилась. Выберите свойство снова.');
			}
			const tree = bindingTree();
			const path = await pickFormDataPath(tree, value, Boolean(value && editableSpec(spec)));
			return path === undefined ? undefined : { value: path, summary: path || 'Выбрать…' };
		}
		if (spec && isFormAppearanceKind(spec.kind) && editableSpec(spec)) {
			if (targetVersion() !== document.version) {
				throw new Error('Форма изменилась. Выберите свойство снова.');
			}
			return pickFormAppearanceProperty(spec.kind, propertyLabel(key), spec.values, spec.fields, value, !schema, choose, pictureSource);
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
				let nodes = formData().attributeTree;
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
					eventContextFor(value), canChooseSource ? formTables(content.items ?? []) : [], commonPictures,
					commandDocuments(content, value.properties?.CommandName, journals));
				const refreshVersion = () => { targetVersion = contentVersion; };
				palette.show(file, properties(item), readonlyReason ? undefined : (edits, save) =>
					runMdSparrowMutation(async () => {
						await refreshDocument();
						const current = findItemById(content.items ?? [], target.id);
						if (targetVersion !== contentVersion || !current || current.name !== itemName || current.type !== item.type) {
							throw new Error('Элемент изменился. Выберите его снова.');
						}
						await mutate(itemPropertyOperations(current, dictionary, edits, formItemNames(content.items ?? []),
							commandDocuments(content, current.properties?.CommandName, journals)));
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
				properties: content.properties, structuredProperties: content.structuredProperties, nestedProperties: content.nestedProperties, excludedCommands: content.excludedCommands, events: content.events },
				dictionary, !readonlyReason, eventContextFor(), [], commonPictures);
			const refreshVersion = () => { targetVersion = contentVersion; };
			palette.show(file, rootProperties(), readonlyReason ? undefined : async (edits, save) => {
				await applyRootProperties(edits, save, targetVersion, refreshVersion);
				return rootProperties();
			}, undefined, editPaletteList(() => targetVersion, { type: 'Form' }),
				paletteEventAction(target, () => targetVersion, refreshVersion, rootProperties));
			return;
		} else if (target && target.kind !== 'binding' && 'name' in target) {
			const entry = dataEntry(target);
			if (entry?.inherited) {
				palette.show(file, formDataProperties(target.kind, entry, kinds, commonPictures));
				return;
			}
			if (entry) {
				let dataTarget = target;
				const selected = () => selection?.kind === dataTarget.kind && selection.name === dataTarget.name;
				const applyDataEdits = (
					edits: Readonly<Record<string, string>>, save?: boolean, settings?: ListSettingsChange, listVersion?: number
				) =>
					runMdSparrowMutation(async () => {
						await refreshDocument();
						if (listVersion !== undefined && listVersion !== contentVersion) {
							throw new Error(settings ? 'Форма изменилась. Откройте настройки списка заново.'
								: 'Форма изменилась. Скопируйте запрос и откройте конструктор заново.');
						}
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
						if (selected()) {
							selection = next;
						}
						dataTarget = next;
						publish();
						const saved = dataEntry(next);
						return saved && formDataProperties(target.kind, saved, kinds, commonPictures);
					});
				palette.show(file, formDataProperties(target.kind, entry, kinds, commonPictures), readonlyReason ? undefined : applyDataEdits, async (edits) => {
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
					}, async (key, value, draft, choose) => {
						if (key === 'picture' && dataTarget.kind === 'commands') {
							if (targetVersion !== document.version) {
								throw new Error('Форма изменилась. Выберите команду снова.');
							}
							return pickFormAppearanceProperty('picture', 'Картинка', COMMAND_PICTURES, undefined, value, !schema, choose, pictureSource);
						}
						if ((key === 'dynamicList.queryText' || key === 'dynamicList.settings') && dataTarget.kind === 'attributes') {
							const attribute = findFormAttribute(content, dataTarget.name);
							const tree = formData().attributeTree.find((node) => node.path === dataTarget.name);
							const queryMode = key === 'dynamicList.queryText';
							// Палитра может сменить выделение или записать другую правку, пока открыт конструктор.
							const version = targetVersion;
							const applied = await editFormList(context, runtime, document, {
								attribute: dataTarget.name, mode: queryMode ? 'query' : 'settings',
								query: queryMode ? value : draft['dynamicList.queryText'] ?? attribute?.dynamicList?.queryText ?? '',
								fields: tree?.children.map((node) => node.name) ?? [], schemaFlag: schema,
								apply: async (result) => {
									const edits = 'query' in result ? { ...draft, [key]: result.query } : draft;
									await applyDataEdits(edits, false, 'settings' in result ? result.settings : undefined, version);
								},
							});
							if (applied && isOpen() && palette.owner === file && (selected() || !palette.hasDraft)) {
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
							return formDataProperties('commands', dataEntry(dataTarget) ?? entry, kinds, commonPictures);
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
	async function focusNewProperty(key = 'name') {
		if (palette) {
			await vscode.commands.executeCommand(PROPERTY_PALETTE_VIEW_ID + '.focus');
			palette.focusProperty(file, key);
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
			const message = { type: 'formError', message: errorText(error).slice(0, ERR_PREVIEW) };
			void panel.webview.postMessage(message);
			void preview?.webview.postMessage(message);
		}
	});
	// Проверка заполнения может измениться в карточке объекта при неизменной версии формы.
	const ownerWatch = ownerFile && ownerVersion ? watchMetadataFile(ownerFile, ownerVersion) : undefined;
	ownerWatch?.onDidChange(() => void runMdSparrowMutation(async () => {
		if (!isOpen()) { return; }
		await ownerWatch.remember();
		const version = document.version;
		const next = document.isDirty ? await readBuffer() : await read(file);
		if (isOpen() && version === document.version && version === contentVersion) {
			content.requiredPaths = next.requiredPaths;
			publish();
		}
	}).catch((error: unknown) => log.warn('Не удалось обновить отметки заполнения: ' + errorText(error))));
	const changes = vscode.workspace.onDidChangeTextDocument((event) => {
		if (event.document === document && event.contentChanges.length > 0) {
			refresh();
		} else if (affectsFormDocument(document, event.document)) {
			publish();
		}
	});
	if (!params.prototype) {
		watchMetadataSupport(panel, () => file, async () => {
			const state = await formReadonlyState(runtime, file, params.cwd);
			if (!isOpen() || (state?.reason === readonlyReason && state?.source === readonlySource)) {
				return;
			}
			readonlyReason = state?.reason;
			readonlySource = state?.source;
			publish();
			if (panel.active || palette?.owner === file) {
				palette?.refreshAccess(file, !readonlyReason, showSelection);
			}
		});
	}
	const saves = vscode.workspace.onDidSaveTextDocument((saved) => {
		if (affectsFormDocument(document, saved)) {
			publish();
		}
	});
	panel.onDidDispose(() => {
		preview?.dispose();
		ownerWatch?.dispose();
		changes.dispose();
		saves.dispose();
		palette?.clear(file);
	});
	let ownerVisible = panel.visible;
	panel.onDidChangeViewState(({ webviewPanel }) => {
		if (!ownerVisible && webviewPanel.visible) {
			sendLayout();
			void panel.webview.postMessage(contentMessage());
		}
		ownerVisible = webviewPanel.visible;
		if (webviewPanel.active && selection && palette?.owner !== file) {
			showSelection();
		}
	});

	// У предпросмотра нет собственного документа, очереди правок или обработчика сохранения.
	const sendLayout = () => {
		if (isOpen()) {
			void panel.webview.postMessage({ type: 'previewLayout', detached: Boolean(preview) });
		}
	};
	async function detach(mode: 'beside' | 'window') {
		if (preview) {
			preview.reveal(preview.viewColumn, false);
			return;
		}
		const target = vscode.window.createWebviewPanel('1cFormPreview', 'Предпросмотр: ' + params.title,
			vscode.ViewColumn.Beside, { enableScripts: true, localResourceRoots: pictureRoot ? [webviewRoot, pictureRoot] : [webviewRoot], retainContextWhenHidden: true });
		registerFormPanel(target);
		preview = target;
		target.onDidDispose(() => {
			if (preview === target) {
				preview = undefined;
				sendLayout();
			}
		});
		let visible = target.visible;
		target.onDidChangeViewState(() => {
			if (preview !== target) { return; }
			if (!visible && target.visible) { void target.webview.postMessage(contentMessage()); }
			visible = target.visible;
			if (target.active && palette?.owner !== file) { showSelection(); }
		});
		let moveOnReady = mode === 'window';
		target.webview.onDidReceiveMessage((message: FormRequest) => {
			if (target !== preview || !isOpen()) { return; }
			receive(message, target);
			if (moveOnReady && message?.type === 'ready') {
				moveOnReady = false;
				void movePreviewToWindow(target);
			}
		});
		try {
			const html = await loadFormViewerHtml(target.webview, context.extensionUri, viewModel(), true);
			if (preview !== target) { return; }
			target.webview.html = html;
			sendLayout();
		} catch (error) {
			target.dispose();
			throw error;
		}
	}

	async function movePreviewToWindow(target: vscode.WebviewPanel) {
		// Команда действует на активную вкладку. К моменту ready фокус мог смениться.
		const active = vscode.window.tabGroups.activeTabGroup.activeTab;
		if (!target.active || !(active?.input instanceof vscode.TabInputWebview) || active.label !== target.title) { return; }
		try {
			await vscode.commands.executeCommand('workbench.action.moveEditorToNewWindow');
			// После переноса активируем предпросмотр уже в группе нового окна.
			if (preview === target) {
				target.reveal(target.viewColumn, false);
			}
		} catch (error) {
			log.warn('Предпросмотр оставлен рядом: ' + errorText(error));
		}
	}

	const receive = (message: FormRequest, sender: vscode.WebviewPanel) => {
		const other = sender === panel ? preview : panel;
		if (message?.type === 'preview') {
			if (message.mode === 'inline') {
				panel.reveal(panel.viewColumn, false);
				preview?.dispose();
			} else if (sender === panel) {
				void detach(message.mode).catch((error: unknown) => {
					void vscode.window.showErrorMessage('Не удалось открыть предпросмотр. ' + errorText(error));
				});
			}
			return;
		}
		if (message?.type === 'drag') {
			if (!readonlyReason && message.version === contentVersion) {
				void other?.webview.postMessage(message);
			}
			return;
		}
		if (message?.type === 'ready') {
			if (sender.active) {
				showSelection();
			}
			if (sender === panel) { sendLayout(); }
			void sender.webview.postMessage(contentMessage());
			if (contentVersion !== document.version) {
				refresh();
			}
			return;
		}
		if (message?.type === 'globalCommands') {
			void loadGlobals().then(() => {
				if (isOpen()) {
					const { globalCommands, globalGroups, commandCategories, sectionPictures, sectionTitles } = getTitles(content);
					void sender.webview.postMessage({ type: 'globalCommands', globalCommands, globalGroups, commandCategories, sectionPictures, sectionTitles });
				}
			}).catch((error: unknown) => {
				log.warn('Не удалось получить глобальные команды: ' + errorText(error));
				if (isOpen()) {
					void sender.webview.postMessage({ type: 'globalCommands', error: 'Не удалось прочитать команды конфигурации.' });
				}
			});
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
			void sender.webview.postMessage({ type: 'contextEvents', seq: message.seq, choices });
			return;
		}
		if (message?.type === 'select' || message?.type === 'showProperties') {
			if (message.version !== contentVersion) {
				publish();
				return;
			}
			selection = message.selection;
			showSelection();
			if (other && (other === panel || other.visible)) {
				void other.webview.postMessage({ type: 'selection', selection, version: contentVersion });
			}
			if (message.type === 'showProperties') {
				if (typeof message.focusKey === 'string') {
					palette?.focusProperty(file, message.focusKey, message.focusRange);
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
						await focusNewProperty();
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
				case 'borrowAttribute': {
					const source = await baseRead;
					const attribute = content.attributes?.find((entry) => entry.name === message.name);
					if (readonlyReason || !attribute?.inherited || !params.cfgPath || !source?.baseParams.cfgPath) {
						throw new Error('Выберите реквизит основной формы.');
					}
					await apply([{
						op: 'cf-form-attribute-borrow', name: message.name, configurationXml: params.cfgPath,
						mainConfigurationXml: source.baseParams.cfgPath,
					}]);
					updateSelection({ kind: 'attributes', name: message.name });
					return;
				}
				case 'addData': {
					const operation = prepareNewData(content, message.tab, message.parent);
					if (operation) {
						await apply([operation]);
						updateSelection({ kind: message.tab, name: operation.name! });
						await focusNewProperty();
					}
					return;
				}
				case 'delete': {
					const target = message.selection;
					if (target.kind === 'item') {
						if (!canDeleteFormItem(requireStructuralItem(content, target.id))) {
							throw new Error('Нельзя удалить заимствованный элемент формы.');
						}
						await apply([{ op: 'cf-form-item-delete', itemId: target.id }]);
					} else if (target.kind !== 'form' && target.kind !== 'binding' && dataEntry(target)) {
						const entry = dataEntry(target);
						if (entry?.inherited || entry?.borrowed) {
							throw new Error('Нельзя удалить данные основной формы.');
						}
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
					const local = content.commands?.find((entry) => entry.name === message.name);
					const { standard, globalCommands, dataPathTypes, parameterPaths } = getTitles(content, true);
					const known = Object.hasOwn(standard, message.name) || Object.hasOwn(globalCommands, message.name);
					if (local?.inherited || !button || !acceptsFormItem(button, placement.parent) || (!local && !known)) {
						throw new Error('В этом месте нельзя разместить кнопку команды.');
					}
					const commandName = local ? `Form.Command.${local.name}` : message.name;
					let dataPath: string | undefined;
					if (!local && Object.hasOwn(globalCommands, commandName)) {
						const available = parameterPaths?.[commandName];
						if (!available || available.length) {
							const paths = available ?? formCommandPaths(content, dataPathTypes, commandName);
							const param = await vscode.window.showQuickPick([
								...(available ? [] : [{ label: 'Без параметра', value: '' }]),
								...paths.map((value) => ({ label: value, value })),
							], { title: 'Параметр команды' });
							if (!param) {
								return;
							}
							dataPath = param.value || undefined;
						}
					}
					const [id] = await apply([placeCommandButton(content, placement, commandName, dataPath)]);
					updateSelection({ kind: 'item', id });
					if (CREATE_BY_PARAMETER.test(commandName)) { await focusNewProperty('Parameter'); }
					return;
				}
				case 'openSource':
					if (!readonlyReason) {
						await vscode.window.showTextDocument(document, { viewColumn: panel.viewColumn, preview: false });
					}
					return;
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
			if (isOpen() && (sender === panel || sender === preview)) {
				void sender.webview.postMessage({ type: 'operationDone' });
			}
		});
	};
	panel.webview.onDidReceiveMessage((message: FormRequest) => receive(message, panel));
	if (isOpen()) {
		panel.webview.html = await loadFormViewerHtml(panel.webview, context.extensionUri, viewModel());
		// В файле кнопка хранит ссылку. Её представление нужно и без открытия вкладки команд.
		if (params.cfgPath && hasGlobalButtons(content.items ?? [])) {
			void loadGlobals().then(publish).catch((error: unknown) => {
				log.warn('Не удалось получить подписи команд формы: ' + errorText(error));
			});
		}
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
	ownerHasHelp: boolean | undefined = undefined,
	context: CommandContext = {}
): StandardCommandDto[] {
	const kind = mainAttributeKind(content);
	let set = standardCommands.autoCommandBar?.[kind] ?? [];
	if (kind === 'ExchangePlanObject' && !context.distributedInfoBase) {
		set = set.filter((button) => !button.command || !EXCHANGE_COMMANDS.includes(button.command));
	}
	if (kind === 'DocumentObject' && context.posting === false) {
		set = set.filter((button) => button.command !== 'Post' && button.command !== 'UndoPosting')
			.map((button) => button.command === 'PostAndClose' ? { ...button, command: 'WriteAndClose' } : button);
	}
	const placed = placedStandardCommands(content.items ?? []);
	for (const command of content.excludedCommands ?? []) { placed.add(command); }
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
		const type = attribute.type?.types?.[0];
		if (attribute.name && (type === 'cfg:DynamicList' || type === 'v8:ValueTable' || type === 'v8:ValueTree')) {
			out[attribute.name] = type.slice(type.indexOf(':') + 1);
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

/** Картинка самой кнопки имеет приоритет над картинкой команды формы. */
export function formButtonPictures(content: FormContentDto): Map<string, FormStructuredProperty> {
	const pictures = new Map<string, FormStructuredProperty>();
	const commands = new Map((content.commands ?? []).map(command => ['Form.Command.' + command.name, command.picture]));
	const visit = (items: FormItemDto[]) => {
		for (const item of items) {
			const mode = item.properties?.Representation;
			if (item.id && item.type === 'Button' && (mode === 'Picture' || mode === 'PictureAndText')) {
				const picture = item.structuredProperties?.Picture ?? commands.get(item.properties?.CommandName ?? '');
				if (picture) { pictures.set(item.id, picture); }
			}
			if (item.items) { visit(item.items); }
		}
	};
	visit(content.items ?? []);
	return pictures;
}

export interface GlobalCommandCatalog {
	commands: { name: string; title: string; types: string[]; group?: string }[];
	sections: Record<string, string[]>;
	sectionTitles: Record<string, string>;
	sectionPictures?: Record<string, string>;
	placements?: Record<string, Record<string, string>>;
	defined: Record<string, string[]>;
	hierarchical: string[];
	nonPosting: string[];
}

function concreteTypes(types: string[], defined: Record<string, string[]>): Set<string> {
	const expanded = new Set(types);
	for (const type of expanded) {
		for (const value of defined[type] ?? []) {
			expanded.add(value);
		}
	}
	return expanded;
}

/** Параметр берётся из текущего черновика формы, включая ещё не записанные реквизиты. */
export function formCommandPaths(
	content: FormContentDto, ownerPaths: Record<string, string[]>, command: string, required?: string[],
	defined: Record<string, string[]> = {}
): string[] {
	const paths = new Set<string>();
	for (const item of content.commandInterface ?? []) {
		if (item.command === command && item.parameter) {
			paths.add(item.parameter);
		}
	}
	const allowed = required && concreteTypes(required, defined);
	const add = (path: string, types: string[]) => {
		if (!allowed || [...concreteTypes(types, defined)].some((type) =>
			allowed.has(type) || (allowed.has('cfg:AnyIBRef') && type.includes('Ref.')))) {
			paths.add(path);
		}
	};
	for (const attribute of content.attributes ?? []) {
		if (!attribute.name) {
			continue;
		}
		const types = formValueTypes(attribute.type);
		add(attribute.name, types);
		const refs = types.filter((type) => type.includes('Object.')).map((type) => type.replace('Object.', 'Ref.'));
		if (refs.length) {
			add(`${attribute.name}.Ref`, refs);
		}
	}
	for (const [path, types] of Object.entries(ownerPaths)) {
		add(path, types);
	}
	function visit(items: readonly FormItemDto[]) {
		for (const item of items) {
			if (item.type === 'Table' && item.name) {
				const attribute = content.attributes?.find((a) => a.name === item.dataPath);
				const prefix = `Items.${item.name}.CurrentData.`;
				if (attribute?.mainTable) {
					const [kind, name] = attribute.mainTable.split('.');
					if (name) {
						add(prefix + 'Ref', [`cfg:${kind}Ref.${name}`]);
					}
				} else if (!item.dataPath && !allowed) {
					paths.add(prefix + 'Ref');
				}
				for (const column of attribute?.columns ?? []) {
					if (column.name) {
						add(prefix + column.name, formValueTypes(column.type));
					}
				}
				for (const [path, types] of Object.entries(ownerPaths)) {
					if (item.dataPath && path.startsWith(item.dataPath + '.')) {
						add(prefix + path.slice(item.dataPath.length + 1), types);
					}
				}
			}
			visit(item.items ?? []);
		}
	}
	visit(content.items ?? []);
	return [...paths];
}

/** Реальные типы параметра проверяются перед показом и ещё раз перед размещением команды. */
export function formGlobalChoices(
	content: FormContentDto, ownerPaths: Record<string, string[]>, catalog: GlobalCommandCatalog
) {
	const globalCommands: Record<string, string> = {};
	const globalGroups: Record<string, string[]> = {};
	const commandCategories: Record<string, string> = {};
	const categories = new Map([
		['NavigationPanelImportant', 'Важное'], ['NavigationPanelOrdinary', 'Обычное'],
		['NavigationPanelSeeAlso', 'См. также'], ['ActionsPanelCreate', 'Создать'],
		['ActionsPanelReports', 'Отчёты'], ['ActionsPanelTools', 'Сервис'],
		...Object.entries(FORM_INTERFACE_GROUP_LABELS),
	]);
	const parameters: Record<string, string[]> = {};
	const main = 'Главное';
	const unassigned = 'Вне разделов';
	const sectionsOrder = [main, ...Object.keys(catalog.sections)];
	const hasSections = sectionsOrder.length > 1 || Boolean(catalog.placements?.[main]);
	const groups = new Map<string, Set<string>>();
	function include(ref: string, section: string) {
		const sections = groups.get(ref) ?? new Set<string>();
		sections.add(section);
		groups.set(ref, sections);
	}
	for (const [section, refs] of Object.entries(catalog.sections)) {
		for (const ref of refs) { include(ref, section); }
	}
	const parameterized = 'Параметризуемые';
	const byGroup = new Map<string, string[]>();
	for (const { name, title, types, group } of catalog.commands) {
		const owner = name.split('.').slice(0, 2).join('.');
		const paths = types.length ? formCommandPaths(content, ownerPaths, name, types, catalog.defined) : [];
		if (types.length && !paths.length) {
			continue;
		}
		parameters[name] = paths;
		const sections = types.length ? new Set([parameterized]) : new Set(groups.get(owner));
		if (!types.length) {
			for (const [section, entries] of Object.entries(catalog.placements ?? {})) {
				if (Object.hasOwn(entries, name)) { sections.add(section); }
			}
		}
		// Без настройки разделов команды доступны в главном разделе. При явной настройке сохраняем её состав.
		if (!sections.size) { sections.add(hasSections ? unassigned : main); }
		for (const section of sections) {
			const placement = catalog.placements?.[section]?.[name] || group;
			if (!types.length && placement) {
				const category = categories.get(placement) ?? placement.replace(/^CommandGroup\./u, '');
				commandCategories[section + ':' + name] = category;
				commandCategories[name] ??= category;
			}
			const commands = byGroup.get(section) ?? [];
			commands.push(name);
			byGroup.set(section, commands);
		}
		globalCommands[name] = title || name.split('.').at(-1)!;
	}
	for (const section of [...sectionsOrder, parameterized, unassigned]) {
		const commands = byGroup.get(section);
		if (commands?.length) {
			const order = [...categories.values()];
			const positions = new Map(Object.keys(catalog.placements?.[section] ?? {}).map((name, i) => [name, i]));
			const rank = (name: string) => {
				const index = order.indexOf(commandCategories[section + ':' + name]);
				return index < 0 ? order.length : index;
			};
			globalGroups[section] = commands.sort((a, b) => rank(a) - rank(b)
				|| (positions.get(a) ?? positions.size) - (positions.get(b) ?? positions.size)
				|| globalCommands[a].localeCompare(globalCommands[b], 'ru'));
		}
	}
	// Состояние дерева и картинки привязаны к ссылке. Уточняем только совпадающие подписи.
	const sectionTitles: Record<string, string> = {};
	const labels = new Map<string, number>();
	const sections = Object.keys(globalGroups);
	for (const section of sections) {
		const title = catalog.sectionTitles[section] || section;
		labels.set(title, (labels.get(title) ?? 0) + 1);
	}
	for (const section of sections) {
		const title = catalog.sectionTitles[section];
		if (title) {
			const name = section.slice('Subsystem.'.length);
			const detail = title === name ? (Object.hasOwn(globalGroups, title) ? 'подсистема' : '') : name;
			sectionTitles[section] = labels.get(title) === 1 || !detail ? title : title + ' (' + detail + ')';
		}
	}
	return { globalCommands, globalGroups, commandCategories, parameters, sectionTitles };
}

const CREATE_BY_PARAMETER = /^Form\.(?:Item\.([^.]+)\.)?StandardCommand\.CreateByParameter$/;

/** Команда формы относится к основному списку. Команда таблицы может вести в другой журнал. */
export function commandDocuments(content: FormContentDto, command: string | undefined,
	journals: ReadonlyMap<string, readonly string[]>): readonly string[] {
	const match = CREATE_BY_PARAMETER.exec(command ?? '');
	if (!match) { return []; }
	const table = match[1] && findTable(content.items ?? [], match[1]);
	const source = content.attributes?.find((entry) => match[1] ? table && entry.name === table.dataPath : entry.main);
	return source?.mainTable ? journals.get(source.mainTable) ?? [] : [];
}

function findTable(items: readonly FormItemDto[], name: string): FormItemDto | undefined {
	for (const item of items) {
		if (item.type === 'Table' && item.name === name) { return item; }
		const found = item.items && findTable(item.items, name);
		if (found) { return found; }
	}
	return undefined;
}

// Имена из выгрузки Конфигуратора 8.3.27 после переноса. Они не совпадают с подписями команд.
const STANDARD_BUTTON_NAMES = new Map([
	['Abort', 'Прервать'], ['Activate', 'Активировать'], ['Add', 'Добавить'], ['Cancel', 'Отмена'],
	['CancelEdit', 'ОтменитьРедактирование'], ['CancelSearch', 'ОтменитьПоиск'], ['Change', 'Изменить'],
	['ChangeHistory', 'ИсторияИзменений'], ['ChangeSettingsStructure', 'ИзменитьСоставНастроек'],
	['ChangeVariant', 'ИзменитьВариант'], ['Choose', 'Выбрать'],
	['ClearChartAppearance', 'ОчиститьОформлениеДиаграмм'], ['Close', 'Закрыть'],
	['CompactViewMode', 'КомпактныйРежимОтображения'], ['Copy', 'Скопировать'],
	['CopyToClipboard', 'КопироватьВБуферОбмена'], ['Create', 'Создать'],
	['CreateByParameter', 'СоздатьПоПараметру'], ['CreateFolder', 'СоздатьГруппу'],
	['CreateInitialImage', 'СоздатьНачальныйОбраз'], ['CustomizeForm', 'ИзменитьФорму'], ['Delete', 'Удалить'],
	['DynamicListStandardSettings', 'СтандартныеНастройкиДинамическогоСписка'],
	['EndEdit', 'ЗакончитьРедактирование'], ['Execute', 'Выполнить'], ['ExecuteAndClose', 'ВыполнитьИЗакрыть'],
	['Find', 'Найти'], ['FindByCurrentValue', 'ПоискПоТекущемуЗначению'], ['Generate', 'Сформировать'],
	['GetURL', 'ПолучитьНавигационнуюСсылку'], ['Help', 'Справка'], ['HierarchicalList', 'ИерархическийСписок'],
	['Ignore', 'Пропустить'], ['LevelDown', 'УровеньВниз'], ['LevelUp', 'УровеньВверх'], ['List', 'Список'],
	['ListSettings', 'НастройкаСписка'], ['LoadDynamicListSettings', 'ЗагрузитьНастройкиДинамическогоСписка'],
	['LoadReportSettings', 'ЗагрузитьНастройкиОтчета'], ['LoadVariant', 'ЗагрузитьВариант'],
	['MoveDown', 'ПереместитьВниз'], ['MoveItem', 'ПеренестиЭлемент'], ['MoveUp', 'ПереместитьВверх'],
	['NewWindow', 'НовоеОкно'], ['No', 'Нет'], ['OK', 'ОК'], ['OpenFromMainServer', 'ОткрытьСОсновногоСервера'],
	['OpenFromStandaloneServer', 'ОткрытьСАвтономногоСервера'], ['OutputList', 'ВывестиСписок'],
	['Post', 'Провести'], ['PostAndClose', 'ПровестиИЗакрыть'], ['Print', 'Печать'],
	['ReadChanges', 'ПрочитатьИзменения'], ['Refresh', 'Обновить'], ['ReportSettings', 'НастройкиОтчета'],
	['Reread', 'Перечитать'], ['RestoreValues', 'ВосстановитьЗначения'], ['Retry', 'Повторить'],
	['Save', 'Сохранить'], ['SaveDynamicListSettings', 'СохранитьНастройкиДинамическогоСписка'],
	['SaveReportSettings', 'СохранитьНастройкиОтчета'], ['SaveValues', 'СохранитьЗначения'],
	['SaveVariant', 'СохранитьВариант'], ['SearchEverywhere', 'НайтиВезде'], ['SelectAll', 'ВыделитьВсе'],
	['SetDateInterval', 'УстановитьИнтервал'], ['SetDeletionMark', 'УстановитьПометкуУдаления'],
	['ShowInList', 'ПоказатьВСписке'], ['ShowMultipleSelection', 'ПоказатьМножественноеВыделение'],
	['ShowRowRearrangement', 'ПоказатьПерестановкуСтрок'], ['SortListAsc', 'СортироватьСписокПоВозрастанию'],
	['SortListDesc', 'СортироватьСписокПоУбыванию'], ['StandardSettings', 'СтандартныеНастройки'],
	['Start', 'Старт'], ['StartAndClose', 'СтартИЗакрыть'], ['Tree', 'Дерево'],
	['UndoPosting', 'ОтменаПроведения'], ['Write', 'Записать'], ['WriteAndClose', 'ЗаписатьИЗакрыть'],
	['WriteChanges', 'ЗаписатьИзменения'], ['Yes', 'Да'],
]);

function commandButtonName(items: FormItemDto[], placement: FormPlacement, command: string): string {
	const tail = command.slice(command.lastIndexOf('.') + 1);
	const source = /^Form\.(?:Item\.([^.]+)\.)?StandardCommand\.\w+$/.exec(command);
	const suffix = source && STANDARD_BUTTON_NAMES.get(tail);
	if (!suffix || (source[1] && !findTable(items, source[1]))) { return tail; }

	// При переносе между панелями префикс даёт место вставки. Ссылка на команду остаётся исходной.
	let id = placement.parentId;
	while (id) {
		const location = itemLocation(items, id);
		if (location?.item.type === 'Table' && location.item.name) { return location.item.name + suffix; }
		id = location?.parent?.id;
	}
	return 'Форма' + suffix;
}

/** Перенос создаёт только кнопку. Положение панели и автозаполнение задаются отдельно. */
export function placeCommandButton(content: FormContentDto, placement: FormPlacement, commandName: string,
	dataPath?: string): MdSparrowParams {
	const base = commandButtonName(content.items ?? [], placement, commandName);
	const names = formItemNames(content.items ?? []);
	const name = formNameConflict(base, names) ? nextFormName(base, names) : base;
	return {
		op: 'cf-form-item-add', parentId: placement.parentId, beforeId: placement.beforeId,
		payloadJson: JSON.stringify({ type: 'Button', name, commandName, dataPath }),
	};
}

interface CommandContext {
	hierarchical?: boolean;
	posting?: boolean;
	periodic?: boolean;
	subordinate?: boolean;
	journals?: ReadonlyMap<string, readonly string[]>;
	distributedInfoBase?: boolean;
}

const COMMON_FORM_COMMANDS = ['Help', 'CustomizeForm', 'Close', 'Yes', 'No', 'OK', 'Cancel', 'Abort', 'Ignore',
	'Retry', 'SaveValues', 'RestoreValues', 'OpenFromMainServer', 'OpenFromStandaloneServer'];
const TABLE_COMMANDS = ['Add', 'Copy', 'Change', 'Delete', 'EndEdit', 'ShowRowRearrangement', 'MoveUp', 'MoveDown',
	'SortListAsc', 'SortListDesc'];
const TABLE_SELECTION = ['OutputList', 'CopyToClipboard', 'SelectAll', 'ShowMultipleSelection'];
const TABLE_SEARCH = ['SearchEverywhere', 'Find', 'CancelSearch', 'FindByCurrentValue'];

function rowCommands(types: string[] | undefined, tablePart: boolean, columns: boolean): string[] {
	if (types?.includes('v8:ValueTree')) {
		return [...TABLE_COMMANDS, 'List', 'HierarchicalList', 'Tree', ...TABLE_SELECTION, ...TABLE_SEARCH];
	}
	if (tablePart || types?.includes('v8:ValueTable')) {
		return [...TABLE_COMMANDS, ...TABLE_SELECTION, ...TABLE_SEARCH];
	}
	return columns ? [...TABLE_COMMANDS, ...TABLE_SELECTION, 'UnselectAll', ...TABLE_SEARCH, 'ClearTableMarksAppearance'] : [];
}

const EXCHANGE_COMMANDS = ['WriteChanges', 'ReadChanges', 'CreateInitialImage'];

function listCommands(table: string | undefined, context: CommandContext, item: boolean, element: FormItemDto): string[] {
	const link = element.properties?.AllowGettingCurrentRowURL !== 'false';
	const choose = element.properties?.ChoiceMode === 'true' ? ['Choose'] : [];
	const changeRows = element.properties?.ChangeRowSet !== 'false';
	const kind = table?.split('.')[0] ?? '';
	const hierarchy = context.hierarchical && ['Catalog', 'ChartOfCharacteristicTypes', 'ChartOfAccounts'].includes(kind);
	const journal = kind === 'DocumentJournal';
	const info = kind === 'InformationRegister';
	const register = /^(Accounting|Accumulation|Calculation)Register$/.test(kind) || (info && context.subordinate);
	const period = ['Document', 'BusinessProcess', 'Task'].includes(kind) || journal || register || (info && context.periodic);
	const posting = journal || (kind === 'Document' && context.posting !== false) ? ['Post', 'UndoPosting'] : [];
	const changeable = journal || (info && !register) || /^(Catalog|Document|ChartOf\w+|Task|BusinessProcess|ExchangePlan)$/.test(kind);
	const marked = changeable && !info ? ['SetDeletionMark'] : [];
	const settings = ['LoadDynamicListSettings', 'SaveDynamicListSettings', 'DynamicListStandardSettings'];
	const folders = hierarchy && kind !== 'ChartOfAccounts' ? ['CreateFolder'] : [];
	const exchange = kind === 'ExchangePlan' && context.distributedInfoBase ? EXCHANGE_COMMANDS : [];
	// При одном виде документа платформа отклоняет CreateByParameter при загрузке.
	const create = journal && (context.journals?.get(table ?? '')?.length ?? 0) > 1 ? ['Create', 'CreateByParameter'] : ['Create'];
	const change = changeable || register ? ['Change'] : [];
	const history = changeable ? ['ChangeHistory'] : [];
	const url = link && kind ? ['GetURL'] : [];
	const interval = period ? ['SetDateInterval'] : [];
	if (item) {
		return [
			...interval, 'FindByCurrentValue', 'Find', 'CancelSearch', 'ListSettings', ...settings, 'OutputList', 'Refresh',
			'ShowMultipleSelection', ...choose,
			...(changeable && changeRows ? [
				...(kind === 'Catalog' && folders.length && element.properties?.Representation === 'Tree' ? [] : create),
				...folders, 'Copy', ...change, ...marked, 'Delete',
			] : change),
			...(hierarchy ? ['List', 'HierarchicalList', 'Tree', 'MoveItem', 'LevelUp', 'LevelDown'] : []),
			...posting, 'CopyToClipboard', 'SearchEverywhere', ...exchange, ...history, ...url,
		];
	}
	return [
		...(changeable && changeRows ? [...create, 'Copy', ...folders, ...marked, 'Delete'] : []), ...change, 'Refresh', ...choose,
		...(hierarchy ? ['LevelDown', 'LevelUp', 'MoveItem', 'HierarchicalList', 'List', 'Tree'] : []),
		'CancelSearch', 'FindByCurrentValue', 'Find', 'OutputList', 'ListSettings', ...posting, ...exchange,
		...interval, 'SaveDynamicListSettings', 'LoadDynamicListSettings', 'DynamicListStandardSettings',
		'ShowMultipleSelection', ...history, ...url,
	];
}

function objectCommands(kind: string, context: CommandContext): string[] {
	if (kind === 'ReportObject') {
		return ['Generate', 'ReportSettings', 'NewWindow', 'EndEdit', 'CancelEdit', 'SaveReportSettings',
			'LoadReportSettings', 'StandardSettings', 'ChangeVariant', 'SaveVariant', 'LoadVariant', 'Print', 'Save',
			'ChangeSettingsStructure', 'CompactViewMode', 'ClearChartAppearance'];
	}
	if (!WRITABLE_FORM_OBJECTS.has(kind)) {
		return [];
	}
	if (kind === 'InformationRegisterRecordManager') {
		return ['WriteAndClose', 'Write', 'Copy', 'Reread', 'Delete', 'ChangeHistory'];
	}
	const post = kind === 'DocumentObject' && context.posting !== false;
	const close = kind === 'TaskObject' ? 'ExecuteAndClose' : kind === 'BusinessProcessObject' ? 'StartAndClose'
		: post ? 'PostAndClose' : 'WriteAndClose';
	const result = [close, 'Write', 'Reread'];
	if (kind.endsWith('Object')) {
		result.push('Copy', 'SetDeletionMark', 'Delete', 'ShowInList');
		if (kind === 'TaskObject') {
			result.push('Execute', 'Activate');
		}
		if (kind === 'BusinessProcessObject') {
			result.push('Start');
		}
		result.push('ChangeHistory');
		if (kind === 'ExchangePlanObject' && context.distributedInfoBase) {
			result.push(...EXCHANGE_COMMANDS);
		}
	}
	if (post) {
		result.push('Post', 'UndoPosting');
	}
	return result;
}

export function formStandardChoices(
	content: FormContentDto, commands: StandardCommandsDto, tableKinds: Record<string, string>,
	context: CommandContext = {}, includeExcluded = false
): Record<string, string> {
	const choices: Record<string, string> = {};
	const kind = mainAttributeKind(content);
	const main = content.attributes?.find((attribute) => attribute.main);
	const boundTable = (items: readonly FormItemDto[]): FormItemDto | undefined => {
		for (const item of items) {
			if (item.type === 'Table' && item.dataPath === main?.name) {
				return item;
			}
			const nested = item.items && boundTable(item.items);
			if (nested) {
				return nested;
			}
		}
	};
	const table = kind === 'DynamicList' ? boundTable(content.items ?? []) : undefined;
	const specific = kind === 'DynamicList'
		? table ? listCommands(main?.mainTable, context, false, table) : []
		: objectCommands(kind, context);
	const excluded = new Set(includeExcluded ? [] : content.excludedCommands);
	for (const command of [...specific, ...COMMON_FORM_COMMANDS]) {
		if (excluded.has(command) || (command === 'CustomizeForm' && content.properties?.Customizable === 'false')) { continue; }
		choices[`Form.StandardCommand.${command}`] = commands.labels?.[command] || command;
	}
	function visit(items: readonly FormItemDto[]) {
		for (const item of items) {
			if (item.name && (item.type === 'SpreadSheetDocumentField' || item.type === 'SpreadsheetDocumentField')) {
				const hidden = new Set(includeExcluded ? [] : item.excludedCommands);
				for (const [command, label] of Object.entries(commands.spreadsheetLabels ?? {})) {
					if (!hidden.has(command)) {
						choices[`Form.Item.${item.name}.StandardCommand.${command}`] = label;
					}
				}
			} else if (item.type === 'Table' && item.name && item.dataPath) {
				const src = content.attributes?.find((attribute) => attribute.name === item.dataPath);
				const kind = tableKinds[item.dataPath];
				const calculationTypes = main?.name && item.dataPath.startsWith(main.name + '.') &&
					/\.(?:Base|Displacing|Leading)CalculationTypes$/.test(item.dataPath);
				const names = kind === 'DynamicList' ? listCommands(src?.mainTable, context, true, item)
					: rowCommands(src?.type?.types, !!calculationTypes || kind === 'ObjectTablePart', !!src?.columns?.length);
				const hidden = new Set(includeExcluded ? [] : item.excludedCommands);
				for (const command of names) {
					if (hidden.has(command)) { continue; }
					choices[`Form.Item.${item.name}.StandardCommand.${command}`] = commands.tableLabels?.[command] || commands.labels?.[command] || command;
				}
			}
			visit(item.items ?? []);
		}
	}
	visit(content.items ?? []);
	// Одна команда бывает и в контекстном меню, и на панели. В двух форматах эти узлы идут
	// в разном порядке. Сортируем только дополнительные действия, не меняя состав самой формы.
	const additional = new Map<string, string>();
	for (const key of placedItemCommands(content.items ?? [])) {
		if (!Object.hasOwn(choices, key)) {
			const labels = key.startsWith('Form.Item.') ? commands.tableLabels : commands.labels;
			const tail = key.split('.').at(-1)!;
			additional.set(key, labels?.[tail] || tail);
		}
	}
	for (const [key, label] of [...additional].sort(([a, x], [b, y]) => x.localeCompare(y, 'ru') || a.localeCompare(b))) {
		choices[key] = label;
	}
	return choices;
}

function hasGlobalButtons(items: readonly FormItemDto[]): boolean {
	return items.some((item) => {
		const name = item.properties?.CommandName ?? '';
		return name.startsWith('CommonCommand.') || (!name.startsWith('Form.') && /\.(?:StandardCommand|Command)\./.test(name))
			|| hasGlobalButtons(item.items ?? []);
	});
}

function placedItemCommands(items: readonly FormItemDto[]): string[] {
	return items.flatMap((item) => {
		const key = item.properties?.CommandName;
		const standard = key && /^Form\.(?:Item\.[^.]+\.)?StandardCommand\.\w+$/.test(key);
		return [...(standard ? [key] : []), ...placedItemCommands(item.items ?? [])];
	});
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

interface PreviewOwner {
	registeredDocuments?: string[];
	codeLength?: number | string;
	numberLength?: number | string;
	hierarchical?: boolean;
}

const PREVIEW_OWNERS: Record<string, string> = {
	Catalog: 'Справочник', Document: 'Документ', DocumentJournal: 'ЖурналДокументов', ExchangePlan: 'ПланОбмена',
	ChartOfAccounts: 'ПланСчетов', ChartOfCharacteristicTypes: 'ПланВидовХарактеристик',
	ChartOfCalculationTypes: 'ПланВидовРасчета', BusinessProcess: 'БизнесПроцесс', Task: 'Задача',
};

/** Размеры полей задаёт владелец данных. Заголовки и ширина самого элемента остаются приоритетными. */
export function standardPreviewFields(content: FormContentDto, types: Record<string, string[]>,
	owners: ReadonlyMap<string, PreviewOwner>) {
	const dataPathWidths: Record<string, number> = {};
	const dataPathTypes = { ...types };
	for (const attribute of content.attributes ?? []) {
		if (!attribute.name) { continue; }
		const object = attribute.type?.types?.length === 1 && /^cfg:(\w+)Object\.(.+)$/u.exec(attribute.type.types[0]);
		const source = attribute.mainTable || (object && object[1] + '.' + object[2]);
		if (!source) { continue; }
		const owner = owners.get(source);
		if (!owner) { continue; }
		for (const [field, length] of [['Code', owner.codeLength], ['Number', owner.numberLength]] as const) {
			if (Number(length) > 0) { dataPathWidths[attribute.name + '.' + field] = Number(length); }
		}
		const parent = attribute.name + '.Parent';
		if (owner.hierarchical && !dataPathTypes[parent]) {
			dataPathTypes[parent] = ['cfg:' + source.replace('.', 'Ref.')];
		}
	}
	return { dataPathWidths, dataPathTypes };
}

async function loadTitleSource(
	runtime: Awaited<ReturnType<typeof ensureMdSparrowRuntime>>,
	params: OpenFormViewerParams,
	schema: string,
	source?: { baseParams: OpenFormViewerParams; baseSchema: string }
) {
	const objectXml = params.ownerFile ?? formOwnerFileOf(params.formXmlFsPath);
	const original = source?.baseParams.ownerFile;
	const [result, standardCommands, hasHelp, owner, originalResult] = await Promise.all([
		objectXml && runMdSparrowParamsRead(
			runtime, { op: 'cf-md-object-structure-get', objectXml,
				schemaVersion: formatOfFile(objectXml) === 'edt' ? '' : schema }, { cwd: params.cwd }
		),
		loadStandardCommands(runtime, params.cwd),
		ownerHasHelp(objectXml),
		objectXml && runMdSparrowParamsRead(runtime, {
			op: 'cf-md-object-get', objectXml, schemaVersion: formatOfFile(objectXml) === 'edt' ? '' : schema,
		}, { cwd: params.cwd }),
		original && runMdSparrowParamsRead(runtime, {
			op: 'cf-md-object-structure-get', objectXml: original, schemaVersion: source.baseSchema,
		}, { cwd: params.cwd }),
	]);
	let structure: OwnerStructureDto = {};
	if (result && result.exitCode === 0) {
		try {
			structure = JSON.parse(result.stdout) as OwnerStructureDto;
			if (originalResult && originalResult.exitCode === 0) {
				structure = inheritedOwner(JSON.parse(originalResult.stdout) as OwnerStructureDto, structure);
			}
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
	const props = owner && owner.exitCode === 0 ? JSON.parse(owner.stdout) as {
		catalog?: { hierarchical?: boolean; codeLength?: number };
		chartOfCharacteristicTypes?: { hierarchical?: boolean };
		document?: { posting?: string };
		exchangePlan?: { distributedInfoBase?: boolean };
		register?: { informationRegisterPeriodicity?: string; writeMode?: string };
	} : undefined;
	const journals = new Map<string, string[]>();
	const context = {
		hierarchical: props?.catalog?.hierarchical ?? props?.chartOfCharacteristicTypes?.hierarchical ?? ownerKind === 'ChartOfAccounts',
		posting: props?.document?.posting !== 'DENY',
		periodic: !!props?.register?.informationRegisterPeriodicity && props.register.informationRegisterPeriodicity !== 'NONPERIODICAL',
		subordinate: props?.register?.writeMode === 'RECORDER_SUBORDINATE',
		journals,
		distributedInfoBase: props?.exchangePlan?.distributedInfoBase,
	};
	let globals: GlobalCommandCatalog | undefined;
	let sectionPictures: Record<string, string | undefined> | undefined;
	let pendingGlobals: Promise<void> | undefined;
	const readGlobals = async () => {
		if (!params.cfgPath) {
			return;
		}
		const result = await runMdSparrowParamsRead(runtime, {
			op: 'cf-form-global-commands', configurationXml: params.cfgPath, schemaVersion: schema,
		}, { cwd: params.cwd });
		if (result.exitCode !== 0) {
			throw new Error(result.stderr.slice(0, ERR_PREVIEW));
		}
		const catalog = JSON.parse(result.stdout) as GlobalCommandCatalog;
		const cfgPath = params.cfgPath;
		const pictures = await Promise.all(Object.entries(catalog.sectionPictures ?? {}).map(async ([section, ref]) =>
			[section, await picturePreview(cfgPath, ref)] as const));
		sectionPictures = Object.fromEntries(pictures);
		globals = catalog;
	};
	const loadGlobals = () => pendingGlobals ??= readGlobals().finally(() => { pendingGlobals = undefined; });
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
	const owners = new Map<string, PreviewOwner>();
	const remember = (kind: string, name: string, dto: unknown) => {
		const key = kind[0].toLowerCase() + kind.slice(1);
		const section = (dto as Record<string, PreviewOwner> | undefined)?.[key];
		if (section) { owners.set(kind + '.' + name, section); }
		if (kind === 'DocumentJournal' && section?.registeredDocuments) {
			const documents = section.registeredDocuments.flatMap((ref) => {
				const match = /^Document\.([\p{L}_][\p{L}\p{N}_]*)$/u.exec(ref);
				return match ? [match[1]] : [];
			});
			journals.set(kind + '.' + name, [...new Set(documents)]);
		}
	};
	if (ownerKind && structure.internalName) { remember(ownerKind, structure.internalName, props); }
	const commonPictures = new Map<string, string | undefined>();
	const documentTitles = new Map<string, string>();
	const loadPreviewSources = async (content: FormContentDto) => {
		const cfg = params.cfgPath;
		if (!cfg) { return; }
		const pictures = new Set<FormStructuredProperty>();
		const sources = new Set((content.attributes ?? []).map((attr) => attr.mainTable));
		for (const command of content.commands ?? []) {
			if (command.picture) { pictures.add(command.picture); }
		}
		const collect = (node: FormItemDto | FormContentDto) => {
			for (const [key, value] of Object.entries(node.structuredProperties ?? {})) {
				if (key.endsWith('Picture') && value?.variant === 'common') { pictures.add(value); }
			}
			const parameter = node.nestedProperties?.Parameter?.[0];
			if (parameter?.kind === 'document' && parameter.value) { sources.add('Document.' + parameter.value); }
			node.items?.forEach(collect);
		};
		collect(content);
		for (const { variant, reference } of pictures) {
			if (variant === 'common' && reference && !commonPictures.has(reference)) {
				commonPictures.set(reference, await picturePreview(cfg, 'CommonPicture.' + reference));
			}
		}
		for (const table of sources) {
			if (!table || owners.has(table)) { continue; }
			const match = /^(\w+)\.([\p{L}_][\p{L}\p{Nd}_]*)$/u.exec(table);
			if (!match || !Object.hasOwn(PREVIEW_OWNERS, match[1])) { continue; }
			const [, kind, name] = match;
			const relative = objectFile(formatOfFile(cfg), PREVIEW_OWNERS[kind], name);
			if (!relative) { continue; }
			try {
				const result = await runMdSparrowParamsRead(runtime, { op: 'cf-md-object-get',
					objectXml: path.join(path.dirname(objectDirectoryOf(cfg)), relative), schemaVersion: schema }, { cwd: params.cwd });
				if (result.exitCode === 0) {
					const dto = JSON.parse(result.stdout);
					remember(kind, name, dto);
					if (kind === 'Document') { documentTitles.set(name, dto.synonym || name); }
				}
			} catch (error) {
				log.warn(`Форма: не удалось прочитать свойства ${table}: ${String(error)}`);
			}
		}
	};
	const previewFields = (content: FormContentDto, types: Record<string, string[]>) => {
		const source = (picture: FormStructuredProperty) => picture.variant === 'common'
			? commonPictures.get(picture.reference ?? '') : picture.reference;
		const buttonPictures = Object.fromEntries([...formButtonPictures(content)].map(([id, picture]) => [id, source(picture)]));
		const commandPictures = Object.fromEntries((content.commands ?? []).flatMap(({ name, picture }) =>
			name && picture ? [[name, source(picture)]] : []));
		return { ...standardPreviewFields(content, types, owners), buttonPictures, commandPictures,
			documentTitles: Object.fromEntries(documentTitles) };
	};
	const getTitles = (content: FormContentDto, withParameters = false, includeExcluded = false) => {
		const attribute = content.attributes?.find((entry) => entry.main);
		const main = attribute?.name ?? '';
		const ownerTypes = dataPathValueTypes(structure, main, content.attributes ?? []);
		const tableKinds = tableDataKinds(structure, main, content.attributes);
		const table = attribute?.mainTable;
		const commandContext = globals && table ? {
			...context,
			hierarchical: table.startsWith('ChartOfAccounts.') || globals.hierarchical.includes(table),
			posting: !globals.nonPosting.includes(table),
		} : context;
		const standard = formStandardChoices(content, standardCommands, tableKinds, commandContext, includeExcluded);
		const dataPathTypes = typeNamesByPath(ownerTypes);
		const { globalCommands, globalGroups, commandCategories, parameters, sectionTitles } = globals
			? formGlobalChoices(content, dataPathTypes, globals)
			: { globalCommands: { ...interfaceCommands }, globalGroups: {}, commandCategories: {}, sectionTitles: {}, parameters: {} as Record<string, string[]> };
		for (const { command } of content.commandInterface ?? []) {
			if (command && command !== '0' && !command.startsWith('Form.') && !Object.hasOwn(globalCommands, command)) {
				globalCommands[command] = command.split('.').at(-1) || command;
			}
		}
		return {
			ownerTypes,
			dataPathTitles: dataPathTitles(structure, main, content.attributes),
			dataPathTypes,
			commandTitles: { ...globalCommands, ...standard, ...commandTitles(structure, content.commands, standardCommands.labels, standardCommands.tableLabels) },
			standard, globalCommands, globalGroups, commandCategories, sectionPictures, sectionTitles, parameterPaths: withParameters ? parameters : undefined,
			interfaceCommands,
			commandsAtRight: commandsAtRight(standardCommands),
			autoCommandBar: autoCommandBarButtons(content, standardCommands, hasHelp, commandContext),
			tableCommandBar: standardCommands.tableCommandBar ?? {},
			tableKinds,
			autoCommandBarKnown: knowsAutoCommandBar(content, standardCommands),
		};
	};
	return { getTitles, previewFields, isSection, loadGlobals, loadPreviewSources, commonPictures, journals, structure, objectXml };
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
	if (parent && (table?.inherited || !hasFormColumns(table?.type) || parent.includes('.'))) {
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
	const payload = target.kind === 'commands' ? {
		title: edits.title, toolTip: edits.toolTip, action: edits.action?.trim(), picture: commandPictureReference(edits.picture),
	}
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
	names: readonly string[], documents: readonly string[] = []
): MdSparrowParams[] {
	const specs = itemSpecs(item, dictionary);
	const operations: MdSparrowParams[] = [];
	const changes = Object.entries(edits).flatMap<FormItemPropertyChange>(([property, value]) => {
		if (property === 'name' && !item.borrowed && canChangeStructure(item)) {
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
		if (property === 'CommandSet' && spec && canSetCommands(item)) {
			return [{ itemId: item.id, property, commandSet: commandSelection(item.excludedCommands ?? [], value) }];
		}
		const fields = spec && nestedFields(item.nestedProperties, property);
		if (fields?.[0]?.kind === 'document') {
			if (value && !documents.includes(value)) {
				throw new Error('Выберите документ из состава журнала.');
			}
			return [{ itemId: item.id, property, nestedValue: { before: fields, values: [value] } }];
		}
		if (fields?.length) {
			return [{ itemId: item.id, property, nestedValue: nestedChange(fields, value) }];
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
	if (entry?.inherited || findFormAttribute(content, dataPath.split('.')[0])?.inherited) {
		throw new Error('Сначала заимствуйте реквизит в расширение в Конфигураторе.');
	}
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
	{ cwd, cfgPath }: OpenFormViewerParams
): Promise<FormContentDto> {
	const result = await runMdSparrowParamsRead(
		runtime,
		{ op: 'cf-form-content-get', formXml: formXmlFsPath, schemaVersion: schema, configurationXml: cfgPath },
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
	SpreadSheetDocumentField: 'Поле табличного документа',
	SpreadsheetDocumentField: 'Поле табличного документа',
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

function canSetCommands(item: FormItemDto): boolean {
	return ['Form', 'Table', 'SpreadSheetDocumentField', 'SpreadsheetDocumentField'].includes(item.type ?? '') && !!item.excludedCommands;
}

function nestedFields(properties: FormItemDto['nestedProperties'], key: string): FormNestedField[] | undefined {
	return properties?.[key] ?? (properties && key === 'UserVisible' ? [{ row: 0, name: 'common', detail: '', kind: 'boolean', value: 'true' }] : undefined);
}

function itemSpecs(item: FormItemDto, dictionary?: FormItemPropertyDictionary): FormItemPropertySpecDto[] {
	const type = item.type ?? '';
	const specs = [...(dictionary && Object.hasOwn(dictionary, type) ? dictionary[type] : [])];
	const known = new Set(specs.map((spec) => spec.name));
	if (canSetCommands(item) && !known.has('CommandSet')) {
		specs.push({ name: 'CommandSet', kind: 'complex' });
		known.add('CommandSet');
	}
	for (const name of Object.keys(item.nestedProperties ?? {})) {
		if (!known.has(name)) {
			specs.push({ name, kind: 'complex' });
			known.add(name);
		}
	}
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
	sourceTables: readonly { label: string; value: string }[] = [],
	commonPictures?: ReadonlyMap<string, string | undefined>,
	documents: readonly string[] = []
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
		const dataPath = binding || spec.name.endsWith('DataPath') && editableSpec(spec);
		const fields = nestedFields(item.nestedProperties, spec.name);
		const commands = spec.name === 'CommandSet' && canSetCommands(item);
		if (fields?.[0]?.kind === 'document') {
			const group = propertyGroupName(spec.name);
			const parameter = fields[0].value;
			byGroup.set(group, [...(byGroup.get(group) ?? []), {
				key: spec.name, label: propertyLabel(spec.name), kind: 'select', value: parameter,
				readonly: !documents.length && !parameter,
				options: [{ value: '', label: 'Без параметра' }, ...documents.map((name) => ({ value: name, label: name }))],
			}]);
			continue;
		}
		if (commands || fields?.length) {
			const group = propertyGroupName(spec.name);
			const row = { key: spec.name, label: propertyLabel(spec.name), ...(commands ? commandSelectionRow(item.excludedCommands ?? []) : nestedRow(fields!)) };
			byGroup.set(group, [...(byGroup.get(group) ?? []), row]);
			continue;
		}
		const structured = item.structuredProperties?.[spec.name];
		const appearance = isFormAppearanceKind(spec.kind) ? spec.kind : undefined;
		const readonly = spec.name === 'name' ? item.borrowed || !canChangeStructure(item) : !binding && !editableSpec(spec, structured);
		const hint = readonly ? (structured ? 'Составное свойство можно изменить в Конфигураторе.' :
			spec.name === 'id' ? 'Идентификатор назначает платформа.' : 'Свойство доступно только для чтения.')
			: !structured && written[spec.name] === undefined ? 'Используется значение по умолчанию.' : undefined;
		const row: PropertyRow = {
			key: spec.name,
			label: propertyLabel(spec.name),
			kind: dataPath ? 'list' : controlKind(spec.kind),
			actions: navigation ? [{ id: 'revealData', label: '↗', title: 'Перейти к объекту' }] : undefined,
			value: binding ? item.dataPath || value : appearance ? structured && JSON.stringify(structured) : value || undefined,
			picture: appearance === 'picture',
			preview: appearance === 'picture' && structured?.variant === 'common' && structured.reference
				? commonPictures?.get(structured.reference) : undefined,
			summary: dataPath ? (binding && item.dataPath) || value || 'Выбрать…' : appearance && formAppearanceSummary(appearance, structured, value),
			readonly, hint,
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
	/** Ширина стандартного поля в знаках, если форма не задала собственную. */
	dataPathWidths?: Record<string, number>;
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
	readonlySource?: 'baseForm' | 'support';
}

/** Реквизит объекта-владельца: имя, синоним и тип значения. */
interface OwnerAttributeDto {
	name?: string;
	synonym?: string;
	type?: FormValueType;
}

/** Структура объекта-владельца: нужны имена, синонимы и типы реквизитов. */
function inheritedOwner(base: OwnerStructureDto, local: OwnerStructureDto): OwnerStructureDto {
	function merge<T extends { name?: string }>(source: T[] = [], current: T[] = []): T[] {
		return [...new Map([...source, ...current].map((entry) => [entry.name, entry])).values()];
	}
	return {
		...local,
		attributes: merge(base.attributes, local.attributes),
		tabularSections: merge(base.tabularSections, local.tabularSections).map((table) => ({
			...table, attributes: merge(base.tabularSections?.find((other) => other.name === table.name)?.attributes, table.attributes),
		})),
		commands: [...new Set([...(base.commands ?? []), ...(local.commands ?? [])])],
		commandSynonyms: { ...base.commandSynonyms, ...local.commandSynonyms },
		childSynonyms: { ...base.childSynonyms, ...local.childSynonyms },
		standardAttributeSynonyms: { ...base.standardAttributeSynonyms, ...local.standardAttributeSynonyms },
	};
}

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
	return typeNamesByPath(dataPathValueTypes(structure, mainAttribute, formAttributes));
}

function typeNamesByPath(types: Record<string, FormValueType>): Record<string, string[]> {
	return Object.fromEntries(Object.entries(types).map(([key, type]) => [key, formValueTypes(type)]));
}

/** Дереву нужны параметры типа, предпросмотру достаточно имён типов. */
function dataPathValueTypes(
	structure: OwnerStructureDto, mainAttribute: string, formAttributes: readonly FormAttributeDto[]
): Record<string, FormValueType> {
	const out: Record<string, FormValueType> = {};
	if (!mainAttribute || !readsOwner(formAttributes.find((attribute) => attribute.name === mainAttribute), structure)) {
		return out;
	}
	for (const attribute of structure.attributes ?? []) {
		if (attribute.name && attribute.type && formValueTypes(attribute.type).length > 0) {
			out[`${mainAttribute}.${attribute.name}`] = attribute.type;
		}
	}
	for (const section of structure.tabularSections ?? []) {
		for (const column of section.attributes ?? []) {
			if (section.name && column.name && column.type && formValueTypes(column.type).length > 0) {
				out[`${mainAttribute}.${section.name}.${column.name}`] = column.type;
			}
		}
	}
	return out;
}

/** Вид элемента -> имя свойства -> значение по умолчанию. */
export type LayoutDefaults = Record<string, Record<string, string>>;

/** Свойства, от которых зависит вид превью; остальные умолчания webview не нужны. */
const LAYOUT_PROPERTIES = [
	'Visible',
	'Enabled',
	'Header',
	'HorizontalLines',
	'UseAlternationRowColor',
	'VerticalLines',
	'MultiLine',
	'AutoMarkIncomplete',
	'MaxHeight',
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
	viewModel: FormViewerViewModel,
	previewOnly = false
): Promise<string> {
	const template = await loadWebviewTemplate(extensionUri, 'form-viewer.html');
	const cssUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'resources', 'webview', 'form-viewer.css'));
	const jsUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'resources', 'webview', 'form-viewer.js'));
	const nonce = createNonce();
	const initialJson = JSON.stringify({ ...viewModel, previewOnly }).replaceAll('<', String.raw`\u003c`);
	const [headerIcon, attributeIcon] = await Promise.all([
		metadataHeaderIcon(extensionUri, 'CommonForm'),
		metadataHeaderIcon(extensionUri, 'CommonAttribute'),
	]);
	return template
		.replaceAll('{{HEADER_ICON}}', () => headerIcon)
		.replaceAll('{{ATTRIBUTE_ICON}}', () => attributeIcon)
		.replaceAll('{{CSP_SOURCE}}', () => webview.cspSource)
		.replaceAll('{{NONCE}}', () => nonce)
		.replaceAll('{{CSS_URI}}', () => cssUri.toString())
		.replaceAll('{{PICTURES_URI}}', () => webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'resources', 'webview', 'shared', 'command-pictures.js')).toString())
		.replaceAll('{{METADATA_TYPES_URI}}', () => webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'resources', 'webview', 'shared', 'metadata-types.js')).toString())
		.replaceAll('{{UI_JS_URI}}', () => webviewUiScriptUri(webview, extensionUri))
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
