/**
 * Дерево метаданных выгрузки: источники (основная конфигурация и расширения), группы и объекты (md-sparrow `project-metadata-tree`).
 * @module metadataTreeView
 */

import { CONVENTIONAL_PATHS } from '../../shared/projectPaths';
import * as path from 'node:path';
import * as fs from 'node:fs';
import * as vscode from 'vscode';
import { logger } from '../../shared/logger';
import { edtProjectsDir, edtWorkspaceDir, isEdtProjectRegistered } from '../edt/edtRunner';
import {
	loadProjectMetadataTree,
	resolveMetadataOpen,
	type MetadataItemDto,
	type MetadataObjectOpen,
	type MetadataSourceDto,
	type ProjectMetadataTreeDto,
} from './metadataTreeService';
import { ensureMdSparrowRuntime } from './mdSparrowBootstrap';
import { runMdSparrowParamsRead, supportEnabled } from './mdSparrowParams';
import { EDT_SCHEMA_FLAG, designerXmlVersionToMdSparrowFlag, mdSparrowSchemaFlagFromConfigurationXml } from './mdSparrowSchemaVersion';
import { mdSparrowFileReader } from './mdSparrowFileInfo';
import { offerGithubTokenOnRateLimit } from '../../shared/githubToken';
import { configurationScope, type ConfigurationScope } from '../../shared/activeConfiguration';
import { detectProjectKind } from '../../shared/projectKind';
import { directoryKey, externalEntry, PROJECT_FILE, resolveProjectLayout, type ExternalRoot, type ProjectLayout } from '../../shared/projectLayout';
import { readExternalVersions } from './sourceVersions';
import { affectsLibrary, loadOneScriptLibrary, type OneScriptLibrary } from './oneScriptLibrary';
import {
	OneScriptGroupTreeItem,
	OneScriptMemberTreeItem,
	OneScriptTaskTreeItem,
	OneScriptTasksGroupTreeItem,
	oneScriptPackageRoot,
	oneScriptTasksGroup,
} from './oneScriptPackageTree';
import { currentRoot, outsideProject, projectByRoot, sameProjectRoot } from '../../shared/workspaceProjects';
import { METADATA_EXPANDED_SOURCES_STATE, projectMemento } from '../../shared/projectState';
import { ADOPTED_HINT, SUPPORT_HINTS, adoptedIcon, initAdoptedIcons, isAdopted, supportIcon } from './objectBelonging';
import {
	childKindHasType,
	childKindIsMutatable,
	childKindOfSection,
	childKindSupportsDuplicate,
	childSupportElementKey,
} from './metadataChildMutations';
import {
	METADATA_OBJECT_NON_EXPANDABLE_TYPES,
	METADATA_SECTION_TITLE_BY_SOURCE,
	METADATA_OBJECT_SECTION_SOURCES_BY_TYPE,
	type MetadataObjectSectionSource,
} from './metadataObjectSectionProfiles';
import {
	edtProjectDirOf,
	formatOfFile,
	formModuleFileOf,
	moduleFileOf,
	nestedSubsystemFileOf,
	nestedSubsystemsDirectoryOf,
	objectDirectoryOf,
} from '../../shared/objectPaths';

const log = logger.scope('metadata');

interface MdObjectStructureDto {
	readonly kind: string;
	readonly internalName: string;
	readonly attributes: Array<{ name: string; synonym: string; comment: string }>;
	readonly tabularSections: Array<{
		name: string;
		synonym: string;
		comment: string;
		attributes: Array<{ name: string; synonym: string; comment: string }>;
	}>;
	readonly forms: string[];
	readonly commands: string[];
	readonly templates: Array<string | { name: string; templateContentKind?: string }>;
	readonly values?: unknown[];
	readonly columns?: unknown[];
	readonly accountingFlags?: unknown[];
	readonly extDimensionAccountingFlags?: unknown[];
	readonly dimensions?: unknown[];
	readonly resources?: unknown[];
	readonly recalculations?: unknown[];
	readonly addressingAttributes?: unknown[];
	readonly operations?: unknown[];
	readonly urlTemplates?: unknown[];
	readonly channels?: unknown[];
	readonly tables?: unknown[];
	readonly cubes?: unknown[];
	readonly functions?: unknown[];
}

const METADATA_OBJECT_TYPE_ALIASES: Record<string, string> = {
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

function normalizeMetadataObjectType(objectType: string): string {
	return METADATA_OBJECT_TYPE_ALIASES[objectType] ?? objectType;
}

/** Общая форма — сама объект, не узел «Формы» у справочника. */
export function isMetadataCommonForm(objectType: string): boolean {
	return normalizeMetadataObjectType(objectType) === 'CommonForm';
}

/** Вид модуля объекта метаданных, доступного для открытия из дерева. */
export type ObjectModuleKind =
	| 'object'
	| 'manager'
	| 'recordset'
	| 'valueManager'
	| 'module'
	| 'form';

interface ObjectModuleDescriptor {
	/** Токен в contextValue листа для when-условия пункта меню. */
	readonly contextToken: string;
}

const OBJECT_MODULE_DESCRIPTORS: Record<ObjectModuleKind, ObjectModuleDescriptor> = {
	object: { contextToken: 'mdObjModule' },
	manager: { contextToken: 'mdMgrModule' },
	recordset: { contextToken: 'mdRecModule' },
	valueManager: { contextToken: 'mdValModule' },
	module: { contextToken: 'mdModule' },
	form: { contextToken: 'mdFormModule' },
};

/**
 * Виды модулей по нормализованному типу объекта (формат выгрузки конфигуратора:
 * модули лежат файлами в `<Объект>/Ext`). Набор фиксирован по типу — пункты меню
 * стабильны и не зависят от наличия файла модуля на диске. Проверено по реальной
 * выгрузке (БСП 3.1): модули нигде не объявляются в XML, только файлами в `Ext`.
 */
const OBJECT_MODULE_KINDS_BY_TYPE: Record<string, ObjectModuleKind[]> = {
	Catalog: ['object', 'manager'],
	Document: ['object', 'manager'],
	Report: ['object', 'manager'],
	DataProcessor: ['object', 'manager'],
	ChartOfCharacteristicTypes: ['object', 'manager'],
	ChartOfAccounts: ['object', 'manager'],
	ChartOfCalculationTypes: ['object', 'manager'],
	ExchangePlan: ['object', 'manager'],
	BusinessProcess: ['object', 'manager'],
	Task: ['object', 'manager'],
	InformationRegister: ['recordset', 'manager'],
	AccumulationRegister: ['recordset', 'manager'],
	AccountingRegister: ['recordset', 'manager'],
	CalculationRegister: ['recordset', 'manager'],
	Queue: ['manager'],
	DocumentJournal: ['manager'],
	Enum: ['manager'],
	FilterCriterion: ['manager'],
	SettingsStorage: ['manager'],
	Constant: ['valueManager', 'manager'],
	CommonModule: ['module'],
	HTTPService: ['module'],
	WebService: ['module'],
	CommonForm: ['form'],
};

/** Виды модулей, доступных для типа объекта метаданных (пусто — модулей нет). */
export function objectModuleKindsForType(objectType: string): ObjectModuleKind[] {
	return OBJECT_MODULE_KINDS_BY_TYPE[normalizeMetadataObjectType(objectType)] ?? [];
}

/**
 * Команда щелчка по объекту - главное содержимое: форма, модуль, иначе свойства.
 *
 * Повторный щелчок ничего не дублирует: вкладка ищется по объекту в реестре
 * открытых вкладок, поэтому двойной щелчок показывает ту же вкладку, а не вторую.
 */
export function defaultMetadataLeafOpenCommand(item: MetadataLeafTreeItem): string | undefined {
	if (!item.resourceUri) {
		return undefined;
	}
	const type = normalizeMetadataObjectType(item.objectType);
	if (isMetadataCommonForm(type)) {
		return '1c-platform-tools.metadata.openForm';
	}
	if (type === 'CommonTemplate') {
		return '1c-platform-tools.metadata.openTemplate';
	}
	if (objectModuleKindsForType(type).includes('module')) {
		return '1c-platform-tools.metadata.openModule';
	}
	return '1c-platform-tools.metadata.openProperties';
}

function assignMetadataLeafOpenCommand(item: MetadataLeafTreeItem): void {
	const command = defaultMetadataLeafOpenCommand(item);
	if (!command) {
		return;
	}
	item.command = {
		command,
		title: 'Открыть',
		arguments: [item],
	};
}

/**
 * Признак формата в contextValue: команды, которых у проекта EDT нет (проверка
 * выгрузки, заимствование в расширение), в меню требуют признак конфигуратора.
 */
function withFormatToken(contextValue: string, file: string | undefined): string {
	if (!file) {
		return contextValue;
	}
	return `${contextValue} ${formatOfFile(file) === 'edt' ? 'mdEdt' : 'mdDesigner'}`;
}

/** У объекта бывают реквизиты или табличные части. */
export function objectAcceptsChildNodes(objectType: string): boolean {
	const sources = METADATA_OBJECT_SECTION_SOURCES_BY_TYPE[normalizeMetadataObjectType(objectType)];
	return !!sources && (sources.includes('attributes') || sources.includes('tabularSections'));
}

/** Абсолютный путь к файлу модуля объекта: раскладку решает формат файла описания. */
export function objectModuleFilePath(objectXmlFsPath: string, kind: ObjectModuleKind): string {
	if (kind === 'form') {
		return formModuleFileOf(objectXmlFsPath);
	}
	return moduleFileOf(objectXmlFsPath, kind === 'recordset' ? 'recordSet' : kind);
}

/** Корень дерева: основная конфигурация, расширение или блок внешних отчётов/обработок. */
export class MetadataSourceTreeItem extends vscode.TreeItem {
	readonly edtExtensionDir?: string;

	constructor(
		public readonly sourceId: string,
		label: string,
		public readonly sourceKind: string,
		public readonly configurationXmlAbs: string | undefined,
		public readonly metadataRootAbs: string | undefined,
		expanded?: boolean,
		/** Правило поддержки самого корня конфигурации: locked либо editable. */
		public readonly support?: string,
		/** Возможность изменения включена конфигуратором: без неё правила не правятся. */
		public readonly supportEditingEnabled?: boolean,
		/** Отпечаток правил поддержки: правка сверяется с ним. */
		public readonly supportGeneration?: string,
		/** Версия выгрузки, которую md-sparrow не читает: узел без состава. */
		public readonly unsupportedSchemaVersion?: string,
		version?: string
	) {
		const shown = version?.trim();
		super(
			label,
			(expanded ?? sourceKind === 'main')
				? vscode.TreeItemCollapsibleState.Expanded
				: vscode.TreeItemCollapsibleState.Collapsed
		);
		this.contextValue = 'metadataSource';
		if (shown) {
			this.description = shown;
		}
		if (unsupportedSchemaVersion !== undefined) {
			// Состав не прочитан: доступны файл выгрузки и обмен с исходниками
			this.contextValue = 'metadataSourceUnsupported';
		} else if (sourceKind === 'main' || sourceKind === 'extension') {
			this.contextValue = 'metadataSourceConfigLike';
		} else if (sourceKind === 'externalErf' || sourceKind === 'externalEpf') {
			this.contextValue = 'metadataSourceExternalArtifact';
		}
		if (sourceKind === 'main') {
			this.contextValue = `${this.contextValue} metadataMainRoot`;
		} else if (sourceKind === 'extension') {
			this.contextValue = `${this.contextValue} metadataExtensionRoot`;
			if (configurationXmlAbs && formatOfFile(configurationXmlAbs) === 'edt') {
				this.edtExtensionDir = edtProjectDirOf(configurationXmlAbs);
			}
		}
		const onSupport = support === 'locked' || support === 'editable' || supportEditingEnabled === true;
		if (onSupport) {
			this.contextValue = `${this.contextValue} mdSupportRules`;
		}
		// Правило корня ставится, пока конфигуратор включил возможность изменения
		if (supportEditingEnabled === true) {
			this.contextValue = `${this.contextValue} mdSupportRule`;
		}
		this.contextValue = withFormatToken(this.contextValue, configurationXmlAbs);
		this.iconPath = new vscode.ThemeIcon('root-folder');
		if (onSupport) {
			this.tooltip = supportEditingEnabled === true
				? `Конфигурация поставщика, возможность изменения включена. Правило корня: ${
					support === 'editable' ? 'редактируется с сохранением поддержки' : 'не редактируется'
				}`
				: 'Конфигурация поставщика: возможность изменения включают в конфигураторе.'
					+ ' Из дерева метаданных доступно только снятие с поддержки';
		}
	}

	/** Изменился ли набор команд расширения после подключения или отключения в EDT. */
	syncEdtRegistration(workspaceDir: string): boolean {
		if (!this.edtExtensionDir) {
			return false;
		}
		const token = ' mdEdtConnect';
		const context = this.contextValue ?? '';
		const connected = isEdtProjectRegistered(this.edtExtensionDir, workspaceDir);
		this.contextValue = context.replace(token, '') + (connected ? '' : token);
		return this.contextValue !== context;
	}
}

/** Узел под расширением чужого формата вместо состава. */
export class MetadataSourceNoteTreeItem extends vscode.TreeItem {
	constructor(
		public readonly sourceId: string,
		schemaVersion: string
	) {
		super(
			schemaVersion
				? `Формат выгрузки ${schemaVersion} не поддерживается, состав не показан`
				: 'Формат выгрузки не определён, состав не показан',
			vscode.TreeItemCollapsibleState.None
		);
		this.contextValue = 'metadataSourceNote';
		this.iconPath = new vscode.ThemeIcon('warning');
	}
}

/** Пояснение без ошибки: те же копирование и журнал, что у сообщения о сбое. */
export class MetadataNoticeTreeItem extends vscode.TreeItem {
	constructor(
		/** Текст пояснения: его копирует команда строки. */
		public readonly noticeText: string
	) {
		super(noticeText, vscode.TreeItemCollapsibleState.None);
		this.contextValue = 'metadataNotice';
		this.iconPath = new vscode.ThemeIcon('info');
	}
}

/** Ошибка чтения дерева: в подписи первая строка текста, подробности остаются в журнале. */
export class MetadataErrorTreeItem extends vscode.TreeItem {
	constructor(
		/** Текст ошибки целиком: копируется вместе с подробностями. */
		public readonly errorText: string
	) {
		super(errorText.split(/\r?\n/)[0], vscode.TreeItemCollapsibleState.None);
		this.contextValue = 'metadataError';
		this.iconPath = new vscode.ThemeIcon('error', new vscode.ThemeColor('list.errorForeground'));
	}
}

/** Группа типов метаданных (Общие, Справочники, …). */
export class MetadataMdGroupTreeItem extends vscode.TreeItem {
	constructor(
		public readonly sourceId: string,
		public readonly groupId: string,
		label: string,
		iconHint: string,
		hasItems: boolean,
		nestedSubgroupLayout: boolean,
		public readonly configurationXmlAbs: string | undefined,
		public readonly metadataRootAbs: string | undefined
	) {
		super(
			label,
			nestedSubgroupLayout
				? vscode.TreeItemCollapsibleState.Collapsed
				: hasItems
					? vscode.TreeItemCollapsibleState.Collapsed
					: vscode.TreeItemCollapsibleState.None
		);
		this.contextValue = contextValueForMetadataGroup(sourceId, groupId);
		this.iconPath = themeIconFromGroupHint(iconHint);
	}
}

/** Подгруппа внутри «Общие» или «Документы». */
export class MetadataMdSubgroupTreeItem extends vscode.TreeItem {
	constructor(
		public readonly sourceId: string,
		public readonly groupId: string,
		public readonly subgroupId: string,
		label: string,
		iconHint: string,
		hasItems: boolean,
		public readonly configurationXmlAbs: string | undefined,
		public readonly metadataRootAbs: string | undefined,
		canAdd?: boolean
	) {
		super(
			label,
			hasItems ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None
		);
		this.contextValue = canAdd === false ? 'metadataSubgroup' : contextValueForMetadataSubgroup(sourceId, groupId, subgroupId);
		this.iconPath = themeIconFromGroupHint(iconHint);
	}
}

/** Лист: объект метаданных или внешний отчёт/обработка. */
/**
 * Файл принадлежит объекту метаданных: это сам XML объекта либо файл из каталога рядом с ним.
 * Выгрузка кладёт модули, формы и макеты объекта в каталог с тем же именем, что у XML.
 */
export function metadataObjectOwnsFile(objectXmlAbs: string, fileAbs: string): boolean {
	const object = path.normalize(objectXmlAbs);
	const file = path.normalize(fileAbs);
	if (object.toLowerCase() === file.toLowerCase()) {
		return true;
	}
	const dir = objectDirectoryOf(object) + path.sep;
	return file.toLowerCase().startsWith(dir.toLowerCase());
}

/** Каталог раздела в выгрузке -> раздел объекта в дереве. */
const SECTION_KIND_BY_OBJECT_SUBDIR: Readonly<Record<string, MetadataSectionKind>> = {
	forms: 'forms',
	commands: 'commands',
	templates: 'templates',
};

/**
 * Узел объекта, которому принадлежит файл: раздел и имя.
 *
 * Выгрузка раскладывает формы, команды и макеты одинаково: `<Объект>/<Раздел>/<Имя>.xml` рядом с
 * каталогом `<Объект>/<Раздел>/<Имя>/…`, где лежат содержимое и модуль. Поэтому и файл описания,
 * и содержимое, и модуль ведут к одному узлу дерева.
 *
 * <p>У общей формы и общего модуля такого раздела нет - они сами объекты метаданных.
 */
export function objectChildFromFilePath(
	objectXmlAbs: string,
	fileAbs: string
): { readonly sectionKind: MetadataSectionKind; readonly name: string } | undefined {
	const dir = objectDirectoryOf(path.normalize(objectXmlAbs)) + path.sep;
	const file = path.normalize(fileAbs);
	if (!file.toLowerCase().startsWith(dir.toLowerCase())) {
		return undefined;
	}
	const parts = file.slice(dir.length).split(path.sep);
	const sectionKind = parts.length >= 2 ? SECTION_KIND_BY_OBJECT_SUBDIR[parts[0].toLowerCase()] : undefined;
	if (!sectionKind) {
		return undefined;
	}
	const name = parts[1].replace(/\.[^.]+$/, '');
	return name.length > 0 ? { sectionKind, name } : undefined;
}

function templateMenuToken(kind: string | undefined): 'mdDcs' | 'mdSpreadsheet' | undefined {
	if (kind === 'dcs') {
		return 'mdDcs';
	}
	return kind === 'spreadsheet' ? 'mdSpreadsheet' : undefined;
}

export class MetadataLeafTreeItem extends vscode.TreeItem {
	constructor(
		public readonly sourceId: string,
		public readonly groupId: string,
		public readonly subgroupId: string | undefined,
		public readonly objectType: string,
		public readonly name: string,
		public readonly relativePath: string | undefined,
		/** Принадлежность объекта расширения; у основной конфигурации пусто. */
		public readonly objectBelonging: string | undefined,
		workspaceRoot: string,
		extensionUri: vscode.Uri,
		public readonly configurationXmlAbs: string | undefined,
		public readonly metadataRootAbs: string | undefined,
		/** Необязательная цель из дерева md-sparrow; клик работает и без неё. */
		public readonly open?: MetadataObjectOpen,
		/** Поддержка поставщика: locked - изменение запрещено, editable - разрешено. */
		public readonly support?: string,
		/** Правила поставщика открыты: смена режима объекта доступна. */
		public readonly supportRulesOpen?: boolean,
		/** Отпечаток правил поддержки: правка сверяется с ним. */
		public readonly supportGeneration?: string,
		/** Синоним объекта: по нему ищут в дереве, в подписи он не показывается. */
		public readonly synonym?: string,
		templateContentKind?: string
	) {
		const absFromRelativePath =
			relativePath && relativePath.length > 0
				? path.join(workspaceRoot, relativePath)
				: undefined;
		const normalizedObjectType = normalizeMetadataObjectType(objectType);
		const abs =
			absFromRelativePath ??
			inferMetadataObjectXmlAbsPath(normalizedObjectType, name, metadataRootAbs);
		const hasObjectPath = !!abs;
		const hasMetadataStructure = hasObjectPath && canExpandMetadataObject(normalizedObjectType);
		const hasNestedSubsystems =
			hasObjectPath && normalizedObjectType === 'Subsystem' && hasNestedSubsystemChildren(abs);
		super(
			name,
			hasMetadataStructure || hasNestedSubsystems
				? vscode.TreeItemCollapsibleState.Collapsed
				: vscode.TreeItemCollapsibleState.None
		);
		if (abs) {
			this.resourceUri = vscode.Uri.file(abs);
			this.tooltip = abs;
		}
		if (
			abs &&
			(normalizedObjectType === 'ExternalReport' || normalizedObjectType === 'ExternalDataProcessor')
		) {
			this.contextValue = 'metadataLeafFile';
		} else if (abs) {
			this.contextValue =
				normalizedObjectType === 'Subsystem' ? 'metadataObjectPropertiesSubsystem' : 'metadataObjectProperties';
		} else {
			this.contextValue = 'metadataLeafNoFile';
			this.tooltip = name;
		}
		// Стабильные токены по виду объекта, а не по наличию файла: набор пунктов меню
		// у объекта одного вида всегда одинаковый.
		if (abs) {
			const tokens: string[] = [];
			const moduleKinds = OBJECT_MODULE_KINDS_BY_TYPE[normalizedObjectType];
			if (moduleKinds) {
				tokens.push(...moduleKinds.map((kind) => OBJECT_MODULE_DESCRIPTORS[kind].contextToken));
			}
			// Пока правила поставки закрыты, конфигуратор не даёт менять режим объекта
			if (supportRulesOpen && (support === 'locked' || support === 'editable')) {
				tokens.push('mdSupportRule');
			}
			if (normalizedObjectType === 'CommonTemplate') {
				const token = templateMenuToken(templateContentKind);
				if (token) {
					tokens.push(token);
				}
			}
			if (tokens.length > 0) {
				this.contextValue = [this.contextValue, ...tokens].join(' ');
			}
			this.contextValue = withFormatToken(this.contextValue, configurationXmlAbs ?? abs);
		}
		this.iconPath = metadataObjectTypeIcon(
			normalizedObjectType,
			extensionUri,
			objectBelonging,
			groupId,
			subgroupId,
			support
		);
		const hint = isAdopted(objectBelonging)
			? ADOPTED_HINT
			: support === 'locked' || support === 'editable'
				? SUPPORT_HINTS[support]
				: undefined;
		if (hint) {
			this.tooltip = this.tooltip ? `${hint}
${this.tooltip}` : hint;
		}
		this.description = '';
		assignMetadataLeafOpenCommand(this);
	}

}

/**
 * Конфигурация, к которой относится команда дерева: основная или расширение.
 *
 * Кнопка в строке дерева выделение не меняет, поэтому узел из аргументов команды важнее
 * выделения: иначе объект уходил бы не в то расширение или в основную конфигурацию.
 *
 * @param commandArgs Аргументы команды: узел, на котором её вызвали, и выделенные узлы
 * @param selected Выделенный узел дерева
 * @returns Пути `Configuration.xml` и корня выгрузки либо пусто, если ни один узел их не дал
 */
export function metadataCommandConfiguration(
	commandArgs: readonly unknown[],
	selected: unknown
): { cfgPath: string; cfRoot: string } | undefined {
	for (const node of [...commandArgs, selected]) {
		if (
			(node instanceof MetadataMdGroupTreeItem ||
				node instanceof MetadataMdSubgroupTreeItem ||
				node instanceof MetadataLeafTreeItem) &&
			node.configurationXmlAbs &&
			node.metadataRootAbs
		) {
			return { cfgPath: node.configurationXmlAbs, cfRoot: node.metadataRootAbs };
		}
	}
	return undefined;
}

const METADATA_OBJECT_XML_SUBDIR_BY_TYPE: Record<string, string> = {
	Catalog: 'Catalogs',
	Constant: 'Constants',
	Enum: 'Enums',
	Document: 'Documents',
	DocumentJournal: 'DocumentJournals',
	Report: 'Reports',
	DataProcessor: 'DataProcessors',
	Task: 'Tasks',
	ChartOfAccounts: 'ChartsOfAccounts',
	ChartOfCharacteristicTypes: 'ChartsOfCharacteristicTypes',
	ChartOfCalculationTypes: 'ChartsOfCalculationTypes',
	CommonModule: 'CommonModules',
	SessionParameter: 'SessionParameters',
	ExchangePlan: 'ExchangePlans',
	FilterCriterion: 'FilterCriteria',
	EventSubscription: 'EventSubscriptions',
	ScheduledJob: 'ScheduledJobs',
	Queue: 'Queues',
	FunctionalOption: 'FunctionalOptions',
	FunctionalOptionsParameter: 'FunctionalOptionsParameters',
	DefinedType: 'DefinedTypes',
	SettingsStorage: 'SettingsStorages',
	CommonCommand: 'CommonCommands',
	CommandGroup: 'CommandGroups',
	CommonForm: 'CommonForms',
	CommonTemplate: 'CommonTemplates',
	CommonAttribute: 'CommonAttributes',
	CommonPicture: 'CommonPictures',
	XDTOPackage: 'XDTOPackages',
	WebService: 'WebServices',
	HTTPService: 'HTTPServices',
	Interface: 'Interfaces',
	WSReference: 'WSReferences',
	WebSocketClient: 'WebSocketClients',
	IntegrationService: 'IntegrationServices',
	Bot: 'Bots',
	StyleItem: 'StyleItems',
	Style: 'Styles',
	Language: 'Languages',
	PaletteColor: 'PaletteColors',
	DocumentNumerator: 'DocumentNumerators',
	Sequence: 'Sequences',
	InformationRegister: 'InformationRegisters',
	AccumulationRegister: 'AccumulationRegisters',
	AccountingRegister: 'AccountingRegisters',
	CalculationRegister: 'CalculationRegisters',
	BusinessProcess: 'BusinessProcesses',
	ExternalDataSource: 'ExternalDataSources',
	Role: 'Roles',
};

function inferMetadataObjectXmlAbsPath(
	objectType: string,
	name: string,
	metadataRootAbs: string | undefined
): string | undefined {
	if (!metadataRootAbs || !name) {
		return undefined;
	}
	const normalizedObjectType = normalizeMetadataObjectType(objectType);
	const subdir = METADATA_OBJECT_XML_SUBDIR_BY_TYPE[normalizedObjectType];
	if (!subdir) {
		return undefined;
	}
	const candidate = path.join(metadataRootAbs, subdir, `${name}.xml`);
	return fs.existsSync(candidate) ? candidate : undefined;
}

export class MetadataSubsystemChildTreeItem extends MetadataLeafTreeItem {
	constructor(
		public readonly parentLeaf: MetadataLeafTreeItem,
		sourceId: string,
		groupId: string,
		subgroupId: string | undefined,
		objectType: string,
		name: string,
		relativePath: string | undefined,
		objectBelonging: string | undefined,
		workspaceRoot: string,
		extensionUri: vscode.Uri,
		configurationXmlAbs: string | undefined,
		metadataRootAbs: string | undefined,
		open?: MetadataObjectOpen,
		support?: string,
		supportRulesOpen?: boolean,
		supportGeneration?: string
	) {
		super(
			sourceId,
			groupId,
			subgroupId,
			objectType,
			name,
			relativePath,
			objectBelonging,
			workspaceRoot,
			extensionUri,
			configurationXmlAbs,
			metadataRootAbs,
			open,
			support,
			supportRulesOpen,
			supportGeneration
		);
	}
}

type MetadataSectionKind =
	| 'attributes'
	| 'tabularSections'
	| 'forms'
	| 'commands'
	| 'templates'
	| 'operations'
	| 'urlTemplates'
	| 'channels'
	| 'values'
	| 'columns'
	| 'accountingFlags'
	| 'extDimensionAccountingFlags'
	| 'dimensions'
	| 'resources'
	| 'recalculations'
	| 'addressingAttributes'
	| 'tables'
	| 'cubes'
	| 'functions';
type MetadataNodeKind =
	| 'attribute'
	| 'tabularSection'
	| 'tabularAttribute'
	| 'form'
	| 'command'
	| 'template'
	| 'operation'
	| 'urlTemplate'
	| 'channel'
	| 'value'
	| 'column'
	| 'accountingFlag'
	| 'extDimensionAccountingFlag'
	| 'dimension'
	| 'resource'
	| 'recalculation'
	| 'addressingAttribute'
	| 'table'
	| 'cube'
	| 'function';

type MdNamedNode = { name: string; synonym: string; comment: string };
type MdTabularSection = { name: string; synonym: string; comment: string; attributes: MdNamedNode[] };

interface MetadataSectionSpec {
	readonly kind: MetadataSectionKind;
	readonly title: string;
	readonly nodeKind: MetadataNodeKind;
	readonly source: MetadataObjectSectionSource;
}

const SECTION_NODE_KIND_BY_SOURCE: Record<
	MetadataObjectSectionSource,
	{ kind: MetadataSectionKind; nodeKind: MetadataNodeKind }
> = {
	attributes: { kind: 'attributes', nodeKind: 'attribute' },
	tabularSections: { kind: 'tabularSections', nodeKind: 'tabularSection' },
	forms: { kind: 'forms', nodeKind: 'form' },
	commands: { kind: 'commands', nodeKind: 'command' },
	templates: { kind: 'templates', nodeKind: 'template' },
	values: { kind: 'values', nodeKind: 'value' },
	columns: { kind: 'columns', nodeKind: 'column' },
	accountingFlags: { kind: 'accountingFlags', nodeKind: 'accountingFlag' },
	extDimensionAccountingFlags: { kind: 'extDimensionAccountingFlags', nodeKind: 'extDimensionAccountingFlag' },
	dimensions: { kind: 'dimensions', nodeKind: 'dimension' },
	resources: { kind: 'resources', nodeKind: 'resource' },
	recalculations: { kind: 'recalculations', nodeKind: 'recalculation' },
	addressingAttributes: { kind: 'addressingAttributes', nodeKind: 'addressingAttribute' },
	operations: { kind: 'operations', nodeKind: 'operation' },
	urlTemplates: { kind: 'urlTemplates', nodeKind: 'urlTemplate' },
	channels: { kind: 'channels', nodeKind: 'channel' },
	tables: { kind: 'tables', nodeKind: 'table' },
	cubes: { kind: 'cubes', nodeKind: 'cube' },
	functions: { kind: 'functions', nodeKind: 'function' },
};

function sectionSpecFromSource(source: MetadataObjectSectionSource): MetadataSectionSpec {
	const meta = SECTION_NODE_KIND_BY_SOURCE[source];
	return {
		kind: meta.kind,
		title: METADATA_SECTION_TITLE_BY_SOURCE[source],
		nodeKind: meta.nodeKind,
		source,
	};
}

function buildObjectSectionSpecByType(): Record<string, readonly MetadataSectionSpec[]> {
	const out: Record<string, readonly MetadataSectionSpec[]> = {};
	for (const [objectType, sources] of Object.entries(METADATA_OBJECT_SECTION_SOURCES_BY_TYPE)) {
		out[objectType] = sources.map(sectionSpecFromSource);
	}
	return out;
}

const OBJECT_SECTION_NON_EXPANDABLE_TYPES = new Set<string>(
	METADATA_OBJECT_NON_EXPANDABLE_TYPES.map((type) => normalizeMetadataObjectType(type))
);

const OBJECT_SECTION_SPEC_BY_TYPE = buildObjectSectionSpecByType();

const MD_SPARROW_STRUCTURE_SUPPORTED_OBJECT_TYPES = new Set<string>(
	Object.keys(METADATA_OBJECT_SECTION_SOURCES_BY_TYPE).map((type) => normalizeMetadataObjectType(type))
);

export class MetadataObjectSectionTreeItem extends vscode.TreeItem {
	constructor(
		public readonly key: string,
		public readonly sectionKind: MetadataSectionKind,
		label: string,
		hasChildren: boolean,
		extensionUri: vscode.Uri,
		public readonly owner: MetadataLeafTreeItem
	) {
		super(label, hasChildren ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);
		// Токен вместо перечисления видов в условиях меню: новый вид раздела
		// получает пункт «Добавить» сам, как только md-sparrow научится его создавать
		this.contextValue = withFormatToken(
			sectionContextValue(sectionKind),
			owner.configurationXmlAbs ?? owner.resourceUri?.fsPath
		);
		this.iconPath = ownerAwareIcon(metadataSectionIcon(sectionKind, extensionUri), owner);
	}
}

/**
 * contextValue раздела состава: токены возможностей для условий меню.
 * У раздела макетов свой пункт вместо «Добавить»: другие виды макетов
 * md-sparrow с нуля не создаёт.
 */
function sectionContextValue(sectionKind: MetadataSectionKind): string {
	if (childKindOfSection(sectionKind)) {
		return 'metadataObjectSection mdSectionAdd';
	}
	if (sectionKind === 'templates') {
		return 'metadataObjectSection mdDcsTemplateAdd';
	}
	return 'metadataObjectSection';
}

/** Замочек владельца распространяется на его разделы и узлы состава. */
function ownerAwareIcon(
	icon: vscode.ThemeIcon | { light: vscode.Uri; dark: vscode.Uri },
	owner: MetadataLeafTreeItem,
	ownSupport?: string,
	ownFile = true
): vscode.ThemeIcon | { light: vscode.Uri; dark: vscode.Uri } {
	const support = childNodeSupport(owner.support, ownSupport, ownFile);
	if (icon instanceof vscode.ThemeIcon) {
		return icon;
	}
	return supportIcon(icon, support ?? '');
}

/**
 * Действующее правило узла состава.
 *
 * Своё правило важнее правила объекта, пока у узла свой файл: форму разрешают
 * отдельно. Элемент живёт в файле объекта, поэтому запрет объекта закрывает и
 * его - правка всё равно пишет в закрытый файл.
 *
 * @param ownFile У узла свой файл выгрузки: форма, макет.
 */
export function childNodeSupport(
	ownerSupport: string | undefined,
	ownSupport: string | undefined,
	ownFile: boolean
): string | undefined {
	if (ownSupport === undefined) {
		return ownerSupport;
	}
	if (ownFile) {
		return ownSupport;
	}
	return ownerSupport === 'locked' ? 'locked' : ownSupport;
}

/**
 * contextValue узла состава: вид узла плюс токены возможностей.
 *
 * Меню отбирает по токенам, поэтому подключение нового вида к md-sparrow не
 * требует правки условий в манифесте.
 */
export function childNodeContextValue(nodeKind: MetadataNodeKind): string {
	const parts = [`metadataChild_${nodeKind}`];
	if (nodeKind === 'form') {
		parts.push('metadataObjectForm', 'mdFormModule');
	}
	if (childKindIsMutatable(nodeKind)) {
		parts.push('mdChildEdit');
	}
	if (childKindHasType(nodeKind)) {
		parts.push('mdChildTyped');
	}
	if (childKindSupportsDuplicate(nodeKind)) {
		parts.push('mdChildDuplicate');
	}
	if (nodeKind === 'tabularSection') {
		parts.push('mdChildAdd');
	}
	return parts.join(' ');
}

export class MetadataObjectNodeTreeItem extends vscode.TreeItem {
	constructor(
		public readonly key: string,
		public readonly nodeKind: MetadataNodeKind,
		public readonly name: string,
		label: string,
		hasChildren: boolean,
		extensionUri: vscode.Uri,
		public readonly owner: MetadataLeafTreeItem,
		public readonly tabularSectionName?: string,
		/** Своё правило поддержки: у формы и макета оно отдельное от объекта. */
		public readonly support?: string,
		templateContentKind?: string
	) {
		super(label, hasChildren ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);
		this.contextValue = withFormatToken(
			childNodeContextValue(nodeKind),
			owner.configurationXmlAbs ?? owner.resourceUri?.fsPath
		);
		const ownFile = nodeKind === 'form' || nodeKind === 'template';
		const effectiveSupport = childNodeSupport(owner.support, support, ownFile);
		if (owner.supportRulesOpen && (effectiveSupport === 'locked' || effectiveSupport === 'editable')) {
			this.contextValue = `${this.contextValue} mdSupportRule`;
		}
		if (nodeKind === 'attribute' || nodeKind === 'tabularAttribute') {
			this.iconPath = ownerAwareIcon(metadataSvgIcon(extensionUri, 'attribute.svg'), owner, support, ownFile);
			return;
		}
		if (nodeKind === 'tabularSection') {
			this.iconPath = ownerAwareIcon(metadataSvgIcon(extensionUri, 'tabularSection.svg'), owner, support, ownFile);
			return;
		}
		this.iconPath = ownerAwareIcon(metadataNodeKindIcon(nodeKind, extensionUri), owner, support, ownFile);
		if (nodeKind === 'form') {
			this.command = {
				command: '1c-platform-tools.metadata.openForm',
				title: 'Открыть форму',
				arguments: [this],
			};
		}
		if (nodeKind === 'template') {
			const token = templateMenuToken(templateContentKind);
			if (token) {
				this.contextValue = `${this.contextValue} ${token}`;
			}
			this.command = {
				command: token === 'mdDcs' ? '1c-platform-tools.metadata.openDcs' : '1c-platform-tools.metadata.openTemplate',
				title: token === 'mdDcs' ? 'Открыть' : 'Открыть макет',
				arguments: [this],
			};
		}
	}
}

function metadataSectionIcon(
	sectionKind: MetadataSectionKind,
	extensionUri: vscode.Uri
): vscode.ThemeIcon | { light: vscode.Uri; dark: vscode.Uri } {
	const iconBySectionKind: Record<MetadataSectionKind, string> = {
		attributes: 'attribute.svg',
		tabularSections: 'tabularSection.svg',
		forms: 'form.svg',
		commands: 'command.svg',
		templates: 'template.svg',
		operations: 'operation.svg',
		urlTemplates: 'urlTemplate.svg',
		channels: 'wsLink.svg',
		values: 'attribute.svg',
		columns: 'column.svg',
		accountingFlags: 'accountingFlag.svg',
		extDimensionAccountingFlags: 'extDimensionAccountingFlag.svg',
		dimensions: 'dimension.svg',
		resources: 'resource.svg',
		recalculations: 'sequence.svg',
		addressingAttributes: 'attribute.svg',
		tables: 'tabularSection.svg',
		cubes: 'catalog.svg',
		functions: 'command.svg',
	};
	return metadataSvgIcon(extensionUri, iconBySectionKind[sectionKind] ?? 'common.svg');
}

function metadataSvgIcon(
	extensionUri: vscode.Uri,
	fileName: string
): { light: vscode.Uri; dark: vscode.Uri } {
	const lightFsPath = path.join(extensionUri.fsPath, 'resources', 'metadata-tree-icons', fileName);
	const darkFsPath = path.join(
		extensionUri.fsPath,
		'resources',
		'metadata-tree-icons',
		'dark',
		fileName
	);
	const lightUri = vscode.Uri.file(lightFsPath);
	const darkUri = fs.existsSync(darkFsPath) ? vscode.Uri.file(darkFsPath) : lightUri;
	return { light: lightUri, dark: darkUri };
}

function metadataNodeKindIcon(
	nodeKind: MetadataNodeKind,
	extensionUri: vscode.Uri
): vscode.ThemeIcon | { light: vscode.Uri; dark: vscode.Uri } {
	const iconByNodeKind: Record<MetadataNodeKind, string> = {
		attribute: 'attribute.svg',
		tabularSection: 'tabularSection.svg',
		tabularAttribute: 'attribute.svg',
		form: 'form.svg',
		command: 'command.svg',
		template: 'template.svg',
		operation: 'operation.svg',
		urlTemplate: 'urlTemplate.svg',
		channel: 'wsLink.svg',
		value: 'attribute.svg',
		column: 'column.svg',
		accountingFlag: 'accountingFlag.svg',
		extDimensionAccountingFlag: 'extDimensionAccountingFlag.svg',
		dimension: 'dimension.svg',
		resource: 'resource.svg',
		recalculation: 'sequence.svg',
		addressingAttribute: 'attribute.svg',
		table: 'tabularSection.svg',
		cube: 'catalog.svg',
		function: 'command.svg',
	};
	return metadataSvgIcon(extensionUri, iconByNodeKind[nodeKind] ?? 'common.svg');
}

function sectionSpecsForObjectType(objectType: string): readonly MetadataSectionSpec[] {
	const normalizedObjectType = normalizeMetadataObjectType(objectType);
	if (OBJECT_SECTION_NON_EXPANDABLE_TYPES.has(normalizedObjectType)) {
		return [];
	}
	return OBJECT_SECTION_SPEC_BY_TYPE[normalizedObjectType] ?? [];
}

function canExpandMetadataObject(objectType: string): boolean {
	return sectionSpecsForObjectType(objectType).length > 0;
}

/**
 * Есть ли у подсистемы вложенные.
 *
 * У конфигуратора вложенная подсистема лежит файлом в каталоге `Subsystems`, у EDT
 * каталогом с описанием внутри.
 */
function hasNestedSubsystemChildren(subsystemFile: string): boolean {
	const nestedDir = nestedSubsystemsDirectoryOf(subsystemFile);
	if (!fs.existsSync(nestedDir)) {
		return false;
	}
	try {
		return fs.readdirSync(nestedDir, { withFileTypes: true }).some((entry) =>
			entry.isFile()
				? entry.name.toLowerCase().endsWith('.xml')
				: fs.existsSync(path.join(nestedDir, entry.name, `${entry.name}.mdo`))
		);
	} catch {
		return false;
	}
}

function objectStructureValueAsName(value: unknown): string {
	if (typeof value === 'string') {
		return value.trim();
	}
	if (typeof value !== 'object' || value === null) {
		return '';
	}
	const record = value as Record<string, unknown>;
	for (const key of ['name', 'Name', 'value', 'Value']) {
		const raw = record[key];
		if (typeof raw === 'string' && raw.trim().length > 0) {
			return raw.trim();
		}
	}
	return '';
}

function objectStructureStringList(value: unknown): string[] {
	if (!Array.isArray(value)) {
		return [];
	}
	const names = value.map(objectStructureValueAsName).filter((name) => name.length > 0);
	return Array.from(new Set(names));
}

function objectStructureNamedList(value: unknown): MdNamedNode[] {
	if (!Array.isArray(value)) {
		return [];
	}
	const out: MdNamedNode[] = [];
	for (const item of value) {
		const name = objectStructureValueAsName(item);
		if (!name) {
			continue;
		}
		if (typeof item === 'object' && item !== null) {
			const record = item as Record<string, unknown>;
			out.push({
				name,
				synonym: typeof record.synonym === 'string' ? record.synonym : '',
				comment: typeof record.comment === 'string' ? record.comment : '',
			});
			continue;
		}
		out.push({ name, synonym: '', comment: '' });
	}
	return out;
}

function objectStructureTabularSectionsList(value: unknown): MdTabularSection[] {
	if (!Array.isArray(value)) {
		return [];
	}
	const out: MdTabularSection[] = [];
	for (const item of value) {
		if (typeof item !== 'object' || item === null) {
			continue;
		}
		const record = item as Record<string, unknown>;
		const name = objectStructureValueAsName(record.name ?? record.Name ?? record);
		if (!name) {
			continue;
		}
		out.push({
			name,
			synonym: typeof record.synonym === 'string' ? record.synonym : '',
			comment: typeof record.comment === 'string' ? record.comment : '',
			attributes: objectStructureNamedList(record.attributes),
		});
	}
	return out;
}

function objectStructureItemsForSection(dto: MdObjectStructureDto, source: MetadataSectionSpec['source']): string[] {
	switch (source) {
		case 'attributes':
			return objectStructureNamedList(dto.attributes).map((it) => it.name);
		case 'forms':
			return objectStructureStringList(dto.forms);
		case 'commands':
			return objectStructureStringList(dto.commands);
		case 'templates':
			return objectStructureStringList(dto.templates);
		case 'values':
			return objectStructureStringList(dto.values);
		case 'columns':
			return objectStructureStringList(dto.columns);
		case 'accountingFlags':
			return objectStructureStringList(dto.accountingFlags);
		case 'extDimensionAccountingFlags':
			return objectStructureStringList(dto.extDimensionAccountingFlags);
		case 'dimensions':
			return objectStructureStringList(dto.dimensions);
		case 'resources':
			return objectStructureStringList(dto.resources);
		case 'recalculations':
			return objectStructureStringList(dto.recalculations);
		case 'addressingAttributes':
			return objectStructureStringList(dto.addressingAttributes);
		case 'operations':
			return objectStructureStringList(dto.operations);
		case 'urlTemplates':
			return objectStructureStringList(dto.urlTemplates);
		case 'channels':
			return objectStructureStringList(dto.channels);
		case 'tables':
			return objectStructureStringList(dto.tables);
		case 'cubes':
			return objectStructureStringList(dto.cubes);
		case 'functions':
			return objectStructureStringList(dto.functions);
		case 'tabularSections':
			return objectStructureTabularSectionsList(dto.tabularSections).map((it) => it.name);
	}
}

const METADATA_OBJECT_TYPE_ICON_BY_TYPE: Record<string, string> = {
	Subsystem: 'subsystem.svg',
	CommonModule: 'commonModule.svg',
	SessionParameter: 'sessionParameter.svg',
	Role: 'role.svg',
	CommonAttribute: 'attribute.svg',
	FilterCriterion: 'filterCriteria.svg',
	ExchangePlan: 'exchangePlan.svg',
	EventSubscription: 'eventSubscription.svg',
	ScheduledJob: 'scheduledJob.svg',
	Queue: 'queue.svg',
	FunctionalOption: 'functionalOption.svg',
	FunctionalOptionsParameter: 'functionalOptionsParameter.svg',
	DefinedType: 'enum.svg',
	CommonCommand: 'command.svg',
	CommandGroup: 'command.svg',
	CommonForm: 'form.svg',
	CommonTemplate: 'template.svg',
	CommonPicture: 'picture.svg',
	XDTOPackage: 'ws.svg',
	WebService: 'ws.svg',
	HTTPService: 'http.svg',
	WSReference: 'wsLink.svg',
	Interface: 'form.svg',
	WebSocketClient: 'wsLink.svg',
	IntegrationService: 'wsLink.svg',
	Bot: 'wsLink.svg',
	StyleItem: 'style.svg',
	Style: 'style.svg',
	Language: 'subsystem.svg',
	PaletteColor: 'style.svg',
	SettingsStorage: 'externalDataSource.svg',
	Constant: 'constant.svg',
	Catalog: 'catalog.svg',
	Document: 'document.svg',
	DocumentNumerator: 'documentNumerator.svg',
	Sequence: 'sequence.svg',
	DocumentJournal: 'documentJournal.svg',
	Enum: 'enum.svg',
	Report: 'report.svg',
	DataProcessor: 'dataProcessor.svg',
	ChartOfCharacteristicTypes: 'chartsOfCharacteristicType.svg',
	ChartOfAccounts: 'chartsOfAccount.svg',
	ChartOfCalculationTypes: 'chartsOfCalculationType.svg',
	InformationRegister: 'informationRegister.svg',
	AccumulationRegister: 'accumulationRegister.svg',
	AccountingRegister: 'accountingRegister.svg',
	CalculationRegister: 'calculationRegister.svg',
	BusinessProcess: 'businessProcess.svg',
	Task: 'task.svg',
	ExternalDataSource: 'externalDataSource.svg',
	ExternalReport: 'report.svg',
	ExternalDataProcessor: 'dataProcessor.svg',
};

const METADATA_CONTAINER_OBJECT_TYPE_BY_ID: Record<string, string> = {
	subsystems: 'Subsystem',
	common_subsystem: 'Subsystem',
	commonModules: 'CommonModule',
	common_commonmodule: 'CommonModule',
	sessionParameters: 'SessionParameter',
	common_sessionparam: 'SessionParameter',
	roles: 'Role',
	common_role: 'Role',
	commonAttributes: 'CommonAttribute',
	common_commonattribute: 'CommonAttribute',
	exchangePlans: 'ExchangePlan',
	common_exchangeplan: 'ExchangePlan',
	filterCriteria: 'FilterCriterion',
	common_filtercriterion: 'FilterCriterion',
	eventSubscriptions: 'EventSubscription',
	common_eventsubscription: 'EventSubscription',
	scheduledJobs: 'ScheduledJob',
	common_scheduledjob: 'ScheduledJob',
	common_queue: 'Queue',
	commonForms: 'CommonForm',
	common_commonform: 'CommonForm',
	commonTemplates: 'CommonTemplate',
	common_commontemplate: 'CommonTemplate',
	commonPictures: 'CommonPicture',
	common_commonpicture: 'CommonPicture',
	common_xdtopackage: 'XDTOPackage',
	webServices: 'WebService',
	common_webservice: 'WebService',
	httpServices: 'HTTPService',
	common_httpservice: 'HTTPService',
	wsReferences: 'WSReference',
	common_wsreference: 'WSReference',
	common_websocketclient: 'WebSocketClient',
	common_integrationservice: 'IntegrationService',
	common_bot: 'Bot',
	styles: 'Style',
	common_styleitem: 'StyleItem',
	common_style: 'Style',
	common_language: 'Language',
	common_palettecolor: 'PaletteColor',
	common_settingsstorage: 'SettingsStorage',
	common_commoncommand: 'CommonCommand',
	common_commandgroup: 'CommandGroup',
	common_functionaloption: 'FunctionalOption',
	common_functionaloptionsparam: 'FunctionalOptionsParameter',
	common_definedtype: 'DefinedType',
	common_interface: 'Interface',
	constants: 'Constant',
	catalogs: 'Catalog',
	documents: 'Document',
	documentNumerators: 'DocumentNumerator',
	sequences: 'Sequence',
	documentJournals: 'DocumentJournal',
	enums: 'Enum',
	reports: 'Report',
	dataProcessors: 'DataProcessor',
	chartOfCharacteristicTypes: 'ChartOfCharacteristicTypes',
	chartsOfCharacteristicTypes: 'ChartOfCharacteristicTypes',
	chartOfAccounts: 'ChartOfAccounts',
	chartsOfAccounts: 'ChartOfAccounts',
	chartOfCalculationTypes: 'ChartOfCalculationTypes',
	chartsOfCalculationTypes: 'ChartOfCalculationTypes',
	informationRegisters: 'InformationRegister',
	accumulationRegisters: 'AccumulationRegister',
	accountingRegisters: 'AccountingRegister',
	calculationRegisters: 'CalculationRegister',
	businessProcesses: 'BusinessProcess',
	tasks: 'Task',
	externalDataSources: 'ExternalDataSource',
};

function metadataObjectTypeIconFileName(
	objectType: string,
	_groupId?: string,
	_subgroupId?: string
): string {
	const normalizedObjectType = normalizeMetadataObjectType(objectType);
	return METADATA_OBJECT_TYPE_ICON_BY_TYPE[normalizedObjectType] ?? 'common.svg';
}

function preferredObjectType(
	groupOrSubgroupId: string,
	items: readonly { objectType: string }[]
): string | undefined {
	const candidate = items[0]?.objectType ?? METADATA_CONTAINER_OBJECT_TYPE_BY_ID[groupOrSubgroupId];
	return candidate ? normalizeMetadataObjectType(candidate) : undefined;
}

function metadataObjectTypeIcon(
	objectType: string,
	extensionUri: vscode.Uri,
	objectBelonging: string | undefined,
	groupId?: string,
	subgroupId?: string,
	support?: string
): vscode.ThemeIcon | { light: vscode.Uri; dark: vscode.Uri } {
	const icon = metadataSvgIcon(extensionUri, metadataObjectTypeIconFileName(objectType, groupId, subgroupId));
	if (isAdopted(objectBelonging)) {
		return adoptedIcon(icon);
	}
	return supportIcon(icon, support ?? '');
}

function metadataGroupIcon(
	groupOrSubgroupId: string,
	extensionUri: vscode.Uri,
	iconHint: string,
	representativeObjectType?: string
): vscode.ThemeIcon | { light: vscode.Uri; dark: vscode.Uri } {
	// Если в группе уже есть листья, иконка группы должна совпадать с их объектной иконкой.
	if (representativeObjectType) {
		const fileName = metadataObjectTypeIconFileName(representativeObjectType, groupOrSubgroupId, groupOrSubgroupId);
		return metadataSvgIcon(extensionUri, fileName);
	}

	const byId: Record<string, string> = {
		common: 'common.svg',
	};
	const byHint: Record<string, string> = {
		'symbol-namespace': 'subsystem.svg',
		'symbol-numeric': 'documentNumerator.svg',
		'symbol-color': 'style.svg',
		person: 'role.svg',
		'symbol-method': 'commonModule.svg',
		globe: 'ws.svg',
		terminal: 'commonModule.svg',
		layout: 'form.svg',
		plug: 'wsLink.svg',
		library: 'catalog.svg',
		file: 'document.svg',
		book: 'report.svg',
		bracket: 'enum.svg',
		graph: 'businessProcess.svg',
		tools: 'dataProcessor.svg',
		table: 'informationRegister.svg',
		account: 'accountingRegister.svg',
		layers: 'sequence.svg',
		tasklist: 'task.svg',
		database: 'externalDataSource.svg',
		report: 'report.svg',
		'run-below': 'eventSubscription.svg',
	};
	const fileName = byId[groupOrSubgroupId] ?? byHint[iconHint] ?? 'folder.svg';
	return metadataSvgIcon(extensionUri, fileName);
}

function metadataSourceIcon(
	sourceKind: string,
	extensionUri: vscode.Uri
): vscode.ThemeIcon | { light: vscode.Uri; dark: vscode.Uri } {
	if (sourceKind === 'externalErf') {
		return metadataSvgIcon(extensionUri, 'report.svg');
	}
	if (sourceKind === 'externalEpf') {
		return metadataSvgIcon(extensionUri, 'dataProcessor.svg');
	}
	if (sourceKind === 'extension') {
		return metadataSvgIcon(extensionUri, 'extension.svg');
	}
	return metadataSvgIcon(extensionUri, 'folder.svg');
}

function contextValueForMetadataGroup(sourceId: string, groupId: string): string {
	const main = sourceId === 'main';
	return main ? `metadataGroup_${groupId}` : `metadataGroupExt_${groupId}`;
}

function contextValueForMetadataSubgroup(
	sourceId: string,
	groupId: string,
	subgroupId: string
): string {
	const main = sourceId === 'main';
	return main
		? `metadataSubgroup_${groupId}_${subgroupId}`
		: `metadataSubgroupExt_${groupId}_${subgroupId}`;
}

function themeIconFromGroupHint(hint: string): vscode.ThemeIcon {
	const map: Record<string, string> = {
		'symbol-namespace': 'symbol-namespace',
		'symbol-numeric': 'symbol-numeric',
		'symbol-color': 'palette',
		person: 'person',
		'symbol-method': 'symbol-method',
		globe: 'globe',
		'symbol-misc': 'symbol-misc',
		terminal: 'terminal',
		layout: 'layout-panel',
		plug: 'plug',
		library: 'library',
		file: 'file',
		book: 'book',
		bracket: 'symbol-enum',
		graph: 'graph',
		tools: 'tools',
		table: 'table',
		account: 'account',
		layers: 'layers',
		'circle-outline': 'circle-outline',
		'symbol-operator': 'symbol-operator',
		'git-branch': 'git-branch',
		tasklist: 'tasklist',
		database: 'database',
		report: 'report',
		'run-below': 'symbol-event',
		question: 'question',
	};
	const id = map[hint] ?? 'folder';
	return new vscode.ThemeIcon(id, new vscode.ThemeColor('icon.foreground'));
}

/**
 * Файл, по которому команда над узлом дерева узнаёт свой проект.
 *
 * @param arg - Аргумент команды: узел дерева или адрес файла
 */
export function metadataCommandTarget(arg: unknown): vscode.Uri | string | undefined {
	if (arg instanceof vscode.Uri) {
		return arg;
	}
	if (arg instanceof MetadataObjectNodeTreeItem || arg instanceof MetadataObjectSectionTreeItem) {
		return metadataCommandTarget(arg.owner);
	}
	if (
		arg instanceof MetadataSourceTreeItem ||
		arg instanceof MetadataMdGroupTreeItem ||
		arg instanceof MetadataMdSubgroupTreeItem ||
		arg instanceof MetadataLeafTreeItem
	) {
		return arg.resourceUri ?? arg.configurationXmlAbs ?? arg.metadataRootAbs;
	}
	if (arg instanceof vscode.TreeItem) {
		return arg.resourceUri;
	}
	return undefined;
}

/** Узел дерева метаданных. */
function isMetadataTreeNode(arg: unknown): boolean {
	return (
		arg instanceof MetadataSourceTreeItem ||
		arg instanceof MetadataMdGroupTreeItem ||
		arg instanceof MetadataMdSubgroupTreeItem ||
		arg instanceof MetadataLeafTreeItem ||
		arg instanceof MetadataObjectSectionTreeItem ||
		arg instanceof MetadataObjectNodeTreeItem
	);
}

/**
 * Проект команды: у узла дерева метаданных проект дерева, у файла проект файла.
 *
 * @param args - Аргументы команды
 * @param treeRoot - Корень проекта, который показывает дерево
 * @param projectOfFile - Проект файла
 */
export function metadataCommandRoot(
	args: readonly unknown[],
	treeRoot: string | undefined,
	projectOfFile: (target: vscode.Uri | string) => string | undefined
): string | undefined {
	for (const arg of args) {
		const target = metadataCommandTarget(arg);
		if (target !== undefined) {
			return treeRoot !== undefined && isMetadataTreeNode(arg) ? treeRoot : projectOfFile(target);
		}
	}
	return undefined;
}

/**
 * Проект OneScript. Пока список проектов не готов, вид берётся по `packagedef` и раскладке.
 *
 * @param root - Корень проекта
 */
async function isOneScriptRoot(root: string): Promise<boolean> {
	return (projectByRoot(root)?.kind ?? (await detectProjectKind(root).catch(() => undefined))) === 'onescript';
}

/** Каталоги расширений раскладки в стабильном порядке: ими дерево сверяет состав. */
export function extensionDirsOf(scope: ConfigurationScope): readonly string[] {
	return [...scope.extensions, ...scope.testExtensions]
		.map((item) => item.dir)
		.sort((left, right) => left.localeCompare(right));
}

function sameExtensionDirs(left: readonly string[], right: readonly string[]): boolean {
	return left.length === right.length && left.every((dir, index) => dir === right[index]);
}

/** Состав внешних отчётов и обработок: дерево перечитывается, когда он меняется. */
export function externalSignature(layout: ProjectLayout): string {
	return [...layout.processors, ...layout.reports, ...layout.testProcessors]
		.map((item) => `${item.kind}:${item.format}:${item.name}:${item.dir}`)
		.sort((left, right) => left.localeCompare(right))
		.join('\n');
}

/**
 * Внешние отчёты и обработки из раскладки, в том виде, в каком их отдаёт дерево.
 *
 * Выпущенный разбор без конфигурации до этих объектов не доходит. Раскладка их уже нашла.
 */
export function externalSourcesFromLayout(root: string, layout: ProjectLayout): ProjectMetadataTreeDto {
	const objects = [...layout.processors, ...layout.reports, ...layout.testProcessors];
	const reports = objects.filter((item) => item.kind === 'report').sort(byExternalName);
	const processors = objects.filter((item) => item.kind === 'processor').sort(byExternalName);
	const sources = [
		externalSource(root, 'externalErf', 'external-erf', 'Внешние отчёты', 'report', 'ExternalReport', reports),
		externalSource(root, 'externalEpf', 'external-epf', 'Внешние обработки', 'run-below', 'ExternalDataProcessor', processors),
	].filter((source): source is MetadataSourceDto => source !== undefined);
	return { projectRoot: root, mainSchemaVersion: '', mainSchemaVersionFlag: '', sources };
}

/** Разбор без конфигурации отказывает этой фразой и состав не отдаёт. */
function sparrowRefusedWithoutConfiguration(message: string): boolean {
	return message.split(/\r?\n/)[0].startsWith('Нет ни выгрузки конфигуратора');
}

function byExternalName(left: ExternalRoot, right: ExternalRoot): number {
	return left.name.localeCompare(right.name, undefined, { sensitivity: 'base' });
}

function externalSource(
	root: string,
	kind: string,
	id: string,
	label: string,
	iconHint: string,
	objectType: string,
	items: readonly ExternalRoot[]
): MetadataSourceDto | undefined {
	if (items.length === 0) {
		return undefined;
	}
	return {
		kind,
		id,
		label,
		configurationXmlRelativePath: '',
		metadataRootRelativePath: '',
		schemaSupported: true,
		groups: [{
			id: 'content',
			label: '',
			iconHint,
			items: items.map((item) => ({
				objectType,
				name: item.name,
				relativePath: path.relative(root, externalEntry(item)).split(path.sep).join('/'),
			})),
		}],
	};
}

export class MetadataTreeDataProvider implements vscode.TreeDataProvider<vscode.TreeItem> {
	private readonly _onDidChange = new vscode.EventEmitter<vscode.TreeItem | undefined | null | void>();
	readonly onDidChangeTreeData = this._onDidChange.event;

	private _dto: ProjectMetadataTreeDto | undefined;
	private _lastError: string | undefined;
	/** Почему дерева нет, когда это не ошибка: например, проект OneScript. */
	private _notice: string | undefined;
	private _workspaceRoot: string | undefined;
	private edtWatcher?: fs.FSWatcher;
	/** `packagedef` проекта OneScript и пути, от которых зависит состав его библиотеки. */
	private oneScriptWatcher: vscode.Disposable | undefined;
	private oneScriptWatchRoot: string | undefined;
	private oneScriptTimer: ReturnType<typeof setTimeout> | undefined;
	private _subsystemFilter:
		| {
				readonly subsystemName: string;
				readonly allowedObjectNames: ReadonlySet<string>;
				readonly allowedObjectKeys?: ReadonlySet<string>;
				readonly allowedSubsystemNames?: ReadonlySet<string>;
				readonly caption?: string;
		  }
		| undefined;
	/** Поиск по дереву: исходный запрос и его слова в нижнем регистре. */
	private _textFilter: { readonly query: string; readonly terms: readonly string[] } | undefined;

	/** Кэш последнего успешного дерева (для API). */
	private _sourceItems: MetadataSourceTreeItem[] = [];
	/** Номер последнего чтения: ответ, прочитанный для прежнего проекта, в дерево не попадает. */
	private _refreshGeneration = 0;
	private readonly _groupsBySource = new Map<string, MetadataMdGroupTreeItem[]>();
	private readonly _subgroupsByGroup = new Map<string, MetadataMdSubgroupTreeItem[]>();
	private readonly _leavesByGroup = new Map<string, MetadataLeafTreeItem[]>();
	private readonly _leavesBySubgroup = new Map<string, MetadataLeafTreeItem[]>();
	/** Источники внешних отчётов/обработок: листья сразу под корнем, без групп. */
	private readonly _flatLeavesBySource = new Map<string, MetadataLeafTreeItem[]>();
	/** Узлы о версии выгрузки под расширениями чужого формата. */
	private readonly _notesBySource = new Map<string, MetadataSourceNoteTreeItem>();
	private readonly _objectSectionsByLeaf = new Map<string, MetadataObjectSectionTreeItem[]>();
	private readonly _objectNodesBySection = new Map<string, MetadataObjectNodeTreeItem[]>();
	private readonly _tabularAttrsByNode = new Map<string, MetadataObjectNodeTreeItem[]>();
	private readonly _nestedSubsystemChildrenByLeaf = new Map<string, MetadataSubsystemChildTreeItem[]>();
	private readonly _subsystemsBySource = new Map<string, Map<string, MetadataLeafTreeItem>>();
	/** Конфигурация, чей состав прочитан в дерево. */
	private _contentConfigurationDir: string | undefined;
	/** Расширения, чей состав прочитан в дерево. Пусто, пока дерево ещё не читали. */
	private _contentExtensionDirs: readonly string[] | undefined;
	/** Дерево показывает пакет OneScript: состав пакета и внешние объекты. */
	private _contentOneScript = false;
	/** Внешние отчёты и обработки, уже показанные в дереве. */
	private _contentExternalKey = '';
	constructor(
		private readonly _context: vscode.ExtensionContext,
		private readonly readVersions = readExternalVersions,
		private readonly readLibrary = loadOneScriptLibrary
	) {
		initAdoptedIcons(path.join(_context.globalStorageUri.fsPath, 'metadata-tree-icons'));
		_context.subscriptions.push({ dispose: () => this.edtWatcher?.close() });
	}

	/**
	 * Текущий проект сменился: отбор по подсистемам снимается, состав прежнего проекта
	 * убирается сразу, состав нового читается заново.
	 */
	async refreshForCurrentProject(): Promise<void> {
		this._subsystemFilter = undefined;
		const refreshing = this.refresh();
		this._onDidChange.fire(undefined);
		await refreshing;
	}

	/** Раскладка проекта изменилась: дерево перечитывается, когда сменились конфигурация, расширения или внешние объекты. */
	async syncWithProjectLayout(): Promise<void> {
		const root = this._workspaceRoot;
		if (!root) {
			return;
		}
		try {
			const scope = await configurationScope(root);
			const externalKey = externalSignature(await resolveProjectLayout(root));
			if (
				(await isOneScriptRoot(root)) !== this._contentOneScript
				|| scope.configuration?.dir !== this._contentConfigurationDir
				|| !sameExtensionDirs(this._contentExtensionDirs ?? [], extensionDirsOf(scope))
				|| externalKey !== this._contentExternalKey
			) {
				await this.refresh();
			}
		} catch (e) {
			log.warn(`раскладка проекта: ${e instanceof Error ? e.message : String(e)}`);
		}
	}

	/**
	 * Раскрытые источники проекта дерева; пусто - состояние ещё не сохраняли. Дерево
	 * перестраивается целиком, и без этого каждое обновление возвращало бы раскрытой
	 * основную конфигурацию, а свёрнутыми - расширения.
	 */
	private expandedSources(): Set<string> | undefined {
		const saved = projectMemento(this._workspaceRoot).get<string[]>(METADATA_EXPANDED_SOURCES_STATE);
		return saved === undefined ? undefined : new Set(saved);
	}

	/**
	 * Запоминает, раскрыт ли узел верхнего уровня. Хранится только он: глубже узлы создаются
	 * по мере раскрытия, и восстанавливать их всё равно нечем.
	 *
	 * @param sourceId Идентификатор: конфигурация, расширение, внешние файлы или группа OneScript.
	 */
	rememberSourceExpanded(sourceId: string, expanded: boolean): void {
		const current = this.expandedSources() ?? new Set(
			this._sourceItems.filter((s) => s.sourceKind === 'main').map((s) => s.sourceId)
		);
		if (expanded) {
			current.add(sourceId);
		} else {
			current.delete(sourceId);
		}
		void projectMemento(this._workspaceRoot).update(METADATA_EXPANDED_SOURCES_STATE, [...current]);
	}

	/**
	 * Последнее дерево после успешного refresh; иначе `undefined`.
	 */
	getCachedTree(): ProjectMetadataTreeDto | undefined {
		return this._dto;
	}

	/** Корень проекта, чей состав показывает дерево. */
	get projectRoot(): string | undefined {
		return this._workspaceRoot;
	}

	/**
	 * Узел файла в дереве; без узла проект файла, если дерево показывает другой проект.
	 *
	 * @param fileAbs - Абсолютный путь файла
	 * @param fileProject - Проект файла
	 */
	async locateFile(
		fileAbs: string,
		fileProject: string | undefined
	): Promise<{ node: vscode.TreeItem } | { otherProject: string } | undefined> {
		const node = await this.findNodeForFile(fileAbs);
		if (node) {
			return { node };
		}
		return fileProject !== undefined && this._workspaceRoot !== undefined && !sameProjectRoot(fileProject, this._workspaceRoot)
			? { otherProject: fileProject }
			: undefined;
	}

	/**
	 * Прочитанное дерево, если оно принадлежит проекту `root`.
	 *
	 * @param root - Корень проекта
	 */
	cachedTreeOf(root: string | undefined): ProjectMetadataTreeDto | undefined {
		return this.showsProject(root) ? this._dto : undefined;
	}

	private showsProject(root: string | undefined): boolean {
		return root !== undefined && this._workspaceRoot !== undefined && sameProjectRoot(root, this._workspaceRoot);
	}

	/** Дерево показывает выбранный проект, а не корень вызова команды. */
	private selectedRoot(): string | undefined {
		return outsideProject(() => currentRoot());
	}

	/**
	 * Каталог исходников активной конфигурации.
	 *
	 * Пока дерево прочитано, каталог берётся из него: у проекта EDT это
	 * подкаталог src проекта, а не настроенный путь выгрузки.
	 */
	resolveCfRoot(): string | undefined {
		const main = this.mainSource();
		if (main?.metadataRootAbs) {
			return main.metadataRootAbs;
		}
		const root = currentRoot();
		if (!root) {
			return undefined;
		}
		return path.normalize(path.join(root, CONVENTIONAL_PATHS.cf));
	}

	/** Описание активной конфигурации: Configuration.xml выгрузки либо Configuration.mdo проекта EDT. */
	get configurationXml(): string | undefined {
		const main = this.mainSource();
		if (main?.configurationXmlAbs) {
			return main.configurationXmlAbs;
		}
		const cf = this.resolveCfRoot();
		if (!cf) {
			return undefined;
		}
		return path.join(cf, 'Configuration.xml');
	}

	/** Основная конфигурация из дерева, если дерево показывает проект, в котором выполняется вызов. */
	private mainSource(): MetadataSourceTreeItem | undefined {
		if (!this.showsProject(currentRoot())) {
			return undefined;
		}
		return this._sourceItems.find((item) => item.sourceKind === 'main');
	}

	/**
	 * Тот же `project-metadata-tree`, что у проекта 1С: каталоги берёт раскладка.
	 * В дереве OneScript остаются только внешние отчёты и обработки.
	 * Конфигурации в таком проекте нет, и отказ из-за её отсутствия в дерево не попадает:
	 * объекты берутся из раскладки.
	 */
	private async readOneScriptExternals(root: string, generation: number): Promise<void> {
		let layout: ProjectLayout;
		try {
			layout = await resolveProjectLayout(root);
			this._contentExternalKey = externalSignature(layout);
		} catch (error) {
			log.warn(`раскладка: ${error instanceof Error ? error.message : String(error)}`);
			return;
		}
		if (generation !== this._refreshGeneration) {
			return;
		}
		try {
			const dto = await loadProjectMetadataTree(this._context, root);
			if (generation !== this._refreshGeneration) {
				return;
			}
			this.applyExternalSources(root, dto);
		} catch (error) {
			if (generation !== this._refreshGeneration) {
				return;
			}
			log.warn(`внешние объекты: ${error instanceof Error ? error.message : String(error)}`);
			this.applyExternalSources(root, externalSourcesFromLayout(root, layout));
		}
	}

	/** Оставляет в дереве OneScript только внешние отчёты и обработки. */
	private applyExternalSources(root: string, dto: ProjectMetadataTreeDto): void {
		const sources = dto.sources.filter((source) => source.kind === 'externalErf' || source.kind === 'externalEpf');
		const external = { ...dto, sources };
		this._dto = external;
		this.rebuildItemCache(root, external);
	}

	/**
	 * Состав пакета OneScript берётся из `packagedef` и библиотеки в корне проекта. Вид проекта
	 * на правку `packagedef` уже пересчитывает наблюдатель проектов; само дерево перечитывается здесь.
	 */
	private watchOneScript(root: string | undefined): void {
		if (root === this.oneScriptWatchRoot) {
			return;
		}
		this.oneScriptWatcher?.dispose();
		this.oneScriptWatcher = undefined;
		this._osLibrary = undefined;
		if (this.oneScriptTimer !== undefined) {
			clearTimeout(this.oneScriptTimer);
			this.oneScriptTimer = undefined;
		}
		this.oneScriptWatchRoot = root;
		if (root === undefined) {
			return;
		}
		const packagedef = directoryKey(path.join(root, PROJECT_FILE));
		const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(root, '**'));
		const schedule = (uri: vscode.Uri, listing: boolean): void => {
			const library = this._osLibrary;
			if (directoryKey(uri.fsPath) !== packagedef && !(library && affectsLibrary(root, library, uri.fsPath, listing))) {
				return;
			}
			if (this.oneScriptTimer !== undefined) {
				clearTimeout(this.oneScriptTimer);
			}
			this.oneScriptTimer = setTimeout(() => {
				this.oneScriptTimer = undefined;
				if (projectByRoot(root)?.kind === 'onescript') {
					void this.refresh();
				}
			}, 400);
		};
		this.oneScriptWatcher = vscode.Disposable.from(
			watcher,
			watcher.onDidCreate((uri) => schedule(uri, true)),
			watcher.onDidChange((uri) => schedule(uri, false)),
			watcher.onDidDelete((uri) => schedule(uri, true))
		);
	}

	/** В EDT проект можно отключить, не меняя ни одного файла в исходниках. */
	syncEdtProjects(notify = true): void {
		const root = this._workspaceRoot;
		if (!root || !this._sourceItems.some((item) => item.edtExtensionDir)) {
			return;
		}
		const workspace = edtWorkspaceDir(root);
		const projects = edtProjectsDir(workspace);
		// При первом подключении каталог появляется только после запуска EDT.
		if (!this.edtWatcher && fs.existsSync(projects)) {
			try {
				this.edtWatcher = fs.watch(projects, { persistent: false }, () => this.syncEdtProjects());
				this.edtWatcher.on('error', (e) => {
					this.edtWatcher = undefined;
					log.warn(e.message);
				});
			} catch (e) {
				log.warn(String(e));
			}
		}
		for (const item of this._sourceItems) {
			if (item.syncEdtRegistration(workspace) && notify) {
				this._onDidChange.fire(item);
			}
		}
	}

	async refresh(): Promise<void> {
		this.edtWatcher?.close();
		this.edtWatcher = undefined;
		const generation = ++this._refreshGeneration;
		this._lastError = undefined;
		this._notice = undefined;
		this._dto = undefined;
		this._sourceItems = [];
		this._groupsBySource.clear();
		this._subgroupsByGroup.clear();
		this._leavesByGroup.clear();
		this._leavesBySubgroup.clear();
		this._flatLeavesBySource.clear();
		this._notesBySource.clear();
		this._objectSectionsByLeaf.clear();
		this._objectNodesBySection.clear();
		this._tabularAttrsByNode.clear();
		this._nestedSubsystemChildrenByLeaf.clear();
		this._subsystemsBySource.clear();
		this._osGeneration++;
		this._osGroups = [];
		this._osTasks = undefined;
		this._osNotice = undefined;
		this._osCacheRoot = undefined;
		this._osLoaded = false;
		this._osLoad = undefined;

		const root = this.selectedRoot();
		this._workspaceRoot = root;
		if (!root) {
			this.watchOneScript(undefined);
			this._contentOneScript = false;
			this._contentExternalKey = '';
			this._notice = 'Нет открытой папки workspace';
			this._onDidChange.fire(undefined);
			return;
		}
		const oneScript = await isOneScriptRoot(root);
		if (generation !== this._refreshGeneration) {
			return;
		}
		this._contentOneScript = oneScript;
		this.watchOneScript(oneScript ? root : undefined);
		if (oneScript) {
			this._contentConfigurationDir = undefined;
			this._contentExtensionDirs = [];
			await this.readOneScriptExternals(root, generation);
			if (generation !== this._refreshGeneration) {
				return;
			}
			this._onDidChange.fire(undefined);
			return;
		}

		try {
			const scope = await configurationScope(root);
			const dto = await loadProjectMetadataTree(this._context, root);
			if (generation !== this._refreshGeneration) {
				return;
			}
			this._contentConfigurationDir = scope.configuration?.dir;
			this._contentExtensionDirs = extensionDirsOf(scope);
			this._contentExternalKey = externalSignature(await resolveProjectLayout(root));
			this._dto = dto;
			this.rebuildItemCache(root, dto);
			this.syncEdtProjects(false);
			if (this._sourceItems.length === 0) {
				this._notice = 'Исходный код не найден';
			}
			// Панель дерева показывает проверку выгрузки только конфигуратору: у проекта EDT своя проверка
			const main = this._dto.sources.find((source) => source.kind === 'main');
			void vscode.commands.executeCommand(
				'setContext',
				'1c-platform-tools.metadata.mainFormat',
				main?.configurationXmlRelativePath ? formatOfFile(main.configurationXmlRelativePath) : 'designer'
			);
		} catch (e) {
			if (generation !== this._refreshGeneration) {
				return;
			}
			const msg = e instanceof Error ? e.message : String(e);
			if (sparrowRefusedWithoutConfiguration(msg)) {
				log.warn(`дерево: ${msg}`);
				const layout = await resolveProjectLayout(root);
				this._contentExternalKey = externalSignature(layout);
				const fromLayout = externalSourcesFromLayout(root, layout);
				if (fromLayout.sources.length > 0) {
					this.applyExternalSources(root, fromLayout);
				} else {
					this._notice = 'Исходный код не найден';
				}
			} else {
				log.error(`дерево: ${msg}`);
				this._lastError = msg;
				void offerGithubTokenOnRateLimit(msg);
			}
		}
		this._onDidChange.fire(undefined);
	}

	setSubsystemFilter(
		subsystemName: string,
		allowedObjectNames: ReadonlySet<string>,
		allowedObjectKeys?: ReadonlySet<string>,
		allowedSubsystemNames?: ReadonlySet<string>,
		caption?: string
	): void {
		this._subsystemFilter = { subsystemName, allowedObjectNames, allowedObjectKeys, allowedSubsystemNames, caption };
		this._onDidChange.fire(undefined);
	}

	/**
	 * Поиск по имени объекта: пустая строка снимает фильтр. Запрос из нескольких слов
	 * ищет объекты, где встречается каждое слово («демо замет» находит «_ДемоЗаметки»).
	 */
	setTextFilter(query: string): void {
		const terms = query
			.trim()
			.toLowerCase()
			.split(/\s+/)
			.filter((term) => term.length > 0);
		const next = terms.length > 0 ? { query: query.trim(), terms } : undefined;
		if (next?.query === this._textFilter?.query) {
			return;
		}
		this._textFilter = next;
		this._onDidChange.fire(undefined);
	}

	getTextFilter(): string | undefined {
		return this._textFilter?.query;
	}

	/** Подсистемы всех источников — кандидаты для фильтра по подсистеме. */
	listSubsystemLeaves(): MetadataLeafTreeItem[] {
		const out: MetadataLeafTreeItem[] = [];
		for (const bySource of this._subsystemsBySource.values()) {
			out.push(...bySource.values());
		}
		return out;
	}

	clearSubsystemFilter(): void {
		if (!this._subsystemFilter) {
			return;
		}
		this._subsystemFilter = undefined;
		this._onDidChange.fire(undefined);
	}

	getSubsystemFilterName(): string | undefined {
		return this._subsystemFilter?.subsystemName;
	}

	/** Подпись действующего отбора по подсистемам для строки над деревом. */
	getSubsystemFilterCaption(): string | undefined {
		const filter = this._subsystemFilter;
		return filter ? filter.caption ?? `подсистема «${filter.subsystemName}»` : undefined;
	}

	private rebuildItemCache(workspaceRoot: string, dto: ProjectMetadataTreeDto): void {
		this._sourceItems = [];
		this._groupsBySource.clear();
		this._subgroupsByGroup.clear();
		this._leavesByGroup.clear();
		this._leavesBySubgroup.clear();
		this._flatLeavesBySource.clear();
		this._notesBySource.clear();
		this._objectSectionsByLeaf.clear();
		this._objectNodesBySection.clear();
		this._tabularAttrsByNode.clear();
		this._nestedSubsystemChildrenByLeaf.clear();
		this._subsystemsBySource.clear();
		for (const src of dto.sources) {
			const cfgRel = src.configurationXmlRelativePath;
			const cfgAbs = cfgRel.length > 0 ? path.join(workspaceRoot, cfgRel) : undefined;
			const metaAbs = path.join(workspaceRoot, src.metadataRootRelativePath);
			const expanded = this.expandedSources();
			const unsupported = src.schemaSupported === false;
			const sItem = new MetadataSourceTreeItem(
				src.id, src.label, src.kind, cfgAbs, metaAbs, expanded?.has(src.id), src.support,
				src.supportEditingEnabled, src.supportGeneration,
				unsupported ? (src.schemaVersion ?? '') : undefined,
				src.version);
			const sourceIcon = metadataSourceIcon(src.kind, this._context.extensionUri);
			// Возможность изменения не включена: правки закрыты целиком, остаётся снятие с поддержки
			const editingOff = (sItem.contextValue ?? '').includes('mdSupportRules') && src.supportEditingEnabled !== true;
			sItem.iconPath =
				sourceIcon instanceof vscode.ThemeIcon
					? sourceIcon
					: supportIcon(sourceIcon, src.support ?? '', editingOff);
			this._sourceItems.push(sItem);

			if (unsupported) {
				log.warn(
					`расширение ${src.label} в ${src.metadataRootRelativePath}: формат выгрузки ${src.schemaVersion} не поддерживается, состав не прочитан`
				);
				this._notesBySource.set(src.id, new MetadataSourceNoteTreeItem(src.id, src.schemaVersion ?? ''));
				this._groupsBySource.set(src.id, []);
				continue;
			}

			if (isExternalArtifactSourceKind(src.kind)) {
				const flat: MetadataLeafTreeItem[] = [];
				for (const g of src.groups) {
					for (const it of g.items) {
						flat.push(
							createMetadataLeaf(
								src.id,
								g.id,
								undefined,
								it,
								workspaceRoot,
								this._context.extensionUri,
								undefined,
								undefined
							)
						);
					}
				}
				this._flatLeavesBySource.set(src.id, flat);
				this._groupsBySource.set(src.id, []);
				continue;
			}

			const groups: MetadataMdGroupTreeItem[] = [];
			const subsystemsIndex = new Map<string, MetadataLeafTreeItem>();
			for (const g of src.groups) {
				const subs = g.subgroups;
				const hasNested = (subs?.length ?? 0) > 0;
				const hasFlatItems = g.items.length > 0;
				const groupHasChildren = hasNested || hasFlatItems;
				const gItem = new MetadataMdGroupTreeItem(
					src.id,
					g.id,
					g.label,
					g.iconHint,
					groupHasChildren,
					hasNested,
					cfgAbs,
					metaAbs
				);
				gItem.iconPath = metadataGroupIcon(
					g.id,
					this._context.extensionUri,
					g.iconHint,
					preferredObjectType(g.id, g.items)
				);
				groups.push(gItem);
				const gKey = groupKey(src.id, g.id);

				if (hasNested && subs) {
					const subNodes: MetadataMdSubgroupTreeItem[] = [];
					for (const sg of subs) {
						const sgItem = new MetadataMdSubgroupTreeItem(
							src.id,
							g.id,
							sg.id,
							sg.label,
							sg.iconHint,
							sg.items.length > 0,
							cfgAbs,
							metaAbs,
							sg.canAdd
						);
						sgItem.iconPath = metadataGroupIcon(
							sg.id,
							this._context.extensionUri,
							sg.iconHint,
							preferredObjectType(sg.id, sg.items)
						);
						subNodes.push(sgItem);
						const sk = subgroupKey(src.id, g.id, sg.id);
						const leaves: MetadataLeafTreeItem[] = [];
						for (const it of sg.items) {
							const leaf = createMetadataLeaf(
								src.id,
								g.id,
								sg.id,
								it,
								workspaceRoot,
								this._context.extensionUri,
								cfgAbs,
								metaAbs,
								src.supportEditingEnabled === true,
								src.supportGeneration
							);
							leaves.push(leaf);
							if (normalizeMetadataObjectType(it.objectType) === 'Subsystem') {
								subsystemsIndex.set(it.name, leaf);
							}
						}
						this._leavesBySubgroup.set(sk, leaves);
					}
					this._subgroupsByGroup.set(gKey, subNodes);
					const flatLeaves: MetadataLeafTreeItem[] = [];
					for (const it of g.items) {
						flatLeaves.push(
							createMetadataLeaf(
								src.id,
								g.id,
								undefined,
								it,
								workspaceRoot,
								this._context.extensionUri,
								cfgAbs,
								metaAbs,
								src.supportEditingEnabled === true,
								src.supportGeneration
							)
						);
					}
					this._leavesByGroup.set(gKey, flatLeaves);
				} else {
					const leaves: MetadataLeafTreeItem[] = [];
					for (const it of g.items) {
						leaves.push(
							createMetadataLeaf(
								src.id,
								g.id,
								undefined,
								it,
								workspaceRoot,
								this._context.extensionUri,
								cfgAbs,
								metaAbs,
								src.supportEditingEnabled === true,
								src.supportGeneration
							)
						);
					}
					this._leavesByGroup.set(gKey, leaves);
				}
			}
			this._subsystemsBySource.set(src.id, subsystemsIndex);
			this._groupsBySource.set(src.id, groups);
		}
	}

	getTreeItem(element: vscode.TreeItem): vscode.TreeItem {
		return element;
	}

	/** Сохранение объектного модуля меняет подпись внешнего объекта. */
	refreshExternalModule(file: string): void {
		const key = directoryKey(file);
		for (const source of this._sourceItems) {
			const leaf = this._flatLeavesBySource.get(source.sourceId)?.find((item) =>
				item.resourceUri && directoryKey(moduleFileOf(item.resourceUri.fsPath, 'object')) === key);
			if (leaf) {
				this._onDidChange.fire(source);
				return;
			}
		}
	}

	private _osGroups: OneScriptGroupTreeItem[] = [];
	private _osTasks: OneScriptTasksGroupTreeItem | undefined;
	private _osNotice: string | undefined;
	/** Последний прочитанный состав библиотеки: по нему наблюдатель решает, перечитывать ли дерево. */
	private _osLibrary: OneScriptLibrary | undefined;
	private _osCacheRoot: string | undefined;
	private _osLoaded = false;
	private _osLoad: Promise<void> | undefined;
	private _osGeneration = 0;
	private savedTopLevelExpanded(id: string): boolean | undefined {
		const saved = this.expandedSources();
		return saved === undefined ? undefined : saved.has(id);
	}

	private tasksMatchSearch(): boolean {
		return this._osTasks !== undefined && this.matchingTasks(this._osTasks).length > 0;
	}

	private searchMiss(): vscode.TreeItem {
		const empty = new vscode.TreeItem(
			`Ничего не найдено: «${this._textFilter?.query ?? ''}»`,
			vscode.TreeItemCollapsibleState.None
		);
		empty.iconPath = new vscode.ThemeIcon('search');
		return empty;
	}

	/** Состав пакета и задачи текущего корня. Повторный вызов отдаёт те же узлы, чтобы «Показать в дереве» раскрыло родителей. */
	private async ensureOsTree(): Promise<void> {
		const root = this._workspaceRoot;
		if (!root) {
			return;
		}
		if (this._osCacheRoot === root && this._osLoaded) {
			return;
		}
		if (!this._osLoad) {
			const generation = this._osGeneration;
			const loading = this.loadOsTree(root, generation).finally(() => {
				if (this._osLoad === loading) {
					this._osLoad = undefined;
				}
			});
			this._osLoad = loading;
		}
		await this._osLoad;
	}

	private async loadOsTree(root: string, generation: number): Promise<void> {
		const expanded = (id: string) => this.savedTopLevelExpanded(id);
		const library = this._contentOneScript ? await this.readOneScriptLibrary(root) : undefined;
		const packageTree = this._contentOneScript ? await oneScriptPackageRoot(root, library?.members ?? [], expanded) : [];
		const tasks = await oneScriptTasksGroup(root, expanded);
		if (generation !== this._osGeneration || this._workspaceRoot !== root) {
			return;
		}
		if (library && root === this.oneScriptWatchRoot) {
			this._osLibrary = library;
		}
		this._osGroups = Array.isArray(packageTree) ? packageTree : [];
		this._osNotice = typeof packageTree === 'string' ? packageTree : undefined;
		this._osTasks = tasks;
		this._osCacheRoot = root;
		this._osLoaded = true;
	}

	/** Без md-sparrow дерево показывает то, что объявлено в `packagedef`. */
	private async readOneScriptLibrary(root: string): Promise<OneScriptLibrary | undefined> {
		try {
			return await this.readLibrary(this._context, root);
		} catch (error) {
			log.warn(`библиотека OneScript: ${error instanceof Error ? error.message : String(error)}`);
			return undefined;
		}
	}

	private textMatches(value: string): boolean {
		if (!this._textFilter) {
			return true;
		}
		const haystack = value.toLowerCase();
		return this._textFilter.terms.every((term) => haystack.includes(term));
	}

	private matchingMembers(group: OneScriptGroupTreeItem): OneScriptMemberTreeItem[] {
		if (!this._textFilter) {
			return [...group.members];
		}
		return group.members.filter((member) => this.textMatches(`${member.label ?? ''} ${member.description ?? ''}`));
	}

	private matchingTasks(group: OneScriptTasksGroupTreeItem): OneScriptTaskTreeItem[] {
		if (!this._textFilter) {
			return [...group.tasks];
		}
		return group.tasks.filter((task) => this.textMatches(String(task.label ?? '')));
	}

	private sourceShown(source: MetadataSourceTreeItem): boolean {
		if (!this._textFilter && !this._subsystemFilter) {
			return true;
		}
		const flat = this._flatLeavesBySource.get(source.sourceId);
		if (flat) {
			return this.filterLeaves(flat).length > 0;
		}
		return this.filterGroups(this._groupsBySource.get(source.sourceId) ?? []).length > 0;
	}

	/** Задачи OneScript внизу дерева, если в каталоге есть файлы. */
	private async withTasks(rows: vscode.TreeItem[]): Promise<vscode.TreeItem[]> {
		if (!this._workspaceRoot) {
			return rows;
		}
		await this.ensureOsTree();
		const tasks = this._osTasks;
		if (!tasks || tasks.tasks.length === 0) {
			return rows;
		}
		const matched = this.matchingTasks(tasks);
		if (this._textFilter) {
			if (matched.length === 0) {
				return rows;
			}
			this.expandWhenSearching(tasks);
		}
		return [...rows, tasks];
	}

	async getChildren(element?: vscode.TreeItem): Promise<vscode.TreeItem[]> {
		if (!this._workspaceRoot) {
			return [];
		}
		if (!element) {
			if (this._contentOneScript && this._workspaceRoot) {
				await this.ensureOsTree();
				const packageItems = this._textFilter
					? this._osGroups.filter((group) => this.matchingMembers(group).length > 0)
					: this._osGroups;
				for (const group of packageItems) {
					if (this._textFilter) {
						this.expandWhenSearching(group);
					}
				}
				const sources = this._sourceItems.filter((source) => this.sourceShown(source));
				const notice = this._osNotice && this._sourceItems.length === 0 && !this._textFilter
					? [new MetadataNoticeTreeItem(this._osNotice)]
					: [];
				if (this._textFilter && packageItems.length === 0 && sources.length === 0 && !this.tasksMatchSearch()) {
					return [this.searchMiss()];
				}
				return this.withTasks([...notice, ...packageItems, ...sources]);
			}
			if (this._notice) {
				return this.withTasks([new MetadataNoticeTreeItem(this._notice)]);
			}
			if (this._lastError) {
				return this.withTasks([new MetadataErrorTreeItem(this._lastError.trim())]);
			}
			await this.ensureOsTree();
			if (this._textFilter && !this.anySourceHasMatches() && !this.tasksMatchSearch()) {
				return [this.searchMiss()];
			}
			return this.withTasks(this._sourceItems.filter((source) => this.sourceShown(source)));
		}
		if (element instanceof OneScriptTasksGroupTreeItem) {
			return this.matchingTasks(element);
		}
		if (element instanceof OneScriptGroupTreeItem) {
			return this.matchingMembers(element);
		}
		if (element instanceof MetadataSourceTreeItem) {
			const note = this._notesBySource.get(element.sourceId);
			if (note) {
				return [note];
			}
			const flat = this._flatLeavesBySource.get(element.sourceId);
			if (flat) {
				const leaves = this.filterLeaves(flat);
				const modules = leaves.map((leaf) => leaf.resourceUri && moduleFileOf(leaf.resourceUri.fsPath, 'object'));
				const versions = this._workspaceRoot
					? await this.readVersions(this._context, this._workspaceRoot, modules.filter((file) => file !== undefined))
					: {};
				leaves.forEach((leaf, index) => {
					const file = modules[index];
					leaf.description = file ? versions[file] : undefined;
				});
				return leaves;
			}
			const groups = this._groupsBySource.get(element.sourceId) ?? [];
			return this.filterGroups(groups);
		}
		if (element instanceof MetadataMdGroupTreeItem) {
			const sk = groupKey(element.sourceId, element.groupId);
			const nested = this._subgroupsByGroup.get(sk);
			const leaves = this.filterLeaves(this._leavesByGroup.get(sk) ?? []);
			if (nested && nested.length > 0) {
				return [...this.filterSubgroups(nested), ...leaves];
			}
			return leaves;
		}
		if (element instanceof MetadataMdSubgroupTreeItem) {
			return this.filterLeaves(
				this._leavesBySubgroup.get(
					subgroupKey(element.sourceId, element.groupId, element.subgroupId)
				) ?? []
			);
		}
		if (element instanceof MetadataLeafTreeItem) {
			if (normalizeMetadataObjectType(element.objectType) === 'Subsystem') {
				return this.loadNestedSubsystemChildren(element);
			}
			return this.loadObjectStructureSections(element);
		}
		if (element instanceof MetadataObjectSectionTreeItem) {
			return this._objectNodesBySection.get(element.key) ?? [];
		}
		if (element instanceof MetadataObjectNodeTreeItem && element.nodeKind === 'tabularSection') {
			return this._tabularAttrsByNode.get(element.key) ?? [];
		}
		return [];
	}

	private filterGroups(groups: MetadataMdGroupTreeItem[]): MetadataMdGroupTreeItem[] {
		if (!this._subsystemFilter && !this._textFilter) {
			return groups;
		}
		const filtered: MetadataMdGroupTreeItem[] = [];
		for (const group of groups) {
			const key = groupKey(group.sourceId, group.groupId);
			const leaves = this.filterLeaves(this._leavesByGroup.get(key) ?? []);
			const subgroups = this.filterSubgroups(this._subgroupsByGroup.get(key) ?? []);
			if (leaves.length > 0 || subgroups.length > 0) {
				this.expandWhenSearching(group);
				filtered.push(group);
			}
		}
		return filtered;
	}

	private filterSubgroups(subgroups: MetadataMdSubgroupTreeItem[]): MetadataMdSubgroupTreeItem[] {
		if (!this._subsystemFilter && !this._textFilter) {
			return subgroups;
		}
		const filtered: MetadataMdSubgroupTreeItem[] = [];
		for (const subgroup of subgroups) {
			const leaves = this.filterLeaves(
				this._leavesBySubgroup.get(
					subgroupKey(subgroup.sourceId, subgroup.groupId, subgroup.subgroupId)
				) ?? []
			);
			if (leaves.length > 0) {
				this.expandWhenSearching(subgroup);
				filtered.push(subgroup);
			}
		}
		return filtered;
	}

	/** При поиске ветки с совпадениями раскрыты: иначе результат надо разворачивать руками. */
	private expandWhenSearching(item: vscode.TreeItem): void {
		if (item.collapsibleState === vscode.TreeItemCollapsibleState.None) {
			return;
		}
		item.collapsibleState = this._textFilter
			? vscode.TreeItemCollapsibleState.Expanded
			: vscode.TreeItemCollapsibleState.Collapsed;
	}

	/**
	 * Узел скрыт активным поиском или отбором по подсистемам.
	 *
	 * Дерево такой узел не покажет, поэтому переход к нему молча ничего не сделает - о причине
	 * нужно сказать вслух.
	 */
	isHiddenByFilter(item: vscode.TreeItem): boolean {
		if (!this._subsystemFilter && !this._textFilter) {
			return false;
		}
		if (item instanceof OneScriptMemberTreeItem) {
			return !this.textMatches(`${item.label ?? ''} ${item.description ?? ''}`);
		}
		if (item instanceof OneScriptTaskTreeItem) {
			return !this.textMatches(String(item.label ?? ''));
		}
		const leaf = item instanceof MetadataObjectNodeTreeItem || item instanceof MetadataObjectSectionTreeItem
			? item.owner
			: item;
		if (!(leaf instanceof MetadataLeafTreeItem)) {
			return false;
		}
		return this.filterLeaves([leaf]).length === 0;
	}

	private filterLeaves(leaves: MetadataLeafTreeItem[]): MetadataLeafTreeItem[] {
		if (!this._subsystemFilter && !this._textFilter) {
			return leaves;
		}
		return leaves.filter(
			(leaf) => this.isLeafAllowedBySubsystemFilter(leaf) && this.isLeafAllowedByTextFilter(leaf)
		);
	}

	private isLeafAllowedByTextFilter(leaf: MetadataLeafTreeItem): boolean {
		if (!this._textFilter) {
			return true;
		}
		// Синоним участвует в поиске, но в подписи узла его не показываем
		const haystack = `${leaf.name} ${leaf.synonym ?? ''}`.toLowerCase();
		return this._textFilter.terms.every((term) => haystack.includes(term));
	}

	private anySourceHasMatches(): boolean {
		for (const source of this._sourceItems) {
			const flat = this._flatLeavesBySource.get(source.sourceId);
			if (flat && this.filterLeaves(flat).length > 0) {
				return true;
			}
			if (this.filterGroups(this._groupsBySource.get(source.sourceId) ?? []).length > 0) {
				return true;
			}
		}
		return false;
	}

	private isLeafAllowedBySubsystemFilter(leaf: MetadataLeafTreeItem): boolean {
		if (!this._subsystemFilter) {
			return true;
		}
		const subsystemNames = this._subsystemFilter.allowedSubsystemNames;
		if (normalizeMetadataObjectType(leaf.objectType) === 'Subsystem') {
			if (leaf.name === this._subsystemFilter.subsystemName) {
				return true;
			}
			if (subsystemNames && subsystemNames.has(leaf.name)) {
				return true;
			}
		}
		const objectKey = `${normalizeMetadataObjectType(leaf.objectType)}.${leaf.name}`;
		const objectKeys = this._subsystemFilter.allowedObjectKeys;
		if (objectKeys && objectKeys.has(objectKey)) {
			return true;
		}
		return this._subsystemFilter.allowedObjectNames.has(leaf.name);
	}

	/**
	 * Лист дерева, которому принадлежит файл: сам XML объекта либо что-то из его каталога
	 * (модуль, форма, макет).
	 *
	 * @param fileAbs Абсолютный путь открытого файла.
	 */
	findLeafForFile(fileAbs: string): MetadataLeafTreeItem | undefined {
		const groups: Iterable<MetadataLeafTreeItem[]> = [
			...this._flatLeavesBySource.values(),
			...this._leavesByGroup.values(),
			...this._leavesBySubgroup.values(),
		];
		for (const leaves of groups) {
			for (const leaf of leaves) {
				const objectXml = leaf.resourceUri?.fsPath;
				if (objectXml && metadataObjectOwnsFile(objectXml, fileAbs)) {
					return leaf;
				}
			}
		}
		return undefined;
	}

	/**
	 * Узел дерева, которому принадлежит файл: у формы это её узел под объектом, у остального - сам объект.
	 *
	 * Состав объекта дерево читает по мере раскрытия, поэтому секции здесь загружаются явно.
	 *
	 * @param fileAbs Абсолютный путь открытого файла.
	 */
	async findNodeForFile(fileAbs: string): Promise<vscode.TreeItem | undefined> {
		const leaf = this.findLeafForFile(fileAbs);
		if (!leaf?.resourceUri) {
			return leaf ?? this.findSourceForFile(fileAbs) ?? this.findOsFile(fileAbs);
		}
		const child = objectChildFromFilePath(leaf.resourceUri.fsPath, fileAbs);
		if (!child) {
			return leaf;
		}
		const sections = await this.getChildren(leaf);
		const section = sections.find(
			(item): item is MetadataObjectSectionTreeItem =>
				item instanceof MetadataObjectSectionTreeItem && item.sectionKind === child.sectionKind
		);
		if (!section) {
			return leaf;
		}
		const nodes = await this.getChildren(section);
		const node = nodes.find(
			(item): item is MetadataObjectNodeTreeItem =>
				item instanceof MetadataObjectNodeTreeItem && item.name === child.name
		);
		return node ?? leaf;
	}

	/** Класс, модуль, программа или задача по пути файла. */
	private async findOsFile(fileAbs: string): Promise<vscode.TreeItem | undefined> {
		await this.ensureOsTree();
		const file = path.normalize(fileAbs).toLowerCase();
		const same = (uri: vscode.Uri | undefined) =>
			uri !== undefined && path.normalize(uri.fsPath).toLowerCase() === file;
		for (const group of this._osGroups) {
			const member = group.members.find((item) => same(item.resourceUri));
			if (member) {
				return member;
			}
		}
		return this._osTasks?.tasks.find((item) => same(item.resourceUri));
	}

	/** Корень выгрузки: `Configuration.xml` объектом метаданных не является, но в дереве у него свой узел. */
	private findSourceForFile(fileAbs: string): MetadataSourceTreeItem | undefined {
		const file = path.normalize(fileAbs).toLowerCase();
		return this._sourceItems.find(
			(source) =>
				source.configurationXmlAbs !== undefined &&
				path.normalize(source.configurationXmlAbs).toLowerCase() === file
		);
	}

	getParent(element: vscode.TreeItem): vscode.TreeItem | undefined {
		if (element instanceof OneScriptMemberTreeItem) {
			return this._osGroups.find((group) => group.members.includes(element));
		}
		if (element instanceof OneScriptTaskTreeItem) {
			return this._osTasks?.tasks.includes(element) ? this._osTasks : undefined;
		}
		if (element instanceof MetadataObjectSectionTreeItem) {
			return element.owner;
		}
		if (element instanceof MetadataObjectNodeTreeItem) {
			if (element.nodeKind === 'tabularAttribute') {
				for (const [nodeKey, children] of this._tabularAttrsByNode.entries()) {
					if (children.some((it) => it.key === element.key)) {
						for (const sectionNodes of this._objectNodesBySection.values()) {
							const parent = sectionNodes.find((it) => it.key === nodeKey);
							if (parent) {
								return parent;
							}
						}
					}
				}
				return undefined;
			}
			for (const [sectionKey, children] of this._objectNodesBySection.entries()) {
				if (children.some((it) => it.key === element.key)) {
					for (const sections of this._objectSectionsByLeaf.values()) {
						const parent = sections.find((it) => it.key === sectionKey);
						if (parent) {
							return parent;
						}
					}
				}
			}
			return undefined;
		}
		if (element instanceof MetadataSourceNoteTreeItem) {
			return this._sourceItems.find((s) => s.sourceId === element.sourceId);
		}
		if (element instanceof MetadataLeafTreeItem) {
			if (element instanceof MetadataSubsystemChildTreeItem) {
				return element.parentLeaf;
			}
			if (element.subgroupId) {
				return this._subgroupsByGroup
					.get(groupKey(element.sourceId, element.groupId))
					?.find((s) => s.subgroupId === element.subgroupId);
			}
			const groups = this._groupsBySource.get(element.sourceId);
			return groups?.find((g) => g.groupId === element.groupId);
		}
		if (element instanceof MetadataMdSubgroupTreeItem) {
			return this._groupsBySource
				.get(element.sourceId)
				?.find((g) => g.groupId === element.groupId);
		}
		if (element instanceof MetadataMdGroupTreeItem) {
			return this._sourceItems.find((s) => s.sourceId === element.sourceId);
		}
		return undefined;
	}

	private async loadObjectStructureSections(leaf: MetadataLeafTreeItem): Promise<vscode.TreeItem[]> {
		if (!leaf.resourceUri) {
			return [];
		}
		const sectionSpecs = sectionSpecsForObjectType(leaf.objectType);
		if (sectionSpecs.length === 0) {
			return [];
		}
		const leafKey = `${leaf.sourceId}|${leaf.groupId}|${leaf.subgroupId ?? ''}|${leaf.objectType}|${leaf.name}`;
		const cached = this._objectSectionsByLeaf.get(leafKey);
		if (cached) {
			return cached;
		}
		let dto: MdObjectStructureDto = {
			kind: '',
			internalName: leaf.name,
			attributes: [],
			tabularSections: [],
			forms: [],
			commands: [],
			templates: [],
		};
		if (MD_SPARROW_STRUCTURE_SUPPORTED_OBJECT_TYPES.has(normalizeMetadataObjectType(leaf.objectType))) {
			try {
				dto = await this.loadObjectStructure(leaf);
			} catch (e) {
				log.warn(`структура: ${e instanceof Error ? e.message : String(e)}`);
			}
		}
		// Состояния подчинённых субъектов одним чтением: своё правило есть у
		// формы, макета и каждого элемента объекта
		const childStates = await this.loadChildSupportStates(leaf);
		const childSupport = (
			nodeKind: MetadataNodeKind,
			name: string,
			tabularSection?: string
		): string | undefined => {
			const subdir = nodeKind === 'form' ? 'Forms' : nodeKind === 'template' ? 'Templates' : undefined;
			if (subdir) {
				if (!leaf.resourceUri) {
					return undefined;
				}
				// У выгрузки форма и макет описаны своим файлом, у проекта EDT лежат своим каталогом
				const edt = formatOfFile(leaf.resourceUri.fsPath) === 'edt';
				const stem = path.basename(leaf.resourceUri.fsPath, edt ? '.mdo' : '.xml');
				return childStates.get(edt ? `${stem}/${subdir}/${name}` : `${stem}/${subdir}/${name}.xml`);
			}
			const elementKey = childSupportElementKey(nodeKind, name, tabularSection);
			return elementKey ? childStates.get(elementKey) : undefined;
		};
		const sections: MetadataObjectSectionTreeItem[] = [];
		for (const spec of sectionSpecs) {
			if (spec.source === 'tabularSections') {
				const tabularSections = objectStructureTabularSectionsList(dto.tabularSections);
				const tsSection = new MetadataObjectSectionTreeItem(
					`${leafKey}|${spec.kind}`,
					spec.kind,
					`${spec.title} (${tabularSections.length})`,
					tabularSections.length > 0,
					this._context.extensionUri,
					leaf
				);
				sections.push(tsSection);
				const tsNodes: MetadataObjectNodeTreeItem[] = [];
				for (const ts of tabularSections) {
					const node = new MetadataObjectNodeTreeItem(
						`${tsSection.key}|${ts.name}`,
						'tabularSection',
						ts.name,
						ts.name,
						ts.attributes.length > 0,
						this._context.extensionUri,
						leaf,
						ts.name,
						childSupport('tabularSection', ts.name)
					);
					tsNodes.push(node);
					this._tabularAttrsByNode.set(
						node.key,
						ts.attributes.map(
							(it, index) =>
								new MetadataObjectNodeTreeItem(
									`${node.key}|${it.name}|${index}`,
									'tabularAttribute',
									it.name,
									it.name,
									false,
									this._context.extensionUri,
									leaf,
									ts.name,
									childSupport('tabularAttribute', it.name, ts.name)
								)
						)
					);
				}
				this._objectNodesBySection.set(tsSection.key, tsNodes);
				continue;
			}

			const items = objectStructureItemsForSection(dto, spec.source);
			const templateKinds = new Map<string, string>();
			if (spec.nodeKind === 'template') {
				for (const template of dto.templates ?? []) {
					if (typeof template !== 'string' && template.templateContentKind) {
						templateKinds.set(template.name, template.templateContentKind);
					}
				}
			}
			const section = new MetadataObjectSectionTreeItem(
				`${leafKey}|${spec.kind}`,
				spec.kind,
				`${spec.title} (${items.length})`,
				items.length > 0,
				this._context.extensionUri,
				leaf
			);
			sections.push(section);
			this._objectNodesBySection.set(
				section.key,
				items.map(
					(itemName, index) =>
						new MetadataObjectNodeTreeItem(
							`${section.key}|${itemName}|${index}`,
							spec.nodeKind,
							itemName,
							itemName,
							false,
							this._context.extensionUri,
							leaf,
							undefined,
							childSupport(spec.nodeKind, itemName),
							templateKinds.get(itemName)
						)
				)
			);
		}
		this._objectSectionsByLeaf.set(leafKey, sections);
		return sections;
	}

	/**
	 * Состояния поддержки объекта и его форм с макетами: путь файла внутри
	 * выгрузки -> locked либо editable. Вне поддержки карта пустая.
	 */
	private async loadChildSupportStates(leaf: MetadataLeafTreeItem): Promise<Map<string, string>> {
		const out = new Map<string, string>();
		if (!supportEnabled() || !leaf.resourceUri || (leaf.support !== 'locked' && leaf.support !== 'editable')) {
			return out;
		}
		try {
			const runtime = await ensureMdSparrowRuntime(this._context, this._workspaceRoot);
			const res = await runMdSparrowParamsRead(
				runtime,
				{ op: 'cf-support-object-states', objectXml: leaf.resourceUri.fsPath },
				{ cwd: leaf.metadataRootAbs ?? path.dirname(leaf.resourceUri.fsPath) }
			);
			if (res.exitCode !== 0) {
				return out;
			}
			const states = JSON.parse(res.stdout.trim()) as Record<string, string | null>;
			for (const [key, state] of Object.entries(states)) {
				if (typeof state !== 'string' || state.length === 0) {
					continue;
				}
				// Ключ элемента приходит готовым, у файла путь режется до каталога объекта
				out.set(key.startsWith('element:') ? key : key.split('/').slice(1).join('/'), state);
			}
		} catch (e) {
			log.warn(`поддержка состава: ${e instanceof Error ? e.message : String(e)}`);
		}
		return out;
	}

	private async loadObjectStructure(leaf: MetadataLeafTreeItem): Promise<MdObjectStructureDto> {
		if (!leaf.resourceUri) {
			throw new Error('Нет данных для загрузки структуры объекта.');
		}
		const runtime = await ensureMdSparrowRuntime(this._context, this._workspaceRoot);
		const versionFile = leaf.configurationXmlAbs ?? leaf.resourceUri.fsPath;
		const version = this._dto?.sources.find((source) => source.id === leaf.sourceId)?.schemaVersion;
		let schema = EDT_SCHEMA_FLAG;
		if (formatOfFile(versionFile) === 'designer') {
			schema = version
				? designerXmlVersionToMdSparrowFlag(version)
				: (await mdSparrowFileReader(runtime).metadata(versionFile)).schemaVersion;
		}
		const res = await runMdSparrowParamsRead(
			runtime,
			{ op: 'cf-md-object-structure-get', objectXml: leaf.resourceUri.fsPath, schemaVersion: schema },
			{ cwd: leaf.metadataRootAbs ?? path.dirname(leaf.resourceUri.fsPath) }
		);
		if (res.exitCode !== 0) {
			const errText = res.stderr.trim() || res.stdout.trim() || `код ${res.exitCode}`;
			throw new Error(errText);
		}
		return JSON.parse(res.stdout.trim()) as MdObjectStructureDto;
	}

	private async loadNestedSubsystemChildren(leaf: MetadataLeafTreeItem): Promise<vscode.TreeItem[]> {
		if (!leaf.resourceUri || !leaf.configurationXmlAbs || !leaf.metadataRootAbs) {
			return [];
		}
		const leafKey = this.leafCacheKey(leaf);
		const cached = this._nestedSubsystemChildrenByLeaf.get(leafKey);
		if (cached) {
			return cached;
		}
		try {
			const schema = await mdSparrowSchemaFlagFromConfigurationXml(leaf.configurationXmlAbs);
			const runtime = await ensureMdSparrowRuntime(this._context, this._workspaceRoot);
			const res = await runMdSparrowParamsRead(
				runtime,
				{ op: 'cf-md-object-get', objectXml: leaf.resourceUri.fsPath, schemaVersion: schema },
				{ cwd: leaf.metadataRootAbs }
			);
			if (res.exitCode !== 0) {
				return [];
			}
			const dto = JSON.parse(res.stdout.trim()) as { nestedSubsystems?: unknown[] };
			const nestedNames = Array.isArray(dto.nestedSubsystems)
				? dto.nestedSubsystems.filter((x): x is string => typeof x === 'string')
				: [];
			const sourceSubsystems = this._subsystemsBySource.get(leaf.sourceId) ?? new Map<string, MetadataLeafTreeItem>();
			const children: MetadataSubsystemChildTreeItem[] = [];
			for (const nestedName of nestedNames) {
				if (this.hasSubsystemAncestorWithName(leaf, nestedName)) {
					continue;
				}
				const original = sourceSubsystems.get(nestedName);
				let childTemplate: MetadataLeafTreeItem | undefined = original;
				if (!childTemplate) {
					const derived = this.deriveNestedSubsystemLeaf(leaf, nestedName);
					if (derived) {
						childTemplate = derived;
					}
				}
				if (!childTemplate) {
					continue;
				}
				children.push(
					new MetadataSubsystemChildTreeItem(
						leaf,
						childTemplate.sourceId,
						childTemplate.groupId,
						childTemplate.subgroupId,
						childTemplate.objectType,
						childTemplate.name,
						childTemplate.relativePath,
						childTemplate.objectBelonging,
						this._workspaceRoot ?? '',
						this._context.extensionUri,
						childTemplate.configurationXmlAbs,
						childTemplate.metadataRootAbs,
						childTemplate.open,
						childTemplate.support,
						childTemplate.supportRulesOpen,
						childTemplate.supportGeneration
					)
				);
			}
			this._nestedSubsystemChildrenByLeaf.set(leafKey, children);
			return children;
		} catch {
			return [];
		}
	}

	private hasSubsystemAncestorWithName(leaf: MetadataLeafTreeItem, subsystemName: string): boolean {
		if (leaf.name === subsystemName) {
			return true;
		}
		let cursor: MetadataLeafTreeItem | undefined = leaf;
		while (cursor instanceof MetadataSubsystemChildTreeItem) {
			if (cursor.parentLeaf.name === subsystemName) {
				return true;
			}
			cursor = cursor.parentLeaf;
		}
		return false;
	}

	private leafCacheKey(leaf: MetadataLeafTreeItem): string {
		return `${leaf.sourceId}|${leaf.groupId}|${leaf.subgroupId ?? ''}|${leaf.objectType}|${leaf.name}|${leaf.relativePath ?? ''}`;
	}

	private deriveNestedSubsystemLeaf(parentLeaf: MetadataLeafTreeItem, nestedName: string): MetadataLeafTreeItem | undefined {
		if (!parentLeaf.resourceUri || !this._workspaceRoot) {
			return undefined;
		}
		const candidateAbs = nestedSubsystemFileOf(parentLeaf.resourceUri.fsPath, nestedName);
		if (!fs.existsSync(candidateAbs)) {
			return undefined;
		}
		const rel = path.relative(this._workspaceRoot, candidateAbs).replaceAll('\\', '/');
		return new MetadataLeafTreeItem(
			parentLeaf.sourceId,
			parentLeaf.groupId,
			parentLeaf.subgroupId,
			'Subsystem',
			nestedName,
			rel,
			parentLeaf.objectBelonging,
			this._workspaceRoot,
			this._context.extensionUri,
			parentLeaf.configurationXmlAbs,
			parentLeaf.metadataRootAbs,
			{ action: 'properties' },
			parentLeaf.support,
			parentLeaf.supportRulesOpen,
			parentLeaf.supportGeneration
		);
	}
}

function createMetadataLeaf(
	sourceId: string,
	groupId: string,
	subgroupId: string | undefined,
	item: MetadataItemDto,
	workspaceRoot: string,
	extensionUri: vscode.Uri,
	configurationXmlAbs: string | undefined,
	metadataRootAbs: string | undefined,
	supportRulesOpen?: boolean,
	supportGeneration?: string
): MetadataLeafTreeItem {
	const rel = item.relativePath?.length ? item.relativePath : undefined;
	return new MetadataLeafTreeItem(
		sourceId,
		groupId,
		subgroupId,
		item.objectType,
		item.name,
		rel,
		item.objectBelonging,
		workspaceRoot,
		extensionUri,
		configurationXmlAbs,
		metadataRootAbs,
		resolveMetadataOpen(item.open, workspaceRoot),
		item.support,
		supportRulesOpen,
		supportGeneration,
		item.synonym,
		item.templateContentKind
	);
}

function groupKey(sourceId: string, groupId: string): string {
	return `${sourceId}|${groupId}`;
}

function subgroupKey(sourceId: string, groupId: string, subgroupId: string): string {
	return `${sourceId}|${groupId}|${subgroupId}`;
}

function isExternalArtifactSourceKind(kind: string): boolean {
	return kind === 'externalErf' || kind === 'externalEpf';
}
