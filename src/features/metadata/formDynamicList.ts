import type { FormValueType } from './formViewerPanel';
import type { PropertyGroup } from '../properties/propertyPaletteView';

export const FORM_DYNAMIC_LIST_TYPE = 'cfg:DynamicList';

const MAIN_TABLE_KINDS = new Set([
	'Catalog', 'Document', 'DocumentJournal', 'InformationRegister', 'AccumulationRegister', 'AccountingRegister',
	'CalculationRegister', 'ChartOfAccounts', 'ChartOfCharacteristicTypes', 'ChartOfCalculationTypes', 'BusinessProcess',
	'Task', 'ExchangePlan',
]);

const MAIN_TABLE_NAME = /^[\p{L}_][\p{L}\p{N}_]*(?:\.[\p{L}_][\p{L}\p{N}_]*)+$/u;

/** Источник данных реквизита формы. Один контракт для Конфигуратора и EDT. */
export interface FormDynamicList {
	mainTable?: string;
	customQuery?: boolean;
	queryText?: string;
	dynamicDataRead?: boolean;
}

export function isDynamicList(type?: FormValueType): boolean {
	return type?.types?.includes(FORM_DYNAMIC_LIST_TYPE) ?? false;
}

export function dynamicListTableNames(objects: Readonly<Record<string, string[]>>): string[] {
	return Object.entries(objects).flatMap(([kind, names]) =>
		MAIN_TABLE_KINDS.has(kind) ? names.map((name) => `${kind}.${name}`) : []);
}

export function dynamicListTableError(value: string): string | undefined {
	const name = value.trim();
	return !name || MAIN_TABLE_NAME.test(name) ? undefined : 'Укажите таблицу в формате Вид.Имя.';
}

export function dynamicListEdits(edits: Readonly<Record<string, string>>): FormDynamicList | undefined {
	const source = {
		mainTable: edits['dynamicList.mainTable']?.trim(),
		customQuery: optionalBoolean(edits['dynamicList.customQuery']),
		queryText: edits['dynamicList.queryText'],
		dynamicDataRead: optionalBoolean(edits['dynamicList.dynamicDataRead']),
	};
	return Object.values(source).some((value) => value !== undefined) ? source : undefined;
}

function optionalBoolean(value?: string): boolean | undefined {
	return value === undefined ? undefined : value === 'true';
}

export function dynamicListGroup(source?: FormDynamicList): PropertyGroup {
	return {
		title: 'Источник динамического списка',
		rows: [
			{
				key: 'dynamicList.mainTable', label: 'Основная таблица', kind: 'list',
				value: source?.mainTable, summary: source?.mainTable || 'Выбрать',
			},
			{
				key: 'dynamicList.customQuery', label: 'Произвольный запрос', kind: 'boolean', rebuilds: true,
				value: String(source?.customQuery ?? false),
			},
			...(source?.customQuery ? [{
				key: 'dynamicList.queryText', label: 'Текст запроса', kind: 'multiline' as const, value: source.queryText,
			}] : []),
			{
				key: 'dynamicList.dynamicDataRead', label: 'Динамическое считывание данных', kind: 'boolean',
				value: String(source?.dynamicDataRead ?? true),
			},
		],
	};
}
