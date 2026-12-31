/** Вложенные значения из md-sparrow. Нумерацию и типы полей задаёт файл формы. */
import * as vscode from 'vscode';

export interface FormNestedField {
	row: number;
	name: string;
	detail?: string;
	kind: string;
	value: string;
}

const labels: Record<string, string> = {
	name: 'Имя параметра', presentation: 'Представление', value: 'Значение',
	path: 'Путь к данным', valueChange: 'При изменении', linkItem: 'Номер связи',
	common: 'Общая видимость', visibility: 'Видимость', startDate: 'Начало периода', endDate: 'Конец периода',
	style: 'Стиль', width: 'Толщина', length: 'Длина строки', fixed: 'Фиксированная длина',
	allowedLength: 'Допустимая длина', type: 'Тип',
};

const variants: Record<string, Record<string, string>> = {
	boolean: { true: 'Да', false: 'Нет' },
	changeMode: { Clear: 'Очищать', DontChange: 'Не изменять' },
	accountType: { Active: 'Активный', Passive: 'Пассивный', ActivePassive: 'Активный/Пассивный' },
	lengthMode: { Fixed: 'Фиксированная', Variable: 'Переменная' },
	border: {
		WithoutBorder: 'Без рамки', Single: 'Одинарная', Double: 'Двойная', Embossed: 'Выпуклая',
		Indented: 'Утопленная', Underline: 'Подчёркивание', DoubleUnderline: 'Двойное подчёркивание',
		Rounded: 'Скруглённая', Overline: 'Надчёркивание',
	},
};

function fieldLabel(field: FormNestedField): string {
	const detail = field.detail?.replace(/^Role\./, '');
	return [labels[field.name], detail].filter(Boolean).join(' · ');
}

const primitiveTypes = new Map([
	['xs:string', 'Строка'], ['String', 'Строка'], ['v8:TypeDescription', 'Описание типов'], ['TypeDescription', 'Описание типов'],
]);

function editable(field: FormNestedField): boolean {
	return field.kind !== 'type' || field.value.includes('.');
}

function display(field: FormNestedField, value: string): string {
	if (field.kind === 'type' && primitiveTypes.has(value)) { return primitiveTypes.get(value)!; }
	const options = variants[field.kind];
	if (options && Object.hasOwn(options, value)) { return options[value]; }
	if (field.kind === 'reference' || field.kind === 'type') { return value.split('.').pop() || value; }
	if (field.kind === 'date') { return value.replace('T', ' '); }
	return value;
}

function summary(fields: FormNestedField[], values: string[]): string {
	const rows = new Set(fields.map((field) => field.row).filter(Boolean));
	if (rows.size > 1) { return 'Строк в списке: ' + rows.size; }
	const first = fields.findIndex((field) => field.name === 'presentation' || field.name === 'name');
	if (first >= 0 && values[first]) { return values[first]; }
	return fields.map((field, index) => display(field, values[index])).filter(Boolean).join(' · ') || 'Изменить…';
}

export function nestedRow(fields: FormNestedField[], values = fields.map((field) => field.value)) {
	return { kind: 'list' as const, value: JSON.stringify(values), summary: summary(fields, values), readonly: !fields.some(editable) };
}

export function nestedChange(before: FormNestedField[], draft: string) {
	const values: unknown = JSON.parse(draft);
	if (!Array.isArray(values) || values.length !== before.length || !values.every((item) => typeof item === 'string')) {
		throw new Error('Состав свойства изменился. Откройте его заново.');
	}
	return { before, values: values as string[] };
}

interface NestedChoices {
	path: (value: string) => Promise<string | undefined>;
	options: (field: FormNestedField) => Promise<{ label: string; value: string }[] | undefined>;
}

function validate(kind: string, value: string): string | undefined {
	if (kind === 'number' && !/^-?\d+([.,]\d+)?$/.test(value)) { return 'Введите число.'; }
	if (kind === 'integer' && !/^\d{1,9}$/.test(value)) { return 'Введите неотрицательное целое число.'; }
	if (kind === 'date' && !/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d$/.test(value)) { return 'Введите дату и время в формате ГГГГ-ММ-ДД ЧЧ:ММ:СС.'; }
	if (kind !== 'text' && !value.trim()) { return 'Укажите значение.'; }
	return undefined;
}

async function editField(title: string, field: FormNestedField, value: string, choices: NestedChoices) {
	if (field.kind === 'dataPath') { return choices.path(value); }
	const options = variants[field.kind] ? Object.entries(variants[field.kind]).map(([value, label]) => ({ label, value }))
		: await choices.options(field);
	if (options) {
		if (!options.length) { throw new Error('Нет подходящих значений в конфигурации.'); }
		return (await vscode.window.showQuickPick(options.map((option) => ({
			...option, description: option.value === value ? 'Текущее значение' : undefined,
		})), { title }))?.value;
	}
	const entered = await vscode.window.showInputBox({
		title, value: field.kind === 'date' ? display(field, value) : value,
		validateInput: (input) => validate(field.kind, input),
	});
	return field.kind === 'number' ? entered?.replace(',', '.') : field.kind === 'date' ? entered?.replace(' ', 'T') : entered;
}

export async function pickNestedProperty(title: string, fields: FormNestedField[], draft: string, choices: NestedChoices, mobilePanel = false) {
	const { values } = nestedChange(fields, draft);
	const multiple = fields.some((field) => field.row > 1);
	const options = fields.map((field, index) => ({
		index, label: (multiple && field.row ? field.row + '. ' : '') + fieldLabel(field),
		description: display(field, values[index]),
	})).filter(({ index }) => editable(fields[index]));
	if (!options.length) { return undefined; }
	const selected = options.length === 1 ? options[0] : await vscode.window.showQuickPick(options, {
		title, matchOnDescription: true,
	});
	if (!selected) { return undefined; }
	const index = selected.index;
	const value = await editField(options.length === 1 ? title : title + ' · ' + selected.label, fields[index], values[index], choices);
	if (value === undefined || value === values[index]) { return undefined; }
	if (mobilePanel && value) {
		const previous = values.indexOf(value);
		if (previous >= 0) { values[previous] = values[index]; }
	}
	values[index] = value;
	return nestedRow(fields, values);
}

export function commandSelection(original: string[], draft: string) {
	const excluded: unknown = JSON.parse(draft);
	if (!Array.isArray(excluded) || !excluded.every((name) => typeof name === 'string')) {
		throw new Error('Проверьте состав команд.');
	}
	return { before: original, excluded: excluded as string[] };
}

export function commandSelectionRow(excluded: string[]) {
	return { kind: 'list' as const, value: JSON.stringify(excluded), readonly: false,
		summary: excluded.length ? 'Исключено команд: ' + excluded.length : 'Все команды' };
}

export async function pickCommandSelection(
	prefix: string, commands: Record<string, string>, excluded: string[], draft: string
) {
	const hidden = new Set(commandSelection(excluded, draft).excluded);
	const options = Object.entries(commands).filter(([id]) => id.startsWith(prefix)).map(([id, label]) => {
		const key = id.slice(prefix.length);
		const name = key === 'Edit' && hidden.has('Change') && !commands[prefix + 'Change'] ? 'Change' : key;
		return { label, name, picked: !hidden.has(name) };
	});
	if (!options.length) { throw new Error('Нет доступных команд.'); }
	const result = await vscode.window.showQuickPick(options, { title: 'Состав команд', canPickMany: true });
	if (!result) { return undefined; }
	const selected = new Set(result.map((option) => option.name));
	for (const { name } of options) {
		if (selected.has(name)) { hidden.delete(name); } else { hidden.add(name); }
	}
	return commandSelectionRow([...hidden]);
}
