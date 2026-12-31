/**
 * Панель свойств объекта метаданных (webview): чтение через md-sparrow,
 * для справочника — редактирование скалярных свойств с записью `cf-md-object-set`.
 * @module metadataObjectPropertiesPanel
 */

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import * as vscode from 'vscode';
import { pickCommonPicture, picturePreview, PicturePicker } from './metadataPicture';
import { childFieldsPatch, typeList } from '../properties/childNodePropertiesSpec';
import { choiceEdits, choicePaletteGroups, editChoiceList, isChoiceEdit, type ChoiceProperties } from '../properties/choicePaletteFields';
import { pickChildTypes } from '../properties/childNodeTypePicker';
import { metadataHeaderIcon, metadataTreeIconUris } from './metadataIcons';
import { loadWebviewTemplate, webviewUiScriptUri } from '../../shared/webviewTemplate';
import { openJobSchedule } from './jobSchedulePanel';
import { registerFormPanel } from '../editors/formPanels';
import { beginOpenPanel, endOpenPanel, revealOpenPanel, trackOpenPanel } from '../editors/openPanels';
import { findHandlerLine, openFormViewer, openObjectFormViewer, type OpenFormViewerParams } from './formViewerPanel';
import { ensureBslModuleFile } from './bslModuleFile';
import {
	commandModuleFileOf,
	commonModuleMethod,
	formatOfFile,
	moduleFileOf,
	formContentFileOf, formModuleNextTo,
	objectDirectoryOf,
	objectFile,
	type ModuleKind,
} from '../../shared/objectPaths';
import { ensureMdSparrowRuntime } from './mdSparrowBootstrap';
import { isMetadataFileDirty, metadataFileVersion, watchMetadataFile, watchMetadataSupport, type MetadataFileWatch } from './metadataFileChanges';
import { logger } from '../../shared/logger';
import { mdSparrowSchemaFlagFromConfigurationXml } from './mdSparrowSchemaVersion';
import {
	runMdSparrowParamsMutation,
	runMdSparrowParamsRead,
	type MdSparrowOp,
	type MdSparrowParams,
	supportEnabled,
} from './mdSparrowParams';
import {
	applyEditedScalars,
	applyEnumDictionary,
	PRIMITIVE_TYPES,
	TYPE_DEFAULT_QUALIFIERS,
	TYPE_QUALIFIER_GROUPS,
	normalizeTypeValue,
	type MetadataRefTypeDictionary,
	labelOf,
	type EnumValueLabels,
	ensureCurrentSelectValues,
	findUnknownEnumValues,
	normalizeTabLayout,
	objectFormOptions,
	withTemplatesTab,
	buildCatalogEditTabs,
	buildCommonModuleEditTabs,
	buildSessionParameterEditTabs,
	buildDocumentNumeratorEditTabs,
	buildEventSubscriptionEditTabs,
	buildScheduledJobEditTabs,
	buildCommonCommandEditTabs,
	buildCommonAttributeEditTabs,
	buildCommonPictureEditTabs,
	buildRoleEditTabs,
	buildExternalDataSourceEditTabs,
	buildConstantEditTabs,
	buildDocumentEditTabs,
	buildEnumEditTabs,
	buildRegisterEditTabs,
	buildReportEditTabs,
	buildDocumentJournalEditTabs,
	buildExchangePlanEditTabs,
	buildChartOfCharacteristicTypesEditTabs,
	buildTaskEditTabs,
	buildBusinessProcessEditTabs,
	buildChartOfAccountsEditTabs,
	buildChartOfCalculationTypesEditTabs,
	type MetadataEditOption,
	type MetadataEditTabSpec,
	type MetadataEnumDictionary,
	buildGenericEditTabs,
	type GenericSectionLists,
	TAB_ORDER,
	buildScalarGroups,
	type ScalarPropertyMeta,
} from './metadataObjectEditSpec';
import {
	METADATA_OBJECT_SECTION_SOURCES_BY_TYPE,
	METADATA_SECTION_TITLE_BY_SOURCE,
	type MetadataObjectSectionSource,
} from './metadataObjectSectionProfiles';
import {
	metadataObjectPropertyProfileByType,
	type MetadataObjectPropertyProfile,
	type MetadataPropertySpecialSection,
} from './metadataObjectPropertyProfiles';
import { childKindAddedMessage, childKindTitle, childMutationOp } from './metadataChildMutations';
import { askChildName, askDcsTemplate, confirmChildDelete } from './metadataChildDialogs';
import { dcsTemplateMutationParams, metadataObjectTypeHasMainDcs } from './dcsTargets';
import { openMetadataTemplate } from './metadataTemplateEditor';
import { notifyQuiet } from '../../shared/notify';
import { isAdopted } from './objectBelonging';
import {
	extendableOf, projectInheritedProperties, propertyStatesOf, withPropertyStates, type ObjectPropertyInheritance,
} from './metadataObjectEditSpec';

const log = logger.scope('metadata');

const ERR_PREVIEW = 500;

interface MdObjectPropertiesDto {
	kind: string;
	internalName: string;
	synonym: string;
	/** Язык, на котором прочитаны и будут записаны тексты: у конфигурации он свой. */
	languageCode?: string;
	languageCodes?: string[];
	explanations?: Record<string, string>;
	picture?: string;
	/** Свойства, за которыми стоит язык: список приходит от md-sparrow. */
	localStringProperties?: string[];
	comment: string;
	attributes?: Array<{ name: string; synonym?: string; comment?: string }>;
	tabularSections?: Array<{ name: string; synonym?: string; comment?: string }>;
	nestedSubsystems?: string[];
	contentRefs?: string[];
	catalog?: Record<string, unknown>;
	document?: Record<string, unknown>;
	register?: Record<string, unknown>;
	valueType?: unknown;
	/** Скалярные свойства вида без моста: имя элемента выгрузки → значение. */
	scalars?: Record<string, unknown>;
	scalarMeta?: Record<string, ScalarPropertyMeta>;
}

interface MdObjectStructureDto {
	kind: string;
	internalName: string;
	attributes?: unknown[];
	tabularSections?: unknown[];
	forms?: Array<{ name: string; formType?: string; contentFile?: string }>;
	commands?: unknown[];
	templates?: Array<{ name: string; templateType?: string }>;
	values?: unknown[];
	columns?: unknown[];
	accountingFlags?: unknown[];
	extDimensionAccountingFlags?: unknown[];
	dimensions?: unknown[];
	resources?: unknown[];
	recalculations?: unknown[];
	addressingAttributes?: unknown[];
	standardAttributes?: unknown[];
	/** Подписи стандартных реквизитов: имя → подпись. */
	standardAttributeSynonyms?: Record<string, string>;
	commandSynonyms?: Record<string, string>;
	childSynonyms?: Record<string, string>;
	/** Стандартные табличные части: имя, подпись и подписи их стандартных реквизитов. */
	standardTabularSections?: unknown[];
	operations?: unknown[];
	urlTemplates?: unknown[];
	channels?: unknown[];
	tables?: unknown[];
	cubes?: unknown[];
	functions?: unknown[];
}

interface MetadataPanelTab {
	id: string;
	title: string;
	count?: number;
	render:
		| 'overview'
		| 'named'
		| 'tabular'
		| 'list'
		| 'kv'
		| 'json'
		| 'subsystemContent'
		| 'subsystems'
		| 'refContent'
		| 'commandInterface'
		| 'roleRights'
		| 'roleTemplates'
		| 'objectRights'
		| 'predefined'
		| 'additionalIndexes'
		| 'characteristics'
		| 'composition'
		| 'edit';
	data?: unknown;
}

async function loadCommonChoices(runtime: Awaited<ReturnType<typeof ensureMdSparrowRuntime>>,
	params: OpenMetadataObjectPropertiesParams, schema: string, editable?: MetadataPanelEditableModel) {
	if (editable?.props.kind !== 'commonAttribute') { return; }
	const result = await runMdSparrowJson<ChoiceProperties>(runtime, {
		op: 'cf-md-child-choice-get', objectXml: params.objectXmlFsPath, schemaVersion: schema,
		kind: 'commonAttribute', name: editable.props.internalName,
	}, params.cwd);
	if (result.ok) {
		editable.choices = { generation: result.value.generation, groups: choicePaletteGroups(result.value) };
	} else {
		log.warn('Свойства выбора общего реквизита: ' + result.error.slice(0, ERR_PREVIEW));
	}
}

interface MetadataPanelEditableModel {
	choices?: { generation: string; groups: ReturnType<typeof choicePaletteGroups> };
	props: MdObjectPropertiesDto;
	tabs: MetadataEditTabSpec[];
	/** Заимствованный объект расширения: форма та же, но только просмотр. */
	readonly?: boolean;
}

/** Список состава объекта на вкладке «Данные». */
interface MetadataPanelStructureList {
	/** Поле DTO, если список редактируемый: `attributes` либо `enumValues`. */
	key: string;
	/** Вкладка панели, на которой список показывается: у команд своя, как в конфигураторе. */
	tab: string;
	title: string;
	/** Подпись кнопки добавления; пусто у списков только на чтение. */
	addLabel: string;
	/** Правится ли список из панели: у регистров состав пока только показываем. */
	editable: boolean;
	rows: MetadataNamedRow[];
}

/** Списки структуры для вкладки «Данные» (реквизиты и табличные части с операциями). */
interface MetadataPanelStructureLists {
	/** Списки состава сверху вниз: у справочника «Реквизиты», у регистра — измерения, ресурсы, реквизиты. */
	lists: MetadataPanelStructureList[];
	tabularSections: MetadataTabularSectionRow[];
	/** Есть ли у вида объекта табличные части. */
	supportsTabularSections: boolean;
}

interface MetadataNamedRow {
	name: string;
	/** Тип из md-sparrow только для показа. */
	type?: unknown;
	synonym: string;
	comment: string;
}

interface MetadataTabularSectionRow {
	name: string;
	synonym: string;
	comment: string;
	attributes: MetadataNamedRow[];
}

interface MetadataSubsystemContentTabData {
	summary: Array<{ type: string; count: number }>;
	items: string[];
}

/** Узел дерева подсистем на вкладке «Подсистемы». */
interface MetadataPanelSubsystemNode {
	name: string;
	xmlPath: string;
	/** Объект входит в состав этой подсистемы. */
	member: boolean;
	children: MetadataPanelSubsystemNode[];
}

/** Участие объекта в подсистемах: как в конфигураторе, флажками. */
interface MetadataPanelSubsystemsModel {
	/** Ссылка объекта в терминах состава: `Catalog.Номенклатура`. */
	objectRef: string;
	nodes: MetadataPanelSubsystemNode[];
}

/** Группа дерева состава: вид объекта и его имена. */
interface MetadataPanelRefContentGroup {
	tag: string;
	label: string;
	names: string[];
}

/** Режимы участника состава: у общего реквизита это использование. */
interface MetadataPanelRefContentModes {
	options: Array<{ value: string; label: string }>;
	defaultValue: string;
	/** Режим каждой отмеченной ссылки. */
	byRef: Record<string, string>;
}

/** Секция дерева состава: свой список ссылок в DTO и свои виды объектов. */
interface MetadataPanelRefContentSection {
	/** Поле DTO со ссылками: contentRefs, documents, registerRecords, contentMembers. */
	key: string;
	title: string;
	/** Отмеченные ссылки: объекты и отдельные реквизиты. */
	refs: string[];
	groups: MetadataPanelRefContentGroup[];
	/** Ссылки не на объект целиком: реквизиты, табличные части. Снять можно, добавить пока нельзя. */
	extras: string[];
	modes?: MetadataPanelRefContentModes;
}

/** Состав объекта деревом с флажками: как в конфигураторе. */
interface MetadataPanelRefContentModel {
	title: string;
	sections: MetadataPanelRefContentSection[];
}

/** Командный интерфейс подсистемы: видимость и размещение команд. */
interface MetadataPanelCommandInterfaceModel {
	visibility: Array<CommandDefault & { roles: NonNullable<CommandVisibilityEntry['roles']>; outside?: boolean }>;
	placement: Array<{ command: string; group: string; place: string }>;
	/** Порядок команд внутри групп из файла настроек. */
	order: Array<{ command: string; group: string }>;
	/** Порядок подчинённых подсистем. */
	subsystemsOrder: string[];
	/** Порядок групп командного интерфейса. */
	groupsOrder: string[];
}

/**
 * Происхождение объекта: заимствование из расширяемой конфигурации и поддержка
 * поставщика. Показывается в шапке и решает, правится ли объект.
 */
interface MetadataPanelOriginModel {
	/** Объект заимствован расширением. */
	adopted: boolean;
	/** Поддержка поставщика: locked, editable либо пусто. */
	support?: 'locked' | 'editable';
	/** Поставщик из правил поставки. */
	vendor?: string;
	/** Версия поставки. */
	version?: string;
	/** Почему панель открыта только на просмотр. */
	readonlyReason?: string;
}

/** Права роли: кросс-таблица объектов и прав. */
interface MetadataPanelRoleRightsModel {
	templates?: Array<{ name: string; condition: string }>;
	setForNewObjects: boolean;
	setForAttributesByDefault: boolean;
	independentRightsOfChildObjects: boolean;
	objects: Array<{ name: string; rights: Array<{ name: string; value: boolean }> }>;
	/** Все объекты конфигурации по видам: строки кросс-таблицы. */
	allObjects: Record<string, string[]>;
}

/** Права ролей на объект от md-sparrow: набор прав вида, связи между ними и права каждой роли. */
interface MetadataPanelObjectRightsModel {
	object: string;
	kind: string;
	rights: string[];
	/** Право -> права, которые выдаются вместе с ним. */
	requires: Record<string, string[]>;
	editable: boolean;
	roles: Array<{
		name: string;
		synonym?: string;
		setForNewObjects: boolean;
		granted: string[];
		restrictions: Record<string, Array<{ fields: string[]; condition: string }>>;
		children: Array<{ name: string; rights: Record<string, boolean> }>;
		readonlyReason?: string;
	}>;
}

interface PredefinedSubconto {
	type: string;
	turnover: boolean;
	flags: string[];
}

interface PredefinedAccount {
	type: string;
	offBalance: boolean;
	order: string;
	flags: string[];
	subconto: PredefinedSubconto[];
}

interface PredefinedCalculation {
	actionPeriodIsBase: boolean;
	displaced: string[];
	base: string[];
	leading: string[];
}

interface PredefinedItem {
	id: string;
	parentId: string;
	name: string;
	code: string;
	description: string;
	folder: boolean;
	account?: PredefinedAccount;
	calculation?: PredefinedCalculation;
}

interface PredefinedDraft {
	generation: string;
	items: PredefinedItem[];
}

interface PredefinedModel extends PredefinedDraft {
	hierarchy: 'none' | 'folders' | 'items';
	numericCode: boolean;
	options?: {
		accountFlags: string[];
		subcontoFlags: string[];
		subcontoTypes: string[];
		maxSubconto: number;
		calculationTypes: string[];
		baseCalculationPlans: string[];
	};
}

const PREDEFINED_KINDS = new Set(['catalog', 'chartOfCharacteristicTypes', 'chartOfAccounts', 'chartOfCalculationTypes']);

const RELATION_TYPES = {
	sequences: ['Sequence', 'Последовательность', 'refContent'],
	documentJournals: ['DocumentJournal', 'ЖурналДокументов', 'edit_registered'],
	recorders: ['Document', 'Документ', 'edit_movements'],
} as const;
const COMPOSITION_SECTIONS = [
	'functionalOptions', 'commonAttributes', 'exchangePlans', 'sequences', 'documentJournals', 'recorders',
] as const;
type CompositionSection = (typeof COMPOSITION_SECTIONS)[number];

const EXCHANGE_TYPES = [
	'Constant', 'Catalog', 'Document', 'ChartOfCharacteristicTypes', 'ChartOfAccounts',
	'ChartOfCalculationTypes', 'InformationRegister', 'AccumulationRegister', 'AccountingRegister',
	'CalculationRegister', 'BusinessProcess', 'Task', 'Sequence',
] as const;

function isCompositionSection(value: unknown): value is CompositionSection {
	return typeof value === 'string' && COMPOSITION_SECTIONS.some((section) => section === value);
}

// Виды из деревьев «Состав» Конфигуратора. Одна таблица для прямой и обратной связи.
const COMMON_ATTRIBUTE_TYPES = [
	'ExchangePlan', 'Catalog', 'Document', 'DocumentJournal', 'ChartOfCharacteristicTypes',
	'ChartOfAccounts', 'ChartOfCalculationTypes', 'InformationRegister', 'AccumulationRegister',
	'AccountingRegister', 'CalculationRegister', 'BusinessProcess', 'Task',
];
const FUNCTIONAL_OPTION_TYPES = [
	...COMMON_ATTRIBUTE_TYPES, 'Subsystem', 'CommonAttribute', 'FilterCriterion', 'CommonCommand',
	'CommonForm', 'Constant', 'Enum', 'Report', 'DataProcessor',
];

/** Участие в составе общего реквизита задаётся для самого объекта данных. */
export function supportsCommonAttributes(objectType: string): boolean {
	return COMMON_ATTRIBUTE_TYPES.includes(objectType);
}

function relationTarget(cfgPath: string | undefined, section: CompositionSection, name: string) {
	if (!cfgPath || !Object.hasOwn(RELATION_TYPES, section) || !/^[\p{L}_][\p{L}\p{Nd}_]*$/u.test(name)) {
		return undefined;
	}
	const [objectType, type, initialTabId] = RELATION_TYPES[section as keyof typeof RELATION_TYPES];
	const relative = objectFile(formatOfFile(cfgPath), type, name);
	return relative ? { objectXmlFsPath: path.join(path.dirname(objectDirectoryOf(cfgPath)), relative), objectType, initialTabId } : undefined;
}

interface CompositionEdit {
	section: CompositionSection;
	name: string;
	ref: string;
	value: string;
}

interface CompositionTarget {
	suffix: string;
	label: string;
}

function compositionTargets(structure: MdObjectStructureDto | null): CompositionTarget[] {
	const targets: CompositionTarget[] = [{ suffix: '', label: structure?.internalName || 'Объект' }];
	function addRows(rows: unknown, type: string, parent = ''): void {
		for (const item of Array.isArray(rows) ? rows : []) {
			const row = typeof item === 'string' ? { name: item, synonym: undefined, attributes: undefined } : item;
			if (!isRecord(row) || typeof row.name !== 'string') {
				continue;
			}
			const suffix = parent + '.' + type + '.' + row.name;
			const labels = type === 'Command' ? structure?.commandSynonyms : structure?.childSynonyms;
			targets.push({
				suffix,
				label: typeof row.synonym === 'string' && row.synonym ? row.synonym : labels?.[row.name] || row.name,
			});
			if (type === 'TabularSection') {
				addRows(row.attributes, 'Attribute', suffix);
			}
		}
	}
	addRows(structure?.attributes, 'Attribute');
	addRows(structure?.tabularSections, 'TabularSection');
	addRows(structure?.commands, 'Command');
	addRows(structure?.dimensions, 'Dimension');
	addRows(structure?.resources, 'Resource');
	return targets;
}

const ADDITIONAL_INDEX_TYPES: ReadonlySet<string> = new Set([
	...EXCHANGE_TYPES.filter((type) => type !== 'Constant'), 'DocumentJournal', 'ExchangePlan',
]);

function supportsAdditionalIndexes(objectType: string, schema: string, objectPath: string): boolean {
	const format = /^V2_(\d+)$/.exec(schema);
	return ADDITIONAL_INDEX_TYPES.has(objectType) &&
		(objectPath.endsWith('.mdo') || (format !== null && Number(format[1]) >= 19));
}

interface IndexTable {
	value: string;
	label: string;
	fields: Array<{ value: string; label: string }>;
}

interface IndexQueryTables {
	tables: Array<{
		kind: string;
		fields: Array<{ kind: string; name: string; nameEn: string; synonym: string }>;
	}>;
}

function indexTables(structure: MdObjectStructureDto | null, reference: string): IndexTable[] {
	function fields(rows: unknown[], standard: unknown[], names: Record<string, string>) {
		return [
			...standard.filter((name): name is string => typeof name === 'string').map((name) => ({
				value: name, label: names[name] || name,
			})),
			...rows.flatMap((row) => {
				if (typeof row === 'string') {
					return [{ value: row, label: structure?.childSynonyms?.[row] || row }];
				}
				return isRecord(row) && typeof row.name === 'string'
					? [{ value: row.name, label: row.synonym ? String(row.synonym) : row.name }]
					: [];
			}),
		];
	}
	const tables = [{
		value: reference,
		label: structure?.internalName || reference,
		fields: fields(
			[...structure?.attributes ?? [], ...structure?.dimensions ?? [], ...structure?.resources ?? [], ...structure?.columns ?? []],
			structure?.standardAttributes ?? [],
			structure?.standardAttributeSynonyms ?? {}
		),
	}];
	const childTables = [...recordsOf(structure?.tabularSections), ...recordsOf(structure?.standardTabularSections)];
	for (const child of childTables) {
		if (typeof child.name !== 'string') {
			continue;
		}
		const synonyms = isRecord(child.standardAttributeSynonyms) ? child.standardAttributeSynonyms : {};
		const labels = Object.fromEntries(Object.entries(synonyms).map(([name, value]) => [name, String(value)]));
		const standard = new Set([...Object.keys(labels), ...(
			Array.isArray(child.standardAttributes) ? child.standardAttributes : []
		)]);
		if (structure?.standardAttributeSynonyms?.Ref) {
			standard.add('Ref');
			labels.Ref ||= structure.standardAttributeSynonyms.Ref;
		}
		tables.push({
			value: reference + '.TabularSection.' + child.name,
			label: String(child.synonym || child.name),
			fields: fields(Array.isArray(child.attributes) ? child.attributes : [], [...standard], labels),
		});
	}
	return tables;
}

const CHARACTERISTIC_TYPES: ReadonlySet<string> = new Set([
	'BusinessProcess', 'Catalog', 'ChartOfAccounts', 'ChartOfCalculationTypes', 'ChartOfCharacteristicTypes',
	'Document', 'Enum', 'ExchangePlan', 'Task',
]);

interface CharacteristicOption extends vscode.QuickPickItem {
	value: string;
}

interface MetadataPanelViewModel {
	objectKind: string;
	objectKindLabel: string;
	objectType: string;
	internalName: string;
	synonym: string;
	comment: string;
	objectXmlPath: string;
	warnings: string[];
	tabs: MetadataPanelTab[];
	editable?: MetadataPanelEditableModel;
	structureLists?: MetadataPanelStructureLists;
	subsystems?: MetadataPanelSubsystemsModel;
	refContent?: MetadataPanelRefContentModel;
	commandInterface?: MetadataPanelCommandInterfaceModel;
	roleRights?: MetadataPanelRoleRightsModel;
	/** Вкладка, открываемая первой. */
	initialTabId?: string;
	/** Происхождение объекта: заимствование и поддержка поставщика. */
	origin?: MetadataPanelOriginModel;
	/** Подписи платформы от md-sparrow: права, группы команд, виды объектов. */
	labels?: MetadataPanelLabels;
	commonAttributes?: boolean;
	standardAttributes?: boolean;
}

/** Словари подписей для вкладок: своих копий панель не держит. */
interface MetadataPanelLabels extends Pick<EnumValueLabels, 'rightsByKind' | 'requiresByKind'> {
	rights: Readonly<Record<string, string>>;
	commandGroups: Readonly<Record<string, string>>;
	objectStandardCommands: Readonly<Record<string, string>>;
	objectKinds: Readonly<Record<string, string>>;
}

interface OpenMetadataObjectPropertiesParams {
	objectXmlFsPath: string;
	cwd: string;
	cfgPath?: string;
	mainCfgPath?: string;
	schemaFlag?: string;
	objectType?: string;
	metadataTypeOrder?: readonly string[];
	/** Вкладка, открываемая первой: по умолчанию первая в списке. */
	initialTabId?: string;
	propertyPalette?: OpenFormViewerParams['propertyPalette'];
	/** Общая очередь мутаций md-sparrow; без неё сохранение выполняется вне очереди. */
	enqueueMutation?: <T>(fn: () => Promise<T>) => Promise<T>;
}

const OBJECT_TYPE_ALIASES: Record<string, string> = {
	BusinessProcesses: 'BusinessProcess',
	Catalogs: 'Catalog',
	Documents: 'Document',
	DocumentJournals: 'DocumentJournal',
	Enums: 'Enum',
	Reports: 'Report',
	DataProcessors: 'DataProcessor',
	ChartsOfCharacteristicTypes: 'ChartOfCharacteristicTypes',
	ChartsOfAccounts: 'ChartOfAccounts',
	ChartsOfCalculationTypes: 'ChartOfCalculationTypes',
	InformationRegisters: 'InformationRegister',
	AccumulationRegisters: 'AccumulationRegister',
	AccountingRegisters: 'AccountingRegister',
	CalculationRegisters: 'CalculationRegister',
	Tasks: 'Task',
	ExternalDataSources: 'ExternalDataSource',
	ExchangePlans: 'ExchangePlan',
	FilterCriteria: 'FilterCriterion',
	SettingsStorages: 'SettingsStorage',
	WebServices: 'WebService',
	HTTPServices: 'HTTPService',
	IntegrationServices: 'IntegrationService',
	Queues: 'Queue',
};

type PanelSectionKey = MetadataObjectSectionSource | MetadataPropertySpecialSection;

const STRUCTURE_SECTION_TITLE_BY_KEY: Record<string, string> = {
	attributes: 'Реквизиты',
	tabularSections: 'Табличные части',
	forms: 'Формы',
	commands: 'Команды',
	templates: 'Макеты',
	values: 'Значения',
	columns: 'Графы',
	accountingFlags: 'Признаки учёта',
	extDimensionAccountingFlags: 'Признаки учёта субконто',
	dimensions: 'Измерения',
	resources: 'Ресурсы',
	recalculations: 'Перерасчёты',
	addressingAttributes: 'Реквизиты адресации',
	operations: 'Операции',
	urlTemplates: 'Шаблоны URL',
	channels: 'Каналы',
	tables: 'Таблицы',
	cubes: 'Кубы',
	functions: 'Функции',
};

const PROPERTY_LABEL_BY_KEY: Record<string, string> = {
	kind: 'Вид',
	internalName: 'Имя',
	synonym: 'Синоним',
	comment: 'Комментарий',
	objectBelonging: 'Принадлежность объекта',
	extendedConfigurationObject: 'Расширяемый объект',
	hierarchical: 'Иерархический',
	hierarchyType: 'Тип иерархии',
	limitLevelCount: 'Ограничивать количество уровней',
	levelCount: 'Количество уровней',
	foldersOnTop: 'Папки сверху',
	useStandardCommands: 'Использовать стандартные команды',
	subordinationUse: 'Использование подчинения',
	codeLength: 'Длина кода',
	descriptionLength: 'Длина наименования',
	codeType: 'Тип кода',
	codeAllowedLength: 'Допустимая длина кода',
	codeSeries: 'Серия кодов',
	checkUnique: 'Проверка уникальности',
	autonumbering: 'Автонумерация',
	defaultPresentation: 'Представление по умолчанию',
	predefined: 'Предопределенные элементы',
	predefinedDataUpdate: 'Обновление предопределенных данных',
	editType: 'Режим редактирования',
	quickChoice: 'Быстрый выбор',
	choiceMode: 'Режим выбора',
	searchStringModeOnInputByString: 'Режим поиска при вводе',
	fullTextSearchOnInputByString: 'Полнотекстовый поиск при вводе',
	choiceDataGetModeOnInputByString: 'Режим получения данных при вводе',
	defaultObjectForm: 'Основная форма объекта',
	defaultFolderForm: 'Основная форма папки',
	defaultListForm: 'Основная форма списка',
	defaultChoiceForm: 'Основная форма выбора',
	defaultFolderChoiceForm: 'Основная форма выбора папки',
	auxiliaryObjectForm: 'Вспомогательная форма объекта',
	auxiliaryFolderForm: 'Вспомогательная форма папки',
	auxiliaryListForm: 'Вспомогательная форма списка',
	auxiliaryChoiceForm: 'Вспомогательная форма выбора',
	auxiliaryFolderChoiceForm: 'Вспомогательная форма выбора папки',
	objectModule: 'Модуль объекта',
	managerModule: 'Модуль менеджера',
	transactioned: 'Транзакционная',
	processingPortionSize: 'Размер порции обработки',
	autoProcessing: 'Автоматическая обработка',
	includeHelpInContents: 'Включать справку в содержание',
	help: 'Справка',
	dataLockControlMode: 'Режим управления блокировкой данных',
	fullTextSearch: 'Полнотекстовый поиск',
	objectPresentation: 'Представление объекта',
	extendedObjectPresentation: 'Расширенное представление объекта',
	listPresentation: 'Представление списка',
	extendedListPresentation: 'Расширенное представление списка',
	explanation: 'Пояснение',
	createOnInput: 'Создавать при вводе',
	choiceHistoryOnInput: 'История выбора при вводе',
	dataHistory: 'История данных',
	updateDataHistoryImmediatelyAfterWrite: 'Обновлять историю сразу после записи',
	executeAfterWriteDataHistoryVersionProcessing: 'Выполнять обработку версии истории после записи',
	additionalIndexes: 'Дополнительные индексы',
	standardAttributesXml: 'Стандартные реквизиты (XML)',
	characteristicsXml: 'Характеристики (XML)',
	catalog: 'Свойства справочника',
	actionOnConfigurationObjectMissing: 'Действие при отсутствии объекта конфигурации',
	actionOnConfigurationExtensionChangeError: 'Действие при ошибке изменения расширения конфигурации',
	actionPeriod: 'Период действия',
	autoConnect: 'Подключаться автоматически',
	auxiliaryForm: 'Вспомогательная форма',
	auxiliaryLoadForm: 'Вспомогательная форма загрузки',
	auxiliarySaveForm: 'Вспомогательная форма сохранения',
	basePeriod: 'Базовый период',
	category: 'Категория',
	chartOfAccounts: 'План счетов',
	chartOfCalculationTypes: 'План видов расчёта',
	color: 'Цвет',
	correspondence: 'Корреспонденция',
	defaultForm: 'Основная форма',
	defaultLoadForm: 'Основная форма загрузки',
	defaultSaveForm: 'Основная форма сохранения',
	descriptorFileName: 'Имя файла описания',
	enableTotalsSplitting: 'Разрешить разделение итогов',
	externalIntegrationServiceAddress: 'Адрес внешнего сервиса интеграции',
	formType: 'Тип формы',
	languageCode: 'Код языка',
	location: 'Хранение',
	locationURL: 'URL описания веб-сервиса',
	moveBoundaryOnPosting: 'Перемещать границу при проведении',
	namespace: 'URI пространства имён',
	periodAdjustmentLength: 'Длина корректировки периода',
	password: 'Пароль',
	periodicity: 'Периодичность',
	privilegedGetMode: 'Привилегированный режим при получении',
	representation: 'Отображение',
	reuseSessions: 'Повторное использование сеансов',
	rootURL: 'Корневой URL',
	schedule: 'График',
	scheduleDate: 'Дата графика',
	scheduleValue: 'Значение графика',
	serverURL: 'URL сервера',
	sessionMaxAge: 'Время жизни сеанса, сек',
	style: 'Стиль',
	templateType: 'Тип макета',
	timeout: 'Тайм-аут',
	type: 'Тип',
	includeInCommandInterface: 'Включать в командный интерфейс',
	useInInterfaceCompatibilityMode: 'Использовать в режиме совместимости интерфейса',
	useOneCommand: 'Подсистема с одной командой',
	useOSAuthentication: 'Использовать аутентификацию ОС',
	useOSProxy: 'Использовать прокси-сервер ОС',
	user: 'Пользователь',
};

const XML_FRAGMENT_KEYS = new Set<string>(['standardAttributesXml', 'characteristicsXml']);

/**
 * Подписи видов объектов от md-sparrow: набор задаёт платформа, и держать свою
 * копию незачем. До первого ответа библиотеки вид показывается своим именем.
 */
let objectKindLabels: Readonly<Record<string, string>> = {};

/** Подпись вида объекта или ссылочного типа; без словаря - само имя вида. */
export function mdObjectKindLabel(prefix: string): string | undefined {
	return objectKindLabels[prefix];
}

/** Все подписи видов объектов, как их отдала библиотека. */
export function mdObjectKindLabels(): Readonly<Record<string, string>> {
	return objectKindLabels;
}

/**
 * Догружает подписи видов, если библиотека их ещё не отдавала: палитра
 * открывается и без панели свойств, а вид объекта подписан в обеих.
 */
export async function ensureMdObjectKindLabels(
	runtime: Awaited<ReturnType<typeof ensureMdSparrowRuntime>>,
	cwd: string
): Promise<void> {
	if (Object.keys(objectKindLabels).length > 0) {
		return;
	}
	await loadValueLabels(runtime, cwd);
}

function normalizeObjectType(type: string): string {
	return OBJECT_TYPE_ALIASES[type] ?? type;
}

function objectTypeFromKind(kind: string): string {
	return OBJECT_TYPE_BY_KIND[kind] ?? '';
}

/**
 * Вид объекта в терминах выгрузки по kind из md-sparrow.
 *
 * Таблица полная: по ней панель находит разделы состава и подпись вида, и вид
 * без строки здесь остался бы без вкладок разделов и с английским ярлыком.
 */
const OBJECT_TYPE_BY_KIND: Readonly<Record<string, string>> = {
	catalog: 'Catalog',
	document: 'Document',
	report: 'Report',
	dataProcessor: 'DataProcessor',
	externalReport: 'ExternalReport',
	externalDataProcessor: 'ExternalDataProcessor',
	exchangePlan: 'ExchangePlan',
	subsystem: 'Subsystem',
	task: 'Task',
	enum: 'Enum',
	constant: 'Constant',
	documentJournal: 'DocumentJournal',
	documentNumerator: 'DocumentNumerator',
	sequence: 'Sequence',
	chartOfAccounts: 'ChartOfAccounts',
	chartOfCharacteristicTypes: 'ChartOfCharacteristicTypes',
	chartOfCalculationTypes: 'ChartOfCalculationTypes',
	informationRegister: 'InformationRegister',
	accumulationRegister: 'AccumulationRegister',
	accountingRegister: 'AccountingRegister',
	calculationRegister: 'CalculationRegister',
	businessProcess: 'BusinessProcess',
	webService: 'WebService',
	httpService: 'HTTPService',
	integrationService: 'IntegrationService',
	externalDataSource: 'ExternalDataSource',
	filterCriterion: 'FilterCriterion',
	settingsStorage: 'SettingsStorage',
	commonModule: 'CommonModule',
	sessionParameter: 'SessionParameter',
	role: 'Role',
	commonAttribute: 'CommonAttribute',
	commonPicture: 'CommonPicture',
	eventSubscription: 'EventSubscription',
	scheduledJob: 'ScheduledJob',
	queue: 'Queue',
	commonCommand: 'CommonCommand',
	commandGroup: 'CommandGroup',
	commonForm: 'CommonForm',
	commonTemplate: 'CommonTemplate',
	functionalOption: 'FunctionalOption',
	functionalOptionsParameter: 'FunctionalOptionsParameter',
	definedType: 'DefinedType',
	xdtoPackage: 'XDTOPackage',
	wsReference: 'WSReference',
	style: 'Style',
	styleItem: 'StyleItem',
	language: 'Language',
	interface: 'Interface',
	bot: 'Bot',
	webSocketClient: 'WebSocketClient',
	form: 'Form',
	template: 'Template',
};

/** Подпись вида по-русски: заголовок вкладки и ярлык в шапке панели. */
const KIND_LABELS: Readonly<Record<string, string>> = {
	catalog: 'Справочник',
	document: 'Документ',
	report: 'Отчёт',
	dataProcessor: 'Обработка',
	externalReport: 'Внешний отчёт',
	externalDataProcessor: 'Внешняя обработка',
	exchangePlan: 'План обмена',
	subsystem: 'Подсистема',
	task: 'Задача',
	enum: 'Перечисление',
	constant: 'Константа',
	documentJournal: 'Журнал документов',
	documentNumerator: 'Нумератор документов',
	sequence: 'Последовательность',
	chartOfAccounts: 'План счетов',
	chartOfCharacteristicTypes: 'План видов характеристик',
	chartOfCalculationTypes: 'План видов расчёта',
	informationRegister: 'Регистр сведений',
	accumulationRegister: 'Регистр накопления',
	accountingRegister: 'Регистр бухгалтерии',
	calculationRegister: 'Регистр расчёта',
	businessProcess: 'Бизнес-процесс',
	webService: 'Web-сервис',
	httpService: 'HTTP-сервис',
	integrationService: 'Сервис интеграции',
	externalDataSource: 'Внешний источник данных',
	filterCriterion: 'Критерий отбора',
	settingsStorage: 'Хранилище настроек',
	commonModule: 'Общий модуль',
	sessionParameter: 'Параметр сеанса',
	role: 'Роль',
	commonAttribute: 'Общий реквизит',
	commonPicture: 'Общая картинка',
	eventSubscription: 'Подписка на событие',
	scheduledJob: 'Регламентное задание',
	queue: 'Очередь',
	commonCommand: 'Общая команда',
	commandGroup: 'Группа команд',
	commonForm: 'Общая форма',
	commonTemplate: 'Общий макет',
	functionalOption: 'Функциональная опция',
	functionalOptionsParameter: 'Параметр функциональных опций',
	definedType: 'Определяемый тип',
	xdtoPackage: 'XDTO-пакет',
	wsReference: 'WS-ссылка',
	style: 'Стиль',
	styleItem: 'Элемент стиля',
	language: 'Язык',
	interface: 'Интерфейс',
	bot: 'Бот',
	webSocketClient: 'WebSocket-клиент',
	form: 'Форма',
	template: 'Макет',
};

function humanizeMetadataReference(value: string): string | null {
	const match = /^([A-Za-z][A-Za-z0-9]*)\.(.+)$/.exec(value);
	if (!match) {
		return null;
	}
	const prefix = match[1];
	const name = match[2];
	const label = mdObjectKindLabel(prefix);
	if (!label || !name) {
		return null;
	}
	return `${label}: ${name}`;
}

function humanizeStandaloneString(value: string, key = ''): string {
	const trimmed = value.trim();
	if (!trimmed) {
		return '';
	}
	const metadataRef = humanizeMetadataReference(trimmed);
	if (metadataRef) {
		return metadataRef;
	}
	return labelOf(valueLabels, key, trimmed);
}

function metadataRefType(value: string): string {
	const match = /^([A-Za-z][A-Za-z0-9]*)\./.exec(value.trim());
	return match ? match[1] : 'Прочее';
}

function buildSubsystemContentTabData(values: unknown): MetadataSubsystemContentTabData {
	const items = toSortedRu(asStringList(values));
	const summaryByType = new Map<string, number>();
	for (const item of items) {
		const type = metadataRefType(item);
		summaryByType.set(type, (summaryByType.get(type) ?? 0) + 1);
	}
	const summary = Array.from(summaryByType.entries())
		.map(([type, count]) => ({ type, count }))
		.sort((a, b) => a.type.localeCompare(b.type, 'ru'));
	return { summary, items };
}

function humanizeValueByKey(key: string, value: unknown): unknown {
	if (value === null || typeof value === 'boolean' || typeof value === 'number') {
		return value;
	}
	if (typeof value !== 'string') {
		return value;
	}
	const trimmed = value.trim();
	if (XML_FRAGMENT_KEYS.has(key)) {
		return trimmed.length > 0 ? 'XML-фрагмент (см. технические данные)' : '';
	}
	return humanizeStandaloneString(trimmed, key);
}

function panelTitleForKind(kind: string, internalName: string): string {
	const label = KIND_LABELS[kind];
	return label ? `${label}: ${internalName}` : `Свойства: ${internalName}`;
}

function kindLabel(kind: string, objectType: string): string {
	const byKind = KIND_LABELS[kind];
	if (byKind) {
		return byKind;
	}
	// objectType приходит из дерева в PascalCase: ищем kind с тем же видом
	const kindFromType = Object.entries(OBJECT_TYPE_BY_KIND).find(([, type]) => type === objectType)?.[0];
	return (kindFromType && KIND_LABELS[kindFromType]) || kind || objectType || 'Объект';
}

function escapeHtml(value: string): string {
	return value
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&#39;');
}

function asStringList(value: unknown): string[] {
	if (!Array.isArray(value)) {
		return [];
	}
	const out = value
		.map((item) => {
			if (typeof item === 'string') {
				return humanizeStandaloneString(item);
			}
			if (typeof item === 'object' && item) {
				const record = item as Record<string, unknown>;
				const preferred = record.name ?? record.internalName ?? record.title ?? record.id;
				if (typeof preferred === 'string' && preferred.trim().length > 0) {
					return humanizeStandaloneString(preferred);
				}
			}
			return '';
		})
		.filter((item) => item.length > 0);
	return Array.from(new Set(out));
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isScalar(value: unknown): boolean {
	return value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
}

function sectionTitleByKey(key: string): string {
	return STRUCTURE_SECTION_TITLE_BY_KEY[key] ?? PROPERTY_LABEL_BY_KEY[key] ?? humanizeKey(key);
}

function humanizeKey(key: string): string {
	const source = key.replaceAll('_', ' ').trim();
	if (!source) {
		return key;
	}
	const spaced = source.replaceAll(/([a-z0-9])([A-Z])/g, '$1 $2').replaceAll(/\s+/g, ' ');
	return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function toSortedRu(values: string[]): string[] {
	return values.slice().sort((a, b) => a.localeCompare(b, 'ru'));
}

function collectScalarPropertiesByKeys(record: Record<string, unknown> | null, keys: readonly string[]): Record<string, unknown> {
	if (!record) {
		return {};
	}
	const out: Record<string, unknown> = {};
	for (const key of keys) {
		if (!Object.hasOwn(record, key)) {
			continue;
		}
		const value = record[key];
		if (!isScalar(value)) {
			continue;
		}
		out[sectionTitleByKey(key)] = humanizeValueByKey(key, value);
	}
	return out;
}

function collectRawScalarMap(record: Record<string, unknown> | null): Record<string, unknown> {
	if (!record) {
		return {};
	}
	const out: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(record)) {
		if (isScalar(value)) {
			out[key] = value;
		}
	}
	return out;
}

function addConsumedKeys(target: Set<string>, keys: readonly string[]): void {
	for (const key of keys) {
		target.add(key);
	}
}

/** Строки состава: DTO свойств отдаёт объекты с синонимом, структура объекта — только имена. */
function asNamedRows(value: unknown): MetadataNamedRow[] {
	if (!Array.isArray(value)) {
		return [];
	}
	const out: MetadataNamedRow[] = [];
	for (const item of value) {
		if (typeof item === 'string') {
			const name = item.trim();
			if (name) {
				out.push({ name, synonym: '', comment: '' });
			}
			continue;
		}
		if (typeof item !== 'object' || item === null) {
			continue;
		}
		const record = item as Record<string, unknown>;
		const name = typeof record.name === 'string' ? record.name : '';
		if (!name) {
			continue;
		}
		out.push({
			name,
			...(record.type ? { type: record.type } : {}),
			synonym: typeof record.synonym === 'string' ? record.synonym : '',
			comment: typeof record.comment === 'string' ? record.comment : '',
		});
	}
	return out;
}

function asTabularRows(value: unknown): MetadataTabularSectionRow[] {
	if (!Array.isArray(value)) {
		return [];
	}
	const out: MetadataTabularSectionRow[] = [];
	for (const item of value) {
		if (typeof item !== 'object' || item === null) {
			continue;
		}
		const record = item as Record<string, unknown>;
		const name = typeof record.name === 'string' ? record.name : '';
		if (!name) {
			continue;
		}
		out.push({
			name,
			synonym: typeof record.synonym === 'string' ? record.synonym : '',
			comment: typeof record.comment === 'string' ? record.comment : '',
			attributes: asNamedRows(record.attributes),
		});
	}
	return out;
}

function mergeTabularSections(
	propsRowsValue: unknown,
	structureRowsValue: unknown
): MetadataTabularSectionRow[] {
	const propsRows = asTabularRows(propsRowsValue);
	const structureRows = asTabularRows(structureRowsValue);
	if (propsRows.length === 0) {
		return structureRows;
	}
	const structureByName = new Map<string, MetadataTabularSectionRow>(
		structureRows.map((row) => [row.name, row])
	);
	return propsRows.map((row) => {
		const fromStructure = structureByName.get(row.name);
		const attributes = fromStructure && fromStructure.attributes.length > 0 ? fromStructure.attributes : row.attributes;
		return { ...row, attributes };
	});
}

async function resolveSchemaFlag(params: OpenMetadataObjectPropertiesParams): Promise<string> {
	// Версия схемы описывает выгрузку конфигуратора; у проекта EDT её место
	// занимают схемы метамодели, и md-sparrow берёт их из своей сборки
	if (isEdtObjectFile(params.objectXmlFsPath)) {
		return '';
	}
	if (params.cfgPath) {
		return mdSparrowSchemaFlagFromConfigurationXml(params.cfgPath);
	}
	if (params.schemaFlag && params.schemaFlag.trim().length > 0) {
		return params.schemaFlag;
	}
	throw new Error('Не удалось определить схему XSD для чтения свойств объекта.');
}

export async function runMdSparrowJson<T>(
	runtime: Awaited<ReturnType<typeof ensureMdSparrowRuntime>>,
	params: MdSparrowParams,
	cwd: string
): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
	const res = await runMdSparrowParamsRead(runtime, params, { cwd });
	if (res.exitCode !== 0) {
		const errText = res.stderr.trim() || res.stdout.trim() || `код ${res.exitCode}`;
		return { ok: false, error: errText };
	}
	try {
		return { ok: true, value: JSON.parse(res.stdout.trim()) as T };
	} catch (e) {
		return { ok: false, error: `Некорректный JSON: ${e instanceof Error ? e.message : String(e)}` };
	}
}

/** Словари формата в рамках сеанса: набор констант меняется только вместе с версией формата. */
const enumDictionaryCache = new Map<string, MetadataEnumDictionary>();

/**
 * Ссылочные типы конфигурации: чем может быть реквизит.
 *
 * @param runtime - Рантайм md-sparrow
 * @param configurationXml - Файл конфигурации, из состава которой берутся типы
 * @param schema - Версия формата выгрузки
 * @param cwd - Рабочий каталог запуска
 * @returns Вид объекта -> тексты ссылочных типов; при ошибке пусто
 */
export async function readRefTypes(
	runtime: Awaited<ReturnType<typeof ensureMdSparrowRuntime>>,
	configurationXml: string,
	schema: string,
	cwd: string
): Promise<MetadataRefTypeDictionary> {
	if (!configurationXml) {
		// Внешние отчёты и обработки живут без конфигурации: ссылочных типов у них нет
		return {};
	}
	const source = { configurationXml, schemaVersion: schema };
	const [refs, defined] = await Promise.all([
		runMdSparrowJson<MetadataRefTypeDictionary>(runtime, { ...source, op: 'cf-list-ref-types' }, cwd),
		runMdSparrowJson<string[]>(runtime, { ...source, op: 'cf-list-child-objects', tag: 'DefinedType' }, cwd),
	]);
	if (!refs.ok) {
		log.warn(`ссылочные типы конфигурации: ${refs.error}`);
	}
	if (!defined.ok) {
		log.warn(`определяемые типы конфигурации: ${defined.error}`);
	}
	return {
		...(refs.ok ? refs.value : {}),
		...(defined.ok && defined.value.length ? { DefinedType: defined.value.map((name) => `cfg:DefinedType.${name}`) } : {}),
	};
}

/**
 * Подписи значений от md-sparrow: набор значений задаёт формат выгрузки, и разбираться в нём должна
 * библиотека формата. Пока библиотека не ответила, значение показывается как есть.
 */
let valueLabels: EnumValueLabels = {};

/** Читает подписи значений; они зависят от библиотеки, а не от версии формата. */
async function loadValueLabels(
	runtime: Awaited<ReturnType<typeof ensureMdSparrowRuntime>>,
	cwd: string
): Promise<void> {
	const res = await runMdSparrowJson<EnumValueLabels>(runtime, { op: 'cf-enum-labels' }, cwd);
	if (res.ok) {
		valueLabels = res.value;
		objectKindLabels = res.value.objectKinds ?? {};
	} else {
		log.warn(`подписи значений: ${res.error}`);
	}
}

/**
 * Допустимые значения перечислимых свойств для версии формата.
 * Если md-sparrow ответить не смог, словарь пустой: панель покажет варианты как в спеке.
 */
async function loadEnumDictionary(
	runtime: Awaited<ReturnType<typeof ensureMdSparrowRuntime>>,
	cwd: string,
	schema: string
): Promise<MetadataEnumDictionary> {
	const cacheKey = `${runtime.jarPath}|${schema}`;
	const cached = enumDictionaryCache.get(cacheKey);
	if (cached) {
		return cached;
	}
	const res = await runMdSparrowJson<MetadataEnumDictionary>(
		runtime,
		{ op: 'cf-md-object-enums', schemaVersion: schema },
		cwd
	);
	if (!res.ok) {
		log.warn(`словарь значений формата ${schema}: ${res.error}`);
		return {};
	}
	enumDictionaryCache.set(cacheKey, res.value);
	return res.value;
}

function isUnsupportedMdObjectError(errorText: string): boolean {
	const normalized = errorText.toLowerCase();
	return normalized.includes('unsupported metadataobject') || normalized.includes('unsupported metadata object');
}

function toUserFacingReadError(errorText: string): string {
	if (isUnsupportedMdObjectError(errorText)) {
		return 'Тип объекта пока не поддерживается для чтения всех свойств.';
	}
	return errorText;
}

function collectMetadataReadState(
	propsResult: Awaited<ReturnType<typeof runMdSparrowJson<MdObjectPropertiesDto>>>,
	structureResult: Awaited<ReturnType<typeof runMdSparrowJson<MdObjectStructureDto>>>
): {
	propsDto: MdObjectPropertiesDto | null;
	structureDto: MdObjectStructureDto | null;
	warnings: string[];
	fatalReason: string | null;
} {
	const warnings: string[] = [];
	const propsDto = propsResult.ok ? propsResult.value : null;
	const structureDto = structureResult.ok ? structureResult.value : null;
	const propsError = propsResult.ok ? '' : propsResult.error;
	const structureError = structureResult.ok ? '' : structureResult.error;

	if (!propsResult.ok) {
		const isUnsupportedProps = isUnsupportedMdObjectError(propsResult.error);
		if (!(isUnsupportedProps && structureDto)) {
			warnings.push(`Свойства объекта: ${toUserFacingReadError(propsResult.error).slice(0, ERR_PREVIEW)}`);
		}
	}

	if (!structureResult.ok) {
		// У вида без состава структура не читается по определению: свойства есть,
		// предупреждать не о чем
		const unsupported = isUnsupportedMdObjectError(structureResult.error);
		if (!(unsupported && propsDto)) {
			warnings.push(`Структура объекта: ${toUserFacingReadError(structureResult.error).slice(0, ERR_PREVIEW)}`);
		}
	}

	if (!propsDto && !structureDto) {
		const firstReason = propsError || structureError || 'Подробности в журнале.';
		return {
			propsDto,
			structureDto,
			warnings,
			fatalReason: toUserFacingReadError(firstReason).slice(0, ERR_PREVIEW),
		};
	}

	return {
		propsDto,
		structureDto,
		warnings,
		fatalReason: null,
	};
}

function makeListTab(id: string, title: string, list: string[]): MetadataPanelTab {
	return {
		id,
		title,
		count: list.length > 0 ? list.length : undefined,
		render: 'list',
		data: list,
	};
}

function buildNestedSectionTab(
	sectionKey: 'nestedSubsystems' | 'contentRefs',
	props: MdObjectPropertiesDto | null
): MetadataPanelTab {
	const raw = sectionKey === 'nestedSubsystems' ? props?.nestedSubsystems : props?.contentRefs;
	if (sectionKey === 'contentRefs') {
		const data = buildSubsystemContentTabData(raw);
		return {
			id: sectionKey,
			title: 'Состав',
			count: data.items.length > 0 ? data.items.length : undefined,
			render: 'subsystemContent',
			data,
		};
	}
	const list = toSortedRu(asStringList(raw));
	return makeListTab(sectionKey, 'Вложенные подсистемы', list);
}

function buildAttributesSectionTab(props: MdObjectPropertiesDto | null, structure: MdObjectStructureDto | null): MetadataPanelTab {
	const rows = props?.attributes ? asNamedRows(props.attributes) : asNamedRows(structure?.attributes);
	return {
		id: 'attributes',
		title: 'Реквизиты',
		count: rows.length > 0 ? rows.length : undefined,
		render: 'named',
		data: rows,
	};
}

function buildTabularSectionsSectionTab(
	props: MdObjectPropertiesDto | null,
	structure: MdObjectStructureDto | null
): MetadataPanelTab {
	const rows = mergeTabularSections(props?.tabularSections, structure?.tabularSections);
	return {
		id: 'tabularSections',
		title: 'Табличные части',
		count: rows.length > 0 ? rows.length : undefined,
		render: 'tabular',
		data: rows,
	};
}

function buildStructureSectionTab(sectionKey: MetadataObjectSectionSource, structure: MdObjectStructureDto | null): MetadataPanelTab {
	const structureRecord = isRecord(structure) ? structure : null;
	const list = toSortedRu(asStringList(structureRecord ? structureRecord[sectionKey] : undefined));
	return makeListTab(`section_${sectionKey}`, sectionTitleByKey(sectionKey), list);
}

function appendSectionTab(
	tabs: MetadataPanelTab[],
	sectionKey: PanelSectionKey,
	props: MdObjectPropertiesDto | null,
	structure: MdObjectStructureDto | null,
	includeWhenEmpty: boolean
): void {
	let tab: MetadataPanelTab;
	if (sectionKey === 'nestedSubsystems' || sectionKey === 'contentRefs') {
		tab = buildNestedSectionTab(sectionKey, props);
	} else if (sectionKey === 'attributes') {
		tab = buildAttributesSectionTab(props, structure);
	} else if (sectionKey === 'tabularSections') {
		tab = buildTabularSectionsSectionTab(props, structure);
	} else {
		tab = buildStructureSectionTab(sectionKey, structure);
	}

	const tabData = tab.data;
	const hasData = Array.isArray(tabData) ? tabData.length > 0 : Boolean(tabData);
	if (!includeWhenEmpty && !hasData) {
		return;
	}
	tabs.push(tab);
}

function buildProfileTabs(
	objectType: string,
	props: MdObjectPropertiesDto | null,
	structure: MdObjectStructureDto | null,
	editable?: MetadataPanelEditableModel
): MetadataPanelTab[] {
	const profile: MetadataObjectPropertyProfile = metadataObjectPropertyProfileByType(objectType);
	const tabs: MetadataPanelTab[] = [{ id: 'overview', title: 'Общее', render: 'overview' }];
	const propsRecord = isRecord(props) ? props : null;
	const rawScalars = collectRawScalarMap(propsRecord);
	const consumedScalarKeys = new Set<string>(['kind', 'internalName', 'synonym', 'comment', 'languageCode']);
	for (const tab of editable?.tabs ?? []) {
		for (const group of tab.groups) {
			addConsumedKeys(consumedScalarKeys, group.fields.map((field) => field.path));
		}
	}

	for (const group of profile.scalarGroups) {
		const data = collectScalarPropertiesByKeys(propsRecord, group.keys);
		addConsumedKeys(consumedScalarKeys, group.keys);
		tabs.push({
			id: group.id,
			title: group.title,
			render: 'kv',
			data,
		});
	}

	if (profile.includeAutoScalarGroup) {
		const autoKeys = Object.keys(rawScalars).filter((key) => !consumedScalarKeys.has(key));
		const autoData = collectScalarPropertiesByKeys(propsRecord, autoKeys);
		addConsumedKeys(consumedScalarKeys, autoKeys);
		if (Object.keys(autoData).length > 0) {
			tabs.push({
				id: 'objectProperties',
				title: 'Параметры объекта',
				render: 'kv',
				data: autoData,
			});
		}
	}

	const sections: PanelSectionKey[] = [
		...profile.structureSections,
		...(profile.specialSections ?? []),
	];
	for (const sectionKey of sections) {
		appendSectionTab(tabs, sectionKey, props, structure, true);
	}

	const unknownScalarData = profile.includeUnknownScalarTab
		? collectScalarPropertiesByKeys(
				propsRecord,
				Object.keys(rawScalars).filter((key) => !consumedScalarKeys.has(key))
			)
		: {};
	if (Object.keys(unknownScalarData).length > 0) {
		tabs.push({
			id: 'unknownScalarProperties',
			title: 'Прочее',
			render: 'kv',
			data: unknownScalarData,
		});
	}

	return tabs;
}

/**
 * Вкладки профиля, замещённые редактируемыми: обзор, реквизиты, табличные части
 * и все разделы состава - их рисуют структурные списки единой формы. Иначе
 * признаки учёта и перерасчёты оставались вкладками старого вида рядом с новыми.
 */
const TAB_IDS_REPLACED_BY_EDIT = new Set<string>([
	'overview',
	'attributes',
	'tabularSections',
	'nestedSubsystems',
	...Object.keys(METADATA_SECTION_TITLE_BY_SOURCE).map((source) => `section_${source}`),
]);

interface MetadataObjectDataContext {
	objectXmlPath: string;
	schema: string;
	internalName: string;
}

function isFileChildDescriptor(objectType: string): boolean {
	return objectType === 'Form' || objectType === 'Template';
}

function buildTabs(
	props: MdObjectPropertiesDto | null,
	structure: MdObjectStructureDto | null,
	objectType: string,
	editable?: MetadataPanelEditableModel,
	subsystems?: MetadataPanelSubsystemsModel,
	refContent?: MetadataPanelRefContentModel,
	commandInterface?: MetadataPanelCommandInterfaceModel,
	roleRights?: MetadataPanelRoleRightsModel,
	objectRights = false,
	dataContext?: MetadataObjectDataContext
): MetadataPanelTab[] {
	const profileTabs = buildProfileTabs(objectType, props, structure, editable).filter(
		// Дерево состава с флажками замещает вкладку-просмотр состава
		(tab) => !(refContent && tab.id === 'contentRefs')
	);
	const out = editable
		? [
				...editable.tabs.map((tab): MetadataPanelTab => ({ id: tab.id, title: tab.title, render: 'edit' })),
				...profileTabs.filter((tab) => !TAB_IDS_REPLACED_BY_EDIT.has(tab.id)),
			]
		: [...profileTabs];
	if (dataContext) {
		const dataTabs: MetadataPanelTab[] = [];
		if (CHARACTERISTIC_TYPES.has(objectType)) {
			dataTabs.push({ id: 'characteristics', title: 'Характеристики', render: 'characteristics' });
		}
		if (supportsAdditionalIndexes(objectType, dataContext.schema, dataContext.objectXmlPath)) {
			dataTabs.push({
				id: 'additionalIndexes',
				title: 'Дополнительные индексы',
				render: 'additionalIndexes',
				data: indexTables(structure, objectType + '.' + dataContext.internalName),
			});
		}
		const dataIndex = out.findIndex((tab) => tab.id === 'edit_data');
		const formsIndex = out.findIndex((tab) => tab.id === 'edit_forms' || tab.id === 'section_forms');
		out.splice(dataIndex >= 0 ? dataIndex + 1 : formsIndex >= 0 ? formsIndex : out.length, 0, ...dataTabs);
	}
	if (dataContext && props) {
		const links: MetadataPanelTab[] = [];
		if (objectType === 'Document') {
			links.push({ id: 'sequences', title: 'Последовательности', render: 'composition' },
				{ id: 'documentJournals', title: 'Журналы', render: 'composition' });
		} else if (['AccumulationRegister', 'AccountingRegister', 'CalculationRegister'].includes(objectType) ||
			objectType === 'InformationRegister') {
			links.push({ id: 'recorders', title: 'Регистраторы', render: 'composition' });
		}
		const forms = out.findIndex((tab) => tab.id === 'edit_forms' || tab.id === 'section_forms');
		out.splice(forms < 0 ? out.length : forms, 0, ...links);
	}
	if (subsystems && subsystems.nodes.length > 0) {
		// Как в конфигураторе: подсистемы сразу после «Основных»
		out.splice(Math.min(1, out.length), 0, { id: 'subsystems', title: 'Подсистемы', render: 'subsystems' });
	}
	if (dataContext && FUNCTIONAL_OPTION_TYPES.includes(objectType)) {
		const index = out.findIndex((tab) => tab.id === 'subsystems');
		out.splice(index >= 0 ? index + 1 : 1, 0, {
			id: 'functionalOptions',
			title: 'Функциональные опции',
			render: 'composition',
			data: compositionTargets(structure),
		});
	}
	if (refContent) {
		const index = objectType === 'FilterCriterion' ? out.findIndex((tab) => tab.id === 'edit_forms') : -1;
		out.splice(index < 0 ? out.length : index, 0, { id: 'refContent', title: refContent.title, render: 'refContent' });
	}
	if (commandInterface) {
		out.push({ id: 'commandInterface', title: 'Командный интерфейс', render: 'commandInterface' });
	}
	if (roleRights) {
		out.push({ id: 'roleRights', title: 'Права', render: 'roleRights' });
		if (roleRights.templates) {
			out.push({ id: 'roleTemplates', title: 'Шаблоны ограничений', render: 'roleTemplates' });
		}
	}
	if (objectRights) {
		// Права ролей панель запрашивает, когда вкладку открыли
		out.push({ id: 'objectRights', title: 'Права', render: 'objectRights', data: objectRightsCaptions(structure) });
	}
	if (props && PREDEFINED_KINDS.has(props.kind)) {
		out.push({
			id: 'predefined',
			title: props.kind === 'chartOfAccounts' ? 'Предопределенные счета' : 'Предопределенные данные',
			render: 'predefined',
		});
	}
	if (dataContext && EXCHANGE_TYPES.some((type) => type === objectType)) {
		out.push({ id: 'exchangePlans', title: 'Обмен данными', render: 'composition' });
	}
	return out;
}

/** Подпись табличной части и подписи её стандартных реквизитов. */
interface SectionCaptions {
	caption: string;
	standardAttributes: Record<string, string>;
}

/**
 * Подписи, которыми вкладка прав называет права подчинённых: стандартные реквизиты объекта,
 * его табличных частей и стандартных табличных частей.
 */
function objectRightsCaptions(structure: MdObjectStructureDto | null | undefined): {
	standardAttributes: Record<string, string>;
	tabularSections: Record<string, SectionCaptions>;
	standardTabularSections: Record<string, SectionCaptions>;
} {
	return {
		standardAttributes: structure?.standardAttributeSynonyms ?? {},
		tabularSections: sectionCaptions(structure?.tabularSections),
		standardTabularSections: sectionCaptions(structure?.standardTabularSections),
	};
}

function sectionCaptions(sections: unknown[] | undefined): Record<string, SectionCaptions> {
	const out: Record<string, SectionCaptions> = {};
	for (const section of sections ?? []) {
		if (!isRecord(section) || typeof section.name !== 'string' || !section.name) {
			continue;
		}
		out[section.name] = {
			caption: typeof section.synonym === 'string' ? section.synonym : '',
			standardAttributes: isRecord(section.standardAttributeSynonyms)
				? (section.standardAttributeSynonyms as Record<string, string>)
				: {},
		};
	}
	return out;
}

/** Есть ли у объекта права в ролях: виды с правами называет md-sparrow. */
function hasObjectRights(objectType: string, labels: EnumValueLabels = valueLabels): boolean {
	return (labels.rightsByKind?.[objectType]?.length ?? 0) > 0;
}

function rawNameList(value: unknown): string[] {
	if (!Array.isArray(value)) {
		return [];
	}
	const out: string[] = [];
	for (const item of value) {
		if (typeof item === 'string' && item.trim().length > 0) {
			out.push(item.trim());
		} else if (isRecord(item) && typeof item.name === 'string' && item.name.trim().length > 0) {
			out.push(item.name.trim());
		}
	}
	return Array.from(new Set(out));
}

/** Кандидаты для подбора в редактируемых списках (читаются из конфигурации). */
export interface MetadataEditCandidates {
	hasJobSchedule?: boolean;
	catalogNames: readonly string[];
	documentNames: readonly string[];
	numeratorNames: readonly string[];
	registerOptions: readonly MetadataEditOption[];
	/** Хранилища настроек конфигурации: кандидаты в хранилища вариантов и настроек отчёта. */
	settingsStorageNames: readonly string[];
	/** Регистры сведений: кандидаты в регистр адресации задачи. */
	informationRegisterNames: readonly string[];
	/** Задачи конфигурации: кандидаты в задачу бизнес-процесса. */
	taskNames: readonly string[];
	/** Планы видов характеристик: кандидаты в виды субконто плана счетов. */
	characteristicTypeNames: readonly string[];
	/** Планы видов расчёта: кандидаты в базовые виды расчёта. */
	calculationTypeNames: readonly string[];
	/** Общие формы конфигурации: их платформа тоже разрешает назначать основными формами. */
	commonFormNames: readonly string[];
	/** Параметры сеанса: кандидаты в текущего исполнителя задачи. */
	sessionParameterNames: readonly string[];
	/** Объекты, на основании которых платформа разрешает вводить: не только справочники и документы. */
	basedOnOptions: readonly MetadataEditOption[];
	/** Кандидаты ссылочных скаляров по имени свойства: хранение опции, план счетов регистра. */
	scalarRefOptions: Readonly<Record<string, readonly MetadataEditOption[]>>;
}

const EMPTY_CANDIDATES: MetadataEditCandidates = {
	catalogNames: [],
	documentNames: [],
	numeratorNames: [],
	registerOptions: [],
	settingsStorageNames: [],
	informationRegisterNames: [],
	taskNames: [],
	characteristicTypeNames: [],
	calculationTypeNames: [],
	commonFormNames: [],
	sessionParameterNames: [],
	basedOnOptions: [],
	scalarRefOptions: {},
};

/**
 * Модель редактирования: вкладки по спеке, но варианты перечислимых свойств - из словаря формата
 * (`cf-md-object-enums`). Своего списка констант расширение не держит: он бы разошёлся с форматом.
 */
function buildEditableModel(
	props: MdObjectPropertiesDto | null,
	structure: MdObjectStructureDto | null,
	internalName: string,
	candidates: MetadataEditCandidates = EMPTY_CANDIDATES,
	enums: MetadataEnumDictionary = {},
	origin?: MetadataPanelOriginModel
): MetadataPanelEditableModel | undefined {
	const model = buildEditableModelBySpec(props, structure, internalName, candidates);
	if (!model) {
		return undefined;
	}
	const unknown = findUnknownEnumValues(model.tabs, enums);
	if (unknown.length > 0) {
		log.warn(`панель свойств: значений нет в формате выгрузки: ${unknown.join(', ')}`);
	}
	// Макеты показываем у видов, у которых они бывают: у общего модуля их не заводят вовсе.
	const sections = METADATA_OBJECT_SECTION_SOURCES_BY_TYPE[objectTypeFromKind(props?.kind ?? '')] ?? [];
	const withTemplates = sections.includes('templates')
		? withTemplatesTab(model.tabs, rawNameList(structure?.templates))
		: model.tabs;
	const withEnums = applyEnumDictionary(normalizeTabLayout(withTemplates), enums, valueLabels);
	const withCurrent = ensureCurrentSelectValues(withEnums, props as unknown as Record<string, unknown>, valueLabels);
	const withLanguage = withEditLanguage(withCurrent, props?.languageCode, props?.localStringProperties);
	const tabs = withPropertyStates(
		withTabsForStructure(withLanguage, buildStructureLists(props, structure)),
		propertyStatesOf(props),
		extendableOf(props)
	);
	// Объект на поддержке без изменения показывается той же формой, но только на
	// просмотр: запись всё равно отклонит md-sparrow
	if (origin?.support === 'locked') {
		return { ...model, readonly: true, tabs: tabsAsReadonly(tabs) };
	}
	return { ...model, tabs };
}

/**
 * Язык в подписи многоязычного свойства.
 *
 * Синоним и представления хранятся по строке на язык, а правится тот, на котором
 * написана сама конфигурация. Когда он не русский, человек должен это видеть.
 * Какие свойства многоязычные, говорит md-sparrow: расширение не держит их список.
 */
export function withEditLanguage(
	tabs: readonly MetadataEditTabSpec[],
	languageCode?: string,
	localStringProperties?: readonly string[]
): readonly MetadataEditTabSpec[] {
	if (!languageCode || languageCode === 'ru' || !localStringProperties?.length) {
		return tabs;
	}
	const localized = new Set(localStringProperties);
	return tabs.map((tab) => ({
		...tab,
		groups: tab.groups.map((group) => ({
			...group,
			fields: group.fields.map((field) =>
				localized.has(field.path.slice(field.path.lastIndexOf('.') + 1))
					? { ...field, label: `${field.label} (${languageCode})` }
					: field
			),
		})),
	}));
}

/** Файл объекта в формате EDT: у выгрузки конфигуратора объект лежит в .xml. */
function isEdtObjectFile(objectPath: string): boolean {
	return formatOfFile(objectPath) === 'edt';
}

/** Принадлежность объекта: заимствованные приходят с ObjectBelonging = Adopted. */
function propsIsAdopted(props: MdObjectPropertiesDto | null): boolean {
	if (!props) {
		return false;
	}
	const raw = props as unknown as Record<string, unknown>;
	const holders = [raw.catalog, raw.document, simpleKindProps(props), isRecord(raw.scalars) ? raw.scalars : undefined];
	return holders.some(
		(holder) =>
			isRecord(holder) && isAdopted((holder as Record<string, unknown>).objectBelonging ?? holder.ObjectBelonging)
	);
}

/** Та же форма с полями без правки. */
function tabsAsReadonly(tabs: readonly MetadataEditTabSpec[]): MetadataEditTabSpec[] {
	return tabs.map((tab) => ({
		...tab,
		groups: tab.groups.map((group) => ({
			...group,
			fields: group.fields.map((field) => ({ ...field, readonly: true })),
		})),
	}));
}

/**
 * Достраивает вкладки, на которых живёт состав объекта: без вкладки редактору
 * состава некуда встать, а спека вида про состав не знает. Недостающая вкладка
 * вставляется по каноническому порядку.
 */
function withTabsForStructure(
	tabs: readonly MetadataEditTabSpec[],
	structureLists: MetadataPanelStructureLists
): MetadataEditTabSpec[] {
	const required = new Set(structureLists.lists.map((list) => list.tab));
	if (structureLists.supportsTabularSections || structureLists.tabularSections.length > 0) {
		required.add('edit_data');
	}
	const out = [...tabs];
	for (const { id, title } of TAB_ORDER) {
		if (!required.has(id) || out.some((tab) => tab.id === id)) {
			continue;
		}
		const canonIndex = TAB_ORDER.findIndex((tab) => tab.id === id);
		const later = out.findIndex(
			(tab) => TAB_ORDER.findIndex((canon) => canon.id === tab.id) > canonIndex
		);
		const empty: MetadataEditTabSpec = { id, title, groups: [] };
		if (later < 0) {
			out.push(empty);
		} else {
			out.splice(later, 0, empty);
		}
	}
	return out;
}

function buildEditableModelBySpec(
	props: MdObjectPropertiesDto | null,
	structure: MdObjectStructureDto | null,
	internalName: string,
	candidates: MetadataEditCandidates
): MetadataPanelEditableModel | undefined {
	if (!props) {
		return undefined;
	}
	if (props.kind === 'catalog' && isRecord(props.catalog)) {
		const catalog = props.catalog as Record<string, unknown>;
		return {
			props,
			tabs: buildCatalogEditTabs({
				internalName,
				formNames: rawNameList(structure?.forms),
				commandNames: rawNameList(structure?.commands),
				commonFormNames: candidates.commonFormNames,
				basedOnOptions: candidates.basedOnOptions,
				standardAttributeNames: rawNameList(structure?.standardAttributes),
				catalogNames: candidates.catalogNames,
				documentNames: candidates.documentNames,
				attributeNames: rawNameList(props.attributes),
				hasOwners: Array.isArray(catalog.owners) && catalog.owners.length > 0,
				hierarchical: catalog.hierarchical === true,
			}),
		};
	}
	if (props.kind === 'document' && isRecord(props.document)) {
		return {
			props,
			tabs: buildDocumentEditTabs({
				internalName,
				formNames: rawNameList(structure?.forms),
				commandNames: rawNameList(structure?.commands),
				commonFormNames: candidates.commonFormNames,
				basedOnOptions: candidates.basedOnOptions,
				standardAttributeNames: rawNameList(structure?.standardAttributes),
				catalogNames: candidates.catalogNames,
				documentNames: candidates.documentNames,
				attributeNames: rawNameList(props.attributes),
				numeratorNames: candidates.numeratorNames,
				registerOptions: candidates.registerOptions,
			}),
		};
	}
	const simpleTabs = buildSimpleEditableTabs(props, structure, internalName, candidates);
	if (simpleTabs) {
		return { props, tabs: simpleTabs };
	}
	return undefined;
}

/** Виды с плоским набором свойств: перечисление, константа, общий модуль. */
function buildSimpleEditableTabs(
	props: MdObjectPropertiesDto,
	structure: MdObjectStructureDto | null,
	internalName: string,
	candidates: MetadataEditCandidates = EMPTY_CANDIDATES
): MetadataEditTabSpec[] | undefined {
	if (!kindHasDedicatedSpec(props.kind ?? '')) {
		// Вид без выделенной спеки: общая форма из «Основных», скалярных свойств
		// вида и вкладок разделов состава
		const scalars = isRecord(props.scalars) ? props.scalars : undefined;
		const sections = genericSectionLists(props, structure);
		const scalarGroups = scalars
			? buildScalarGroups(
					scalars,
					props.scalarMeta ?? {},
					sectionTitleByKey,
					(property, value) => labelOf(valueLabels, property, value),
					scalarRefOptionsFor(props, sections, candidates)
				)
			: [];
		if (props.kind === 'subsystem' && props.explanations && typeof props.picture === 'string') {
			const languages = [...new Set([props.languageCode, ...props.languageCodes ?? [], ...Object.keys(props.explanations)])]
				.filter((code): code is string => !!code && /^[a-zA-Z0-9_-]+$/.test(code));
			scalarGroups.unshift({
				title: 'Основные',
				fields: [
					...languages.map((code) => ({
						path: 'explanations.' + code, control: 'textarea' as const,
						label: languages.length === 1 && code === 'ru' ? 'Пояснение' : 'Пояснение (' + code + ')',
					})),
					{ path: 'picture', label: 'Картинка', control: 'picture' },
				],
			});
		}
		const tabs = buildGenericEditTabs(objectTypeFromKind(props.kind ?? ''), sections, scalarGroups);
		if ((props.kind === 'filterCriterion' || props.kind === 'definedType') && props.valueType) {
			tabs.push({ id: 'edit_data', title: 'Данные', groups: [
				{ title: 'Данные', fields: [{ path: 'valueType', label: 'Тип', control: 'type' }] },
			] });
		}
		return tabs;
	}
	const kindProps = simpleKindProps(props);
	if (!kindProps) {
		// Спека у вида есть, а его свойства не прочитаны: остаётся просмотр
		return undefined;
	}

	const input = {
		internalName,
		formNames: rawNameList(structure?.forms),
		commandNames: rawNameList(structure?.commands),
		commonFormNames: candidates.commonFormNames,
		basedOnOptions: candidates.basedOnOptions,
		standardAttributeNames: rawNameList(structure?.standardAttributes),
	};
	switch (props.kind) {
		case 'enum':
			return buildEnumEditTabs(input);
		case 'constant':
			return buildConstantEditTabs(input);
		case 'commonModule':
			return buildCommonModuleEditTabs(kindProps.clientSpecified === true || kindProps.client === true);
		case 'sessionParameter':
			return buildSessionParameterEditTabs();
		case 'documentNumerator':
			return buildDocumentNumeratorEditTabs();
		case 'eventSubscription':
			return buildEventSubscriptionEditTabs();
		case 'scheduledJob':
			return buildScheduledJobEditTabs(candidates.hasJobSchedule);
		case 'commonCommand':
			return buildCommonCommandEditTabs();
		case 'commonAttribute':
			return buildCommonAttributeEditTabs();
		case 'commonPicture':
			return buildCommonPictureEditTabs();
		case 'role':
			return buildRoleEditTabs();
		case 'externalDataSource':
			return buildExternalDataSourceEditTabs();
		case 'report':
			return buildReportEditTabs({
				...input,
				report: true,
				templateNames: rawNameList(structure?.templates),
				analyticsTemplateNames: typeof kindProps.mainAnalyticsSystemSchema === 'string'
					? rawNameList(structure?.templates?.filter(item =>
						item.templateType === 'ANALYTICS_SYSTEM_SCHEMA'))
					: undefined,
				settingsStorageNames: candidates.settingsStorageNames,
			});
		case 'dataProcessor':
			return buildReportEditTabs({ ...input, report: false });
		case 'documentJournal':
			return buildDocumentJournalEditTabs({ ...input, documentNames: candidates.documentNames });
		case 'task':
			return buildTaskEditTabs({
				...input,
				attributeNames: rawNameList(props.attributes),
				addressingAttributeNames: rawNameList(structure?.addressingAttributes),
				informationRegisterNames: candidates.informationRegisterNames,
				sessionParameterNames: candidates.sessionParameterNames,
				catalogNames: candidates.catalogNames,
				documentNames: candidates.documentNames,
			});
		case 'businessProcess':
			return buildBusinessProcessEditTabs({
				...input,
				attributeNames: rawNameList(props.attributes),
				taskNames: candidates.taskNames,
				catalogNames: candidates.catalogNames,
				documentNames: candidates.documentNames,
			});
		case 'chartOfCalculationTypes':
			return buildChartOfCalculationTypesEditTabs({
				...input,
				attributeNames: rawNameList(props.attributes),
				calculationTypeNames: candidates.calculationTypeNames,
				catalogNames: candidates.catalogNames,
				documentNames: candidates.documentNames,
			});
		case 'chartOfAccounts':
			return buildChartOfAccountsEditTabs({
				...input,
				attributeNames: rawNameList(props.attributes),
				characteristicTypeNames: candidates.characteristicTypeNames,
				catalogNames: candidates.catalogNames,
				documentNames: candidates.documentNames,
			});
		case 'chartOfCharacteristicTypes':
			return buildChartOfCharacteristicTypesEditTabs({
				...input,
				attributeNames: rawNameList(props.attributes),
				catalogNames: candidates.catalogNames,
				documentNames: candidates.documentNames,
			});
		case 'exchangePlan':
			return buildExchangePlanEditTabs({
				...input,
				attributeNames: rawNameList(props.attributes),
				catalogNames: candidates.catalogNames,
				documentNames: candidates.documentNames,
			});
		case 'informationRegister':
			return buildRegisterEditTabs({ ...input, information: true });
		case 'accumulationRegister':
			return buildRegisterEditTabs({ ...input, information: false });
		default:
			// У вида без своей спеки форма та же, что у остальных: «Основные»
			// плюс вкладка на каждый раздел состава этого вида. Синоним и
			// комментарий пишет общий путь cf-md-object-set.
			return buildGenericEditTabs(objectTypeFromKind(props.kind ?? ''), genericSectionLists(props, structure));
	}
}

/**
 * Списки имён по разделам: из структуры, а где её нет - из свойств объекта.
 *
 * Структура читается отдельной операцией и поддерживает не каждый вид, поэтому
 * состав, который есть в самих свойствах (измерения, ресурсы, операции), берётся
 * оттуда как запасной источник.
 */
function genericSectionLists(
	props: MdObjectPropertiesDto | null,
	structure: MdObjectStructureDto | null
): GenericSectionLists {
	const record = (value: unknown): readonly string[] => rawNameList(value as never);
	const pick = (fromStructure: unknown, fromProps: unknown): readonly string[] => {
		const names = record(fromStructure);
		return names.length > 0 ? names : record(fromProps);
	};
	const p = props as unknown as Record<string, unknown> | null;
	return {
		attributes: pick(structure?.attributes, p?.attributes),
		tabularSections: pick(structure?.tabularSections, p?.tabularSections),
		forms: record(structure?.forms),
		commands: pick(structure?.commands, p?.commands),
		values: pick(structure?.values, p?.enumValues),
		columns: pick(structure?.columns, p?.columns),
		accountingFlags: pick(structure?.accountingFlags, p?.accountingFlags),
		extDimensionAccountingFlags: pick(structure?.extDimensionAccountingFlags, p?.extDimensionAccountingFlags),
		dimensions: pick(structure?.dimensions, p?.dimensions),
		resources: pick(structure?.resources, p?.resources),
		recalculations: pick(structure?.recalculations, p?.recalculations),
		addressingAttributes: pick(structure?.addressingAttributes, p?.addressingAttributes),
		operations: pick(structure?.operations, p?.operations),
		urlTemplates: pick(structure?.urlTemplates, p?.urlTemplates),
		channels: pick(structure?.channels, p?.channels),
		tables: pick(structure?.tables, p?.tables),
		cubes: pick(structure?.cubes, p?.cubes),
		functions: pick(structure?.functions, p?.functions),
	};
}


/** Формы в ссылочных свойствах пишутся полным именем: `Вид.Объект.Form.Форма`. */
const FORM_REF_SCALARS: readonly string[] = [
	'DefaultForm',
	'AuxiliaryForm',
	'DefaultListForm',
	'AuxiliaryListForm',
	'DefaultLoadForm',
	'AuxiliaryLoadForm',
	'DefaultSaveForm',
	'AuxiliarySaveForm',
];

/**
 * Кандидаты ссылочных скаляров: из конфигурации приходят константы и планы,
 * формы берутся у самого объекта, общие формы платформа тоже разрешает.
 */
function scalarRefOptionsFor(
	props: MdObjectPropertiesDto,
	sections: GenericSectionLists,
	candidates: MetadataEditCandidates
): Record<string, readonly MetadataEditOption[]> {
	const out: Record<string, readonly MetadataEditOption[]> = { ...candidates.scalarRefOptions };
	const meta = props.scalarMeta ?? {};
	const wantsForms = FORM_REF_SCALARS.some((name) => name in meta);
	if (!wantsForms) {
		return out;
	}
	const formOptions = objectFormOptions(
		objectTypeFromKind(props.kind ?? ''),
		props.internalName ?? '',
		sections.forms ?? [],
		candidates.commonFormNames
	);
	for (const name of FORM_REF_SCALARS) {
		if (name in meta && !(name in out)) {
			out[name] = formOptions;
		}
	}
	return out;
}

/** У вида есть своя спека вкладок: свойства без неё показываются только просмотром. */
function kindHasDedicatedSpec(kind: string): boolean {
	return kind === 'catalog' || kind === 'document' || SIMPLE_SPEC_KINDS.has(kind);
}

/** Виды, которые разбирает buildSimpleEditableTabs. */
const SIMPLE_SPEC_KINDS = new Set([
	'enum',
	'constant',
	'commonModule',
	'report',
	'dataProcessor',
	'documentJournal',
	'exchangePlan',
	'chartOfCharacteristicTypes',
	'task',
	'chartOfAccounts',
	'chartOfCalculationTypes',
	'businessProcess',
	'informationRegister',
	'accumulationRegister',
	'sessionParameter',
	'documentNumerator',
	'eventSubscription',
	'scheduledJob',
	'commonCommand',
	'commonAttribute',
	'commonPicture',
	'role',
	'externalDataSource',
]);

function simpleKindProps(props: MdObjectPropertiesDto): Record<string, unknown> | undefined {
	const raw = props as unknown as Record<string, unknown>;
	const byKind: Record<string, unknown> = {
		enum: raw.enumeration,
		constant: raw.constant,
		commonModule: raw.commonModule,
		report: raw.report,
		dataProcessor: raw.report,
		documentJournal: raw.documentJournal,
		exchangePlan: raw.exchangePlan,
		chartOfCharacteristicTypes: raw.chartOfCharacteristicTypes,
		task: raw.task,
		chartOfAccounts: raw.chartOfAccounts,
		chartOfCalculationTypes: raw.chartOfCalculationTypes,
		businessProcess: raw.businessProcess,
		informationRegister: raw.register,
		accumulationRegister: raw.register,
		sessionParameter: raw.sessionParameter,
		documentNumerator: raw.documentNumerator,
		eventSubscription: raw.eventSubscription,
		scheduledJob: raw.scheduledJob,
		commonCommand: raw.commonCommand,
		commonAttribute: raw.commonAttribute,
		commonPicture: raw.commonPicture,
		role: raw.role,
		externalDataSource: raw.externalDataSource,
	};
	const value = props.kind ? byKind[props.kind] : undefined;
	return isRecord(value) ? (value as Record<string, unknown>) : undefined;
}

/**
 * Тестовый хелпер построения вкладок без запуска webview.
 */
export function buildMetadataObjectPropertiesTabsForTest(
	objectType: string,
	props: unknown,
	structure: unknown,
	labels: EnumValueLabels = {},
	dataSource?: Omit<MetadataObjectDataContext, 'internalName'>
): MetadataPanelTab[] {
	const normalizedType = normalizeObjectType(objectType);
	const propsDto = isRecord(props) ? (props as unknown as MdObjectPropertiesDto) : null;
	const structureDto = isRecord(structure) ? (structure as unknown as MdObjectStructureDto) : null;
	const editable = buildEditableModel(propsDto, structureDto, propsDto?.internalName ?? '');
	return buildTabs(
		propsDto,
		structureDto,
		normalizedType,
		editable,
		undefined,
		undefined,
		undefined,
		undefined,
		hasObjectRights(normalizedType, labels),
		dataSource && { ...dataSource, internalName: propsDto?.internalName ?? '' }
	);
}

function buildViewModel(
	params: OpenMetadataObjectPropertiesParams,
	props: MdObjectPropertiesDto | null,
	structure: MdObjectStructureDto | null,
	warnings: string[],
	candidates: MetadataEditCandidates = EMPTY_CANDIDATES,
	enums: MetadataEnumDictionary = {},
	subsystems?: MetadataPanelSubsystemsModel,
	refContent?: MetadataPanelRefContentModel,
	commandInterface?: MetadataPanelCommandInterfaceModel,
	roleRights?: MetadataPanelRoleRightsModel,
	origin?: MetadataPanelOriginModel,
	schema = '',
	inheritance?: ObjectPropertyInheritance
): MetadataPanelViewModel {
	const declaredObjectType = normalizeObjectType(params.objectType ?? '');
	const internalName = props?.internalName || structure?.internalName || path.parse(params.objectXmlFsPath).name;
	const objectKind = props?.kind || structure?.kind || declaredObjectType || 'object';
	const objectType = declaredObjectType || normalizeObjectType(objectTypeFromKind(objectKind));
	const editable = buildEditableModel(props, structure, internalName, candidates, enums, origin);
	if (editable && inheritance) {
		Object.assign(editable, projectInheritedProperties(editable.props, editable.tabs, inheritance, editable.readonly));
	}
	const structureLists = editable ? buildStructureLists(props, structure) : undefined;
	if (editable?.readonly && structureLists) {
		for (const list of structureLists.lists) {
			list.editable = false;
		}
	}
	const configured = Boolean(params.cfgPath && props);
	const tabs = buildTabs(
		props,
		structure,
		objectType,
		editable,
		subsystems,
		refContent,
		commandInterface,
		roleRights,
		hasObjectRights(objectType),
		configured ? { objectXmlPath: params.objectXmlFsPath, schema, internalName } : undefined
	);
	const commonAttributes = configured && supportsCommonAttributes(objectType) &&
		tabs.some((tab) => tab.id === 'edit_data');
	return {
		objectKind,
		objectKindLabel: kindLabel(objectKind, objectType),
		objectType,
		internalName,
		synonym: props?.synonym ?? '',
		comment: props?.comment ?? '',
		objectXmlPath: params.objectXmlFsPath,
		warnings,
		tabs,
		commonAttributes,
		standardAttributes: tabs.some((tab) => tab.id === 'edit_data') &&
			Object.keys(structure?.standardAttributeSynonyms ?? {}).length > 0,
		editable,
		structureLists,
		subsystems,
		refContent,
		commandInterface,
		roleRights,
		initialTabId: params.initialTabId,
		origin,
		labels: {
			rights: valueLabels.rights ?? {},
			rightsByKind: objectKind === 'role' ? valueLabels.rightsByKind : undefined,
			requiresByKind: objectKind === 'role' ? valueLabels.requiresByKind : undefined,
			commandGroups: valueLabels.commandGroups ?? {},
			objectStandardCommands: valueLabels.objectStandardCommands ?? {},
			objectKinds: objectKindLabels,
		},
	};
}

/** Тестовый хелпер редактируемой модели без запуска webview. */
export function buildMetadataObjectPropertiesEditableForTest(
	objectType: string,
	props: unknown,
	structure: unknown,
	candidates?: Partial<MetadataEditCandidates>,
	support?: MetadataPanelOriginModel['support']
): MetadataPanelEditableModel | undefined {
	const propsDto = isRecord(props) ? (props as unknown as MdObjectPropertiesDto) : null;
	const structureDto = isRecord(structure) ? (structure as unknown as MdObjectStructureDto) : null;
	return buildEditableModel(
		propsDto,
		structureDto,
		propsDto?.internalName ?? '',
		{ ...EMPTY_CANDIDATES, ...candidates },
		{},
		{ adopted: false, support }
	);
}

/** Тестовый хелпер: списки структуры без запуска webview. */
export function buildStructureListsForTest(props: unknown, structure: unknown): MetadataPanelStructureLists {
	return buildStructureLists(
		isRecord(props) ? (props as unknown as MdObjectPropertiesDto) : null,
		isRecord(structure) ? (structure as unknown as MdObjectStructureDto) : null
	);
}


function buildStructureLists(
	props: MdObjectPropertiesDto | null,
	structure: MdObjectStructureDto | null
): MetadataPanelStructureLists {
	const sections = METADATA_OBJECT_SECTION_SOURCES_BY_TYPE[objectTypeFromKind(props?.kind ?? '')] ?? [];
	const raw = props as unknown as Record<string, unknown> | null;
	const structureRecord = structure as unknown as Record<string, unknown> | null;
	const lists: MetadataPanelStructureList[] = [];
	if (props?.kind === 'subsystem' && asNamedRows(props.nestedSubsystems).length > 0) {
		// Вложенные подсистемы создаются в дереве: панель их показывает тем же
		// видом, что остальные разделы состава
		lists.push({
			key: 'nestedSubsystems',
			tab: 'edit_main',
			title: 'Вложенные подсистемы',
			addLabel: '',
			editable: false,
			rows: asNamedRows(props.nestedSubsystems),
		});
	}
	for (const source of sections) {
		const meta = STRUCT_LIST_BY_SOURCE[source];
		if (!meta) {
			continue;
		}
		// Значения перечисления в свойствах лежат под своим именем
		const propsKey = source === 'values' ? 'enumValues' : source;
		const own = asNamedRows(raw?.[propsKey]);
		const rows = own.length > 0 ? own : asNamedRows(structureRecord?.[source]);
		lists.push({
			key: propsKey,
			tab: meta.tab,
			title: METADATA_SECTION_TITLE_BY_SOURCE[source],
			addLabel: meta.addLabel ?? '',
			editable: meta.addLabel !== undefined,
			rows,
		});
	}
	const supportsTabularSections = sections.includes('tabularSections');
	if (propsIsAdopted(props)) {
		// Состав заимствованного смотрят, но не правят: табличные части списком
		const roLists = lists.map((list) => ({ ...list, addLabel: '', editable: false }));
		if (supportsTabularSections) {
			roLists.push({
				key: 'tabularSections',
				tab: 'edit_data',
				title: 'Табличные части',
				addLabel: '',
				editable: false,
				rows: asNamedRows(props?.tabularSections ?? structure?.tabularSections),
			});
		}
		return { lists: roLists, tabularSections: [], supportsTabularSections: false };
	}
	return {
		lists,
		tabularSections: supportsTabularSections
			? mergeTabularSections(props?.tabularSections, structure?.tabularSections)
			: [],
		supportsTabularSections,
	};
}

/**
 * Раздел состава на панели: вкладка и подпись кнопки добавления.
 *
 * Кнопка есть только у разделов, которые md-sparrow умеет менять; остальные
 * показываются списком. Формы и макеты живут своими вкладками, табличные
 * части - своим блоком, поэтому их здесь нет.
 */
const STRUCT_LIST_BY_SOURCE: Partial<
	Record<MetadataObjectSectionSource, { readonly tab: string; readonly addLabel?: string }>
> = {
	addressingAttributes: { tab: 'edit_data' },
	dimensions: { tab: 'edit_data', addLabel: '+ Измерение…' },
	resources: { tab: 'edit_data', addLabel: '+ Ресурс…' },
	attributes: { tab: 'edit_data', addLabel: '+ Реквизит…' },
	values: { tab: 'edit_data', addLabel: '+ Значение…' },
	commands: { tab: 'edit_commands', addLabel: '+ Команда…' },
	columns: { tab: 'edit_data' },
	accountingFlags: { tab: 'edit_data', addLabel: '+ Признак…' },
	extDimensionAccountingFlags: { tab: 'edit_data', addLabel: '+ Признак субконто…' },
	recalculations: { tab: 'edit_data' },
	operations: { tab: 'edit_data' },
	urlTemplates: { tab: 'edit_data' },
	channels: { tab: 'edit_data' },
	tables: { tab: 'edit_data' },
	cubes: { tab: 'edit_data' },
	functions: { tab: 'edit_data' },
};

/** Файл расписания по описанию регламентного задания. */
export function jobScheduleFile(file: string): string {
	const directory = objectDirectoryOf(file);
	return formatOfFile(file) === 'edt' ? path.join(directory, 'Schedule.schedule') : path.join(directory, 'Ext', 'Schedule.xml');
}

async function withScheduleCandidates(
	runtime: Awaited<ReturnType<typeof ensureMdSparrowRuntime>>,
	params: OpenMetadataObjectPropertiesParams,
	schema: string,
	props: MdObjectPropertiesDto | null,
	candidates: MetadataEditCandidates
): Promise<MetadataEditCandidates> {
	if (props?.kind === 'scheduledJob') {
		return { ...candidates, hasJobSchedule: await fileExists(jobScheduleFile(params.objectXmlFsPath)) };
	}

	// У регистра расчёта дата выбирается из измерений регистра-графика, значение из его ресурсов.
	const schedule = props?.kind === 'calculationRegister' ? props.scalars?.Schedule : undefined;
	const match = typeof schedule === 'string' ? /^InformationRegister\.([\wА-ЯЁа-яё]+)$/.exec(schedule) : null;
	if (!match || !params.cfgPath) {
		return candidates;
	}
	const registerXml = path.join(path.dirname(params.cfgPath), 'InformationRegisters', `${match[1]}.xml`);
	const res = await runMdSparrowJson<MdObjectStructureDto>(
		runtime,
		{ op: 'cf-md-object-structure-get', objectXml: registerXml, schemaVersion: schema },
		params.cwd
	);
	if (!res.ok) {
		log.warn(`поля графика: ${res.error.slice(0, ERR_PREVIEW)}`);
		return candidates;
	}
	const options = (names: readonly string[], tag: string): MetadataEditOption[] =>
		names.map((name) => ({ value: `${schedule}.${tag}.${name}`, label: name }));
	return {
		...candidates,
		scalarRefOptions: {
			...candidates.scalarRefOptions,
			ScheduleDate: options(rawNameList(res.value.dimensions), 'Dimension'),
			ScheduleValue: options(rawNameList(res.value.resources), 'Resource'),
		},
	};
}

/** Секция состава вида: где ссылки лежат в DTO и какие виды объектов предлагать. */
interface RefContentSectionSpec {
	readonly key: string;
	readonly title: string;
	/** Виды объектов секции; null - весь состав конфигурации. */
	readonly tags: readonly string[] | null;
	/** Предлагать ли подсистемы: в составе опции они отмечаются, в составе подсистемы - нет. */
	readonly subsystems?: boolean;
	readonly modes?: Omit<MetadataPanelRefContentModes, 'byRef'>;
}

/** Виды, состав которых правится деревом с флажками. */
const REF_CONTENT_BY_KIND: Readonly<Record<string, { title: string; sections: readonly RefContentSectionSpec[] }>> = {
	functionalOption: {
		title: 'Состав',
		sections: [{ key: 'contentRefs', title: 'Состав', tags: FUNCTIONAL_OPTION_TYPES, subsystems: true }],
	},
	functionalOptionsParameter: {
		title: 'Использование',
		sections: [{ key: 'contentRefs', title: 'Использование', tags: null, subsystems: true }],
	},
	subsystem: {
		title: 'Состав',
		sections: [{ key: 'contentRefs', title: 'Состав', tags: null }],
	},
	// Кандидаты зависят от выбранного типа. Загружаем их при первом открытии состава.
	filterCriterion: {
		title: 'Состав',
		sections: [{ key: 'contentRefs', title: 'Состав', tags: [] }],
	},
	exchangePlan: {
		title: 'Состав',
		sections: [
			{
				key: 'exchangeContent',
				title: 'Состав',
				tags: EXCHANGE_TYPES,
				modes: {
					options: [
						{ value: 'Allow', label: 'Разрешить' },
						{ value: 'Deny', label: 'Запретить' },
					],
					defaultValue: 'Deny',
				},
			},
		],
	},
	commonAttribute: {
		title: 'Состав',
		sections: [
			{
				key: 'contentMembers',
				title: 'Состав',
				tags: COMMON_ATTRIBUTE_TYPES,
				modes: {
					options: [
						{ value: 'AUTO', label: 'Авто' },
						{ value: 'USE', label: 'Использовать' },
						{ value: 'DONT_USE', label: 'Не использовать' },
					],
					defaultValue: 'USE',
				},
			},
		],
	},
	sequence: {
		title: 'Состав',
		sections: [
			{ key: 'documents', title: 'Входящие документы', tags: ['Document'] },
			{
				key: 'registerRecords',
				title: 'Движения регистров',
				tags: ['AccumulationRegister', 'AccountingRegister', 'CalculationRegister', 'InformationRegister'],
			},
		],
	},
};

/**
 * Дерево состава объекта: весь состав конфигурации одним чтением, отмечено то,
 * что уже входит. Ссылки на реквизиты показываются отдельно.
 */
async function loadRefContentModel(
	runtime: Awaited<ReturnType<typeof ensureMdSparrowRuntime>>,
	params: OpenMetadataObjectPropertiesParams,
	schema: string,
	props: MdObjectPropertiesDto | null
): Promise<MetadataPanelRefContentModel | undefined> {
	const spec = props?.kind ? REF_CONTENT_BY_KIND[props.kind] : undefined;
	if (!spec || !params.cfgPath) {
		return undefined;
	}
	const res = await runMdSparrowJson<Record<string, string[]>>(
		runtime,
		{ op: 'cf-list-all-child-objects', configurationXml: params.cfgPath, schemaVersion: schema },
		params.cwd
	);
	if (!res.ok) {
		log.warn(`состав конфигурации: ${res.error.slice(0, ERR_PREVIEW)}`);
		return undefined;
	}
	const raw = props as unknown as Record<string, unknown>;
	const sections: MetadataPanelRefContentSection[] = [];
	for (const section of spec.sections) {
		let rawRefs: unknown = raw[section.key];
		if (section.key === 'exchangeContent') {
			// Состав плана обмена лежит отдельным файлом и читается своей операцией
			const membersRes = await runMdSparrowJson<Array<{ ref: string; mode: string }>>(
				runtime,
				{ op: 'cf-md-exchange-plan-content-get', objectXml: params.objectXmlFsPath, schemaVersion: schema },
				params.cwd
			);
			if (!membersRes.ok) {
				log.warn(`состав плана обмена: ${membersRes.error.slice(0, ERR_PREVIEW)}`);
				continue;
			}
			rawRefs = membersRes.value;
		}
		sections.push(buildRefContentSection(section, res.value, rawRefs, params.metadataTypeOrder));
	}
	if (sections.length === 0) {
		return undefined;
	}
	return { title: spec.title, sections };
}

function buildRefContentSection(
	spec: RefContentSectionSpec,
	allObjects: Record<string, string[]>,
	rawRefs: unknown,
	metadataTypeOrder: readonly string[] = []
): MetadataPanelRefContentSection {
	// Состав с режимами приходит объектами {ref, mode}: ссылки и режимы врозь
	const members = Array.isArray(rawRefs)
		? rawRefs.filter(isRecord).filter((item) => typeof item.ref === 'string')
		: [];
	const modeByRef: Record<string, string> = {};
	for (const member of members) {
		modeByRef[String(member.ref)] = typeof member.mode === 'string' ? member.mode : '';
	}
	const refs = Array.isArray(rawRefs)
		? rawRefs.map((item) => (isRecord(item) ? String(item.ref ?? '') : String(item))).filter(Boolean)
		: [];
	const groups: MetadataPanelRefContentGroup[] = [];
	// Виды, ещё не попавшие в дерево, тоже доступны для выбора.
	for (const tag of new Set([...metadataTypeOrder, ...Object.keys(allObjects)])) {
		const names = allObjects[tag];
		if (!Array.isArray(names) || names.length === 0 || tag === 'Subsystem') {
			continue;
		}
		if (spec.tags && !spec.tags.includes(tag)) {
			continue;
		}
		groups.push({ tag, label: kindLabel('', tag), names: names.map(String) });
	}
	// Подсистемы в составе опции тоже отмечаются: конфигуратор кладёт их в раздел «Общие»
	const subsystems = allObjects.Subsystem;
	if (spec.subsystems && Array.isArray(subsystems) && subsystems.length > 0) {
		groups.unshift({ tag: 'Subsystem', label: 'Подсистема', names: subsystems.map(String) });
	}
	const known = new Set(groups.flatMap((group) => group.names.map((name) => `${group.tag}.${name}`)));
	return {
		key: spec.key,
		title: spec.title,
		refs,
		groups,
		extras: refs.filter((ref) => !known.has(ref)),
		modes: spec.modes ? { ...spec.modes, byRef: modeByRef } : undefined,
	};
}

/** Тестовый хелпер секции состава: без чтения конфигурации. */
export function buildRefContentSectionsForTest(
	kind: string,
	props: unknown,
	allObjects: Record<string, string[]>,
	metadataTypeOrder?: readonly string[]
): MetadataPanelRefContentSection[] | undefined {
	const spec = REF_CONTENT_BY_KIND[kind];
	if (!spec) {
		return undefined;
	}
	const raw = isRecord(props) ? props : {};
	return spec.sections.map((section) => buildRefContentSection(section, allObjects, raw[section.key], metadataTypeOrder));
}

interface CommandVisibilityEntry {
	command: string;
	value: string;
	roles?: Array<{ role: string; value: string }>;
}

interface CommandDefault {
	command: string;
	presentation?: string;
	group: string;
	common: boolean;
}

interface SubsystemCommands {
	visibility: CommandVisibilityEntry[];
	placement: Array<{ command: string; value: string; place?: string }>;
	order: Array<{ command: string; value: string }>;
	subsystemsOrder: string[];
	groupsOrder: string[];
	contentCommands: string[];
	commandDefaults?: CommandDefault[];
	allowedCommands?: string[];
}

/** Отдельный файл, который меняет вкладка командного интерфейса подсистемы. */
export function commandInterfaceFile(owner: string): string {
	const directory = objectDirectoryOf(owner);
	return formatOfFile(owner) === 'edt'
		? path.join(directory, 'CommandInterface.cmi')
		: path.join(directory, 'Ext', 'CommandInterface.xml');
}

/** Проверяет версию, с которой составили списки команд в открытой панели. */
export async function commandInterfaceWriteConflict(owner: string, watch?: MetadataFileWatch): Promise<string | undefined> {
	if (await watch?.isCurrent()) {
		return undefined;
	}
	return isMetadataFileDirty(commandInterfaceFile(owner))
		? 'Сохраните или отмените правки в файле командного интерфейса.'
		: 'Командный интерфейс изменился. Перечитайте свойства.';
}

function readCommandInterface(
	runtime: Awaited<ReturnType<typeof ensureMdSparrowRuntime>>,
	params: OpenMetadataObjectPropertiesParams,
	schema: string,
	roles?: string[]
) {
	return runMdSparrowJson<SubsystemCommands>(
		runtime,
		{ op: 'cf-md-subsystem-command-interface-get', objectXml: params.objectXmlFsPath, schemaVersion: schema, roles },
		params.cwd
	);
}

async function loadCommandInterfaceModel(
	runtime: Awaited<ReturnType<typeof ensureMdSparrowRuntime>>,
	params: OpenMetadataObjectPropertiesParams,
	schema: string,
	props: MdObjectPropertiesDto | null
): Promise<MetadataPanelCommandInterfaceModel | undefined> {
	if (props?.kind !== 'subsystem') {
		return undefined;
	}
	const res = await readCommandInterface(runtime, params, schema);
	if (!res.ok) {
		log.warn(`командный интерфейс: ${res.error.slice(0, ERR_PREVIEW)}`);
		return undefined;
	}
	return buildSubsystemCommands(res.value);
}

/** Настройки изменяют автоматический состав. В файле могут остаться команды удалённых объектов. */
export function buildSubsystemCommands(data: SubsystemCommands): MetadataPanelCommandInterfaceModel {
	const defaults: CommandDefault[] = data.commandDefaults ?? data.contentCommands.map((command) =>
		({ command, group: 'NavigationPanelOrdinary', common: false }));
	const automatic = new Map(defaults.map((row) => [row.command, row]));
	const saved = new Map(data.visibility.map((row) => [row.command, row]));
	const groups = new Map([...data.order, ...data.placement].map((row) => [row.command, row.value]));
	const commands = new Set([...automatic.keys(), ...groups.keys(), ...saved.keys()]);
	const visibility = [...commands].map((command) => {
		const item = automatic.get(command);
		const entry = saved.get(command);
		return {
			command,
			presentation: item?.presentation,
			group: groups.get(command) || item?.group || '',
			common: entry ? entry.value === 'true' : item?.common ?? false,
			roles: entry?.roles ?? [],
			outside: data.commandDefaults !== undefined && !item,
		};
	});
	return {
		visibility,
		placement: data.placement.map(({ command, value, place }) => ({ command, group: value, place: place ?? '' })),
		order: data.order.map(({ command, value }) => ({ command, group: value })),
		subsystemsOrder: data.subsystemsOrder,
		groupsOrder: data.groupsOrder,
	};
}

/**
 * Происхождение объекта: заимствование читается из свойств, поддержка - из
 * правил поставки выгрузки. Без правил и заимствования модель пустая.
 */
async function loadOriginModel(
	runtime: Awaited<ReturnType<typeof ensureMdSparrowRuntime>>,
	params: OpenMetadataObjectPropertiesParams,
	props: MdObjectPropertiesDto | null
): Promise<MetadataPanelOriginModel | undefined> {
	const adopted = propsIsAdopted(props);
	if (!supportEnabled(params.cwd)) {
		return adopted ? { adopted: true } : undefined;
	}
	const objectState = await runMdSparrowJson<{
		editable?: boolean;
		reason?: string;
		state?: string;
		vendor?: string;
		version?: string;
	}>(runtime, { op: 'cf-support-object-get', objectXml: params.objectXmlFsPath }, params.cwd);
	let support: 'locked' | 'editable' | undefined;
	let readonlyReason: string | undefined;
	let vendor: string | undefined;
	let version: string | undefined;
	if (objectState.ok) {
		const state = objectState.value.state;
		support = state === 'locked' || state === 'editable' ? state : undefined;
		vendor = objectState.value.vendor;
		version = objectState.value.version;
		if (objectState.value.editable === false) {
			readonlyReason = objectState.value.reason;
		}
	}
	if (!adopted && !support) {
		return undefined;
	}
	return { adopted, support, vendor, version, readonlyReason };
}

/** Права роли: файл хранит отличия от умолчания, пустой файл даёт вкладку с флагами. */
async function loadRoleRightsModel(
	runtime: Awaited<ReturnType<typeof ensureMdSparrowRuntime>>,
	params: OpenMetadataObjectPropertiesParams,
	schema: string,
	props: MdObjectPropertiesDto | null
): Promise<MetadataPanelRoleRightsModel | undefined> {
	if (props?.kind !== 'role') {
		return undefined;
	}
	const res = await runMdSparrowJson<MetadataPanelRoleRightsModel>(
		runtime,
		{ op: 'cf-role-rights-get', objectXml: params.objectXmlFsPath, schemaVersion: schema },
		params.cwd
	);
	if (!res.ok) {
		log.warn(`права роли: ${res.error.slice(0, ERR_PREVIEW)}`);
		return undefined;
	}
	// Строки кросс-таблицы: все объекты конфигурации, а не только упомянутые в файле
	let allObjects: Record<string, string[]> = {};
	if (params.cfgPath) {
		const objects = await runMdSparrowJson<Record<string, string[]>>(
			runtime,
			{ op: 'cf-list-all-child-objects', configurationXml: params.cfgPath, schemaVersion: schema },
			params.cwd
		);
		if (objects.ok) {
			allObjects = objects.value;
		}
	}
	return {
		templates: res.value.templates,
		setForNewObjects: res.value.setForNewObjects === true,
		setForAttributesByDefault: res.value.setForAttributesByDefault === true,
		independentRightsOfChildObjects: res.value.independentRightsOfChildObjects === true,
		objects: Array.isArray(res.value.objects) ? res.value.objects : [],
		allObjects,
	};
}

interface PanelRightsState {
	role?: MetadataFileWatch;
	object?: MetadataPanelObjectRightsModel;
}

/** Файл прав по описанию роли либо по описанию конфигурации и имени роли. */
export function roleRightsFile(file: string, role?: string): string {
	const directory = role ? path.join(path.dirname(objectDirectoryOf(file)), 'Roles', role) : objectDirectoryOf(file);
	return formatOfFile(file) === 'edt' ? path.join(directory, 'Rights.rights') : path.join(directory, 'Ext', 'Rights.xml');
}

/** Изменение другой роли не мешает сохранить выбранные права. */
export function objectRightsChanged(
	before: MetadataPanelObjectRightsModel | undefined,
	after: MetadataPanelObjectRightsModel,
	roles: readonly string[]
): boolean {
	if (!before || before.object !== after.object) {
		return true;
	}
	const previous = new Map(before.roles.map((role) => [role.name, role]));
	const current = new Map(after.roles.map((role) => [role.name, role]));
	return roles.some((name) => !previous.has(name) || !isDeepStrictEqual(previous.get(name), current.get(name)));
}

/** Права всех ролей на объект: ответ webview на открытие вкладки «Права». */
async function loadObjectRights(
	runtime: Awaited<ReturnType<typeof ensureMdSparrowRuntime>>,
	params: OpenMetadataObjectPropertiesParams
): Promise<{ type: 'objectRights'; model?: MetadataPanelObjectRightsModel; error?: string }> {
	let error: string;
	try {
		const res = await runMdSparrowJson<MetadataPanelObjectRightsModel>(
			runtime,
			{ op: 'cf-object-rights-get', objectXml: params.objectXmlFsPath },
			params.cwd
		);
		if (res.ok) {
			return { type: 'objectRights', model: res.value };
		}
		error = res.error;
	} catch (e) {
		error = e instanceof Error ? e.message : String(e);
	}
	log.warn(`права ролей на объект: ${error.slice(0, ERR_PREVIEW)}`);
	return { type: 'objectRights', error: error.slice(0, ERR_PREVIEW) };
}

/** Разбирает правки прав ролей на объект из сообщения webview: роль, право, выдано или снято. */
export function parseObjectRightsEdits(raw: unknown) {
	const out: Array<{ role: string; right: string; value?: boolean;
		restrictions?: { index?: number; fields: string[]; condition: string }[] }> = [];
	if (!Array.isArray(raw)) { return out; }
	for (const item of raw) {
		if (!isRecord(item) || typeof item.role !== 'string' || typeof item.right !== 'string' ||
			!/^[\p{L}_][\p{L}\p{Nd}_]*$/u.test(item.role)) { throw new Error('Проверьте роль и право.'); }
		const value = typeof item.value === 'boolean' ? item.value : undefined;
		const restrictions = Array.isArray(item.restrictions) ? item.restrictions.map((row: unknown) => {
			if (!isRecord(row) || !Array.isArray(row.fields) || row.fields.some((f) => typeof f !== 'string' || !f.trim()) ||
				typeof row.condition !== 'string' || !row.condition.trim() ||
				(row.index !== undefined && (typeof row.index !== 'number' || !Number.isInteger(row.index) || row.index < 0))) {
				throw new Error('Проверьте поля и условие ограничения.');
			}
			return { index: row.index, fields: row.fields as string[], condition: row.condition };
		}) : undefined;
		if (value === undefined && !restrictions) { throw new Error('Не указано изменение права.'); }
		out.push({ role: item.role, right: item.right, value, restrictions });
	}
	return out;
}

/** Узел ответа cf-md-subsystem-tree. */
interface SubsystemTreeNodeDto {
	name: string;
	xmlPath: string;
	contentRefs?: string[];
	children?: SubsystemTreeNodeDto[];
}

/**
 * Дерево подсистем конфигурации: у внешних файлов подсистем нет, ошибка чтения
 * оставляет панель без вкладки, а не без свойств.
 */
async function loadSubsystemNodes(
	runtime: Awaited<ReturnType<typeof ensureMdSparrowRuntime>>,
	params: OpenMetadataObjectPropertiesParams,
	schema: string
): Promise<SubsystemTreeNodeDto[] | null> {
	if (!params.cfgPath || isFileChildDescriptor(normalizeObjectType(params.objectType ?? ''))) {
		return null;
	}
	const res = await runMdSparrowJson<SubsystemTreeNodeDto[]>(
		runtime,
		{ op: 'cf-md-subsystem-tree', configurationXml: params.cfgPath, schemaVersion: schema },
		params.cwd
	);
	if (!res.ok) {
		log.warn(`дерево подсистем: ${res.error.slice(0, ERR_PREVIEW)}`);
		return null;
	}
	return res.value;
}

/**
 * Участие объекта в подсистемах по дереву состава.
 *
 * В состав подсистемы входят объекты конфигурации, в том числе общие формы и
 * общие команды. Форма и макет объекта в состав не входят: они часть своего
 * объекта, а не подсистемы. Подсистеме вкладка не нужна: у неё своя.
 */
function buildSubsystemsModel(
	nodes: SubsystemTreeNodeDto[] | null,
	params: OpenMetadataObjectPropertiesParams,
	props: MdObjectPropertiesDto | null,
	structure: MdObjectStructureDto | null
): MetadataPanelSubsystemsModel | undefined {
	const objectType = normalizeObjectType(params.objectType ?? '') || objectTypeFromKind(props?.kind ?? '');
	const internalName = props?.internalName || structure?.internalName || '';
	if (!nodes || nodes.length === 0 || !objectType || !internalName || objectType === 'Subsystem' ||
		isFileChildDescriptor(objectType)) {
		return undefined;
	}
	const objectRef = `${objectType}.${internalName}`;
	const convert = (node: SubsystemTreeNodeDto): MetadataPanelSubsystemNode => ({
		name: node.name,
		xmlPath: node.xmlPath,
		member: (node.contentRefs ?? []).includes(objectRef),
		children: (node.children ?? []).map(convert),
	});
	return { objectRef, nodes: nodes.map(convert) };
}

/**
 * Командный интерфейс хранит исключения по ролям рядом с общей видимостью.
 *
 * @param edits - Изменённые флажки
 * @param stored - Видимость из файла перед записью
 * @param defaults - Автоматическая видимость команд состава из md-sparrow
 * @returns Полная секция видимости с учётом правок
 */
export function applyCommandVisibilityEdits(
	edits: readonly unknown[],
	stored: readonly CommandVisibilityEntry[],
	defaults: readonly Pick<CommandDefault, 'command' | 'common'>[] = []
): CommandVisibilityEntry[] {
	const entries = new Map(stored.map((entry) => [entry.command, entry]));
	const automatic = new Map(defaults.map(({ command, common }) => [command, String(common)]));
	const changed = new Set<string>();
	for (const item of edits) {
		if (isRecord(item) && typeof item.command === 'string' && typeof item.common === 'boolean') {
			const { command, common } = item;
			const current = entries.get(command);
			if ('role' in item) {
				const { role, value } = item;
				if (typeof role !== 'string' || !/^Role\.[^.]+$/.test(role) || (value !== null && typeof value !== 'boolean')) {
					continue;
				}
				const roles = (current?.roles ?? []).filter((entry) => entry.role !== role);
				if (value !== null) {
					roles.push({ role, value: String(value) });
				}
				entries.set(command, { command, value: current?.value ?? String(common), roles });
			} else {
				entries.set(command, { ...current, command, value: String(common) });
			}
			changed.add(command);
		}
	}
	// Удаляем переопределение только после применения всех исключений по ролям.
	return [...entries.values()].filter((entry) => !changed.has(entry.command)
		|| entry.roles?.length || automatic.get(entry.command) !== entry.value);
}

/** Полное размещение команд после правок: команда, группа, способ; null без правок. */
function parseCommandPlacement(raw: unknown): Array<{ command: string; value: string; place: string }> | null {
	if (!Array.isArray(raw) || raw.length === 0) {
		return null;
	}
	const out: Array<{ command: string; value: string; place: string }> = [];
	for (const item of raw) {
		if (isRecord(item) && typeof item.command === 'string' && typeof item.group === 'string') {
			out.push({ command: item.command, value: item.group, place: typeof item.place === 'string' ? item.place : 'Auto' });
		}
	}
	return out.length > 0 ? out : null;
}

/** Полный порядок команд после перестановок; null без правок. */
function parseCommandOrder(raw: unknown): Array<{ command: string; value: string }> | null {
	if (!Array.isArray(raw) || raw.length === 0) {
		return null;
	}
	const out: Array<{ command: string; value: string }> = [];
	for (const item of raw) {
		if (isRecord(item) && typeof item.command === 'string' && typeof item.group === 'string') {
			out.push({ command: item.command, value: item.group });
		}
	}
	return out.length > 0 ? out : null;
}

/** Список ссылок из сообщения webview; null, когда правок не было. */
function parseRefOrder(raw: unknown): string[] | null {
	if (!Array.isArray(raw) || raw.length === 0) {
		return null;
	}
	const out = raw.filter((item): item is string => typeof item === 'string' && item.length > 0);
	return out.length > 0 ? out : null;
}

/** Разбирает правки прав роли из сообщения webview: объект, право, выдано или снято. */
function parseRoleRightsEdits(raw: unknown): Array<{ object: string; right: string; value: boolean }> {
	if (!Array.isArray(raw)) {
		return [];
	}
	const out: Array<{ object: string; right: string; value: boolean }> = [];
	for (const item of raw) {
		if (
			isRecord(item) &&
			typeof item.object === 'string' &&
			typeof item.right === 'string' &&
			typeof item.value === 'boolean'
		) {
			out.push({ object: item.object, right: item.right, value: item.value });
		}
	}
	return out;
}

/** Разбирает флаги прав роли из сообщения webview: только известные шапке файла имена. */
function parseRoleRightsFlags(raw: unknown): Record<string, boolean> {
	const allowed = new Set(['setForNewObjects', 'setForAttributesByDefault', 'independentRightsOfChildObjects']);
	const out: Record<string, boolean> = {};
	if (isRecord(raw)) {
		for (const [key, value] of Object.entries(raw)) {
			if (allowed.has(key) && typeof value === 'boolean') {
				out[key] = value;
			}
		}
	}
	return out;
}

/** Разбирает изменения состава из сообщения webview: секция, ссылка, членство. */
function parseContentEdits(raw: unknown): Array<{ key: string; ref: string; member: boolean; mode?: string }> {
	if (!Array.isArray(raw)) {
		return [];
	}
	const allowed = new Set(['contentRefs', 'documents', 'registerRecords', 'contentMembers', 'exchangeContent']);
	const out: Array<{ key: string; ref: string; member: boolean; mode?: string }> = [];
	for (const item of raw) {
		if (
			isRecord(item) &&
			typeof item.key === 'string' &&
			allowed.has(item.key) &&
			typeof item.ref === 'string' &&
			typeof item.member === 'boolean'
		) {
			out.push({
				key: item.key,
				ref: item.ref,
				member: item.member,
				mode: typeof item.mode === 'string' ? item.mode : undefined,
			});
		}
	}
	return out;
}

/** Разбирает изменения участия в подсистемах из сообщения webview. */
function parseSubsystemEdits(raw: unknown): Array<{ xmlPath: string; member: boolean }> {
	if (!Array.isArray(raw)) {
		return [];
	}
	const out: Array<{ xmlPath: string; member: boolean }> = [];
	for (const item of raw) {
		if (isRecord(item) && typeof item.xmlPath === 'string' && typeof item.member === 'boolean') {
			out.push({ xmlPath: item.xmlPath, member: item.member });
		}
	}
	return out;
}

/**
 * Открывает панель свойств объекта метаданных.
 */
export async function openMetadataObjectPropertiesEditor(
	context: vscode.ExtensionContext,
	params: OpenMetadataObjectPropertiesParams
): Promise<void> {
	if (revealOpenPanel('objectProperties', params.objectXmlFsPath)) {
		return;
	}
	// Чтение свойств занимает секунды: без брони повторный щелчок за это время
	// открывал копию вкладки
	if (!beginOpenPanel('objectProperties', params.objectXmlFsPath)) {
		return;
	}
	try {
		await openMetadataObjectPropertiesEditorInner(context, params);
	} finally {
		endOpenPanel('objectProperties', params.objectXmlFsPath);
	}
}

async function readObjectInheritance(
	runtime: Awaited<ReturnType<typeof ensureMdSparrowRuntime>>,
	params: OpenMetadataObjectPropertiesParams,
	schema: string,
	props: MdObjectPropertiesDto | null
): Promise<ObjectPropertyInheritance | undefined> {
	if (!params.mainCfgPath || !propsIsAdopted(props)) {
		return undefined;
	}
	const result = await runMdSparrowJson<ObjectPropertyInheritance | null>(runtime, {
		op: 'cf-md-object-inheritance-get', objectXml: params.objectXmlFsPath,
		configurationXml: params.mainCfgPath, schemaVersion: schema,
	}, params.cwd);
	return result.ok ? result.value ?? undefined : undefined;
}

async function openMetadataObjectPropertiesEditorInner(
	context: vscode.ExtensionContext,
	params: OpenMetadataObjectPropertiesParams
): Promise<void> {
	let schema: string;
	try {
		schema = await resolveSchemaFlag(params);
	} catch (e) {
		const msg = e instanceof Error ? e.message : String(e);
		void vscode.window.showErrorMessage(msg.slice(0, ERR_PREVIEW));
		return;
	}

	const runtime = await ensureMdSparrowRuntime(context);
	const editableType = normalizeObjectType(params.objectType ?? '');
	const wantsCandidates = Boolean(params.cfgPath) && EDITABLE_CANDIDATE_TYPES.includes(editableType);
	const version = await metadataFileVersion(params.objectXmlFsPath);
	const [propsResult, structureResult, candidates, enums] = await Promise.all([
		runMdSparrowJson<MdObjectPropertiesDto>(
			runtime,
			{ op: 'cf-md-object-get', objectXml: params.objectXmlFsPath, schemaVersion: schema },
			params.cwd
		),
		runMdSparrowJson<MdObjectStructureDto>(
			runtime,
			{ op: 'cf-md-object-structure-get', objectXml: params.objectXmlFsPath, schemaVersion: schema },
			params.cwd
		),
		wantsCandidates
			? loadEditCandidates(runtime, params, schema, editableType)
			: Promise.resolve(EMPTY_CANDIDATES),
		loadEnumDictionary(runtime, params.cwd, schema),
		loadValueLabels(runtime, params.cwd),
	]);
	const subsystemNodes = await loadSubsystemNodes(runtime, params, schema);

	const { propsDto, structureDto, warnings, fatalReason } = collectMetadataReadState(propsResult, structureResult);
	if (fatalReason) {
		void vscode.window.showErrorMessage(
			`Не удалось прочитать свойства объекта. ${fatalReason}`.slice(0, ERR_PREVIEW)
		);
		return;
	}

	const subsystems = buildSubsystemsModel(subsystemNodes, params, propsDto, structureDto);
	const scheduleAware = await withScheduleCandidates(runtime, params, schema, propsDto, candidates);
	const refContent = await loadRefContentModel(runtime, params, schema, propsDto);
	const commandsFile = propsDto?.kind === 'subsystem' ? commandInterfaceFile(params.objectXmlFsPath) : undefined;
	const commandsVersion = commandsFile && await metadataFileVersion(commandsFile);
	const commandInterface = await loadCommandInterfaceModel(runtime, params, schema, propsDto);
	const rights: PanelRightsState = {};
	const rightsFile = propsDto?.kind === 'role' ? roleRightsFile(params.objectXmlFsPath) : undefined;
	const rightsVersion = rightsFile && await metadataFileVersion(rightsFile);
	const roleRights = await loadRoleRightsModel(runtime, params, schema, propsDto);
	const origin = await loadOriginModel(runtime, params, propsDto);
	const inheritance = await readObjectInheritance(runtime, params, schema, propsDto);
	const viewModel = buildViewModel(
		params,
		propsDto,
		structureDto,
		warnings,
		scheduleAware,
		enums,
		subsystems,
		refContent,
		commandInterface,
		roleRights,
		origin,
		schema,
		inheritance
	);
	await loadCommonChoices(runtime, params, schema, viewModel.editable);
	const title = panelTitleForKind(viewModel.objectKind, viewModel.internalName);
	const webviewRoot = vscode.Uri.joinPath(context.extensionUri, 'resources', 'webview');
	const panel = vscode.window.createWebviewPanel('1cMetadataObjectProperties', title, vscode.ViewColumn.Active, {
		enableScripts: true,
		retainContextWhenHidden: true,
		localResourceRoots: [webviewRoot, vscode.Uri.joinPath(context.extensionUri, 'resources', 'metadata-tree-icons')],
	});
	registerFormPanel(panel);
	trackOpenPanel('objectProperties', params.objectXmlFsPath, panel);
	const pictures = new PicturePicker(panel.webview);
	panel.onDidDispose(() => pictures.dispose());
	panel.webview.onDidReceiveMessage(
		async (msg: { type?: string; id?: number; types?: unknown; request?: number; section?: unknown; source?: string; name?: string; value?: unknown } | null) => {
			if (msg?.type === 'editCommonChoice' && viewModel.editable?.choices && !viewModel.editable.readonly &&
				typeof msg.name === 'string' && isChoiceEdit(msg.name) && typeof msg.value === 'string') {
				const result = await editChoiceList(msg.name, msg.value);
				if (result) {
					void panel.webview.postMessage({ type: 'commonChoice', request: msg.request, name: msg.name, result });
				}
				return;
			}
			if ((msg?.type === 'pickCommandRoles' || msg?.type === 'filterCommandRoles') && viewModel.commandInterface && Array.isArray(msg.section)) {
				const filtering = msg.type === 'filterCommandRoles';
				const selected = new Set(Array.isArray(msg.value) ? msg.value : []);
				const roles = msg.section.filter((role): role is string => typeof role === 'string' && /^Role\.[^.]+$/.test(role));
				const result = await vscode.window.showQuickPick(roles.map((role) => ({
					label: role.slice(5), role, picked: selected.has(role),
				})), { title: filtering ? 'Отбор по ролям' : 'Видимость команд по ролям', placeHolder: 'Имя роли', canPickMany: true });
				if (!result) { return; }
				const picked = result.map((row) => row.role);
				if (!filtering) {
					void panel.webview.postMessage({ type: 'commandRolesPicked', roles: picked });
					return;
				}
				const filtered = picked.length ? await readCommandInterface(runtime, params, schema, picked) : undefined;
				if (filtered && (!filtered.ok || !Array.isArray(filtered.value.allowedCommands))) {
					log.warn(filtered.ok ? 'Нет списка прав на команды' : filtered.error);
					void vscode.window.showWarningMessage('Не удалось отобрать команды. Проверьте роли и версию md-sparrow.');
					return;
				}
				void panel.webview.postMessage({ type: 'commandRolesFiltered', roles: picked,
					commands: filtered?.ok ? filtered.value.allowedCommands : undefined, request: msg.request });
				return;
			}
			if ((msg?.type === 'previewPicture' || msg?.type === 'pickPicture') && params.cfgPath &&
				typeof msg.value === 'string' && viewModel.editable) {
				const field = viewModel.editable.tabs.flatMap((tab) => tab.groups).flatMap((group) => group.fields)
					.find((item) => item.control === 'picture');
				if (!field) { return; }
				if (msg.type === 'previewPicture') {
					const src = await picturePreview(params.cfgPath, msg.value);
					void panel.webview.postMessage({ type: 'picturePreview', reference: msg.value, src });
				} else if (!viewModel.editable.readonly && !field.readonly) {
					let value: string | undefined;
					try {
						const name = await pickCommonPicture(pictures.choose, {
							runtime, configurationXml: params.cfgPath, schemaVersion: schema, cwd: params.cwd,
						}, msg.value.replace(/^CommonPicture\./, ''));
						value = name && 'CommonPicture.' + name;
					} catch (error) {
						void vscode.window.showErrorMessage(String(error));
					}
					void panel.webview.postMessage({ type: 'valueTypePicked', request: msg.request, value });
				}
				return;
			}
			if (msg?.type === 'pickValueType' && viewModel.editable && !viewModel.editable.readonly) {
				const field = viewModel.editable.tabs.flatMap((tab) => tab.groups).flatMap((group) => group.fields)
					.find((item) => item.path === msg.source && item.control === 'type' && !item.readonly);
				if (!field && msg.source !== 'type') {
					return;
				}
				const refTypes = await readRefTypes(runtime, params.cfgPath ?? '', schema, params.cwd);
				const current = typeList(msg.value);
				const types = await pickChildTypes(msg.name || viewModel.internalName, current, refTypes, mdObjectKindLabels(), field?.label);
				// Возвращаем правку только в черновик. Отмена и подтверждение без изменений не меняют DTO.
				const value = types && !isDeepStrictEqual(types, current)
					? childFieldsPatch({ type: msg.value }, { types: JSON.stringify(types) }).type : undefined;
				void panel.webview.postMessage({ type: 'valueTypePicked', request: msg.request, value });
				return;
			}
			if (msg?.type === 'loadStandardAttributes' && viewModel.standardAttributes) {
				const result = await runMdSparrowJson<unknown>(
					runtime,
					{ op: 'cf-md-standard-attributes-get', objectXml: params.objectXmlFsPath, schemaVersion: schema },
					params.cwd
				);
				void panel.webview.postMessage({
					type: 'standardAttributes',
					request: msg.request,
					...(result.ok
						? { model: result.value }
						: { error: toUserFacingReadError(result.error).slice(0, ERR_PREVIEW) }),
				});
			}
			if (msg?.type === 'loadCharacteristics' && viewModel.tabs.some((tab) => tab.id === 'characteristics')) {
				const result = await runMdSparrowJson<unknown>(
					runtime,
					{ op: 'cf-md-characteristics-get', objectXml: params.objectXmlFsPath, schemaVersion: schema },
					params.cwd
				);
				void panel.webview.postMessage({
					type: 'characteristics',
					request: msg.request,
					...(result.ok
						? { model: result.value }
						: { error: toUserFacingReadError(result.error).slice(0, ERR_PREVIEW) }),
				});
			}
			if (msg?.type === 'pickCharacteristicRef' && viewModel.tabs.some((tab) => tab.id === 'characteristics')) {
				const option = await pickCharacteristicRef(runtime, params, schema, msg.source);
				void panel.webview.postMessage({
					type: 'characteristicRef', request: msg.request, value: option?.value, label: option?.label,
				});
			}
			const indexTab = viewModel.tabs.find((tab) => tab.id === 'additionalIndexes');
			if (msg?.type === 'loadAdditionalIndexes' && indexTab) {
				const object = { objectXml: params.objectXmlFsPath, schemaVersion: schema };
				const [result, query] = await Promise.all([
					runMdSparrowJson<unknown>(runtime, { op: 'cf-md-additional-indexes-get', ...object }, params.cwd),
					runMdSparrowJson<IndexQueryTables>(runtime, { op: 'cf-md-query-tables', ...object }, params.cwd),
				]);
				const tables = indexTab.data as IndexTable[];
				// Индекс использует поля таблицы объекта. Поля виртуальных таблиц запроса сюда не попадают.
				const commonFields = query.ok ? query.value.tables.find((table) => table.kind === 'main')?.fields
					.filter((field) => field.kind === 'commonAttribute')
					.map((field) => ({ value: field.nameEn, label: field.synonym || field.name })) ?? [] : [];
				const tablesWithCommonFields = tables.map((table, index) => index === 0
					? { ...table, fields: [...table.fields, ...commonFields] }
					: table);
				void panel.webview.postMessage({
					type: 'additionalIndexes',
					request: msg.request,
					...(result.ok
						? { model: result.value, tables: tablesWithCommonFields }
						: { error: toUserFacingReadError(result.error).slice(0, ERR_PREVIEW) }),
				});
			}
			if (msg?.type === 'loadPredefined' && PREDEFINED_KINDS.has(viewModel.objectKind)) {
				const result = await runMdSparrowJson<PredefinedModel>(
					runtime,
					{ op: 'cf-md-predefined-get', objectXml: params.objectXmlFsPath, schemaVersion: schema },
					params.cwd
				);
				void panel.webview.postMessage(
					result.ok
						? { type: 'predefined', request: msg.request, model: result.value }
						: {
								type: 'predefined',
								request: msg.request,
								error: toUserFacingReadError(result.error).slice(0, ERR_PREVIEW),
							}
				);
			}
			if (msg?.type === 'loadBasedOn' && params.cfgPath) {
				const root = path.dirname(objectDirectoryOf(params.cfgPath));
				const result = await runMdSparrowJson<{ edges: { kind: string; sourceKey: string; targetKey: string }[] }>(
					runtime, { op: 'cf-md-graph', projectRoot: path.dirname(root), cfDir: path.basename(root) }, params.cwd
				);
				if (!result.ok) {
					log.warn('Ввод на основании: ' + result.error.slice(0, ERR_PREVIEW));
				}
				const key = viewModel.objectType + '.' + viewModel.internalName;
				const sources = result.ok ? [...new Set(result.value.edges
					.filter((edge) => edge.kind === 'documentBasedOn' && edge.targetKey === key)
					.map((edge) => edge.sourceKey))] : undefined;
				void panel.webview.postMessage({ type: 'basedOnSources', sources });
				return;
			}
			if (msg?.type === 'openRoleTemplates' && params.cfgPath && typeof msg.name === 'string'
				&& /^[\p{L}_][\p{L}\p{Nd}_]*$/u.test(msg.name)) {
				const relative = objectFile(formatOfFile(params.cfgPath), 'Роль', msg.name);
				if (relative) {
					const objectXmlFsPath = path.join(path.dirname(objectDirectoryOf(params.cfgPath)), relative);
					if (await fileExists(objectXmlFsPath)) {
						await openMetadataObjectPropertiesEditor(context, { ...params, objectXmlFsPath,
							objectType: 'Role', initialTabId: 'roleTemplates' });
					}
				}
				return;
			}
			if (msg?.type === 'pickChoiceForm' && params.cfgPath && Array.isArray(msg.types)) {
				const choices = candidates.commonFormNames.map((name) => ({
					label: name, description: 'Общая форма', value: 'CommonForm.' + name,
				}));
				const keys = new Set<string>();
				for (const type of msg.types) {
					if (typeof type === 'string' && /^cfg:\w+Ref\./u.test(type)) {
						keys.add(type.slice(4).replace('Ref.', '.'));
					}
				}
				if (!keys.size && !msg.types.length) {
					keys.add(viewModel.objectType + '.' + viewModel.internalName);
				}
				for (const key of keys) {
					const target = choiceFormTarget(params.cfgPath, key);
					if (!target || target.kind === 'CommonForm' || target.form || !await fileExists(target.objectXml)) { continue; }
					const structure = await runMdSparrowJson<MdObjectStructureDto>(runtime,
						{ op: 'cf-md-object-structure-get', objectXml: target.objectXml, schemaVersion: schema }, params.cwd);
					for (const name of rawNameList(structure.ok ? structure.value.forms : [])) {
						choices.push({ label: name, description: key, value: key + '.Form.' + name });
					}
				}
				choices.unshift({ label: 'По умолчанию', description: '', value: '' });
				const selected = await vscode.window.showQuickPick(choices, { title: 'Форма выбора', matchOnDescription: true });
				if (selected) { void panel.webview.postMessage({ type: 'choiceFormSelected', id: msg.id, value: selected.value }); }
				return;
			}
			if (msg?.type === 'openChoiceForm' && params.cfgPath && typeof msg.name === 'string') {
				const target = choiceFormTarget(params.cfgPath, msg.name);
				if (target && (target.kind === 'CommonForm' || target.form)) {
					const formXmlFsPath = formContentFileOf(target.objectXml, target.form);
					if (await fileExists(formXmlFsPath)) {
						await openFormViewer({ formXmlFsPath, moduleFsPath: formModuleNextTo(formXmlFsPath),
							title: target.form ? target.owner + '.' + target.form : target.owner,
							cwd: params.cwd, cfgPath: params.cfgPath, schemaFlag: schema, propertyPalette: params.propertyPalette,
							ownerFile: target.objectXml });
						return;
					}
				}
				void vscode.window.showWarningMessage('Форма не найдена. Проверьте имя и владельца формы.');
				return;
			}
			if (msg?.type === 'openBasedOn' && params.cfgPath && typeof msg.name === 'string') {
				const file = basedOnTarget(params.cfgPath, msg.name);
				if (file) { await openMetadataObjectPropertiesEditor(context, { ...params, ...file }); }
				return;
			}
			if (msg?.type === 'openRelation' && isCompositionSection(msg.section) && typeof msg.name === 'string') {
				const target = relationTarget(params.cfgPath, msg.section, msg.name);
				if (target && await fileExists(target.objectXmlFsPath)) {
					await openMetadataObjectPropertiesEditor(context, { ...params, ...target });
				}
			}
			if (msg?.type === 'loadCriterionFields' && viewModel.objectKind === 'filterCriterion') {
				const result = await runMdSparrowJson<Record<string, string[]>>(
					runtime, { op: 'cf-filter-criterion-fields', objectXml: params.objectXmlFsPath, schemaVersion: schema }, params.cwd
				);
				void panel.webview.postMessage({ type: 'criterionFields', request: msg.request,
					...(result.ok ? { fields: result.value } : { error: toUserFacingReadError(result.error).slice(0, ERR_PREVIEW) }) });
			}
			if (msg?.type === 'loadComposition' && isCompositionSection(msg.section) &&
				(msg.section === 'commonAttributes' ? viewModel.commonAttributes :
					viewModel.tabs.some((tab) => tab.id === msg.section && tab.render === 'composition'))) {
				const result = await runMdSparrowJson<unknown>(
					runtime,
					{
						op: 'cf-object-composition-get',
						objectXml: params.objectXmlFsPath,
						schemaVersion: schema,
						tag: msg.section,
					},
					params.cwd
				);
				void panel.webview.postMessage({
					type: 'composition',
					section: msg.section,
					request: msg.request,
					...(result.ok
						? { model: result.value }
						: { error: toUserFacingReadError(result.error).slice(0, ERR_PREVIEW) }),
				});
			}
			if (msg?.type === 'loadRoleAttributes' && viewModel.objectKind === 'role') {
				const result = await runMdSparrowJson<unknown>(
					runtime,
					{ op: 'cf-role-rights-get', objectXml: params.objectXmlFsPath, schemaVersion: schema, tag: 'attributes' },
					params.cwd
				);
				void panel.webview.postMessage({
					type: 'roleAttributes',
					request: msg.request,
					...(result.ok && isStringArray(result.value)
						? { names: result.value }
						: { error: result.ok ? 'Не удалось прочитать реквизиты.' : toUserFacingReadError(result.error).slice(0, ERR_PREVIEW) }),
				});
			}
			if (msg?.type === 'loadObjectRights') {
				const result = await loadObjectRights(runtime, params);
				rights.object = result.model;
				void panel.webview.postMessage(result);
			}
		},
		undefined,
		context.subscriptions
	);

	if (viewModel.editable) {
		const watch = watchMetadataFile(params.objectXmlFsPath, version);
		const source = path.parse(params.objectXmlFsPath);
		const relatedFiles: string[] = [];
		const designerExt = path.join(source.dir, source.name, 'Ext');
		if (PREDEFINED_KINDS.has(viewModel.objectKind) && source.ext.toLowerCase() === '.xml') {
			relatedFiles.push(path.join(designerExt, 'Predefined.xml'));
		}
		if (viewModel.tabs.some((tab) => tab.id === 'additionalIndexes')) {
			relatedFiles.push(source.ext === '.mdo'
				? path.join(source.dir, 'AdditionalIndexes.aindex')
				: path.join(designerExt, 'AdditionalIndexes.xml'));
		}
		const relatedWatches = await Promise.all(relatedFiles.map(async (file) =>
			watchMetadataFile(file, await metadataFileVersion(file), undefined, source.dir)
		));
		const commandsWatch = commandsFile && commandsVersion
			? watchMetadataFile(commandsFile, commandsVersion, undefined, source.dir) : undefined;
		if (commandsWatch) {
			relatedWatches.push(commandsWatch);
		}
		if (rightsFile && rightsVersion) {
			rights.role = watchMetadataFile(rightsFile, rightsVersion, undefined, source.dir);
			relatedWatches.push(rights.role);
		}
		panel.onDidDispose(() => {
			watch.dispose();
			relatedWatches.forEach((related) => related.dispose());
		});
		registerEditableSaveHandler(
			context,
			panel,
			params,
			runtime,
			schema,
			viewModel.editable,
			{ props: propsDto, structure: structureDto, origin },
			candidates,
			enums,
			watch,
			rights,
			subsystems,
			relatedWatches,
			commandsWatch
		);
	}

	try {
		panel.webview.html = await loadMetadataObjectHtml(panel.webview, context.extensionUri, viewModel);
	} catch (e) {
		log.error(`шаблон объекта: ${e instanceof Error ? e.message : String(e)}`);
		void vscode.window.showErrorMessage('Не удалось загрузить панель свойств.');
		panel.dispose();
	}
}

async function pickCharacteristicRef(
	runtime: Awaited<ReturnType<typeof ensureMdSparrowRuntime>>,
	params: OpenMetadataObjectPropertiesParams,
	schema: string,
	source?: string
): Promise<CharacteristicOption | undefined> {
	async function options(name?: string, variant?: string): Promise<CharacteristicOption[] | undefined> {
		const result = await runMdSparrowJson<CharacteristicOption[]>(
			runtime,
			{
				op: 'cf-md-characteristics-options',
				objectXml: params.objectXmlFsPath,
				schemaVersion: schema,
				name,
				variant,
			},
			params.cwd
		);
		if (!result.ok) {
			void vscode.window.showErrorMessage(toUserFacingReadError(result.error).slice(0, ERR_PREVIEW));
			return undefined;
		}
		return result.value.map((item) => {
			const [kind, object, , member] = item.value.split('.');
			const objectLabel = [mdObjectKindLabel(kind), object].filter(Boolean).join(' ');
			const description = variant === 'fields' ? item.value.split('.').at(-1) :
				name ? [objectLabel, member].filter(Boolean).join(' / ') : mdObjectKindLabel(kind);
			return { ...item, description };
		});
	}
	if (source) {
		const fields = await options(source, 'fields');
		const picked = fields && await vscode.window.showQuickPick(
			[{ label: 'По умолчанию', value: '' }, ...fields],
			{ title: 'Поле характеристики', matchOnDescription: true }
		);
		return picked;
	}
	const sources = await options();
	const object = sources && await vscode.window.showQuickPick(sources, {
		title: 'Источник характеристики',
		matchOnDescription: true,
	});
	if (!object) {
		return undefined;
	}
	const tables = await options(object.value);
	if (tables?.length === 1) {
		return tables[0];
	}
	const table = tables && await vscode.window.showQuickPick(tables, {
		title: 'Таблица источника характеристики',
		matchOnDescription: true,
	});
	return table;
}

/**
 * Вкладки спеки для палитры свойств.
 *
 * Подбор ссылок из конфигурации сюда не идёт: он читает всю конфигурацию, а палитра показывает
 * свойства на каждое выделение в дереве. Поля со ссылками остаются в панели-вкладке.
 */
export function objectPaletteTabs(
	props: unknown,
	structure: unknown,
	internalName: string,
	enums: unknown
): readonly MetadataEditTabSpec[] {
	const model = buildEditableModel(
		props as MdObjectPropertiesDto | null,
		structure as MdObjectStructureDto | null,
		internalName,
		EMPTY_CANDIDATES,
		enums as MetadataEnumDictionary
	);
	return model?.tabs ?? [];
}

/** Виды, для которых панель подбирает ссылки из конфигурации. */
const EDITABLE_CANDIDATE_TYPES: readonly string[] = [
	'Catalog',
	'Document',
	'Enum',
	'Constant',
	'Report',
	'DataProcessor',
	'DocumentJournal',
	'ExchangePlan',
	'ChartOfCharacteristicTypes',
	'Task',
	'BusinessProcess',
	'ChartOfAccounts',
	'ChartOfCalculationTypes',
	'InformationRegister',
	'AccumulationRegister',
	'SessionParameter',
	'DocumentNumerator',
	'EventSubscription',
	'ScheduledJob',
	'CommonCommand',
	'CommonAttribute',
	'CommonPicture',
	'Role',
	'ExternalDataSource',
	'FunctionalOption',
	'AccountingRegister',
	'CalculationRegister',
	'FilterCriterion',
	'SettingsStorage',
];

/** Виды объектов, на основании которых платформа разрешает вводить новый объект. */
const BASED_ON_TAG_LABEL: Record<string, string> = {
	Catalog: 'Справочник',
	Document: 'Документ',
	ChartOfCharacteristicTypes: 'План видов характеристик',
	ChartOfAccounts: 'План счетов',
	ChartOfCalculationTypes: 'План видов расчёта',
	BusinessProcess: 'Бизнес-процесс',
	Task: 'Задача',
	ExchangePlan: 'План обмена',
};

const FORM_OWNERS: Record<string, string> = {
	Catalog: 'Справочник', Document: 'Документ', ExchangePlan: 'ПланОбмена', Enum: 'Перечисление',
	ChartOfAccounts: 'ПланСчетов', ChartOfCharacteristicTypes: 'ПланВидовХарактеристик',
	ChartOfCalculationTypes: 'ПланВидовРасчета', BusinessProcess: 'БизнесПроцесс', Task: 'Задача',
	CommonForm: 'ОбщаяФорма',
};

export function choiceFormTarget(cfg: string, value: string) {
	const match = /^(\w+)\.([\p{L}_][\p{L}\p{Nd}_]*)(?:\.Form\.([\p{L}_][\p{L}\p{Nd}_]*))?$/u.exec(value);
	if (!match || !Object.hasOwn(FORM_OWNERS, match[1]) || (match[1] === 'CommonForm' && match[3])) { return; }
	const [, kind, owner, form] = match;
	const file = objectFile(formatOfFile(cfg), FORM_OWNERS[kind], owner);
	if (!file) { return; }
	const objectXml = path.join(path.dirname(objectDirectoryOf(cfg)), file);
	return { objectXml, kind, owner, form };
}

/** Обратная связь открывает владельца, только он записывает основание ввода. */
export function basedOnTarget(cfgPath: string, key: string) {
	const target = choiceFormTarget(cfgPath, key);
	if (!target || target.form || !Object.hasOwn(BASED_ON_TAG_LABEL, target.kind)) { return undefined; }
	return { objectXmlFsPath: target.objectXml, objectType: target.kind, initialTabId: 'edit_basedon' };
}

const REGISTER_TAG_LABEL: Record<string, string> = {
	InformationRegister: 'Регистр сведений',
	AccumulationRegister: 'Регистр накопления',
	AccountingRegister: 'Регистр бухгалтерии',
	CalculationRegister: 'Регистр расчёта',
};

/** Читает списки конфигурации для подбора в редактируемых полях панели. */
async function loadEditCandidates(
	runtime: Awaited<ReturnType<typeof ensureMdSparrowRuntime>>,
	params: OpenMetadataObjectPropertiesParams,
	schema: string,
	editableType: string
): Promise<MetadataEditCandidates> {
	const listByTag = async (tag: string): Promise<string[]> => {
		const res = await runMdSparrowJson<string[]>(
			runtime,
			{ op: 'cf-list-child-objects', configurationXml: params.cfgPath, tag, schemaVersion: schema },
			params.cwd
		);
		return res.ok && Array.isArray(res.value) ? res.value : [];
	};
	const wantsRegisters = editableType === 'Document';
	const wantsSettingsStorages = editableType === 'Report';
	// справочники нужны владельцам и вводу на основании, документы - им же и журналу документов
	// виды, у которых есть ввод на основании: им нужен весь список возможных оснований
	const wantsBasedOn = Object.keys(BASED_ON_TAG_LABEL).includes(editableType);
	const wantsCatalogs = wantsBasedOn;
	const wantsDocuments = wantsCatalogs || editableType === 'DocumentJournal';
	const [
		catalogNames,
		documentNames,
		numeratorNames,
		settingsStorageNames,
		informationRegisterNames,
		taskNames,
		characteristicTypeNames,
		calculationTypeNames,
		commonFormNames,
		sessionParameterNames,
		basedOnLists,
		...registers
	] = await Promise.all([
		wantsCatalogs ? listByTag('Catalog') : Promise.resolve([]),
		wantsDocuments ? listByTag('Document') : Promise.resolve([]),
		wantsRegisters ? listByTag('DocumentNumerator') : Promise.resolve([]),
		wantsSettingsStorages ? listByTag('SettingsStorage') : Promise.resolve([]),
		editableType === 'Task' ? listByTag('InformationRegister') : Promise.resolve([]),
		editableType === 'BusinessProcess' ? listByTag('Task') : Promise.resolve([]),
		editableType === 'ChartOfAccounts' ? listByTag('ChartOfCharacteristicTypes') : Promise.resolve([]),
		editableType === 'ChartOfCalculationTypes' ? listByTag('ChartOfCalculationTypes') : Promise.resolve([]),
		listByTag('CommonForm'),
		editableType === 'Task' ? listByTag('SessionParameter') : Promise.resolve([]),
		wantsBasedOn
			? Promise.all(
					Object.keys(BASED_ON_TAG_LABEL).map(async (tag) => ({ tag, names: await listByTag(tag) }))
				)
			: Promise.resolve([]),
		...(wantsRegisters ? Object.keys(REGISTER_TAG_LABEL).map((tag) => listByTag(tag)) : []),
	]);
	const basedOnOptions: MetadataEditOption[] = (basedOnLists as Array<{ tag: string; names: string[] }>).flatMap(
		(list) => list.names.map((name) => ({ value: `${list.tag}.${name}`, label: name, hint: BASED_ON_TAG_LABEL[list.tag] }))
	);
	// Ссылочные скаляры видов без спеки: где хранится опция, какой план счетов
	// у регистра бухгалтерии, какой план видов расчёта и график у регистра расчёта
	const scalarRefOptions: Record<string, readonly MetadataEditOption[]> = {};
	const refOptions = (tag: string, names: readonly string[], hint: string): MetadataEditOption[] =>
		names.map((name) => ({ value: `${tag}.${name}`, label: name, hint }));
	if (editableType === 'FunctionalOption') {
		scalarRefOptions.Location = refOptions('Constant', await listByTag('Constant'), 'Константа');
	}
	if (editableType === 'AccountingRegister') {
		scalarRefOptions.ChartOfAccounts = refOptions('ChartOfAccounts', await listByTag('ChartOfAccounts'), 'План счетов');
	}
	if (editableType === 'CalculationRegister') {
		scalarRefOptions.ChartOfCalculationTypes = refOptions(
			'ChartOfCalculationTypes',
			await listByTag('ChartOfCalculationTypes'),
			'План видов расчёта'
		);
		scalarRefOptions.Schedule = refOptions('InformationRegister', await listByTag('InformationRegister'), 'Регистр сведений');
	}
	const registerOptions: MetadataEditOption[] = [];
	if (wantsRegisters) {
		Object.keys(REGISTER_TAG_LABEL).forEach((tag, index) => {
			for (const name of registers[index] ?? []) {
				registerOptions.push({ value: `${tag}.${name}`, label: name, hint: REGISTER_TAG_LABEL[tag] });
			}
		});
	}
	return {
		catalogNames,
		documentNames,
		numeratorNames,
		registerOptions,
		settingsStorageNames,
		informationRegisterNames,
		taskNames,
		characteristicTypeNames,
		calculationTypeNames,
		commonFormNames,
		sessionParameterNames,
		basedOnOptions,
		scalarRefOptions,
	};
}

interface MetadataPanelSaveMessage {
	type?: string;
	/** Правленые поля объекта по их путям: остальных свойств в нём нет. */
	payload?: unknown;
	inheritanceResets?: unknown;
	structure?: unknown;
	module?: string;
	/** Узел файлового состава на вкладке форм или макетов. */
	childKind?: 'form' | 'template';
	action?: 'open' | 'add' | 'rename' | 'delete';
	name?: string;
	/** Изменённое участие в подсистемах: путь XML подсистемы и членство. */
	subsystems?: unknown;
	/** Изменённый состав опции: ссылка и членство. */
	content?: unknown;
	/** Изменённая видимость команд подсистемы. */
	commandVisibility?: unknown;
	commonChoices?: Record<string, string>;
	/** Полное размещение команд после правок. */
	commandPlacement?: unknown;
	/** Полный порядок команд после перестановок. */
	commandOrder?: unknown;
	/** Полный порядок подсистем после перестановок. */
	subsystemsOrder?: unknown;
	/** Полный порядок групп после перестановок. */
	groupsOrder?: unknown;
	/** Изменённые права роли. */
	roleRights?: unknown;
	/** Изменённые флаги прав по умолчанию роли. */
	roleRightsFlags?: unknown;
	roleTemplates?: unknown;
	/** Изменённые права ролей на объект. */
	objectRights?: unknown;
	predefined?: unknown;
	additionalIndexes?: unknown;
	characteristics?: unknown;
	standardAttributes?: unknown;
	composition?: unknown;
}

const IDENTIFIER_RE = /^[A-Za-zА-ЯЁа-яё_][A-Za-zА-ЯЁа-яё0-9_]*$/;

/**
 * Правка одной строки структуры из webview: originalName нет - строка новая,
 * synonym нет - синоним не правили.
 */
interface MetadataStructRowEdit {
	type?: unknown;
	originalName?: string;
	name: string;
	synonym?: string;
	deleted: boolean;
}

/** Порядок списка, в котором панель переставляла строки. */
export interface MetadataStructOrder {
	/** Имена в том порядке, в каком панель их прочитала. */
	read: string[];
	/** Строки в порядке панели без удалённых: прежняя строка узнаётся по имени при чтении. */
	rows: Array<{ originalName?: string; name: string }>;
}

interface MetadataTabularSectionEdit extends MetadataStructRowEdit {
	attributes: MetadataStructRowEdit[];
	/** Порядок реквизитов табличной части. */
	order?: MetadataStructOrder;
}

/** Вид списка состава: поле DTO, в которое пишутся синонимы, и набор операций. */
export type MetadataStructListKind =
	| 'attributes'
	| 'enumValues'
	| 'dimensions'
	| 'resources'
	| 'commands'
	| 'accountingFlags'
	| 'extDimensionAccountingFlags';

interface MetadataStructListEdit {
	kind: MetadataStructListKind;
	/** Правленые строки: переименованные, удалённые, новые и с новым синонимом. */
	rows: MetadataStructRowEdit[];
	order?: MetadataStructOrder;
}

interface MetadataStructureEdits {
	lists: MetadataStructListEdit[];
	/** Правленые табличные части и те, у которых правили реквизиты. */
	tabularSections: MetadataTabularSectionEdit[];
	tabularSectionsOrder?: MetadataStructOrder;
}

const STRUCT_OPS: Record<
	MetadataStructListKind,
	{ add: MdSparrowOp; rename: MdSparrowOp; del: MdSparrowOp; reorder?: MdSparrowOp }
> = {
	attributes: {
		add: 'cf-md-attribute-add',
		rename: 'cf-md-attribute-rename',
		del: 'cf-md-attribute-delete',
		reorder: 'cf-md-attribute-reorder',
	},
	enumValues: {
		add: 'cf-md-enum-value-add',
		rename: 'cf-md-enum-value-rename',
		del: 'cf-md-enum-value-delete',
		reorder: 'cf-md-enum-value-reorder',
	},
	dimensions: {
		add: 'cf-md-dimension-add',
		rename: 'cf-md-dimension-rename',
		del: 'cf-md-dimension-delete',
		reorder: 'cf-md-dimension-reorder',
	},
	resources: {
		add: 'cf-md-resource-add',
		rename: 'cf-md-resource-rename',
		del: 'cf-md-resource-delete',
		reorder: 'cf-md-resource-reorder',
	},
	commands: {
		add: 'cf-md-command-add',
		rename: 'cf-md-command-rename',
		del: 'cf-md-command-delete',
		reorder: 'cf-md-command-reorder',
	},
	accountingFlags: {
		add: 'cf-md-accounting-flag-add',
		rename: 'cf-md-accounting-flag-rename',
		del: 'cf-md-accounting-flag-delete',
		reorder: 'cf-md-accounting-flag-reorder',
	},
	extDimensionAccountingFlags: {
		add: 'cf-md-ext-dimension-accounting-flag-add',
		rename: 'cf-md-ext-dimension-accounting-flag-rename',
		del: 'cf-md-ext-dimension-accounting-flag-delete',
		reorder: 'cf-md-ext-dimension-accounting-flag-reorder',
	},
};

const STRUCT_LIST_KINDS: readonly MetadataStructListKind[] = [
	'attributes',
	'enumValues',
	'dimensions',
	'resources',
	'commands',
	'accountingFlags',
	'extDimensionAccountingFlags',
];

function asStructListKind(value: unknown): MetadataStructListKind | undefined {
	return STRUCT_LIST_KINDS.find((kind) => kind === value);
}

function parseStructRow(value: unknown): MetadataStructRowEdit | null {
	if (!isRecord(value)) {
		return null;
	}
	const originalName =
		typeof value.originalName === 'string' && value.originalName.length > 0 ? value.originalName : undefined;
	const type = value.type === undefined ? undefined : normalizeTypeValue(value.type, value.type);
	if (type && !type.ok) {
		throw new Error('Выберите тип реквизита.');
	}
	return {
		originalName,
		...(type ? { type: type.value } : {}),
		name: typeof value.name === 'string' ? value.name.trim() : '',
		synonym: typeof value.synonym === 'string' ? value.synonym : undefined,
		deleted: value.deleted === true,
	};
}

function parseStructOrder(value: unknown): MetadataStructOrder | undefined {
	if (!isRecord(value) || !Array.isArray(value.read) || !Array.isArray(value.rows)) {
		return undefined;
	}
	return {
		read: value.read.filter((name): name is string => typeof name === 'string'),
		rows: value.rows.filter(isRecord).map((row) => ({
			originalName: typeof row.originalName === 'string' && row.originalName ? row.originalName : undefined,
			name: typeof row.name === 'string' ? row.name.trim() : '',
		})),
	};
}

export function parseStructureEdits(value: unknown): MetadataStructureEdits | null {
	if (!isRecord(value)) {
		return null;
	}
	const lists: MetadataStructListEdit[] = [];
	if (Array.isArray(value.lists)) {
		for (const rawList of value.lists) {
			if (!isRecord(rawList)) {
				continue;
			}
			const kind = asStructListKind(rawList.kind);
			if (!kind) {
				continue;
			}
			const rows: MetadataStructRowEdit[] = [];
			if (Array.isArray(rawList.rows)) {
				for (const raw of rawList.rows) {
					const row = parseStructRow(raw);
					if (row) {
						rows.push(row);
					}
				}
			}
			lists.push({ kind, rows, order: parseStructOrder(rawList.order) });
		}
	}
	const tabularSections: MetadataTabularSectionEdit[] = [];
	if (Array.isArray(value.tabularSections)) {
		for (const raw of value.tabularSections) {
			const row = parseStructRow(raw);
			if (!row) {
				continue;
			}
			const nested: MetadataStructRowEdit[] = [];
			if (isRecord(raw) && Array.isArray(raw.attributes)) {
				for (const rawAttr of raw.attributes) {
					const attr = parseStructRow(rawAttr);
					if (attr) {
						nested.push(attr);
					}
				}
			}
			tabularSections.push({
				...row,
				attributes: nested,
				order: isRecord(raw) ? parseStructOrder(raw.order) : undefined,
			});
		}
	}
	return { lists, tabularSections, tabularSectionsOrder: parseStructOrder(value.tabularSectionsOrder) };
}

/** Строки всех списков состава: проверки имён общие для реквизитов, значений, измерений и ресурсов. */
function allStructRows(edits: MetadataStructureEdits): MetadataStructRowEdit[] {
	return edits.lists.flatMap((list) => list.rows);
}

/** @returns текст первой ошибки валидации имён; null — правки корректны. */
export function validateStructureEdits(edits: MetadataStructureEdits): string | null {
	const topSeen = new Set<string>();
	for (const row of [...allStructRows(edits), ...edits.tabularSections]) {
		if (row.deleted) {
			continue;
		}
		if (!IDENTIFIER_RE.test(row.name)) {
			return `Некорректное имя: «${row.name || '(пусто)'}»`;
		}
		const key = row.name.toLowerCase();
		if (topSeen.has(key)) {
			return `Дублируется имя «${row.name}»`;
		}
		topSeen.add(key);
	}
	for (const ts of edits.tabularSections) {
		if (ts.deleted) {
			continue;
		}
		const nestedSeen = new Set<string>();
		for (const row of ts.attributes) {
			if (row.deleted) {
				continue;
			}
			if (!IDENTIFIER_RE.test(row.name)) {
				return `Некорректное имя реквизита ТЧ «${ts.name}»: «${row.name || '(пусто)'}»`;
			}
			const key = row.name.toLowerCase();
			if (nestedSeen.has(key)) {
				return `Дублируется имя «${row.name}» в ТЧ «${ts.name}»`;
			}
			nestedSeen.add(key);
		}
	}
	return null;
}

function recordsOf(value: unknown): Array<Record<string, unknown>> {
	return Array.isArray(value) ? value.filter(isRecord) : [];
}

/** Имена строк списка из DTO; undefined, если такого списка в DTO нет. */
function namesOf(value: unknown): string[] | undefined {
	return Array.isArray(value) ? recordsOf(value).map((item) => String(item.name ?? '')) : undefined;
}

/** Первое расхождение правленых строк списка с именами в файле. */
function rowsConflict(
	rows: readonly MetadataStructRowEdit[],
	current: readonly string[],
	prefix: string
): string | null {
	const present = new Set(current.map((name) => name.toLowerCase()));
	for (const row of rows) {
		if (row.originalName && !present.has(row.originalName.toLowerCase())) {
			return `Строки «${prefix}${row.originalName}» уже нет в объекте. Перечитайте объект или отмените правку этой строки.`;
		}
	}
	// Имя освобождает строка, которую в тех же правках переименовали или удалили
	const leaving = new Set(
		rows
			.filter((row) => row.originalName && (row.deleted || row.name !== row.originalName))
			.map((row) => String(row.originalName).toLowerCase())
	);
	for (const row of rows) {
		const named = !row.deleted && (!row.originalName || row.name !== row.originalName);
		const key = row.name.toLowerCase();
		if (named && present.has(key) && !leaving.has(key)) {
			return `Имя «${prefix}${row.name}» в объекте уже есть. Перечитайте объект или задайте другое имя.`;
		}
	}
	return null;
}

/**
 * Сверяет правки состава с тем, что сейчас в файле: правленые строки должны там быть,
 * а новые имена не должны быть заняты.
 *
 * @param edits Правки состава из панели.
 * @param dto Свойства объекта из файла.
 * @returns Текст первого расхождения; null, если правки ложатся на файл.
 */
export function structConflict(edits: MetadataStructureEdits, dto: Record<string, unknown>): string | null {
	for (const list of edits.lists) {
		const current = namesOf(dto[list.kind]);
		const conflict = current ? rowsConflict(list.rows, current, '') : null;
		if (conflict) {
			return conflict;
		}
	}
	const sections = namesOf(dto.tabularSections);
	if (!sections) {
		return null;
	}
	const conflict = rowsConflict(edits.tabularSections, sections, '');
	if (conflict) {
		return conflict;
	}
	for (const ts of edits.tabularSections) {
		if (ts.deleted || !ts.originalName) {
			continue;
		}
		const section = recordsOf(dto.tabularSections).find((item) => item.name === ts.originalName);
		const nested = rowsConflict(ts.attributes, namesOf(section?.attributes) ?? [], `${ts.originalName}.`);
		if (nested) {
			return nested;
		}
	}
	return null;
}

/** Операции структуры из правок: переименования, затем удаления, затем добавления. */
export function structOpsFromEdits(edits: MetadataStructureEdits, objectXml: string, schema: string): MdSparrowParams[] {
	const ops: MdSparrowParams[] = [];
	const base = { objectXml, schemaVersion: schema };
	for (const ts of edits.tabularSections) {
		if (!ts.deleted && ts.originalName && ts.name !== ts.originalName) {
			ops.push({ op: 'cf-md-tabular-section-rename', ...base, oldName: ts.originalName, newName: ts.name });
		}
	}
	for (const list of edits.lists) {
		for (const row of list.rows) {
			if (!row.deleted && row.originalName && row.name !== row.originalName) {
				ops.push({ op: STRUCT_OPS[list.kind].rename, ...base, oldName: row.originalName, newName: row.name });
			}
		}
	}
	for (const ts of edits.tabularSections) {
		if (ts.deleted) {
			continue;
		}
		for (const row of ts.attributes) {
			if (!row.deleted && row.originalName && row.name !== row.originalName) {
				ops.push({
					op: 'cf-md-tabular-attribute-rename',
					...base,
					tabularSection: ts.name,
					oldName: row.originalName,
					newName: row.name,
				});
			}
		}
	}
	for (const list of edits.lists) {
		for (const row of list.rows) {
			if (row.deleted && row.originalName) {
				ops.push({ op: STRUCT_OPS[list.kind].del, ...base, name: row.originalName });
			}
		}
	}
	for (const ts of edits.tabularSections) {
		if (ts.deleted) {
			if (ts.originalName) {
				ops.push({ op: 'cf-md-tabular-section-delete', ...base, name: ts.originalName });
			}
			continue;
		}
		for (const row of ts.attributes) {
			if (row.deleted && row.originalName) {
				ops.push({ op: 'cf-md-tabular-attribute-delete', ...base, tabularSection: ts.name, name: row.originalName });
			}
		}
	}
	for (const list of edits.lists) {
		for (const row of list.rows) {
			if (!row.deleted && !row.originalName) {
				ops.push({ op: STRUCT_OPS[list.kind].add, ...base, name: row.name });
			}
		}
	}
	for (const ts of edits.tabularSections) {
		if (ts.deleted) {
			continue;
		}
		if (!ts.originalName) {
			ops.push({ op: 'cf-md-tabular-section-add', ...base, name: ts.name });
		}
		for (const row of ts.attributes) {
			if (!row.deleted && !row.originalName) {
				ops.push({ op: 'cf-md-tabular-attribute-add', ...base, tabularSection: ts.name, name: row.name });
			}
		}
	}
	return ops;
}

/** Строки, которые панель не двигала: наибольшая общая подпоследовательность двух порядков. */
function unmovedNames(read: readonly string[], order: readonly string[]): Set<string> {
	const common = Array.from({ length: read.length + 1 }, () => new Array<number>(order.length + 1).fill(0));
	for (let i = read.length - 1; i >= 0; i--) {
		for (let j = order.length - 1; j >= 0; j--) {
			common[i][j] =
				read[i] === order[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
		}
	}
	const kept = new Set<string>();
	let i = 0;
	let j = 0;
	while (i < read.length && j < order.length) {
		if (read[i] === order[j]) {
			kept.add(read[i]);
			i++;
			j++;
		} else if (common[i + 1][j] >= common[i][j + 1]) {
			i++;
		} else {
			j++;
		}
	}
	return kept;
}

/**
 * Порядок строк для записи: перестановки панели поверх того, что сейчас в файле.
 *
 * Переставленными считаются новые строки и те, что не входят в наибольшую общую
 * подпоследовательность прочитанного порядка и порядка панели. Прочие строки, в том числе
 * добавленные вне панели, остаются на своих местах в файле, а переставленная встаёт за ту,
 * что стоит перед ней в панели. Строк, которых в файле уже нет, порядок не касается.
 *
 * @param current Имена в файле после переименований, удалений и добавлений панели.
 * @param order Порядок панели.
 * @returns Имена в новом порядке; null, если порядок в файле менять не нужно.
 */
export function mergeStructOrder(current: readonly string[], order: MetadataStructOrder): string[] | null {
	const kept = unmovedNames(
		order.read,
		order.rows.flatMap((row) => (row.originalName ? [row.originalName] : []))
	);
	const moved = new Set(
		order.rows.filter((row) => !row.originalName || !kept.has(row.originalName)).map((row) => row.name)
	);
	const result = current.filter((name) => !moved.has(name));
	order.rows.forEach((row, index) => {
		if (!moved.has(row.name) || !current.includes(row.name)) {
			return;
		}
		let at = 0;
		for (let prev = index - 1; prev >= 0; prev--) {
			const found = result.indexOf(order.rows[prev].name);
			if (found >= 0) {
				at = found + 1;
				break;
			}
		}
		result.splice(at, 0, row.name);
	});
	return result.every((name, index) => name === current[index]) ? null : result;
}

/** Переставляла ли панель строки хотя бы в одном списке. */
function structOrderEdited(edits: MetadataStructureEdits): boolean {
	return (
		edits.lists.some((list) => list.order) ||
		Boolean(edits.tabularSectionsOrder) ||
		edits.tabularSections.some((ts) => !ts.deleted && ts.order)
	);
}

/**
 * Операции порядка по тому, что сейчас в файле: только для списков, в которых панель
 * переставляла строки.
 *
 * @param edits Правки состава из панели.
 * @param dto Свойства объекта из файла после операций состава.
 */
export function structReorderOps(
	edits: MetadataStructureEdits,
	dto: Record<string, unknown>,
	objectXml: string,
	schema: string
): MdSparrowParams[] {
	const ops: MdSparrowParams[] = [];
	const base = { objectXml, schemaVersion: schema };
	for (const list of edits.lists) {
		const reorder = STRUCT_OPS[list.kind].reorder;
		const current = namesOf(dto[list.kind]);
		const order = reorder && list.order && current ? mergeStructOrder(current, list.order) : null;
		if (reorder && order) {
			ops.push({ op: reorder, ...base, payloadJson: JSON.stringify(order) });
		}
	}
	const sections = recordsOf(dto.tabularSections);
	const tsOrder = edits.tabularSectionsOrder
		? mergeStructOrder(namesOf(dto.tabularSections) ?? [], edits.tabularSectionsOrder)
		: null;
	if (tsOrder) {
		ops.push({ op: 'cf-md-tabular-section-reorder', ...base, payloadJson: JSON.stringify(tsOrder) });
	}
	for (const ts of edits.tabularSections) {
		if (ts.deleted || !ts.order) {
			continue;
		}
		const section = sections.find((item) => item.name === ts.name);
		const order = section ? mergeStructOrder(namesOf(section.attributes) ?? [], ts.order) : null;
		if (order) {
			ops.push({
				op: 'cf-md-tabular-attribute-reorder',
				...base,
				tabularSection: ts.name,
				payloadJson: JSON.stringify(order),
			});
		}
	}
	return ops;
}

/** Имена после переименований, удалений и добавлений, которые уже стоят в пакете. */
export function projectStructNames(
	edits: MetadataStructureEdits,
	dto: Record<string, unknown>
): Record<string, unknown> {
	function project<T>(current: readonly T[], rows: readonly MetadataStructRowEdit[], nameOf: (row: T) => string) {
		const changed = new Map(rows.map((row) => [row.originalName, row]));
		return [
			...current.flatMap((row) => {
				const name = nameOf(row);
				const edit = changed.get(name);
				return edit?.deleted ? [] : [{ name: edit?.name || name, original: row }];
			}),
			...rows.filter((row) => !row.originalName && !row.deleted).map((row) => ({ name: row.name, original: undefined })),
		];
	}
	const result = { ...dto };
	for (const list of edits.lists) {
		result[list.kind] = project(namesOf(dto[list.kind]) ?? [], list.rows, (name) => name)
			.map(({ name }) => ({ name }));
	}
	const sections = recordsOf(dto.tabularSections);
	const changes = new Map(edits.tabularSections.map((section) => [section.name, section.attributes]));
	result.tabularSections = project(sections, edits.tabularSections, (section) => String(section.name))
		.map(({ name, original }) => ({
			name,
			attributes: project(namesOf(original?.attributes) ?? [], changes.get(name) ?? [], (name) => name)
				.map(({ name }) => ({ name })),
		}));
	return result;
}

/** Синонимы адресуются по именам после операций состава, у вложенных реквизитов важен и владелец. */
export function structureSynonymPatch(edits: MetadataStructureEdits) {
	const lists = [...edits.lists, { kind: 'tabularSections', rows: edits.tabularSections }];
	const synonyms = lists.flatMap(({ kind, rows }) => rows.flatMap(({ name, synonym, deleted }) =>
		!deleted && synonym !== undefined ? [{ kind, name, synonym }] : []
	));
	const children = [
		...edits.lists.flatMap(({ kind, rows }) =>
			['attributes', 'dimensions', 'resources'].includes(kind)
				? rows.flatMap(({ name, type, deleted }) => !deleted && type !== undefined
					? [{ kind, name, fields: { type } }] : [])
				: []),
		...edits.tabularSections.flatMap((section) => section.deleted ? [] :
			section.attributes.flatMap(({ name, synonym, type, deleted }) =>
				!deleted && (synonym !== undefined || type !== undefined)
					? [{ kind: 'attributes', tabularSection: section.name, name, fields: {
						...(synonym !== undefined ? { synonym } : {}), ...(type !== undefined ? { type } : {}),
					} }]
					: [])),
	];
	return { synonyms, children };
}

/** Только изменённые поля: прочие могут быть обновлены операциями состава. */
function changedObjectFields(before: Record<string, unknown>, after: Record<string, unknown>): Record<string, unknown> {
	return Object.fromEntries(Object.entries(after).flatMap(([key, value]) => {
		const old = before[key];
		if (!objectPropsNeedWrite(old, value)) {
			return [];
		}
		return [[key, isRecord(old) && isRecord(value) ? changedObjectFields(old, value) : value]];
	}));
}

function setEditedSynonyms(list: unknown, rows: readonly MetadataStructRowEdit[]): void {
	const synonyms = new Map<string, string>();
	for (const row of rows) {
		if (!row.deleted && row.name && row.synonym !== undefined) {
			synonyms.set(row.name, row.synonym);
		}
	}
	for (const item of recordsOf(list)) {
		if (typeof item.name === 'string' && synonyms.has(item.name)) {
			item.synonym = synonyms.get(item.name);
		}
	}
}

/**
 * Переносит в DTO синонимы, правленые в панели: строки ищутся по финальным именам,
 * синонимы прочих строк остаются как в файле.
 */
export function applySynonymEdits(dto: Record<string, unknown>, edits: MetadataStructureEdits): void {
	for (const list of edits.lists) {
		setEditedSynonyms(dto[list.kind], list.rows);
	}
	setEditedSynonyms(dto.tabularSections, edits.tabularSections);
}

/** Виды модулей объекта, которые панель предлагает открыть. */
const PANEL_MODULE_KINDS: ReadonlySet<string> = new Set<ModuleKind>([
	'object',
	'manager',
	'module',
	'valueManager',
	'recordSet',
]);

/** Открывает модуль команды объекта, создавая пустой файл при отсутствии. */
async function openCommandModuleFromPanel(objectXmlFsPath: string, commandName: string): Promise<void> {
	await openModuleFile(commandModuleFileOf(objectXmlFsPath, commandName), 'Создан пустой модуль команды');
}

/** Открывает модуль объекта заданного вида, создавая пустой файл при отсутствии. */
async function openObjectModuleFromPanel(objectXmlFsPath: string, moduleKind: string): Promise<void> {
	if (!PANEL_MODULE_KINDS.has(moduleKind)) {
		return;
	}
	const modulePath = moduleFileOf(objectXmlFsPath, moduleKind as ModuleKind);
	await openModuleFile(modulePath, `Создан пустой модуль: ${path.basename(modulePath)}`);
}

async function openModuleFile(modulePath: string, createdMessage: string): Promise<void> {
	const state = await ensureBslModuleFile(modulePath);
	if (state === 'binary') {
		void vscode.window.showInformationMessage(
			`Модуль защищён паролем и хранится двоичным: ${path.basename(modulePath, '.bsl')}.bin`
		);
		return;
	}
	if (state === 'created') {
		notifyQuiet(createdMessage);
	}
	const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(modulePath));
	await vscode.window.showTextDocument(doc, { preview: false });
}

async function openCommonModuleMethod(params: OpenMetadataObjectPropertiesParams, reference: string): Promise<void> {
	const target = commonModuleMethod(formatOfFile(params.objectXmlFsPath), reference);
	if (!target) {
		void vscode.window.showErrorMessage('Укажите метод общего модуля.');
		return;
	}
	const file = vscode.Uri.file(path.join(params.cwd, target.file));
	const doc = await vscode.workspace.openTextDocument(file);
	const line = findHandlerLine(doc.getText(), target.method);
	if (line < 0) {
		void vscode.window.showErrorMessage(`Метод «${target.method}» не найден.`);
		return;
	}
	await vscode.window.showTextDocument(doc, { preview: false, selection: new vscode.Range(line, 0, line, 0) });
}

function fileExists(file: string): Promise<boolean> {
	return fs.access(file).then(
		() => true,
		() => false
	);
}

/**
 * Писать ли описание самого объекта. Права ролей, подсистемы и прочие вкладки пишут свои файлы,
 * а объект пишется, когда правки меняют то, что сейчас в файле.
 */
export function objectPropsNeedWrite(current: unknown, dto: unknown): boolean {
	return JSON.stringify(dto) !== JSON.stringify(current);
}

/** Разбирает черновик закладки. Семантику дерева проверяет md-sparrow перед записью. */
export function parsePredefinedDraft(raw: unknown): PredefinedDraft | undefined {
	if (!isRecord(raw) || typeof raw.generation !== 'string' || !Array.isArray(raw.items)) {
		return undefined;
	}
	const items: PredefinedItem[] = [];
	for (const item of raw.items) {
		if (
			!isRecord(item) ||
			typeof item.id !== 'string' ||
			typeof item.parentId !== 'string' ||
			typeof item.name !== 'string' ||
			typeof item.code !== 'string' ||
			typeof item.description !== 'string' ||
			typeof item.folder !== 'boolean'
		) {
			return undefined;
		}
		const { id, parentId, name, code, description, folder, account, calculation } = item;
		const row: PredefinedItem = { id, parentId, name, code, description, folder };
		if (account !== undefined) {
			const parsed = parsePredefinedAccount(account);
			if (!parsed) {
				return undefined;
			}
			row.account = parsed;
		}
		if (calculation !== undefined) {
			if (!isRecord(calculation) || typeof calculation.actionPeriodIsBase !== 'boolean' ||
				!isStringArray(calculation.displaced) || !isStringArray(calculation.base) || !isStringArray(calculation.leading)) {
				return undefined;
			}
			const { actionPeriodIsBase, displaced, base, leading } = calculation;
			row.calculation = { actionPeriodIsBase, displaced, base, leading };
		}
		items.push(row);
	}
	return { generation: raw.generation, items };
}

function isStringArray(raw: unknown): raw is string[] {
	return Array.isArray(raw) && raw.every((entry) => typeof entry === 'string');
}

function parsePredefinedAccount(raw: unknown): PredefinedAccount | undefined {
	if (!isRecord(raw) || typeof raw.type !== 'string' || typeof raw.offBalance !== 'boolean' ||
		typeof raw.order !== 'string' || !isStringArray(raw.flags) || !Array.isArray(raw.subconto)) {
		return undefined;
	}
	const subconto: PredefinedSubconto[] = [];
	for (const value of raw.subconto) {
		if (!isRecord(value) || typeof value.type !== 'string' || typeof value.turnover !== 'boolean' ||
			!isStringArray(value.flags)) {
			return undefined;
		}
		const { type, turnover, flags } = value;
		subconto.push({ type, turnover, flags });
	}
	return { type: raw.type, offBalance: raw.offBalance, order: raw.order, flags: raw.flags, subconto };
}

function parseCompositionEdits(raw: unknown): CompositionEdit[] {
	if (raw === undefined) {
		return [];
	}
	if (!Array.isArray(raw)) {
		throw new Error('Некорректные правки состава.');
	}
	return raw.map((row) => {
		if (
			!isRecord(row) || !isCompositionSection(row.section) || typeof row.name !== 'string' ||
			typeof row.ref !== 'string' || typeof row.value !== 'string'
		) {
			throw new Error('Некорректные правки состава.');
		}
		const { section, name, ref, value } = row;
		return { section, name, ref, value };
	});
}

function registerEditableSaveHandler(
	context: vscode.ExtensionContext,
	panel: vscode.WebviewPanel,
	params: OpenMetadataObjectPropertiesParams,
	runtime: Awaited<ReturnType<typeof ensureMdSparrowRuntime>>,
	schema: string,
	editable: MetadataPanelEditableModel,
	current: { props: MdObjectPropertiesDto | null; structure: MdObjectStructureDto | null; origin?: MetadataPanelOriginModel },
	candidates: MetadataEditCandidates,
	enums: MetadataEnumDictionary,
	watch: MetadataFileWatch,
	rights: PanelRightsState,
	subsystemsModel?: MetadataPanelSubsystemsModel,
	relatedWatches: MetadataFileWatch[] = [],
	commandsWatch?: MetadataFileWatch
): void {
	const watches = [watch, ...relatedWatches];
	const enqueue = params.enqueueMutation ?? (<T,>(fn: () => Promise<T>): Promise<T> => fn());
	let saving = false;
	let queue: Promise<unknown> = Promise.resolve();

	/** Операции панели над объектом идут по очереди, события его файла на это время откладываются. */
	function inTurn<T>(operation: () => Promise<T>): Promise<T> {
		const run = watches.reduceRight((inner, watcher) => () => watcher.run(inner), operation);
		const next = queue.then(run);
		queue = next.catch(() => undefined);
		return next;
	}

	// Страница перечитывает объект сразу либо спрашивает, если в ней есть несохранённые правки
	const externalChange = (): void => { void panel.webview.postMessage({ type: 'externalChange' }); };
	for (const watcher of watches) {
		watcher.onDidChange(externalChange);
	}

	// Меняются только права. Версия файла и черновик на странице остаются прежними.
	watchMetadataSupport(panel, () => params.objectXmlFsPath, () => inTurn(async () => {
		const origin = await loadOriginModel(runtime, params, current.props);
		if (current.origin?.support === origin?.support && current.origin?.readonlyReason === origin?.readonlyReason) {
			return;
		}
		const next = buildEditableModel(current.props, current.structure, current.props?.internalName ?? '', candidates, enums, origin);
		if (!next) {
			return;
		}
		const inheritance = await readObjectInheritance(runtime, params, schema, current.props);
		if (inheritance) {
			Object.assign(next, projectInheritedProperties(next.props, next.tabs, inheritance, next.readonly));
		}
		current.origin = origin;
		editable.readonly = next.readonly;
		editable.tabs = next.tabs;
		const structureLists = buildStructureLists(current.props, current.structure);
		await panel.webview.postMessage({
			type: 'supportChanged', origin, readonly: editable.readonly, editableTabs: editable.tabs, structureLists,
		});
	}));

	/** Перечитывает объект и отдаёт модель странице; при неудаче возвращает причину. */
	async function rereadAndPushModel(): Promise<string | undefined> {
		await Promise.all(watches.map((watcher) => watcher.remember()));
		const [propsResult, structureResult, subsystemNodes] = await Promise.all([
			runMdSparrowJson<MdObjectPropertiesDto>(
				runtime,
				{ op: 'cf-md-object-get', objectXml: params.objectXmlFsPath, schemaVersion: schema },
				params.cwd
			),
			runMdSparrowJson<MdObjectStructureDto>(
				runtime,
				{ op: 'cf-md-object-structure-get', objectXml: params.objectXmlFsPath, schemaVersion: schema },
				params.cwd
			),
			subsystemsModel ? loadSubsystemNodes(runtime, params, schema) : Promise.resolve(null),
		]);
		if (!propsResult.ok) {
			return toUserFacingReadError(propsResult.error).slice(0, ERR_PREVIEW);
		}
		const structureDto = structureResult.ok ? structureResult.value : null;
		const subsystems = buildSubsystemsModel(subsystemNodes, params, propsResult.value, structureDto);
		if (subsystems && subsystemsModel) {
			subsystemsModel.nodes = subsystems.nodes;
		}
		// После смены графика поля даты и значения выбираются из нового регистра
		const scheduleAware = await withScheduleCandidates(runtime, params, schema, propsResult.value, candidates);
		const refContent = await loadRefContentModel(runtime, params, schema, propsResult.value);
		const commandInterface = await loadCommandInterfaceModel(runtime, params, schema, propsResult.value);
		rights.object = undefined;
		const roleRights = await loadRoleRightsModel(runtime, params, schema, propsResult.value);
		const origin = await loadOriginModel(runtime, params, propsResult.value);
		const inheritance = await readObjectInheritance(runtime, params, schema, propsResult.value);
		const vm = buildViewModel(
			params,
			propsResult.value,
			structureDto,
			[],
			scheduleAware,
			enums,
			subsystems,
			refContent,
			commandInterface,
			roleRights,
			origin,
			schema,
			inheritance
		);
		await loadCommonChoices(runtime, params, schema, vm.editable);
		if (vm.editable) {
			current = { props: propsResult.value, structure: structureDto, origin };
			editable.choices = vm.editable.choices;
			editable.readonly = vm.editable.readonly;
			editable.props = vm.editable.props;
			editable.tabs = vm.editable.tabs;
		}
		void panel.webview.postMessage({
			type: 'modelUpdated',
			readonly: editable.readonly,
			tabs: vm.tabs,
			props: editable.props,
			editableTabs: editable.tabs, choices: editable.choices,
			structureLists: vm.structureLists,
			subsystems: vm.subsystems,
			refContent: vm.refContent,
			commandInterface: vm.commandInterface,
			roleRights: vm.roleRights,
			commonAttributes: vm.commonAttributes,
			standardAttributes: vm.standardAttributes,
			origin: vm.origin,
			tabsChanged: true,
		});
		return undefined;
	}

	/**
	 * Перечитывает объект по просьбе страницы: файл изменился вне панели. Объект,
	 * переименованный или удалённый из дерева, панель не перечитывает, а уходит вслед за ним.
	 */
	async function reload(): Promise<void> {
		if (await fileExists(params.objectXmlFsPath)) {
			const error = await rereadAndPushModel();
			if (error) {
				log.warn(`панель свойств не перечитана: ${error}`);
				void panel.webview.postMessage({ type: 'reloadFailed', error });
			}
			return;
		}
		// Отсутствие файла тоже версия: вернувшийся файл снова будит панель
		await watch.remember();
		const move = watch.moved();
		if (move && (!move.to || (await fileExists(move.to)))) {
			panel.dispose();
			if (move.to) {
				await openMetadataObjectPropertiesEditor(context, { ...params, objectXmlFsPath: move.to });
			}
			return;
		}
		const error = 'Файл объекта удалён или переименован.';
		log.warn(`панель свойств не перечитана: ${error}`);
		void panel.webview.postMessage({ type: 'reloadFailed', error });
	}

	async function runOneMutation(opParams: MdSparrowParams): Promise<string | null> {
		const res = await runMdSparrowParamsMutation(runtime, opParams, { cwd: params.cwd });
		if (res.exitCode !== 0) {
			const errText = (res.stderr.trim() || res.stdout.trim() || `код ${res.exitCode}`).slice(0, ERR_PREVIEW);
			log.error(`${opParams.op}: ${errText}`);
			return errText;
		}
		return null;
	}

	/** Читает актуальный состав подсистемы и готовит изменение для общей записи. */
	async function subsystemMutation(edit: { xmlPath: string; member: boolean }): Promise<MdSparrowParams | undefined> {
		if (!subsystemsModel) {
			throw new Error('Вкладка подсистем не загружена.');
		}
		const read = await runMdSparrowJson<MdObjectPropertiesDto>(
			runtime,
			{ op: 'cf-md-object-get', objectXml: edit.xmlPath, schemaVersion: schema },
			params.cwd
		);
		if (!read.ok) {
			throw new Error(toUserFacingReadError(read.error).slice(0, ERR_PREVIEW));
		}
		const refs = new Set(read.value.contentRefs ?? []);
		const ref = subsystemsModel.objectRef;
		if (refs.has(ref) === edit.member) {
			return undefined;
		}
		if (edit.member) {
			refs.add(ref);
		} else {
			refs.delete(ref);
		}
		return {
			op: 'cf-md-object-set',
			objectXml: edit.xmlPath,
			schemaVersion: schema,
			payloadJson: JSON.stringify({ ...read.value, contentRefs: [...refs] }),
		};
	}

	/** Читает актуальный состав плана обмена и готовит изменение для общей записи. */
	async function exchangeContentMutation(
		edits: Array<{ ref: string; member: boolean; mode?: string }>
	): Promise<MdSparrowParams> {
		const read = await runMdSparrowJson<Array<{ ref: string; mode: string }>>(
			runtime,
			{ op: 'cf-md-exchange-plan-content-get', objectXml: params.objectXmlFsPath, schemaVersion: schema },
			params.cwd
		);
		if (!read.ok) {
			throw new Error(toUserFacingReadError(read.error).slice(0, ERR_PREVIEW));
		}
		const members = new Map(read.value.map((member) => [member.ref, member.mode]));
		for (const edit of edits) {
			if (edit.member) {
				members.set(edit.ref, edit.mode || members.get(edit.ref) || 'Deny');
			} else {
				members.delete(edit.ref);
			}
		}
		return {
			op: 'cf-md-exchange-plan-content-set',
			objectXml: params.objectXmlFsPath,
			schemaVersion: schema,
			payloadJson: JSON.stringify([...members.entries()].map(([ref, mode]) => ({ ref, mode }))),
		};
	}

	async function saveOperations(msg: MetadataPanelSaveMessage): Promise<MdSparrowParams[]> {
		const predefined = parsePredefinedDraft(msg.predefined);
		if (msg.predefined !== undefined && (!predefined || !PREDEFINED_KINDS.has(editable.props.kind))) {
			throw new Error('Некорректные предопределённые данные.');
		}
		const structureEdits = parseStructureEdits(msg.structure);
		const structureError = structureEdits && validateStructureEdits(structureEdits);
		if (structureError) {
			throw new Error(structureError);
		}
		const read = await runMdSparrowJson<MdObjectPropertiesDto>(
			runtime,
			{ op: 'cf-md-object-get', objectXml: params.objectXmlFsPath, schemaVersion: schema },
			params.cwd
		);
		if (!read.ok) {
			throw new Error(toUserFacingReadError(read.error).slice(0, ERR_PREVIEW));
		}
		const before = read.value as unknown as Record<string, unknown>;
		const conflict = structureEdits && structConflict(structureEdits, before);
		if (conflict) {
			throw new Error(conflict);
		}

		const operations: MdSparrowParams[] = [];
		const base = { objectXml: params.objectXmlFsPath, schemaVersion: schema };
		const add = (op: MdSparrowParams['op'], payload: unknown): void => {
			operations.push({ ...base, op, payloadJson: JSON.stringify(payload) });
		};
		if (msg.commonChoices && Object.keys(msg.commonChoices).length) {
			const shown = editable.choices;
			if (!shown || editable.props.kind !== 'commonAttribute' ||
				!Object.entries(msg.commonChoices).every(([key, value]) => isChoiceEdit(key) && typeof value === 'string')) {
				throw new Error('Перечитайте свойства выбора общего реквизита.');
			}
			const choiceTarget = { ...base, kind: 'commonAttribute', name: editable.props.internalName };
			const current = await runMdSparrowJson<ChoiceProperties>(runtime,
				{ ...choiceTarget, op: 'cf-md-child-choice-get' }, params.cwd);
			if (!current.ok || current.value.readonly) { throw new Error('Свойства выбора недоступны для записи.'); }
			const change = choiceEdits(current.value, shown.generation, msg.commonChoices);
			operations.push({ ...choiceTarget, op: 'cf-md-child-choice-set', payloadJson: JSON.stringify(change) });
		}
		const roleRightsEdits = parseRoleRightsEdits(msg.roleRights);
		const roleRightsFlags = parseRoleRightsFlags(msg.roleRightsFlags);
		const templates = msg.roleTemplates;
		if (templates !== undefined && (!rights.role || !Array.isArray(templates) ||
			templates.some((item) => !isRecord(item) || typeof item.name !== 'string' || typeof item.condition !== 'string'))) {
			throw new Error('Проверьте имена и текст шаблонов ограничений.');
		}
		if (roleRightsEdits.length > 0 || Object.keys(roleRightsFlags).length > 0 || templates !== undefined) {
			if (isMetadataFileDirty(roleRightsFile(params.objectXmlFsPath))) {
				throw new Error('Сохраните изменения файла прав роли.');
			}
			add('cf-role-rights-set', { edits: roleRightsEdits, flags: roleRightsFlags, templates });
		}
		const objectRightsEdits = parseObjectRightsEdits(msg.objectRights);
		if (objectRightsEdits.length > 0) {
			add('cf-object-rights-set', { edits: objectRightsEdits });
		}
		const visibilityEdits = Array.isArray(msg.commandVisibility) ? msg.commandVisibility : [];
		if (visibilityEdits.length > 0) {
			const current = await readCommandInterface(runtime, params, schema);
			if (!current.ok) {
				throw new Error(toUserFacingReadError(current.error).slice(0, ERR_PREVIEW));
			}
			const visibility = applyCommandVisibilityEdits(visibilityEdits, current.value.visibility, current.value.commandDefaults);
			add('cf-md-subsystem-command-visibility-set', visibility);
		}
		const commandInterface = [
			{ edits: parseCommandPlacement(msg.commandPlacement), op: 'cf-md-subsystem-command-placement-set' },
			{ edits: parseCommandOrder(msg.commandOrder), op: 'cf-md-subsystem-command-order-set' },
			{ edits: parseRefOrder(msg.subsystemsOrder), op: 'cf-md-subsystem-subsystems-order-set' },
			{ edits: parseRefOrder(msg.groupsOrder), op: 'cf-md-subsystem-groups-order-set' },
		] as const;
		for (const { edits, op } of commandInterface) {
			if (edits) {
				add(op, edits);
			}
		}
		for (const edit of parseSubsystemEdits(msg.subsystems)) {
			const mutation = await subsystemMutation(edit);
			if (mutation) {
				operations.push(mutation);
			}
		}

		const after = applyEditedScalars(before, msg.payload, editable.tabs);
		const contentEdits = parseContentEdits(msg.content);
		const exchangeEdits = contentEdits.filter((edit) => edit.key === 'exchangeContent');
		if (exchangeEdits.length > 0) {
			operations.push(await exchangeContentMutation(exchangeEdits));
		}
		for (const edit of contentEdits) {
			if (edit.key === 'exchangeContent') {
				continue;
			}
			if (edit.key === 'contentMembers') {
				const members = recordsOf(after.contentMembers);
				const index = members.findIndex((member) => member.ref === edit.ref);
				if (edit.member && index >= 0) {
					members[index] = { ...members[index], mode: edit.mode ?? members[index].mode };
				} else if (edit.member) {
					members.push({ ref: edit.ref, mode: edit.mode ?? 'USE', conditionalSeparation: '' });
				} else if (index >= 0) {
					members.splice(index, 1);
				}
				after.contentMembers = members;
			} else {
				const refs = new Set(Array.isArray(after[edit.key]) ? (after[edit.key] as unknown[]).map(String) : []);
				if (edit.member) {
					refs.add(edit.ref);
				} else {
					refs.delete(edit.ref);
				}
				after[edit.key] = [...refs];
			}
		}

		if (structureEdits) {
			const structural = structOpsFromEdits(structureEdits, base.objectXml, schema);
			const reorder = structOrderEdited(structureEdits)
				? structReorderOps(structureEdits, projectStructNames(structureEdits, before), base.objectXml, schema)
				: [];
			operations.push(...structural, ...reorder);
			const { synonyms, children } = structureSynonymPatch(structureEdits);
			if (structural.length + reorder.length > 0 || children.length > 0) {
				const fields = changedObjectFields(before, after);
				if (Object.keys(fields).length > 0 || synonyms.length > 0 || children.length > 0) {
					add('cf-md-object-patch', { fields, synonyms, children });
				}
			} else {
				applySynonymEdits(after, structureEdits);
				if (objectPropsNeedWrite(before, after)) {
					add('cf-md-object-set', after);
				}
			}
		} else if (objectPropsNeedWrite(before, after)) {
			add('cf-md-object-set', after);
		}
		if (msg.inheritanceResets !== undefined) {
			const available = new Map(editable.tabs.flatMap((tab) => tab.groups.flatMap((group) => group.fields))
				.filter((field) => field.inheritance && !field.readonly)
				.map((field) => [field.path, field.inheritance]));
			if (!Array.isArray(msg.inheritanceResets) || editable.readonly || !propsIsAdopted(read.value)) {
				throw new Error('Сброс переопределений для этого объекта недоступен.');
			}
			const entries = msg.inheritanceResets.map((entry) => {
				const field = isRecord(entry) && typeof entry.path === 'string' ? available.get(entry.path) : undefined;
				if (!field || !isRecord(entry) || entry.generation !== field.generation) {
					throw new Error('Переопределение изменилось на диске. Перечитайте свойства.');
				}
				return [field.key, field.generation];
			});
			if (entries.length > 0) {
				add('cf-md-object-inheritance-reset', Object.fromEntries(entries));
			}
		}
		if (msg.standardAttributes !== undefined) {
			if (!isRecord(msg.standardAttributes)) {
				throw new Error('Некорректные свойства стандартных реквизитов.');
			}
			add('cf-md-standard-attributes-set', msg.standardAttributes);
		}
		if (msg.characteristics !== undefined) {
			if (!CHARACTERISTIC_TYPES.has(objectTypeFromKind(editable.props.kind)) || !isRecord(msg.characteristics)) {
				throw new Error('Некорректные настройки характеристик.');
			}
			add('cf-md-characteristics-set', msg.characteristics);
		}
		if (msg.additionalIndexes !== undefined) {
			if (
				!supportsAdditionalIndexes(objectTypeFromKind(editable.props.kind), schema, params.objectXmlFsPath) ||
				!isRecord(msg.additionalIndexes)
			) {
				throw new Error('Некорректные дополнительные индексы.');
			}
			add('cf-md-additional-indexes-set', msg.additionalIndexes);
		}
		const compositionEdits = parseCompositionEdits(msg.composition);
		if (compositionEdits.some((edit) => edit.section === 'recorders') && read.value.kind === 'informationRegister'
			&& (!isRecord(after.register) || after.register.writeMode !== 'RECORDER_SUBORDINATE')) {
			throw new Error('Для независимого регистра отмените изменения в списке регистраторов.');
		}
		const ownerType = objectTypeFromKind(editable.props.kind);
		if (!FUNCTIONAL_OPTION_TYPES.includes(ownerType) && compositionEdits.some((edit) => edit.section === 'functionalOptions')) {
			throw new Error('Для этого объекта нельзя назначить функциональные опции.');
		}
		if (!supportsCommonAttributes(ownerType) &&
			compositionEdits.some((edit) => edit.section === 'commonAttributes')) {
			throw new Error('Для этого объекта нельзя назначить общие реквизиты.');
		}
		if (compositionEdits.length > 0 && isFileChildDescriptor(objectTypeFromKind(editable.props.kind))) {
			throw new Error('Включение в состав настраивается в свойствах объекта.');
		}
		for (const edit of compositionEdits) {
			const target = relationTarget(params.cfgPath, edit.section, edit.name);
			if (target && isMetadataFileDirty(target.objectXmlFsPath)) {
				throw new Error(`Сохраните изменения объекта «${edit.name}» перед изменением состава.`);
			}
		}
		for (const section of COMPOSITION_SECTIONS) {
			const edits = compositionEdits.filter((edit) => edit.section === section);
			if (edits.length > 0) {
				operations.push({
					...base,
					op: 'cf-object-composition-set',
					tag: section,
					payloadJson: JSON.stringify(edits.map(({ name, ref, value }) => ({ name, ref, value }))),
				});
			}
		}
		if (predefined) {
			add('cf-md-predefined-set', predefined);
		}
		if (visibilityEdits.length > 0 || commandInterface.some(({ edits }) => edits !== null)) {
			const conflict = await commandInterfaceWriteConflict(params.objectXmlFsPath, commandsWatch);
			if (conflict) {
				throw new Error(conflict);
			}
		}
		if (rights.role && !(await rights.role.isCurrent())) {
			throw new Error('Права роли изменились. Перечитайте свойства.');
		}
		if (objectRightsEdits.length > 0) {
			const roles = objectRightsEdits.map((edit) => edit.role);
			const latest = await loadObjectRights(runtime, params);
			if (!latest.model || objectRightsChanged(rights.object, latest.model, roles)) {
				throw new Error(latest.error || 'Права на объект изменились. Перечитайте свойства.');
			}
			const { cfgPath } = params;
			const dirty = cfgPath && roles.find((role) => isMetadataFileDirty(roleRightsFile(cfgPath, role)));
			if (dirty) {
				throw new Error(`Сохраните изменения в файле прав роли «${dirty}».`);
			}
		}
		return operations;
	}

	async function handleSave(msg: MetadataPanelSaveMessage): Promise<void> {
		try {
			// Для правки нужны данные с учётом предыдущих записей в очереди.
			await enqueue(async () => {
				const objectXml = params.objectXmlFsPath;
				if (isMetadataFileDirty(objectXml)) {
					throw new Error('Сначала сохраните или отмените правки в файле объекта.');
				}
				// План собирается заново с диска. Защищаем эту версию до завершения записи в CLI.
				const expectedSha256 = await metadataFileVersion(objectXml);
				const operations = await saveOperations(msg);
				if (operations.length > 0) {
					const mutation: MdSparrowParams = operations.length === 1 && operations[0].objectXml === objectXml
						? operations[0] : { op: 'batch', operations };
					const error = await runOneMutation({ ...mutation, objectXml, expectedSha256 });
					if (error) {
						throw new Error(error);
					}
				}
			});
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			void panel.webview.postMessage({ type: 'saved', ok: false, error: message });
			return;
		}
		const refreshError = await rereadAndPushModel();
		void panel.webview.postMessage({ type: 'saved', ok: true });
		if (refreshError) {
			void panel.webview.postMessage({ type: 'reloadFailed', error: refreshError });
		}
		void vscode.commands.executeCommand('1c-platform-tools.metadata.refresh');
	}

	async function handleFileChild(msg: MetadataPanelSaveMessage): Promise<void> {
		const { childKind, action, name } = msg;
		if (childKind !== 'form' && childKind !== 'template') {
			return;
		}
		const itemsKind = childKind === 'form' ? 'objectForms' : 'objectTemplates';
		const field = editable.tabs.flatMap((tab) => tab.groups)
			.flatMap((group) => group.fields).find((candidate) => candidate.itemsKind === itemsKind);
		if (!field || (action !== 'add' && (!name || !field.items?.includes(name)))) {
			return;
		}
		if (action === 'open' && name) {
			const title = `${editable.props.internalName}.${name}`;
			if (childKind === 'template') {
				await openMetadataTemplate(context, {
					propertyPalette: params.propertyPalette,
					objectXml: params.objectXmlFsPath, name, title, cwd: params.cwd, schema: async () => schema,
				});
			} else {
				const structure = await runMdSparrowJson<MdObjectStructureDto>(
					runtime,
					{ op: 'cf-md-object-structure-get', objectXml: params.objectXmlFsPath, schemaVersion: schema },
					params.cwd
				);
				const form = structure.ok
					? structure.value.forms?.find((item) => item.name === name)
					: undefined;
				await openObjectFormViewer({
					objectXml: params.objectXmlFsPath,
					name,
					title,
					cwd: params.cwd,
					cfgPath: params.cfgPath,
					schemaFlag: schema,
					propertyPalette: params.propertyPalette,
				}, form);
			}
			return;
		}
		if (field.readonly || editable.readonly) {
			return;
		}

		const base = { objectXml: params.objectXmlFsPath, schemaVersion: schema };
		let operation: MdSparrowParams;
		let success: string;
		if (action === 'add') {
			const kind = objectTypeFromKind(editable.props.kind);
			const addDcs = childKind === 'template'
				? await askDcsTemplate(metadataObjectTypeHasMainDcs(kind))
				: undefined;
			const newName = childKind === 'form' ? await askChildName(childKindTitle(childKind)) : addDcs?.name;
			if (!newName) {
				return;
			}
			operation = addDcs
				? dcsTemplateMutationParams('cf-dcs-template-add', base, newName, addDcs.makeMain)
				: { ...base, op: childMutationOp(childKind, action), name: newName };
			success = childKindAddedMessage(childKind, newName);
		} else if (action === 'rename' && name) {
			const newName = await askChildName('Переименование', name);
			if (!newName) {
				return;
			}
			operation = { ...base, op: childMutationOp(childKind, action), oldName: name, newName };
			success = `Переименовано: ${name} -> ${newName}`;
		} else if (action === 'delete' && name) {
			if (!(await confirmChildDelete(name, true))) {
				return;
			}
			operation = { ...base, op: childMutationOp(childKind, action), name };
			success = `Удалено: «${name}»`;
		} else {
			return;
		}

		const error = await enqueue(() => runOneMutation(operation));
		if (error) {
			throw new Error(error);
		}
		notifyQuiet(success);
		const refreshError = await rereadAndPushModel();
		if (refreshError) {
			void panel.webview.postMessage({ type: 'reloadFailed', error: refreshError });
		}
		void vscode.commands.executeCommand('1c-platform-tools.metadata.refresh');
		if (action === 'add' && childKind === 'template' && operation.name) {
			await openMetadataTemplate(context, {
				objectXml: params.objectXmlFsPath,
				name: operation.name,
				title: `${editable.props.internalName}.${operation.name}`,
				cwd: params.cwd,
				schema: async () => schema,
				requireDcs: true,
			});
		}
	}

	panel.webview.onDidReceiveMessage(
		async (msg: MetadataPanelSaveMessage) => {
			if (!msg) {
				return;
			}
			if (msg.type === 'objectFileChild') {
				try {
					if (msg.action === 'open') {
						await handleFileChild(msg);
					} else {
						await inTurn(() => handleFileChild(msg));
					}
				} catch (error) {
					const message = error instanceof Error ? error.message : String(error);
					void vscode.window.showErrorMessage(message.slice(0, ERR_PREVIEW));
				} finally {
					if (msg.action !== 'open') {
						void panel.webview.postMessage({ type: 'objectFileChildDone' });
					}
				}
				return;
			}
			if (msg.type === 'openMethod' && typeof msg.name === 'string') {
				try {
					await openCommonModuleMethod(params, msg.name);
				} catch {
					void vscode.window.showErrorMessage('Не удалось открыть общий модуль.');
				}
				return;
			}
			if (msg.type === 'openObjectCommand' && typeof msg.name === 'string') {
				await openCommandModuleFromPanel(params.objectXmlFsPath, msg.name);
				return;
			}
			if (msg.type === 'openModule' && typeof msg.module === 'string') {
				try {
					await openObjectModuleFromPanel(params.objectXmlFsPath, msg.module);
				} catch (e) {
					const errMsg = e instanceof Error ? e.message : String(e);
					void vscode.window.showErrorMessage(`Не удалось открыть модуль: ${errMsg}`.slice(0, ERR_PREVIEW));
				}
				return;
			}
			if (msg.type === 'openJobSchedule' && editable.props.kind === 'scheduledJob') {
				try {
					await openJobSchedule(context, runtime, {
						file: jobScheduleFile(params.objectXmlFsPath),
						name: editable.props.internalName,
						schemaVersion: schema,
						cwd: params.cwd,
					});
				} catch {
					void vscode.window.showErrorMessage('Не удалось открыть расписание.');
				}
				return;
			}
			if (msg.type === 'reload') {
				await inTurn(reload);
				return;
			}
			if (msg.type !== 'save' || saving || editable.readonly) {
				return;
			}
			saving = true;
			try {
				await inTurn(() => handleSave(msg));
			} finally {
				saving = false;
			}
		},
		undefined,
		context.subscriptions
	);
}

async function loadMetadataObjectHtml(
	webview: vscode.Webview,
	extensionUri: vscode.Uri,
	viewModel: MetadataPanelViewModel
): Promise<string> {
	const template = await loadWebviewTemplate(extensionUri, 'metadata-object.html');
	const cssUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'resources', 'webview', 'metadata-object.css'));
	const rightsJsUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'resources', 'webview', 'metadata-object-rights.js'));
	const dataJsUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'resources', 'webview', 'metadata-object-data.js'));
	const jsUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'resources', 'webview', 'metadata-object.js'));
	const initialJson = JSON.stringify({
		...viewModel,
		icons: metadataTreeIconUris(webview, extensionUri),
		primitiveTypes: PRIMITIVE_TYPES,
		qualifierGroups: TYPE_QUALIFIER_GROUPS,
		defaultQualifiers: TYPE_DEFAULT_QUALIFIERS,
	}).replaceAll('<', String.raw`\u003c`);
	const headerIcon = await metadataHeaderIcon(extensionUri, viewModel.objectType);
	return template
		.replaceAll('{{HEADER_ICON}}', () => headerIcon)
		.replaceAll('{{CSP_SOURCE}}', () => webview.cspSource)
		.replaceAll('{{CSS_URI}}', () => cssUri.toString())
		.replaceAll('{{JS_URI}}', () => jsUri.toString())
		.replaceAll('{{SHARED_URI}}', () => webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'resources', 'webview', 'shared')).toString())
		.replaceAll('{{METADATA_TYPES_URI}}', () => webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'resources', 'webview', 'shared', 'metadata-types.js')).toString())
		.replaceAll('{{UI_JS_URI}}', () => webviewUiScriptUri(webview, extensionUri))
		.replaceAll('{{RIGHTS_JS_URI}}', () => rightsJsUri.toString())
		.replaceAll('{{DATA_JS_URI}}', () => dataJsUri.toString())
		.replaceAll('{{INITIAL_JSON}}', () => initialJson)
		.replaceAll('{{KIND_LABEL}}', () => escapeHtml(viewModel.objectKindLabel))
		.replaceAll('{{OBJECT_NAME}}', () => escapeHtml(viewModel.internalName));
}
