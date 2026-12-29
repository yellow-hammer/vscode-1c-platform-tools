/**
 * Перевод спецификации свойств в строки палитры и обратно.
 *
 * Спека вкладок (`metadataObjectEditSpec`) описывает свойства данными: путь в DTO, подпись, вид
 * контрола, варианты. Панель-вкладка рисует по ней форму, палитра - плоский список групп. Один
 * источник правды на оба хоста: разойтись они не могут.
 *
 * @module propertyPaletteSpec
 */

import type {
	MetadataEditControl,
	MetadataEditField,
	MetadataEditTabSpec,
} from '../metadata/metadataObjectEditSpec';
import { typeDisplayText } from '../metadata/metadataObjectEditSpec';
import { childFieldsPatch, qualifierFields, readQualifiers, typeList, type ChildNodeDto } from './childNodePropertiesSpec';
import type { PropertyControlKind, PropertyGroup, PropertyRow } from './propertyPaletteView';

/** Значение по пути вида `catalog.choiceMode`. */
export function readPath(source: unknown, dotPath: string): unknown {
	let current: unknown = source;
	for (const part of dotPath.split('.')) {
		if (typeof current !== 'object' || current === null) {
			return undefined;
		}
		current = (current as Record<string, unknown>)[part];
	}
	return current;
}

/**
 * Вид редактора палитры по виду контрола спеки.
 *
 * Для списков ссылок палитра передаёт упорядоченный массив значений в подбор.
 */
function controlKind(control: MetadataEditControl): PropertyControlKind | undefined {
	switch (control) {
		case 'text':
			return 'text';
		case 'textarea':
			return 'multiline';
		case 'check':
			return 'boolean';
		case 'number':
			return 'number';
		case 'picture':
			return 'list';
		case 'select':
			return 'select';
		default:
			return undefined;
	}
}

/** Текст значения для строк, которые палитра только показывает. */
function readonlyText(value: unknown): string | undefined {
	if (value === undefined || value === null || value === '') {
		return undefined;
	}
	if (Array.isArray(value)) {
		return value.length === 0 ? undefined : value.map((item) => String(item)).join(', ');
	}
	if (typeof value === 'object') {
		return undefined;
	}
	return String(value);
}

/** Поле недоступно, пока не выполнены условия спеки: в конфигураторе оно тоже погашено. */
function enabled(field: MetadataEditField, dto: unknown): boolean {
	return (field.enabledWhen ?? []).every((condition) => 'positive' in condition
		? Number(readPath(dto, condition.path)) > 0 : readPath(dto, condition.path) === condition.equals);
}

function row(field: MetadataEditField, dto: unknown): PropertyRow | undefined {
	if (field.hideWhenDisabled && !enabled(field, dto)) { return undefined; }
	const raw = readPath(dto, field.path);
	const kind = controlKind(field.control);
	const value = kind === 'text' ? field.options?.find((item) => item.value === raw)?.label ?? raw : raw;
	const options = field.options?.map((option) => ({ value: option.value, label: option.label }));
	const state = { ...(field.secret ? { secret: true } : {}), ...(field.state ? { state: field.state } : {}) };
	if (field.control === 'picture') {
		const reference = typeof raw === 'string' ? raw : '';
		const readonly = !!field.readonly || !enabled(field, dto);
		return {
			key: field.path, label: field.label, kind: 'list', value: reference, readonly, ...state,
			summary: reference.replace(/^CommonPicture\./, '') || (readonly ? 'Нет' : 'Выбрать…'),
		};
	}
	if (field.control === 'refList' && field.options && (raw === null || raw === undefined || Array.isArray(raw))) {
		const selected = Array.isArray(raw) ? raw : [];
		const names = new Map(field.options.map((item) => [item.value, item.label]));
		const readonly = !!field.readonly || !enabled(field, dto) || !field.options.length && !selected.length;
		return {
			key: field.path, label: field.label, kind: 'list', value: JSON.stringify(selected), readonly, ...state,
			summary: selected.map((item) => names.get(item) ?? item).join(', ') || (readonly ? 'Нет' : 'Выбрать…'),
		};
	}
	if (kind === undefined) {
		const text = readonlyText(value);
		return text === undefined
			? undefined
			: { key: field.path, label: field.label, kind: 'text', value: text, readonly: true, hint: field.path, ...state };
	}
	if (field.readonly === true || !enabled(field, dto)) {
		// Погашенная строка остаётся своего вида: флажок и выбор показываются словами словаря
		const text = readonlyText(value);
		return text === undefined
			? undefined
			: { key: field.path, label: field.label, kind, value: text, readonly: true, hint: field.path, options, ...state };
	}
	return {
		key: field.path,
		label: field.label,
		kind,
		value: value === undefined || value === null ? undefined : String(value),
		readonly: false,
		hint: field.path,
		options,
		...(field.rebuilds ? { rebuilds: true } : {}),
		...state,
	};
}

/** Тип в палитре объекта использует тот же черновик, что и у дочернего реквизита. */
function typeRows(field: MetadataEditField, dto: unknown, kinds: Readonly<Record<string, string>>): PropertyRow[] {
	const raw = readPath(dto, field.path);
	const types = typeList(raw);
	const readonly = field.readonly === true || !enabled(field, dto);
	const result: PropertyRow[] = [{
		key: field.path, label: field.label, kind: 'list', readonly, rebuilds: true, state: field.state,
		value: JSON.stringify(types), summary: types.map((type) => typeDisplayText(type, kinds)).join(', '),
	}];
	const values: ChildNodeDto = { name: field.path };
	readQualifiers(raw, values);
	for (const qualifier of types.flatMap(qualifierFields)) {
		const item = row({ ...qualifier, readonly }, values);
		if (item) {
			result.push({ ...item, key: field.path + '.' + qualifier.path });
		}
	}
	return result;
}

/**
 * Группы палитры по вкладкам спеки.
 *
 * Вкладки схлопываются в один список: палитра узкая, закладок в ней нет. Одноимённые группы
 * разных вкладок сливаются - в конфигураторе такая группа тоже одна.
 */
export function paletteGroupsFromSpec(
	tabs: readonly MetadataEditTabSpec[], dto: unknown, kinds: Readonly<Record<string, string>> = {}
): PropertyGroup[] {
	const byTitle = new Map<string, PropertyRow[]>();
	for (const tab of tabs) {
		for (const group of tab.groups) {
			const rows = byTitle.get(group.title) ?? [];
			for (const field of group.fields) {
				if (field.control === 'type') {
					if (!rows.some((entry) => entry.key === field.path)) {
						rows.push(...typeRows(field, dto, kinds));
					}
					continue;
				}
				const built = row(field, dto);
				if (built && !rows.some((existing) => existing.key === built.key)) {
					rows.push(built);
				}
			}
			if (rows.length > 0) {
				byTitle.set(group.title, rows);
			}
		}
	}
	return [...byTitle.entries()].map(([title, rows]) => ({ title, rows }));
}

/**
 * Правки палитры поверх DTO: значения приводятся к типу поля по спеке.
 *
 * @param dto   DTO из файла, поверх которого пишутся правки.
 * @param tabs  Спека, по которой строились строки.
 * @param edits Изменённые значения: ключ строки - путь в DTO.
 * @returns Копия DTO с правками.
 */
export function applyPaletteEdits(
	dto: Record<string, unknown>,
	tabs: readonly MetadataEditTabSpec[],
	edits: Readonly<Record<string, string>>
): Record<string, unknown> {
	const next = structuredClone(dto);
	// Зависимые поля могут идти раньше переключателя в другой группе.
	const available = structuredClone(dto);
	const fields = tabs.flatMap((tab) => tab.groups).flatMap((group) => group.fields);
	const seen = new Set<string>();
	function resolve(field: MetadataEditField) {
		if (seen.has(field.path) || field.readonly || edits[field.path] === undefined || !controlKind(field.control)) { return; }
		seen.add(field.path);
		for (const condition of field.enabledWhen ?? []) {
			const parent = fields.find((other) => other.path === condition.path);
			if (parent) { resolve(parent); }
		}
		if (enabled(field, available)) { writePath(available, field.path, typedValue(field, edits[field.path])); }
	}
	fields.forEach(resolve);
	for (const tab of tabs) {
		for (const group of tab.groups) {
			for (const field of group.fields) {
				const incoming = edits[field.path];
				if (field.readonly || !enabled(field, available)) { continue; }
				if (field.control === 'refList' && field.options && incoming !== undefined) {
					const original = readPath(dto, field.path);
					const allowed = new Set([...field.options.map((option) => option.value), ...(Array.isArray(original) ? original : [])]);
					const selected: unknown = JSON.parse(incoming);
					if (!Array.isArray(selected) || !selected.every((name) => typeof name === 'string' && allowed.has(name))) {
						throw new Error('Проверьте выбранные значения поля «' + field.label + '».');
					}
					writePath(next, field.path, [...new Set(selected)]);
					continue;
				}
				if (field.control === 'type') {
					const qualifierEdits = Object.fromEntries(Object.entries(edits)
						.filter(([key]) => key.startsWith(field.path + '.type'))
						.map(([key, value]) => [key.slice(field.path.length + 1), value]));
					if (incoming !== undefined) {
						qualifierEdits.types = incoming;
					}
					const patch = childFieldsPatch({ type: readPath(dto, field.path) }, qualifierEdits);
					if (patch.type) {
						writePath(next, field.path, patch.type);
					}
					continue;
				}
				if (incoming === undefined || controlKind(field.control) === undefined) {
					continue;
				}
				writePath(next, field.path, typedValue(field, incoming));
			}
		}
	}
	return next;
}

/** Палитра отдаёт строки, а DTO ждёт булево и число. */
function typedValue(field: MetadataEditField, value: string): unknown {
	if (field.control === 'text') {
		return field.options?.find((item) => item.label === value)?.value ?? value;
	}
	if (field.control === 'check') {
		return value === 'true';
	}
	if (field.control === 'number') {
		const parsed = Number(value);
		return Number.isFinite(parsed) ? parsed : value;
	}
	return value;
}

function writePath(target: Record<string, unknown>, dotPath: string, value: unknown): void {
	const parts = dotPath.split('.');
	let current: Record<string, unknown> = target;
	for (const part of parts.slice(0, -1)) {
		const next = current[part];
		if (typeof next !== 'object' || next === null) {
			return;
		}
		current = next as Record<string, unknown>;
	}
	current[parts[parts.length - 1]] = value;
}
