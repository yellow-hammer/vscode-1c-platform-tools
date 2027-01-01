/** Сценарии редактирования управляемой формы поверх операций md-sparrow. */
import * as vscode from 'vscode';
import type { FormAttributeDto, FormContentDto, FormItemDto, FormValueType } from './formViewerPanel';
import { formAppearanceSummary, type FormStructuredProperty } from './formAppearanceProperties';
import type { FormInterfaceAction } from './formCommandInterface';
import type { MdSparrowParams } from './mdSparrowParams';
import { PRIMITIVE_TYPES, TYPE_DEFAULT_QUALIFIERS, TYPE_QUALIFIER_GROUPS, typeDisplayText } from './metadataObjectEditSpec';
import { pickValueTypes } from '../properties/childNodeTypePicker';
import type { PropertyPaletteState, PropertyRow } from '../properties/propertyPaletteView';
import { dynamicListGroup, FORM_DYNAMIC_LIST_TYPE, isDynamicList, type FormDynamicList } from './formDynamicList';

// В форме строка без квалификаторов имеет неограниченную длину.
const FORM_TYPE_DEFAULTS: typeof TYPE_DEFAULT_QUALIFIERS = {
	...TYPE_DEFAULT_QUALIFIERS,
	'xs:string': { stringQualifiers: { length: '0', allowedLength: 'VARIABLE' } },
};

export const FORM_ITEM_KINDS = [
	{ kind: 'input', type: 'InputField', label: 'Поле ввода', name: 'Поле' },
	{ kind: 'check', type: 'CheckBoxField', label: 'Поле флажка', name: 'Флажок' },
	{ kind: 'label', type: 'LabelDecoration', label: 'Надпись', name: 'Надпись' },
	{ kind: 'group', type: 'UsualGroup', label: 'Группа', name: 'Группа' },
	{ kind: 'table', type: 'Table', label: 'Таблица', name: 'Таблица' },
	{ kind: 'pages', type: 'Pages', label: 'Страницы', name: 'Страницы' },
	{ kind: 'page', type: 'Page', label: 'Страница', name: 'Страница' },
] as const;

/** Вид, который библиотека может создать в схеме текущей формы. */
export interface FormItemKindOption {
	type: string;
	label: string;
	name: string;
	parents?: string[];
	requiresSourceTable?: boolean;
	kind?: string;
}

export function acceptsFormItem(option: FormItemKindOption, parent?: FormItemDto): boolean {
	return option.parents?.includes(parent?.type ?? 'Form') ?? itemFits(option.type, parent);
}

const CONTAINERS = new Set(['UsualGroup', 'Page', 'Pages', 'Table', 'ColumnGroup']);
const COLUMN_EXCLUSIONS = new Set(['UsualGroup', 'Page', 'Pages', 'Table', 'LabelDecoration']);
const ATTACHED_ITEMS = new Set([
	'AutoCommandBar', 'ContextMenu', 'ExtendedTooltip', 'SearchStringAddition', 'SearchControlAddition', 'ViewStatusAddition',
]);

export const FORM_DATA_TABS = {
	attributes: { label: 'Реквизит формы', name: 'Реквизит' },
	commands: { label: 'Команда формы', name: 'Команда' },
	parameters: { label: 'Параметр формы', name: 'Параметр' },
} as const;

export type FormDataTab = keyof typeof FORM_DATA_TABS;
export type FormItemPosition = 'before' | 'after' | 'inside';
export type FormSelection =
	| { kind: 'form' }
	| { kind: 'item'; id: string }
	| { kind: FormDataTab; name: string }
	| { kind: 'binding'; name: string };

export type FormRequest = { version?: number } & (
	| { type: 'preview'; mode: 'beside' | 'window' | 'inline' }
	| { type: 'drag'; value?: { kind: 'item'; id: string } | { kind: 'command'; name: string } | { kind: 'attribute'; path: string } }
	| { type: 'select' | 'showProperties'; selection?: FormSelection; focusKey?: string; focusRange?: { start: number; length: number } }
	| { type: 'contextEvents'; selection: Extract<FormSelection, {kind: 'item' | 'form'}>; seq: number }
	| { type: 'addItem'; target?: FormSelection }
	| { type: 'borrowAttribute'; name: string }
	| { type: 'addData'; tab: FormDataTab; parent?: string }
	| { type: 'delete'; selection: FormSelection }
	| { type: 'moveItem'; id: string; target?: string; position: FormItemPosition }
	| { type: 'placeAttribute'; path: string; target?: string; position?: FormItemPosition }
	| { type: 'placeCommand'; name: string; target?: string; position?: FormItemPosition }
	| { type: 'openHandler'; handler: string }
	| { type: 'editEvent'; selection: FormSelection; eventKey?: string; action?: 'create' | 'assign' }
	| { type: 'editCommandInterface'; edit: FormInterfaceAction }
	| { type: 'openModule' | 'discard' | 'openSource' | 'save' | 'saveRequested' | 'globalCommands' | 'ready' }
);

export function canContain(item: FormItemDto | undefined, catalog?: readonly FormItemKindOption[]): boolean {
	const type = item?.type;
	if (!item?.id || !type) {
		return false;
	}
	return catalog
		? catalog.some((kind) => kind.parents?.includes(type))
		: CONTAINERS.has(type);
}

export function canChangeStructure(item: FormItemDto | undefined): boolean {
	return Boolean(item?.id && !(item.attached ?? ATTACHED_ITEMS.has(item.type ?? '')));
}

export function itemFits(type: string, parent?: FormItemDto): boolean {
	if (parent?.type === 'Pages') {
		return type === 'Page';
	}
	if (type === 'Page') {
		return false;
	}
	return parent?.type !== 'Table' && parent?.type !== 'ColumnGroup' || !COLUMN_EXCLUSIONS.has(type);
}

export function itemLocation(
	items: readonly FormItemDto[], id: string, parent?: FormItemDto
): { item: FormItemDto; parent?: FormItemDto } | undefined {
	for (const item of items) {
		if (item.id === id) {
			return { item, parent };
		}
		const found = itemLocation(item.items ?? [], id, item);
		if (found) {
			return found;
		}
	}
	return undefined;
}

export interface FormPlacement {
	parent?: FormItemDto;
	parentId?: string;
	beforeId?: string;
}

/**
 * Определяет родителя и позицию для операции md-sparrow.
 * @param content Содержимое открытой формы
 * @param catalog Допустимые виды элементов для формата формы
 * @param id Выделенный элемент или цель перетаскивания
 * @param position Явная позиция при переносе. При добавлении выбор группы означает вставку в конец группы
 * @returns Родитель и ближайший следующий перемещаемый элемент
 */
export function resolvePlacement(
	content: FormContentDto, catalog: readonly FormItemKindOption[] | undefined, id?: string, position?: FormItemPosition
): FormPlacement {
	if (!id) {
		return {};
	}
	const location = itemLocation(content.items ?? [], id);
	if (!location) {
		throw new Error('В дереве больше нет выбранного элемента.');
	}
	if ((!position || position === 'inside') && canContain(location.item, catalog)) {
		return { parent: location.item, parentId: id };
	}
	if (!canChangeStructure(location.item)) {
		throw new Error('Выберите форму или обычный элемент дерева.');
	}
	const siblings = location.parent?.items ?? content.items ?? [];
	const beforeId = position === 'before' ? id
		: siblings.slice(siblings.indexOf(location.item) + 1).find(canChangeStructure)?.id;
	return { parent: location.parent, parentId: location.parent?.id, beforeId };
}

export function formNameConflict(name: string, names: Iterable<string>, previous?: string): boolean {
	const normalized = name.toLowerCase();
	return [...names].some((candidate) => candidate !== previous && candidate.toLowerCase() === normalized);
}

export function nextFormName(base: string, names: Iterable<string>): string {
	const occupied = new Set(Array.from(names, (name) => name.toLowerCase()));
	for (let index = 1; ; index += 1) {
		const candidate = base + index;
		if (!occupied.has(candidate.toLowerCase())) {
			return candidate;
		}
	}
}

export function formItemNames(items: readonly FormItemDto[]): string[] {
	return items.flatMap((item) => [item.name ?? '', ...formItemNames(item.items ?? [])]);
}

export function formTables(items: readonly FormItemDto[]): { value: string; label: string }[] {
	return items.flatMap((item) => [
		...(item.type === 'Table' && item.name ? [{ value: item.name, label: item.name }] : []),
		...formTables(item.items ?? []),
	]);
}

/** Возвращает связанные элементы. Удаление контейнера уже включает его потомков. */
export function formItemsUsingData(
	items: readonly FormItemDto[], tab: FormDataTab, name: string
): string[] {
	if (tab === 'parameters') {
		return [];
	}
	return items.flatMap((item) => {
		const linked = tab === 'commands'
			? item.properties?.CommandName === `Form.Command.${name}`
			: item.dataPath === name || item.dataPath?.startsWith(`${name}.`);
		return item.id && canChangeStructure(item) && linked ? [item.id] : formItemsUsingData(item.items ?? [], tab, name);
	});
}

const VALUE_TYPES = [
	...PRIMITIVE_TYPES,
	{ value: 'xs:base64Binary', label: 'Двоичные данные' },
	{ value: 'v8:ValueListType', label: 'Список значений' },
	{ value: 'v8:ValueTable', label: 'Таблица значений' },
	{ value: 'v8:ValueTree', label: 'Дерево значений' },
	{ value: 'v8:TypeDescription', label: 'Описание типов' },
	{ value: 'v8:StandardPeriod', label: 'Стандартный период' },
	{ value: 'v8ui:FormattedString', label: 'Форматированная строка' },
	{ value: 'v8ui:Picture', label: 'Картинка' },
	{ value: 'v8ui:Color', label: 'Цвет' },
	{ value: 'v8ui:Font', label: 'Шрифт' },
	{ value: 'mxl:SpreadsheetDocument', label: 'Табличный документ' },
	{ value: 'fd:FormattedDocument', label: 'Форматированный документ' },
	{ value: 'cfg:AnyIBRef', label: 'Любая ссылка' },
];

/** Типы реквизитов управляемых форм по локальному имени типа XML. */
const FORM_TYPE_LABELS: Readonly<Record<string, string>> = {
	...Object.fromEntries(VALUE_TYPES.map(({ value, label }) => [value.split(':')[1], label])),
	ValueList: 'Список значений',
	BinaryData: 'Двоичные данные',
	TextDocument: 'Текстовый документ',
	Chart: 'Диаграмма',
	GanttChart: 'Диаграмма Ганта',
	Dendrogram: 'Дендрограмма',
	FlowchartContextType: 'Графическая схема',
	GeographicalSchema: 'Географическая схема',
	ConstantsSet: 'Набор констант',
	ConstantSet: 'Набор констант',
	FillChecking: 'Проверка заполнения',
	Filter: 'Отбор компоновки данных',
	SettingsComposer: 'Компоновщик настроек компоновки данных',
	DataCompositionSortDirection: 'Направление сортировки компоновки данных',
	DataCompositionFieldPlacement: 'Расположение поля компоновки данных',
	DataCompositionGroupType: 'Тип группировки компоновки данных',
	DataCompositionPeriodAdditionType: 'Тип дополнения периода компоновки данных',
	DataCompositionComparisonType: 'Вид сравнения компоновки данных',
	Field: 'Поле компоновки данных',
	VerticalAlign: 'Вертикальное положение',
	Null: 'Null',
};

export function isFormTable(type: FormValueType | undefined): boolean {
	return hasFormColumns(type) || isDynamicList(type);
}

export function hasFormColumns(type: FormValueType | undefined): boolean {
	return type?.types?.some((value) => value === 'v8:ValueTable' || value === 'v8:ValueTree') ?? false;
}

export function formTypeLabel(value: string, kinds?: Readonly<Record<string, string>>): string {
	const primitive = VALUE_TYPES.find((type) => type.value === value)?.label;
	if (primitive || value === FORM_DYNAMIC_LIST_TYPE) {
		return primitive ?? 'Динамический список';
	}
	const local = value.slice(value.indexOf(':') + 1);
	const reference = /^cfg:(\w+?)(Object|Ref|RecordManager|RecordSet|RecordKey)\.(.+)$/.exec(value);
	if (reference && kinds?.[reference[1]]) {
		const qualifiers: Readonly<Record<string, string>> = {
			Object: 'объект', Ref: 'ссылка', RecordManager: 'менеджер записи', RecordSet: 'набор записей', RecordKey: 'ключ записи',
		};
		return `${kinds[reference[1]]} (${qualifiers[reference[2]]}): ${reference[3]}`;
	}
	return (Object.hasOwn(FORM_TYPE_LABELS, local) ? FORM_TYPE_LABELS[local] : undefined)
		?? kinds?.[local] ?? typeDisplayText(value, kinds);
}

export function formValueTypes(type?: FormValueType): string[] {
	return [...(type?.types ?? []), ...(type?.typeSets ?? [])];
}

export function formValueTypeOptions(
	dictionary: Readonly<Record<string, readonly string[]>>, current?: FormValueType, allowDynamicList = false
): string[] {
	const options = new Set([...VALUE_TYPES.map((type) => type.value), ...Object.values(dictionary).flat(), ...formValueTypes(current)]);
	for (const kind of ['Catalog', 'Document', 'ExchangePlan', 'ChartOfAccounts', 'ChartOfCalculationTypes',
		'ChartOfCharacteristicTypes', 'BusinessProcess', 'Task']) {
		const prefix = 'cfg:' + kind + 'Ref.';
		for (const ref of dictionary[kind] ?? []) {
			if (ref.startsWith(prefix)) {
				options.add('cfg:' + kind + 'Object.' + ref.slice(prefix.length));
			}
		}
	}
	if (allowDynamicList) {
		options.add(FORM_DYNAMIC_LIST_TYPE);
	}
	return [...options];
}

export async function pickFormValueType(
	dictionary: Readonly<Record<string, readonly string[]>>,
	kinds: Readonly<Record<string, string>>,
	current?: FormValueType,
	allowDynamicList = false
): Promise<FormValueType | undefined> {
	const original = formValueTypes(current);
	const picked = await pickValueTypes('Тип значения', original,
		formValueTypeOptions(dictionary, current, allowDynamicList).map((value) => ({
			value, label: formTypeLabel(value, kinds),
		})));
	if (!picked?.length) {
		return undefined;
	}
	const selected = new Set(picked);
	if (selected.has(FORM_DYNAMIC_LIST_TYPE) && selected.size !== 1) {
		void vscode.window.showErrorMessage('Выберите тип «Динамический список» отдельно.');
		return undefined;
	}
	if (selected.size === original.length && original.every((value) => selected.has(value))) {
		return undefined;
	}
	const defaults = Object.assign({}, ...Array.from(selected, (type) => FORM_TYPE_DEFAULTS[type] ?? {})) as FormValueType;
	const isTypeSet = (value: string) => value === 'cfg:AnyIBRef'
		|| value.startsWith('cfg:DefinedType.') || current?.typeSets?.includes(value);
	return {
		types: [...selected].filter((value) => !isTypeSet(value)),
		typeSets: [...selected].filter(isTypeSet),
		typeIds: current?.typeIds,
		stringQualifiers: selected.has('xs:string') ? current?.stringQualifiers ?? defaults.stringQualifiers : undefined,
		numberQualifiers: selected.has('xs:decimal') ? current?.numberQualifiers ?? defaults.numberQualifiers : undefined,
		dateQualifiers: selected.has('xs:dateTime') ? current?.dateQualifiers ?? defaults.dateQualifiers : undefined,
		binaryDataQualifiers: selected.has('xs:base64Binary')
			? current?.binaryDataQualifiers ?? defaults.binaryDataQualifiers : undefined,
	};
}

function qualifierRows(type?: FormValueType): PropertyRow[] {
	return TYPE_QUALIFIER_GROUPS.filter(({ type: kind }) => type?.types?.includes(kind)).flatMap(({ type: kind, group, fields }) => {
		const values: Record<string, string | undefined> = type?.[group]
			?? FORM_TYPE_DEFAULTS[kind]?.[group] as Record<string, string | undefined> ?? {};
		return fields.map(({ key, label, options }) => ({
			key: `${group}.${key}`, label, value: values[key], kind: options ? 'select' : 'number', options,
		}));
	});
}

/** Накладывает квалификаторы на выбранные типы, сохраняя остальные части описания. */
export function editedFormValueType(
	current: FormValueType | undefined, edits: Readonly<Record<string, string>>
): FormValueType | undefined {
	const type = edits.type === undefined ? { ...current } : JSON.parse(edits.type) as FormValueType;
	let changed = edits.type !== undefined;
	for (const { type: kind, group, fields } of TYPE_QUALIFIER_GROUPS) {
		if (!type.types?.includes(kind)) {
			continue;
		}
		const values: Record<string, unknown> = {
			...FORM_TYPE_DEFAULTS[kind]?.[group] as object,
			...type[group],
		};
		let groupChanged = false;
		for (const { key, label, options } of fields) {
			const raw = edits[`${group}.${key}`];
			if (raw === undefined) {
				continue;
			}
			const value = raw.trim();
			if (options ? !options.some((option) => option.value === value) : !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
				throw new Error(`Укажите допустимое значение свойства «${label}».`);
			}
			values[key] = value;
			groupChanged = true;
		}
		if (groupChanged) {
			type[group] = values;
			changed = true;
		}
	}
	const numeric = type.numberQualifiers;
	if (changed && type.types?.includes('xs:decimal') && numeric?.digits && numeric.fractionDigits
		&& Number(numeric.fractionDigits) > Number(numeric.digits)) {
		throw new Error('Точность числа не может превышать разрядность.');
	}
	return changed ? type : undefined;
}

export function findFormAttribute(content: FormContentDto, name: string): FormAttributeDto | undefined {
	const [attribute, column] = name.split('.');
	const found = content.attributes?.find((value) => value.name === attribute);
	return column ? found?.columns?.find((value) => value.name === column) : found;
}

export function dataOperation(
	tab: FormDataTab,
	action: 'add' | 'delete' | 'rename' | 'set',
	params: Omit<MdSparrowParams, 'op'>,
	payload?: object
): MdSparrowParams {
	const op = {
		attributes: 'cf-form-attribute',
		commands: 'cf-form-command',
		parameters: 'cf-form-parameter',
	} as const;
	return { op: `${op[tab]}-${action}`, ...params, payloadJson: payload && JSON.stringify(payload) };
}

export function formDataProperties(
	tab: FormDataTab, entry: {
		name?: string; title?: string; toolTip?: string; type?: FormValueType; key?: boolean; action?: string;
		main?: boolean; savedData?: boolean; dynamicList?: FormDynamicList; picture?: FormStructuredProperty;
		borrowed?: boolean; inherited?: boolean;
	},
	kinds?: Readonly<Record<string, string>>,
	commonPictures?: ReadonlyMap<string, string | undefined>
): PropertyPaletteState {
	const rows: PropertyRow[] = [{
		key: 'name', label: 'Имя', kind: 'text', value: entry.name,
		suggestTitle: tab === 'attributes' && !entry.title, readonly: entry.borrowed || entry.inherited,
	}];
	if (tab !== 'parameters') {
		rows.push({ key: 'title', label: 'Заголовок', kind: 'multiline', value: entry.title });
	}
	if (tab === 'commands') {
		rows.push(
			{ key: 'toolTip', label: 'Подсказка', kind: 'multiline', value: entry.toolTip },
			{
				key: 'picture', label: 'Картинка', kind: 'list', picture: true,
				value: entry.picture && JSON.stringify(entry.picture),
				summary: formAppearanceSummary('picture', entry.picture),
				preview: entry.picture?.variant === 'common' && entry.picture.reference
					? commonPictures?.get(entry.picture.reference) : undefined,
				readonly: entry.picture?.variant === 'unsupported',
			},
			{ key: 'action', label: 'Действие', kind: 'text', value: entry.action, actions: [
				entry.action ? { id: 'open', label: entry.action, link: true, title: 'Открыть процедуру «' + entry.action + '»' }
					: { id: 'create', label: 'Создать', requiresEditable: true, title: 'Создать обработчик команды' },
				{ id: 'assign', label: '…', title: 'Назначение обработчика команды', requiresEditable: true },
			] },
		);
	} else {
		rows.push({
			key: 'type', label: 'Тип', kind: 'list', rebuilds: true,
			value: JSON.stringify(entry.type ?? {}),
			summary: formValueTypes(entry.type).map((value) => formTypeLabel(value, kinds)).join(', '),
		});
		rows.push(...qualifierRows(entry.type));
	}
	if (tab === 'parameters') {
		rows.push({ key: 'key', label: 'Ключевой параметр', kind: 'boolean', value: String(Boolean(entry.key)) });
	} else if (tab === 'attributes' && entry.savedData !== undefined) {
		rows.push(
			{ key: 'main', label: 'Основной реквизит', kind: 'boolean', value: String(Boolean(entry.main)) },
			{ key: 'savedData', label: 'Сохраняемые данные', kind: 'boolean', value: String(entry.savedData) },
		);
	}
	const groups = [{ title: 'Основные', rows }, ...(isDynamicList(entry.type) && tab === 'attributes'
		? [dynamicListGroup(entry.dynamicList, kinds)] : [])];
	if (entry.inherited) {
		return {
			title: entry.name ?? FORM_DATA_TABS[tab].label, subtitle: 'Основная конфигурация',
			groups: groups.map((group) => ({ ...group, rows: group.rows.map((row) => ({ ...row, readonly: true, actions: undefined })) })),
		};
	}
	return { title: entry.name ?? FORM_DATA_TABS[tab].label, subtitle: FORM_DATA_TABS[tab].label, deferredSave: true, groups };
}

/** Одна правка VS Code сохраняет всё вокруг изменившегося диапазона и даёт одну операцию отмены. */
export function formTextChange(before: string, after: string): { start: number; end: number; text: string } {
	let start = 0;
	const limit = Math.min(before.length, after.length);
	while (start < limit && before[start] === after[start]) {
		start += 1;
	}
	let suffix = 0;
	while (suffix < limit - start && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) {
		suffix += 1;
	}
	return { start, end: before.length - suffix, text: after.slice(start, after.length - suffix) };
}
