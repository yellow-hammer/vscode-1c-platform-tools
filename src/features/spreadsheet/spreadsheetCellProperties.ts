import type { PropertyEdits, PropertyGroup, PropertyPaletteState, PropertyRow } from '../properties/propertyPaletteView';
import type { CellAddress, SpreadsheetCellEdit } from './saveSpreadsheetCell';
import { formatAt, type SpreadsheetCell, type SpreadsheetDto } from './spreadsheetHtml';

const horizontal = [
	{ value: 'auto', label: 'Авто' },
	{ value: 'left', label: 'По левому краю' },
	{ value: 'center', label: 'По центру' },
	{ value: 'right', label: 'По правому краю' },
	{ value: 'justify', label: 'По ширине' },
];
const vertical = [
	{ value: 'top', label: 'Сверху' },
	{ value: 'center', label: 'По центру' },
	{ value: 'bottom', label: 'Снизу' },
];
const placement = [
	{ value: 'auto', label: 'Авто' },
	{ value: 'wrap', label: 'Переносить' },
	{ value: 'cut', label: 'Обрезать' },
	{ value: 'block', label: 'Забивать' },
];
const lineLabels: Record<string, string> = {
	thinDashed: 'Редкий пунктир', thickDashed: 'Частый пунктир', largeDashed: 'Большой пунктир',
	solid: 'Сплошная', dashed: 'Штриховая', dotted: 'Точечная', double: 'Двойная', none: 'Нет линии',
};

export function cellAt(sheet: SpreadsheetDto, { row, column }: CellAddress): SpreadsheetCell | undefined {
	return sheet.rows?.find((item) => item.index === row)?.cells?.find((cell) => cell.column === column);
}

export function cellProperties(sheet: SpreadsheetDto, address: CellAddress): PropertyPaletteState {
	const title = `Ячейка R${address.row + 1}C${address.column + 1}`;
	const cell = cellAt(sheet, address);
	if (!cell) {
		return { title, groups: [], emptyText: 'Ячейка не задана в макете' };
	}
	const format = formatAt(sheet, cell.formatIndex);
	const font = cell.font !== undefined ? sheet.fonts?.[cell.font] : undefined;
	const content: PropertyRow[] = [];
	if (cell.editable) {
		content.push({
			key: 'text', label: cell.parameter ? 'Имя параметра' : 'Текст',
			kind: cell.parameter ? 'text' : 'multiline', value: cell.text,
		});
	}
	if (cell.detail) {
		content.push({ key: 'detail', label: 'Параметр расшифровки', kind: 'text', value: cell.detail, readonly: true });
	}
	const groups: PropertyGroup[] = [];
	if (content.length) {
		groups.push({ title: 'Основные', rows: content });
	}
	const readonly = cell.formatEditable === false;
	groups.push({
		title: 'Шрифт',
		rows: font?.editable === false ? [
			{ key: 'face', label: 'Название', kind: 'text', value: 'По стилю', readonly: true },
		] : [
			{ key: 'face', label: 'Название', kind: 'text', value: font?.face ?? 'Arial', readonly },
			{ key: 'sizePt', label: 'Размер', kind: 'number', value: String(font?.sizePt ?? 8), readonly },
			{ key: 'bold', label: 'Полужирный', kind: 'boolean', value: String(!!font?.bold), readonly },
			{ key: 'italic', label: 'Курсив', kind: 'boolean', value: String(!!font?.italic), readonly },
			{ key: 'underline', label: 'Подчёркнутый', kind: 'boolean', value: String(!!font?.underline), readonly },
			{ key: 'strikeout', label: 'Зачёркнутый', kind: 'boolean', value: String(!!font?.strikeout), readonly },
		],
	}, {
		title: 'Выравнивание',
		rows: [
			{ key: 'hAlign', label: 'По горизонтали', kind: 'select', options: horizontal, value: cell.hAlign ?? 'auto', readonly },
			{ key: 'vAlign', label: 'По вертикали', kind: 'select', options: vertical, value: cell.vAlign ?? 'bottom', readonly },
			{ key: 'placement', label: 'Размещение текста', kind: 'select', options: placement, value: cell.placement ?? 'auto', readonly },
		],
	});
	const options = [{ value: '-1', label: 'Не задана' }];
	for (const [index, line] of (sheet.lines ?? []).entries()) {
		if (!line.drawing && line.style) {
			const label = lineLabels[line.style];
			options.push({ value: String(index), label: `${label}, ${line.width}` });
		}
	}
	if (options.length > 1) {
		const edge = (key: string, label: string, index?: number): PropertyRow =>
			({ key, label, kind: 'select', options, value: String(index ?? format?.border ?? -1), readonly });
		groups.push({
			title: 'Границы',
			rows: [
				edge('leftBorder', 'Слева', format?.leftBorder), edge('topBorder', 'Сверху', format?.topBorder),
				edge('rightBorder', 'Справа', format?.rightBorder), edge('bottomBorder', 'Снизу', format?.bottomBorder),
			],
		});
	}
	return { title, groups };
}

export function cellEdit(sheet: SpreadsheetDto, address: CellAddress, edits: PropertyEdits): SpreadsheetCellEdit {
	const result: SpreadsheetCellEdit = { ...address };
	for (const row of cellProperties(sheet, address).groups.flatMap((group) => group.rows)) {
		const value = edits[row.key];
		if (row.readonly || value === undefined || value === row.value) {
			continue;
		}
		if (row.key === 'text') {
			result.text = value;
			result.parameter = Boolean(cellAt(sheet, address)?.parameter);
			continue;
		}
		const format = result.format ??= {};
		if (row.kind === 'boolean') {
			format[row.key] = value === 'true';
		} else if (row.key === 'sizePt') {
			const size = Number(value.replace(',', '.'));
			if (!value.trim() || !Number.isFinite(size) || size < 0 || !Number.isInteger(size * 10)) {
				throw new Error('Укажите неотрицательный размер шрифта с точностью до десятых.');
			}
			format.sizePt = size;
		} else if (row.key === 'face' && !value.trim()) {
			throw new Error('Укажите название шрифта.');
		} else if (row.key.endsWith('Border')) {
			format[row.key] = Number(value);
		} else {
			format[row.key] = value.trim();
		}
	}
	return result;
}
