/**
 * Вид нового объекта метаданных по аргументам команды из дерева.
 * @module metadataBoilerplateNames
 */

/** Как в `MdObjectAddType` / CLI `md-sparrow add-md-object --type`. */
export type MdBoilerplateCliKind =
	| 'CATALOG'
	| 'ENUM'
	| 'CONSTANT'
	| 'DOCUMENT'
	| 'REPORT'
	| 'DATA_PROCESSOR'
	| 'TASK'
	| 'CHART_OF_ACCOUNTS'
	| 'CHART_OF_CHARACTERISTIC_TYPES'
	| 'CHART_OF_CALCULATION_TYPES'
	| 'COMMON_MODULE'
	| 'SUBSYSTEM'
	| 'SESSION_PARAMETER'
	| 'EXCHANGE_PLAN'
	| 'COMMON_ATTRIBUTE'
	| 'COMMON_PICTURE'
	| 'DOCUMENT_NUMERATOR'
	| 'EXTERNAL_DATA_SOURCE'
	| 'QUEUE'
	| 'ROLE';

/** Тег в `Configuration.xml` / `cf-list-child-objects --tag`. */
export const MD_BOILERPLATE_KIND_TO_XML_TAG: Record<MdBoilerplateCliKind, string> = {
	CATALOG: 'Catalog',
	ENUM: 'Enum',
	CONSTANT: 'Constant',
	DOCUMENT: 'Document',
	REPORT: 'Report',
	DATA_PROCESSOR: 'DataProcessor',
	TASK: 'Task',
	CHART_OF_ACCOUNTS: 'ChartOfAccounts',
	CHART_OF_CHARACTERISTIC_TYPES: 'ChartOfCharacteristicTypes',
	CHART_OF_CALCULATION_TYPES: 'ChartOfCalculationTypes',
	COMMON_MODULE: 'CommonModule',
	SUBSYSTEM: 'Subsystem',
	SESSION_PARAMETER: 'SessionParameter',
	EXCHANGE_PLAN: 'ExchangePlan',
	COMMON_ATTRIBUTE: 'CommonAttribute',
	COMMON_PICTURE: 'CommonPicture',
	DOCUMENT_NUMERATOR: 'DocumentNumerator',
	EXTERNAL_DATA_SOURCE: 'ExternalDataSource',
	QUEUE: 'Queue',
	ROLE: 'Role',
};

/** Соответствие `groupId` из дерева метаданных → вид для `add-md-object` (как в package.json). */
const METADATA_GROUP_ID_TO_KIND: Record<string, MdBoilerplateCliKind> = {
	catalogs: 'CATALOG',
	constants: 'CONSTANT',
	enums: 'ENUM',
	documents: 'DOCUMENT',
	reports: 'REPORT',
	externalReports: 'REPORT',
	dataProcessors: 'DATA_PROCESSOR',
	externalDataProcessors: 'DATA_PROCESSOR',
	tasks: 'TASK',
	chartOfCharacteristicTypes: 'CHART_OF_CHARACTERISTIC_TYPES',
	chartOfAccounts: 'CHART_OF_ACCOUNTS',
	chartOfCalculationTypes: 'CHART_OF_CALCULATION_TYPES',
	externalDataSources: 'EXTERNAL_DATA_SOURCE',
};

/** Хвост `metadataSubgroup_<это>` / `metadataSubgroupExt_<это>` из `metadataTreeView.ts`. */
const METADATA_SUBGROUP_REST_TO_KIND: Record<string, MdBoilerplateCliKind> = {
	common_common_subsystem: 'SUBSYSTEM',
	common_common_commonmodule: 'COMMON_MODULE',
	common_common_sessionparam: 'SESSION_PARAMETER',
	common_common_role: 'ROLE',
	common_common_commonattribute: 'COMMON_ATTRIBUTE',
	common_common_exchangeplan: 'EXCHANGE_PLAN',
	common_common_commonpicture: 'COMMON_PICTURE',
	common_common_queue: 'QUEUE',
	documents_documentNumerators: 'DOCUMENT_NUMERATOR',
};

function kindFromMetadataTreeContextValue(contextValue: string): MdBoilerplateCliKind | undefined {
	if (contextValue.startsWith('metadataGroup_')) {
		const id = contextValue.slice('metadataGroup_'.length);
		return METADATA_GROUP_ID_TO_KIND[id];
	}
	if (contextValue.startsWith('metadataGroupExt_')) {
		const id = contextValue.slice('metadataGroupExt_'.length);
		return METADATA_GROUP_ID_TO_KIND[id];
	}
	if (contextValue.startsWith('metadataSubgroup_')) {
		const rest = contextValue.slice('metadataSubgroup_'.length);
		return METADATA_SUBGROUP_REST_TO_KIND[rest];
	}
	if (contextValue.startsWith('metadataSubgroupExt_')) {
		const rest = contextValue.slice('metadataSubgroupExt_'.length);
		return METADATA_SUBGROUP_REST_TO_KIND[rest];
	}
	return undefined;
}

function isRecordWithContextValue(a: unknown): a is { contextValue?: string } {
	return typeof a === 'object' && a !== null && 'contextValue' in a;
}

/**
 * В меню дерева VS Code передаёт `TreeItem` и `args` в разном порядке/вложенности.
 * Если строка вида `CONSTANT` не найдена — берём вид из `contextValue` узла (см. `metadataTreeView`).
 *
 * @param args Аргументы команды из палитры/контекстного меню.
 * @returns Вид метаданных для `add-md-object` или `undefined`, если определить нельзя.
 */
export function parseMdBoilerplateKindFromCommandArgs(args: readonly unknown[]): MdBoilerplateCliKind | undefined {
	for (const a of args) {
		if (typeof a === 'string' && Object.hasOwn(MD_BOILERPLATE_KIND_TO_XML_TAG, a)) {
			return a as MdBoilerplateCliKind;
		}
		if (Array.isArray(a)) {
			const nested = parseMdBoilerplateKindFromCommandArgs(a);
			if (nested !== undefined) {
				return nested;
			}
		}
	}
	for (const a of args) {
		if (isRecordWithContextValue(a) && typeof a.contextValue === 'string') {
			const fromCv = kindFromMetadataTreeContextValue(a.contextValue);
			if (fromCv !== undefined) {
				return fromCv;
			}
		}
	}
	return undefined;
}
