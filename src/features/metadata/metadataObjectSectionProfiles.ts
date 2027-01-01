/**
 * Единая матрица секций метаданных по типам объектов.
 * Используется деревом метаданных и панелью свойств.
 * @module metadataObjectSectionProfiles
 */

export type MetadataObjectSectionSource =
	| 'attributes'
	| 'tabularSections'
	| 'forms'
	| 'commands'
	| 'templates'
	| 'values'
	| 'columns'
	| 'accountingFlags'
	| 'extDimensionAccountingFlags'
	| 'dimensions'
	| 'resources'
	| 'recalculations'
	| 'addressingAttributes'
	| 'operations'
	| 'urlTemplates'
	| 'channels'
	| 'tables'
	| 'cubes'
	| 'functions';

export const METADATA_OBJECT_SECTION_SOURCE_ORDER: readonly MetadataObjectSectionSource[] = [
	'attributes',
	'tabularSections',
	'forms',
	'commands',
	'templates',
	'values',
	'columns',
	'accountingFlags',
	'extDimensionAccountingFlags',
	'dimensions',
	'resources',
	'recalculations',
	'addressingAttributes',
	'operations',
	'urlTemplates',
	'channels',
	'tables',
	'cubes',
	'functions',
] as const;

const OBJECT_SECTION_STANDARD: readonly MetadataObjectSectionSource[] = [
	'attributes',
	'tabularSections',
	'forms',
	'commands',
	'templates',
];

const OBJECT_SECTION_REGISTER: readonly MetadataObjectSectionSource[] = [
	'dimensions',
	'resources',
	'attributes',
	'forms',
	'commands',
	'templates',
];

export const METADATA_OBJECT_SECTION_SOURCES_BY_TYPE: Readonly<Record<string, readonly MetadataObjectSectionSource[]>> =
	{
		Catalog: OBJECT_SECTION_STANDARD,
		Document: OBJECT_SECTION_STANDARD,
		Report: OBJECT_SECTION_STANDARD,
		DataProcessor: OBJECT_SECTION_STANDARD,
		ExternalReport: ['attributes', 'tabularSections', 'forms', 'templates'],
		ExternalDataProcessor: ['attributes', 'tabularSections', 'forms', 'templates'],
		ChartOfCharacteristicTypes: OBJECT_SECTION_STANDARD,
		ChartOfCalculationTypes: OBJECT_SECTION_STANDARD,
		BusinessProcess: OBJECT_SECTION_STANDARD,
		ExchangePlan: OBJECT_SECTION_STANDARD,
		FilterCriterion: ['forms', 'commands'],
		SettingsStorage: ['forms', 'templates'],
		WebService: ['operations'],
		HTTPService: ['urlTemplates'],
		IntegrationService: ['channels'],
		Sequence: ['dimensions'],
		Queue: ['dimensions', 'attributes'],
		Enum: ['values', 'forms', 'commands', 'templates'],
		DocumentJournal: ['columns', 'forms', 'commands', 'templates'],
		ChartOfAccounts: [
			'attributes',
			'accountingFlags',
			'extDimensionAccountingFlags',
			'tabularSections',
			'forms',
			'commands',
			'templates',
		],
		InformationRegister: OBJECT_SECTION_REGISTER,
		AccumulationRegister: OBJECT_SECTION_REGISTER,
		AccountingRegister: OBJECT_SECTION_REGISTER,
		CalculationRegister: ['recalculations', ...OBJECT_SECTION_REGISTER],
		Task: ['addressingAttributes', ...OBJECT_SECTION_STANDARD],
		ExternalDataSource: ['tables', 'cubes', 'functions'],
	};

/** Название раздела состава: используется деревом и вкладками панели свойств. */
export const METADATA_SECTION_TITLE_BY_SOURCE: Readonly<Record<MetadataObjectSectionSource, string>> = {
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

/** В дереве Конфигуратора у этих объектов состав идёт сразу под объектом. */
export const METADATA_DIRECT_CHILD_TYPES: ReadonlySet<string> = new Set(['HTTPService', 'WebService', 'Sequence']);

export const METADATA_OBJECT_NON_EXPANDABLE_TYPES: readonly string[] = [
	'CommonModule',
	'SessionParameter',
	'Role',
	'CommonAttribute',
	'EventSubscription',
	'ScheduledJob',
	'Bot',
	'FunctionalOption',
	'FunctionalOptionsParameter',
	'DefinedType',
	'CommonCommand',
	'CommandGroup',
	'CommonForm',
	'CommonPicture',
	'CommonTemplate',
	'XDTOPackage',
	'WebSocketClient',
	'StyleItem',
	'Style',
	'Language',
	'Constant',
	'DocumentNumerator',
];
