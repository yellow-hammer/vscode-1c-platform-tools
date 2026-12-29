/** Редакторы выбора и заполнения в палитре реквизита. */
import * as vscode from 'vscode';
import type { PropertyGroup } from './propertyPaletteView';

const PARAMETERS = 'choiceParameters';
const TYPE_LINK = 'linkByType';
const LINKS = 'choiceParameterLinks';
const FILL_VALUE = 'fillValue';
const FILL_FROM_DATA = 'fillFromFillingValue';
const VALUE_LABELS = {
	undefined: 'Неопределено',
	string: 'Строка',
	number: 'Число',
	boolean: 'Булево',
	date: 'Дата',
	reference: 'Ссылка',
	array: 'Массив',
};

type ValueKind = keyof typeof VALUE_LABELS;
interface ChoiceValue {
	kind: ValueKind | 'opaque';
	text: string;
	items: ChoiceValue[];
}

interface Parameter {
	index: number;
	name: string;
	value: ChoiceValue;
}

interface Link {
	name: string;
	dataPath: string;
	mode: string;
}

interface TypeLink {
	dataPath: string;
	item: number;
}

export interface ChoiceProperties {
	typeLink?: TypeLink;
	paths?: string[];
	generation: string;
	parameters: Parameter[];
	links: Link[];
	readonly: boolean;
	fillValue?: ChoiceValue;
	fillFromData?: boolean;
}

export function choicePaletteGroups(model: ChoiceProperties): PropertyGroup[] {
	const readonly = model.readonly;
	const groups: PropertyGroup[] = [{
		title: 'Выбор',
		rows: [
			{ key: PARAMETERS, label: 'Параметры выбора', kind: 'list', readonly,
				value: encode(model, 'parameters'), summary: summary(model.parameters) },
			...(model.typeLink ? [{
				key: TYPE_LINK, label: 'Связь по типу', kind: 'list' as const, readonly,
				value: JSON.stringify({ link: model.typeLink, paths: model.paths }),
				summary: typeLinkLabel(model.typeLink),
			}] : []),
			{ key: LINKS, label: 'Связи параметров выбора', kind: 'list', readonly,
				value: encode(model, 'links'), summary: summary(model.links) },
		],
	}];
	const rows: PropertyGroup['rows'][number][] = [];
	if (model.fillFromData !== undefined) {
		rows.push({ key: FILL_FROM_DATA, label: 'Заполнять из данных заполнения', kind: 'boolean', readonly,
			value: String(model.fillFromData) });
	}
	if (model.fillValue) {
		rows.push({ key: FILL_VALUE, label: 'Значение заполнения', kind: 'list', readonly,
			value: JSON.stringify(model.fillValue), summary: valueLabel(model.fillValue) });
	}
	if (rows.length) {
		groups.unshift({ title: 'Заполнение', rows });
	}
	return groups;
}

function summary(rows: readonly { name: string }[]): string {
	return rows.length ? rows.map((row) => row.name).join(', ') : 'Добавить…';
}

function encode(model: ChoiceProperties, key: 'parameters' | 'links'): string {
	return JSON.stringify({ generation: model.generation, rows: model[key], paths: key === 'links' ? model.paths : undefined });
}

function typeLinkLabel(link: TypeLink): string {
	return link.dataPath ? link.dataPath + (link.item ? ' (' + link.item + ')' : '') : 'Выбрать…';
}

async function pickDataPath(previous: string, paths: readonly string[], clear = false): Promise<string | undefined> {
	if (!paths.length && !clear) { return input('Путь к данным', previous); }
	const items = [...new Set([previous, ...paths].filter(Boolean))].map((path) => ({
		label: path.split('.').at(-1) ?? path, description: path, path,
	}));
	items.push({ label: 'Указать путь…', description: '', path: '*' });
	if (clear && previous) { items.push({ label: 'Убрать связь', description: '', path: '' }); }
	const picked = await vscode.window.showQuickPick(items, { title: 'Путь к данным', matchOnDescription: true });
	return picked?.path === '*' ? (await input('Путь к данным', previous))?.trim() : picked?.path;
}

export async function editChoiceList(key: string, current: string) {
	if (key === TYPE_LINK) {
		const draft = JSON.parse(current) as { link: TypeLink; paths?: string[] };
		const dataPath = await pickDataPath(draft.link.dataPath, draft.paths ?? [], true);
		if (dataPath === undefined) { return; }
		const index = dataPath ? await vscode.window.showInputBox({
			title: 'Номер элемента связи', value: String(draft.link.item),
			validateInput: (text) => /^\d+$/u.test(text) && Number(text) <= 2147483647 ? null : 'Введите целое неотрицательное число.',
		}) : '0';
		if (index === undefined) { return; }
		const link = { dataPath, item: Number(index) };
		return { value: JSON.stringify({ ...draft, link }), summary: typeLinkLabel(link) };
	}
	if (key === FILL_VALUE) {
		const value = await editValue(JSON.parse(current) as ChoiceValue);
		return value && { value: JSON.stringify(value), summary: valueLabel(value) };
	}
	if (key === PARAMETERS) {
		const draft = decode<Parameter>(current);
		if (!draft) {
			return;
		}
		const rows = await editRows('Параметры выбора', draft.rows, (row) => valueLabel(row.value), editParameter);
		return rows && { value: JSON.stringify({ ...draft, rows }), summary: summary(rows) };
	}
	if (key === LINKS) {
		const draft = decode<Link>(current);
		if (!draft) {
			return;
		}
		const rows = await editRows('Связи параметров выбора', draft.rows, (row) => row.dataPath, (row) => editLink(row, draft.paths ?? []));
		return rows && { value: JSON.stringify({ ...draft, rows }), summary: summary(rows) };
	}
	return undefined;
}

function decode<T>(value: string): { generation: string; rows: T[]; paths?: string[] } | undefined {
	const parsed = JSON.parse(value) as { generation?: unknown; rows?: unknown; paths?: string[] } | null;
	if (typeof parsed?.generation !== 'string' || !Array.isArray(parsed.rows)) {
		return;
	}
	return { generation: parsed.generation, rows: parsed.rows as T[], paths: parsed.paths };
}

export function choiceEdits(
	before: ChoiceProperties,
	generation: string,
	edits: Readonly<Record<string, string>>
): ChoiceProperties {
	const parameters = edits[PARAMETERS];
	const links = edits[LINKS];
	const parsedParameters = parameters === undefined ? undefined : decode<Parameter>(parameters);
	const parsedLinks = links === undefined ? undefined : decode<Link>(links);
	if (before.readonly || before.generation !== generation ||
		(parameters !== undefined && parsedParameters?.generation !== generation) ||
		(links !== undefined && parsedLinks?.generation !== generation)) {
		throw new Error('Свойства реквизита изменились на диске. Перечитайте их перед записью.');
	}
	const fillFromData = edits[FILL_FROM_DATA];
	const fillValue = edits[FILL_VALUE];
	return {
		...before,
		typeLink: edits[TYPE_LINK] === undefined ? before.typeLink : (JSON.parse(edits[TYPE_LINK]) as { link: TypeLink }).link,
		parameters: parsedParameters?.rows ?? before.parameters,
		links: parsedLinks?.rows ?? before.links,
		fillValue: fillValue === undefined ? before.fillValue : JSON.parse(fillValue) as ChoiceValue,
		fillFromData: fillFromData === undefined ? before.fillFromData : fillFromData === 'true',
	};
}

export function isChoiceEdit(key: string): boolean {
	return key === TYPE_LINK || key === PARAMETERS || key === LINKS || key === FILL_VALUE || key === FILL_FROM_DATA;
}

async function editRows<T extends { name: string }>(
	title: string,
	initial: readonly T[],
	describe: (row: T) => string,
	edit: (row?: T) => Promise<T | undefined>
): Promise<T[] | undefined> {
	const rows = initial.slice();
	while (true) {
		const option = await vscode.window.showQuickPick([
			{ label: '$(add) Добавить…', index: -1 },
			...rows.map((row, index) => ({ label: row.name, description: describe(row), index })),
			{ label: '$(check) Готово', index: -2 },
		], { title, matchOnDescription: true });
		if (!option) {
			return;
		}
		if (option.index === -2) {
			return rows;
		}
		const index = option.index;
		if (index >= 0) {
			const action = await vscode.window.showQuickPick(
				[{ label: 'Изменить', remove: false }, { label: 'Удалить', remove: true }],
				{ title: rows[index].name }
			);
			if (!action) {
				continue;
			}
			if (action.remove) {
				rows.splice(index, 1);
				continue;
			}
		}
		const change = await edit(index >= 0 ? rows[index] : undefined);
		if (change) {
			rows.splice(index < 0 ? rows.length : index, index < 0 ? 0 : 1, change);
		}
	}
}

function input(title: string, value = '', required = true): Thenable<string | undefined> {
	return vscode.window.showInputBox({
		title, value,
		validateInput: (text) => required && !text.trim() ? 'Введите значение.' : null,
	});
}

async function editParameter(previous?: Parameter): Promise<Parameter | undefined> {
	const name = await input('Имя параметра выбора', previous?.name);
	if (name === undefined) {
		return;
	}
	const value = await editValue(previous?.value);
	return value && { index: previous?.index ?? -1, name: name.trim(), value };
}

async function editLink(previous: Link | undefined, paths: string[]): Promise<Link | undefined> {
	const name = await input('Имя связи', previous?.name);
	if (name === undefined) {
		return;
	}
	const dataPath = await pickDataPath(previous?.dataPath ?? '', paths);
	if (dataPath === undefined) {
		return;
	}
	const modes = [
		{ label: 'Очищать', value: 'Clear' },
		{ label: 'Не изменять', value: 'DontChange' },
	];
	const selected = modes.findIndex((mode) => mode.value === previous?.mode);
	if (selected > 0) {
		modes.unshift(...modes.splice(selected, 1));
	}
	const mode = await vscode.window.showQuickPick(modes, { title: 'При изменении связанного значения' });
	return mode && { name: name.trim(), dataPath: dataPath.trim(), mode: mode.value };
}

const VALUE_KINDS = Object.keys(VALUE_LABELS) as ValueKind[];

async function editValue(previous?: ChoiceValue): Promise<ChoiceValue | undefined> {
	const kinds = [...VALUE_KINDS];
	const first = previous && kinds.indexOf(previous.kind as ValueKind);
	if (first !== undefined && first >= 0) {
		kinds.unshift(...kinds.splice(first, 1));
	}
	const options = kinds.map((kind) => ({ valueKind: kind as ChoiceValue['kind'], label: VALUE_LABELS[kind] }));
	if (previous?.kind === 'opaque') {
		options.unshift({ valueKind: 'opaque', label: 'Сохранить исходное значение' });
	}
	const picked = await vscode.window.showQuickPick(options, { title: 'Тип значения' });
	if (!picked) {
		return;
	}
	const kind = picked.valueKind;
	if (kind === 'opaque') {
		return previous;
	}
	if (kind === 'array') {
		const original = (previous?.items ?? []).map((item) => ({ name: valueLabel(item), item }));
		const rows = await editRows('Элементы массива', original, (row) => row.item.kind, async (row) => {
			const item = await editValue(row?.item);
			return item && { name: valueLabel(item), item };
		});
		return rows && { kind, text: '', items: rows.map((row) => row.item) };
	}
	if (kind === 'undefined') {
		return { kind, text: '', items: [] };
	}
	const initial = previous?.kind === kind ? previous.text : '';
	const text = kind === 'boolean'
		? (await vscode.window.showQuickPick([{ label: 'Истина', value: 'true' }, { label: 'Ложь', value: 'false' }],
			{ title: 'Значение' }))?.value
		: await input(kind === 'reference' ? 'Ссылка в формате выгрузки' : kind === 'date' ? 'Дата и время (ISO 8601)' : 'Значение',
			initial, kind !== 'string');
	return text === undefined ? undefined : { kind, text, items: [] };
}

function valueLabel(value: ChoiceValue): string {
	if (value.kind === 'opaque') {
		return value.text;
	}
	if (value.kind === 'array') {
		return `${VALUE_LABELS.array} (${value.items.length})`;
	}
	if (value.kind === 'boolean') {
		return value.text === 'true' ? 'Истина' : 'Ложь';
	}
	return value.text || VALUE_LABELS[value.kind];
}
