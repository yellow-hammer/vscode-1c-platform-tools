/**
 * Свойства дочерних узлов объекта метаданных: реквизитов, табличных частей, значений и прочего.
 *
 * Правится то, что умеет писать `cf-md-object-set`: синоним, комментарий и свойства палитры узла.
 * Палитра показывает квалификаторы для каждого примитива в типе реквизита.
 *
 * @module childNodePropertiesSpec
 */

import { labelOf, typeDisplayText, TYPE_DEFAULT_QUALIFIERS, TYPE_QUALIFIER_GROUPS } from '../metadata/metadataObjectEditSpec';
import type { EnumValueLabels, MetadataEditField, MetadataEditGroup, MetadataEditTabSpec } from '../metadata/metadataObjectEditSpec';

/** Узел состава в плоском виде: спека работает с ним, а не с местом в массиве DTO. */
export interface ChildNodeDto extends Record<string, unknown> {
	name: string;
	synonym?: string;
	comment?: string;
	/** Принадлежность в расширении: заимствованный узел приходит как Adopted. */
	objectBelonging?: string;
	/** Состояния свойств заимствованного узла под именами свойств. */
	propertyStates?: Readonly<Record<string, string>>;
	/** Свойства, которые расширение вправе менять у заимствованного узла. */
	extendable?: readonly string[];
	/** Тип строкой представления: показывается, когда типов несколько. */
	typeText?: string;
	types?: readonly string[];
	/** Единственный тип: правится списком прямо в палитре. */
	typeSingle?: string;
	/** Квалификаторы типа: набор зависит от примитива, у ссылочного их нет. */
	typeLength?: string;
	typeAllowedLength?: string;
	typeDigits?: string;
	typeFractionDigits?: string;
	typeAllowedSign?: string;
	typeDateFractions?: string;
	toolTip?: string;
	multiLine?: boolean;
	extendedEdit?: boolean;
	format?: string;
	editFormat?: string;
	fillChecking?: string;
	indexing?: string;
	fullTextSearch?: string;
	dataHistory?: string;
	use?: string;
	quickChoice?: string;
	createOnInput?: string;
	choiceHistoryOnInput?: string;
	choiceForm?: string;
	/** Параметры выбора строкой: значение типизировано, поэтому только показ. */
	choiceParametersText?: string;
	/** Связи параметров выбора строкой: правятся на вкладке объекта. */
	choiceParameterLinksText?: string;
}

/**
 * Свойства палитры узла: их отдаёт md-sparrow, а варианты значений приходят
 * словарём перечислений. Пустое свойство у вида узла, которому оно не положено,
 * в палитру не попадает.
 */
const PALETTE_FIELDS: readonly {
	path: string;
	label: string;
	control: 'text' | 'select' | 'check';
	readonly?: boolean;
}[] = [
	{ path: 'toolTip', label: 'Подсказка', control: 'text' },
	{ path: 'multiLine', label: 'Многострочный режим', control: 'check' },
	{ path: 'extendedEdit', label: 'Расширенное редактирование', control: 'check' },
	{ path: 'format', label: 'Формат', control: 'text' },
	{ path: 'editFormat', label: 'Формат редактирования', control: 'text' },
	{ path: 'fillChecking', label: 'Проверка заполнения', control: 'select' },
	{ path: 'indexing', label: 'Индексирование', control: 'select' },
	{ path: 'fullTextSearch', label: 'Полнотекстовый поиск', control: 'select' },
	{ path: 'dataHistory', label: 'История данных', control: 'select' },
	{ path: 'use', label: 'Использование', control: 'select' },
	{ path: 'quickChoice', label: 'Быстрый выбор', control: 'select' },
	{ path: 'createOnInput', label: 'Создание при вводе', control: 'select' },
	{ path: 'choiceHistoryOnInput', label: 'История выбора при вводе', control: 'select' },
	{ path: 'choiceForm', label: 'Форма выбора', control: 'text' },
	{ path: 'choiceParametersText', label: 'Параметры выбора', control: 'text', readonly: true },
	{ path: 'choiceParameterLinksText', label: 'Связи параметров выбора', control: 'text', readonly: true },
];

/** Свойства палитры, которые узел этого вида действительно несёт. */
export function childNodePaletteFields(node: ChildNodeDto | undefined): readonly string[] {
	if (!node) {
		return [];
	}
	return PALETTE_FIELDS.filter((field) => {
		const value = node[field.path];
		return field.control === 'check' ? typeof value === 'boolean' : typeof value === 'string' && (value !== '' || ['format', 'editFormat', 'choiceForm'].includes(field.path));
	}).map((field) => field.path);
}

/**
 * Поле DTO объекта, в котором лежат свойства узла этого вида.
 *
 * Реквизит табличной части лежит внутри своей части, поэтому у него своего поля
 * нет - его ищет {@link findChildNode} по имени части. Перерасчёта, таблицы
 * внешнего источника и куба здесь нет: они описаны своими файлами, в составе
 * объекта от них только имя, и палитра показывает их без правки.
 */
const DTO_LIST_BY_NODE_KIND: Readonly<Record<string, string>> = {
	attribute: 'attributes',
	tabularSection: 'tabularSections',
	value: 'enumValues',
	dimension: 'dimensions',
	resource: 'resources',
	command: 'commands',
	column: 'columns',
	accountingFlag: 'accountingFlags',
	extDimensionAccountingFlag: 'extDimensionAccountingFlags',
	addressingAttribute: 'addressingAttributes',
	operation: 'operations',
	urlTemplate: 'urlTemplates',
	channel: 'channels',
	function: 'functions',
};

/** Название вида узла для подзаголовка палитры. */
const NODE_KIND_LABEL: Readonly<Record<string, string>> = {
	attribute: 'Реквизит',
	tabularSection: 'Табличная часть',
	tabularAttribute: 'Реквизит табличной части',
	value: 'Значение перечисления',
	dimension: 'Измерение',
	resource: 'Ресурс',
	form: 'Форма',
	command: 'Команда',
	template: 'Макет',
	addressingAttribute: 'Реквизит адресации',
	accountingFlag: 'Признак учёта',
	extDimensionAccountingFlag: 'Признак учёта субконто',
	recalculation: 'Перерасчёт',
	column: 'Колонка',
	operation: 'Операция',
	operationParameter: 'Параметр операции',
	urlTemplate: 'Шаблон URL',
	httpMethod: 'Метод HTTP-сервиса',
	channel: 'Канал',
	table: 'Таблица',
	cube: 'Куб',
	function: 'Функция',
};

export function childNodeKindLabel(nodeKind: string): string {
	return NODE_KIND_LABEL[nodeKind] ?? nodeKind;
}

/** Список DTO объекта, в котором живёт узел; пусто - палитра его только показывает. */
export function childNodeDtoList(nodeKind: string): string | undefined {
	return DTO_LIST_BY_NODE_KIND[nodeKind];
}

/** В EDT имя и тип формы или макета приходят со структурой владельца. */
export function fileChildPaletteProperties(
	kind: 'form' | 'template',
	name: string,
	structure: Readonly<Record<string, unknown>>,
	labels: EnumValueLabels
): { dto: Record<string, unknown>; tabs: readonly MetadataEditTabSpec[] } {
	const items = kind === 'form' ? structure.forms : structure.templates;
	const property = kind === 'form' ? 'formType' : 'templateType';
	const item = Array.isArray(items) ? items.find((item) => item?.name === name) : undefined;
	const value: unknown = item?.[property];
	const tabs = childNodeTabs(false);
	if (typeof value !== 'string' || value.length === 0) {
		return { dto: { name }, tabs };
	}
	const label = kind === 'form' ? 'Тип формы' : 'Тип макета';
	const [tab] = tabs;
	const [group] = tab.groups;
	const field: MetadataEditField = { path: property, label, control: 'text', readonly: true };
	return {
		dto: { name, [property]: labelOf(labels, property, value) },
		tabs: [{ ...tab, groups: [{ ...group, fields: [...group.fields, field] }] }],
	};
}

/**
 * Спека узла состава.
 *
 * @param editable Узел лежит в списке, который умеет писать `cf-md-object-set`.
 */
export function childNodeTabs(
	editable: boolean,
	node?: ChildNodeDto,
	typeOptions: readonly { value: string; label: string; hint?: string }[] = [],
	hasChoiceEditor = false,
	hasTypePicker = false
): readonly MetadataEditTabSpec[] {
	// У вида узла, которого нет в свойствах объекта, читается только имя: пустые
	// «Синоним» и «Тип» выглядели бы как потерянные значения
	if (!editable) {
		return [
			{
				id: 'child_main',
				title: 'Основные',
				groups: [
					{ title: 'Основные', fields: [{ path: 'name', label: 'Имя', control: 'text' as const, readonly: true }] },
				],
			},
		];
	}

	const present = new Set(childNodePaletteFields(node));
	const main: MetadataEditField[] = [
		{ path: 'name', label: 'Имя', control: 'text' as const, readonly: true },
		{ path: 'synonym', label: 'Синоним', control: 'text' as const },
		{ path: 'comment', label: 'Комментарий', control: 'text' as const },
	];
	if (hasTypePicker && node?.types) {
		main.push(...node.types.flatMap((type) => qualifierFields(type)));
	} else if (node?.typeSingle !== undefined) {
		// Кандидаты приходят от md-sparrow; без них список был бы пустым, и тип не посмотреть
		main.push(
			typeOptions.length > 0
				? { path: 'typeSingle', label: 'Тип', control: 'select' as const, options: typeOptions, rebuilds: true }
				: { path: 'typeSingle', label: 'Тип', control: 'text' as const, readonly: true }
		);
		main.push(...qualifierFields(node.typeSingle));
	} else if (node?.typeText !== undefined) {
		main.push({ path: 'typeText', label: 'Тип', control: 'text' as const, readonly: true });
	}
	const groups: MetadataEditGroup[] = [{ title: 'Основные', fields: main }];
	const palette = PALETTE_FIELDS.filter((field) => present.has(field.path) &&
		(!hasChoiceEditor || (field.path !== 'choiceParametersText' && field.path !== 'choiceParameterLinksText'))).map((field) => ({
		path: field.path,
		label: field.label,
		control: field.control,
		...(field.readonly ? { readonly: true } : {}),
	}));
	if (palette.length > 0) {
		groups.push({ title: 'Использование', fields: palette });
	}
	return [{ id: 'child_main', title: 'Основные', groups }];
}


/** Узел из DTO объекта по имени. */
export function findChildNode(
	objectDto: Record<string, unknown>,
	listName: string,
	name: string,
	kindLabels: Readonly<Record<string, string>> = {}
): ChildNodeDto | undefined {
	return nodeFrom(objectDto[listName], name, kindLabels);
}

/**
 * Реквизит табличной части: он лежит внутри своей части, а не отдельным списком.
 *
 * @param objectDto Свойства объекта
 * @param tabularSection Имя табличной части
 * @param name Имя реквизита
 */
export function findTabularAttribute(
	objectDto: Record<string, unknown>,
	tabularSection: string,
	name: string,
	kindLabels: Readonly<Record<string, string>> = {}
): ChildNodeDto | undefined {
	const section = findTabularSection(objectDto, tabularSection);
	return section ? nodeFrom(section.attributes, name, kindLabels) : undefined;
}

function findTabularSection(objectDto: Record<string, unknown>, tabularSection: string): Record<string, unknown> | undefined {
	const sections = objectDto.tabularSections;
	if (!Array.isArray(sections)) {
		return undefined;
	}
	return sections.find((item) => (item as { name?: string }).name === tabularSection);
}

function isStateMap(value: unknown): value is Readonly<Record<string, string>> {
	return (
		typeof value === 'object' &&
		value !== null &&
		!Array.isArray(value) &&
		Object.values(value as Record<string, unknown>).every((state) => typeof state === 'string')
	);
}

function nodeFrom(
	list: unknown,
	name: string,
	kindLabels: Readonly<Record<string, string>>
): ChildNodeDto | undefined {
	if (!Array.isArray(list)) {
		return undefined;
	}
	const found = list.find((item) => (item as { name?: string }).name === name) as Record<string, unknown> | undefined;
	if (!found) {
		return undefined;
	}
	const types = typeList(found.type);
	const node: ChildNodeDto = {
		name,
		synonym: typeof found.synonym === 'string' ? found.synonym : '',
		comment: typeof found.comment === 'string' ? found.comment : '',
	};
	if (typeof found.objectBelonging === 'string') {
		node.objectBelonging = found.objectBelonging;
	}
	if (isStateMap(found.propertyStates)) {
		node.propertyStates = found.propertyStates;
	}
	if (Array.isArray(found.extendable)) {
		node.extendable = found.extendable.filter((item): item is string => typeof item === 'string');
	}
	if (types.length > 0) {
		node.types = types;
		readQualifiers(found.type, node);
	}
	if (types.length === 1) {
		node.typeSingle = types[0];
	} else if (types.length > 1) {
		node.typeText = typeText(found.type, kindLabels);
	}
	for (const field of PALETTE_FIELDS) {
		const value = found[field.path];
		if (field.control === 'check' ? typeof value === 'boolean' : typeof value === 'string' && (value !== '' || ['format', 'editFormat', 'choiceForm'].includes(field.path))) {
			node[field.path] = value;
		}
	}
	const parameters = choiceParametersText(found.choiceParameters);
	if (parameters) {
		node.choiceParametersText = parameters;
	}
	const links = choiceParameterLinksText(found.choiceParameterLinks);
	if (links) {
		node.choiceParameterLinksText = links;
	}
	return node;
}

/** Параметры выбора строкой: «имя = значение» через точку с запятой. */
function choiceParametersText(value: unknown): string {
	if (!Array.isArray(value)) {
		return '';
	}
	return value
		.map((item) => {
			const record = item as { name?: unknown; valueText?: unknown };
			const name = typeof record.name === 'string' ? record.name : '';
			const text = typeof record.valueText === 'string' ? valueText(record.valueText) : '';
			return text ? `${name} = ${text}` : name;
		})
		.filter((text) => text !== '')
		.join('; ');
}

/** Значение параметра: булево платформа показывает словами, а не true и false. */
function valueText(value: string): string {
	if (value === 'true') {
		return 'Истина';
	}
	if (value === 'false') {
		return 'Ложь';
	}
	return value;
}

/**
 * Путь к данным без служебных сегментов вида: в XML он записан как
 * `Catalog.Номенклатура.Attribute.Склад`, человеку нужен `Номенклатура.Склад`.
 */
function dataPathText(path: string): string {
	const parts = path.split('.');
	if (parts.length < 2) {
		return path;
	}
	// Сегменты чередуются «вид, имя»: оставляем имена
	return parts.filter((_, index) => index % 2 === 1).join('.') || path;
}

/** Связи параметров выбора строкой: «имя ← путь к данным». */
function choiceParameterLinksText(value: unknown): string {
	if (!Array.isArray(value)) {
		return '';
	}
	return value
		.map((item) => {
			const record = item as { name?: unknown; dataPath?: unknown };
			const name = typeof record.name === 'string' ? record.name : '';
			const dataPath = typeof record.dataPath === 'string' ? dataPathText(record.dataPath) : '';
			return dataPath ? `${name} ← ${dataPath}` : name;
		})
		.filter((text) => text !== '')
		.join('; ');
}

/**
 * Тип реквизита строкой: примитивы по-русски, ссылочные видом и именем.
 *
 * Подписи видов приходят от md-sparrow, поэтому в палитру не попадает служебное
 * `cfg:CatalogRef.…` - для человека это шум.
 */
function typeText(type: unknown, kindLabels: Readonly<Record<string, string>>): string | undefined {
	const types = typeList(type);
	if (types.length === 0) {
		return undefined;
	}
	return types.map((item) => typeDisplayText(item, kindLabels)).join(', ');
}

/** Квалификаторы примитива в плоские поля палитры: у платформы они лежат рядом с типом. */
export function readQualifiers(type: unknown, node: ChildNodeDto): void {
	const record = (type ?? {}) as Record<string, unknown>;
	const str = record.stringQualifiers as { length?: unknown; allowedLength?: unknown } | undefined;
	if (str) {
		node.typeLength = str.length === undefined || str.length === null ? '' : String(str.length);
		node.typeAllowedLength = typeof str.allowedLength === 'string' ? str.allowedLength : '';
	}
	const num = record.numberQualifiers as
		| { digits?: unknown; fractionDigits?: unknown; allowedSign?: unknown }
		| undefined;
	if (num) {
		node.typeDigits = num.digits === undefined || num.digits === null ? '' : String(num.digits);
		node.typeFractionDigits =
			num.fractionDigits === undefined || num.fractionDigits === null ? '' : String(num.fractionDigits);
		node.typeAllowedSign = typeof num.allowedSign === 'string' ? num.allowedSign : '';
	}
	const date = record.dateQualifiers as { dateFractions?: unknown } | undefined;
	if (date) {
		node.typeDateFractions = typeof date.dateFractions === 'string' ? date.dateFractions : '';
	}
}

/** Поля квалификаторов по выбранному примитиву: у ссылочного типа их не бывает. */
export function qualifierFields(type: string | undefined): MetadataEditField[] {
	const group = TYPE_QUALIFIER_GROUPS.find((item) => item.type === type);
	if (!group || group.group === 'binaryDataQualifiers') {
		return [];
	}
	return group.fields.map(({ key, label, options }) => ({
		path: 'type' + key.charAt(0).toUpperCase() + key.slice(1),
		label,
		control: options ? 'select' : 'number',
		options,
	}));
}

/** Типы значения списком. */
export function typeList(type: unknown): string[] {
	const { types, typeSets } = (type ?? {}) as { types?: unknown; typeSets?: unknown };
	return [types, typeSets].flatMap((values) => Array.isArray(values)
		? values.filter((item): item is string => typeof item === 'string') : []);
}

/**
 * Кладёт правки узла обратно в DTO объекта.
 *
 * @returns Копия DTO объекта с изменённым узлом либо {@code undefined}, если узла в списке нет.
 */
export function applyChildNodeEdits(
	objectDto: Record<string, unknown>,
	listName: string,
	name: string,
	edits: Readonly<Record<string, string>>,
	tabularSection?: string
): Record<string, unknown> | undefined {
	const next = structuredClone(objectDto);
	const found = childRecord(next, listName, name, tabularSection);
	if (!found) {
		return undefined;
	}
	Object.assign(found, childFieldsPatch(found, edits));
	return next;
}

export function childRecord(
	objectDto: Record<string, unknown>, listName: string, name: string, tabularSection?: string
): Record<string, unknown> | undefined {
	const owner = tabularSection ? findTabularSection(objectDto, tabularSection) : objectDto;
	const list = owner?.[listName];
	return Array.isArray(list) ? list.find((item) => (item as { name?: string }).name === name) : undefined;
}

export function childFieldsPatch(
	found: Readonly<Record<string, unknown>>, edits: Readonly<Record<string, string>>
): Record<string, unknown> {
	const patch: Record<string, unknown> = {};
	const writable = PALETTE_FIELDS.filter((field) => !field.readonly).map((field) => field.path);
	for (const key of ['synonym', 'comment', ...writable]) {
		if (edits[key] !== undefined) {
			patch[key] = (key === 'multiLine' || key === 'extendedEdit') ? edits[key] === 'true' : edits[key];
		}
	}
	const currentTypes = typeList(found.type);
	const types = edits.types !== undefined ? parseChildTypes(edits.types)
		: edits.typeSingle ? [edits.typeSingle] : currentTypes;
	if (types.length > 0 && Object.keys(edits).some((key) => key.startsWith('type'))) {
		const original = found.type as Record<string, unknown> | undefined;
		const isSet = (value: string) => value.startsWith('cfg:DefinedType.') || value === 'cfg:AnyIBRef'
			|| (Array.isArray(original?.typeSets) && original.typeSets.includes(value));
		const type: Record<string, unknown> = { ...original, types: types.filter((item) => !isSet(item)) };
		if (original?.typeSets || types.some(isSet)) {
			type.typeSets = types.filter(isSet);
		}
		for (const [primitive, defaults] of Object.entries(TYPE_DEFAULT_QUALIFIERS)) {
			if (!types.includes(primitive)) {
				for (const qualifier of Object.keys(defaults)) {
					delete type[qualifier];
				}
			} else {
				const current = currentTypes.includes(primitive) ? type : { ...type, ...defaults };
				Object.assign(type, withQualifiers(primitive, current, edits));
			}
		}
		patch.type = type;
	}
	return patch;
}

/**
 * Квалификаторы поверх прочитанного типа: правится то, что пришло из палитры,
 * остальное остаётся как в файле.
 */
function withQualifiers(
	type: string,
	current: Record<string, unknown> | undefined,
	edits: Readonly<Record<string, string>>
): Record<string, unknown> {
	const value: Record<string, unknown> = { ...current };
	if (type === 'xs:string') {
		const qualifiers = { ...((value.stringQualifiers as Record<string, unknown>) ?? {}) };
		applyEdit(qualifiers, 'length', edits.typeLength);
		applyEdit(qualifiers, 'allowedLength', edits.typeAllowedLength);
		value.stringQualifiers = qualifiers;
	}
	if (type === 'xs:decimal') {
		const qualifiers = { ...((value.numberQualifiers as Record<string, unknown>) ?? {}) };
		applyEdit(qualifiers, 'digits', edits.typeDigits);
		applyEdit(qualifiers, 'fractionDigits', edits.typeFractionDigits);
		applyEdit(qualifiers, 'allowedSign', edits.typeAllowedSign);
		value.numberQualifiers = qualifiers;
	}
	if (type === 'xs:dateTime') {
		const qualifiers = { ...((value.dateQualifiers as Record<string, unknown>) ?? {}) };
		applyEdit(qualifiers, 'dateFractions', edits.typeDateFractions);
		value.dateQualifiers = qualifiers;
	}
	return value;
}

function applyEdit(target: Record<string, unknown>, key: string, value: string | undefined): void {
	if (value !== undefined) {
		target[key] = value;
	}
}

/** Значение строки списка типов в черновике палитры. */
export function parseChildTypes(value: string): string[] {
	const types: unknown = JSON.parse(value);
	if (!Array.isArray(types) || types.length === 0 || !types.every((item) => typeof item === 'string' && item)) {
		throw new Error('Выберите хотя бы один тип.');
	}
	return [...new Set(types as string[])];
}
