/**
 * Показ табличного документа, который прочитала md-sparrow (`cf-spreadsheet-get`).
 *
 * Страница вкладки — `resources/webview/spreadsheet.*`. Здесь только сетка листа.
 */

import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

/** Ответ `cf-spreadsheet-get`. Координаты нулевые, как в выгрузке. */
export interface SpreadsheetDto {
	defaultFormatIndex?: number;
	rowCount?: number;
	rows?: SpreadsheetRow[];
	columnSets?: SpreadsheetColumnSet[];
	formats?: SpreadsheetFormat[];
	fonts?: SpreadsheetFont[];
	lines?: SpreadsheetLine[];
	merges?: SpreadsheetMerge[];
	areas?: SpreadsheetArea[];
	drawings?: SpreadsheetDrawing[];
}

interface SpreadsheetRow {
	index?: number;
	formatIndex?: number;
	columnsId?: string;
	cells?: SpreadsheetCell[];
}

export interface SpreadsheetCell {
	formatEditable?: boolean;
	font?: number;
	hAlign?: string;
	vAlign?: string;
	placement?: string;
	column?: number;
	text?: string;
	formatIndex?: number;
	parameter?: boolean;
	editable: boolean;
	detail?: string;
}

interface SpreadsheetColumnSet {
	id?: string;
	size?: number;
	columns?: Array<{ column?: number; formatIndex?: number }>;
}

interface SpreadsheetFormat {
	backColor?: string;
	textColor?: string;
	borderColor?: string;
	/** Рамка всех сторон, у которых нет своей рамки. */
	border?: number;
	leftBorder?: number;
	topBorder?: number;
	rightBorder?: number;
	bottomBorder?: number;
	height?: number;
	width?: number;
}

interface SpreadsheetFont {
	editable?: boolean;
	face?: string;
	sizePt?: number;
	bold?: boolean;
	italic?: boolean;
	underline?: boolean;
	strikeout?: boolean;
}

interface SpreadsheetLine {
	drawing?: boolean;
	style?: string;
	width?: number;
}

interface SpreadsheetMerge {
	row?: number;
	column?: number;
	rowSpan?: number;
	colSpan?: number;
	columnsId?: string;
}

interface SpreadsheetArea {
	name?: string;
	kind?: string;
	beginRow?: number;
	endRow?: number;
	beginColumn?: number;
	endColumn?: number;
}

interface SpreadsheetDrawing {
	row?: number;
	column?: number;
	label?: string;
}

const MAX_ROWS = 400;
const DEFAULT_COLUMN_WIDTH = 72;
const ROW_NUMBER_WIDTH = 36;

function escapeHtml(text: string): string {
	return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

function widthPx(units: number | undefined): number | undefined {
	if (units === undefined || units <= 0) {
		return undefined;
	}
	return Math.max(12, Math.round(units));
}

function heightPx(units: number | undefined): number | undefined {
	if (units === undefined || units <= 0) {
		return undefined;
	}
	return Math.max(4, Math.round((units * 96) / 288));
}

export function formatAt(sheet: SpreadsheetDto, index: number | undefined): SpreadsheetFormat | undefined {
	if (index === undefined || index <= 0) {
		return undefined;
	}
	return sheet.formats?.[index - 1];
}

interface LineEdge {
	style: string;
	width: number;
}

function cellCss(sheet: SpreadsheetDto, cell: SpreadsheetCell | undefined): string {
	const font = cell?.font !== undefined ? sheet.fonts?.[cell.font] : undefined;
	const parts: string[] = [];
	if (font && font.editable !== false) {
		const face = (font.face ?? '').replace(/[^\p{L}\p{N} \-]/gu, '') || 'Arial';
		const size = font.sizePt && font.sizePt > 0 ? font.sizePt : 8;
		parts.push(`font-family:${face},Arial,sans-serif;font-size:${size}pt;`);
		if (font.bold) {
			parts.push('font-weight:700;');
		}
		if (font.italic) {
			parts.push('font-style:italic;');
		}
		const decoration = [font.underline ? 'underline' : '', font.strikeout ? 'line-through' : ''].filter((item) => item.length > 0);
		if (decoration.length > 0) {
			parts.push(`text-decoration:${decoration.join(' ')};`);
		}
	}
	if (cell?.hAlign && cell.hAlign !== 'auto') {
		parts.push(`text-align:${cell.hAlign};`);
	}
	if (cell?.vAlign) {
		parts.push(`vertical-align:${cell.vAlign === 'center' ? 'middle' : cell.vAlign};`);
	}
	if (cell?.placement === 'wrap') {
		parts.push('white-space:pre-wrap;overflow-wrap:anywhere;');
	} else if (cell?.placement === 'cut' || cell?.placement === 'block') {
		parts.push('white-space:pre;overflow:hidden;');
	}
	return parts.join('');
}

function lineEdge(sheet: SpreadsheetDto, index: number | undefined): LineEdge | undefined {
	if (index === undefined) {
		return undefined;
	}
	const line = sheet.lines?.[index];
	if (!line?.style || line.style === 'none') {
		return undefined;
	}
	return { style: line.style.endsWith('Dashed') ? 'dashed' : line.style, width: line.width && line.width > 0 ? line.width : 1 };
}

function formatEdge(sheet: SpreadsheetDto, format: SpreadsheetFormat | undefined, side: 'left' | 'top' | 'right' | 'bottom'): LineEdge | undefined {
	if (!format) {
		return undefined;
	}
	const index = side === 'left' ? format.leftBorder : side === 'top' ? format.topBorder : side === 'right' ? format.rightBorder : format.bottomBorder;
	return lineEdge(sheet, index ?? format.border);
}

function stronger(current: LineEdge | undefined, next: LineEdge | undefined): LineEdge | undefined {
	if (!current) {
		return next;
	}
	if (!next) {
		return current;
	}
	return next.width > current.width ? next : current;
}

/** Рамка видимой ячейки: своя, соседей и ячеек внутри объединения. */
function spanBorders(
	sheet: SpreadsheetDto,
	formats: Map<string, number>,
	row: number,
	column: number,
	rowSpan: number,
	colSpan: number,
	color = '#222'
): string {
	const at = (r: number, c: number, side: 'left' | 'top' | 'right' | 'bottom'): LineEdge | undefined =>
		formatEdge(sheet, formatAt(sheet, formats.get(`${r}:${c}`)), side);
	let left: LineEdge | undefined;
	let right = at(row, column, 'right');
	let top: LineEdge | undefined;
	let bottom = at(row, column, 'bottom');
	for (let r = row; r < row + rowSpan; r += 1) {
		left = stronger(left, at(r, column, 'left') ?? at(r, column - 1, 'right'));
		right = stronger(right, at(r, column + colSpan - 1, 'right') ?? at(r, column + colSpan, 'left'));
	}
	for (let c = column; c < column + colSpan; c += 1) {
		top = stronger(top, at(row, c, 'top') ?? at(row - 1, c, 'bottom'));
		bottom = stronger(bottom, at(row + rowSpan - 1, c, 'bottom') ?? at(row + rowSpan, c, 'top'));
	}
	const css = (side: string, edge: LineEdge | undefined): string =>
		edge ? `border-${side}:${edge.width}px ${edge.style} ${color};` : '';
	return `${css('left', left)}${css('top', top)}${css('right', right)}${css('bottom', bottom)}`;
}

interface Section {
	columnsId?: string;
	from: number;
	to: number;
}

function sectionsOf(rows: Map<number, SpreadsheetRow>, rowCount: number): Section[] {
	const sections: Section[] = [];
	for (let index = 0; index < rowCount; index += 1) {
		const columnsId = rows.get(index)?.columnsId;
		const last = sections[sections.length - 1];
		if (last && last.columnsId === columnsId && last.to === index - 1) {
			last.to = index;
			continue;
		}
		sections.push({ columnsId, from: index, to: index });
	}
	return sections;
}

function renderSection(sheet: SpreadsheetDto, section: Section, rows: Map<number, SpreadsheetRow>, readonly: boolean, embedded = false): string {
	const set = sheet.columnSets?.find((item) => item.id === section.columnsId) ?? sheet.columnSets?.[0];
	const formats = new Map<string, number>();
	let columns = set?.size ?? 0;
	for (let index = section.from; index <= section.to; index += 1) {
		for (const cell of rows.get(index)?.cells ?? []) {
			if (cell.column === undefined) {
				continue;
			}
			columns = Math.max(columns, cell.column + 1);
			if (cell.formatIndex) {
				formats.set(`${index}:${cell.column}`, cell.formatIndex);
			}
		}
	}
	for (const merge of sheet.merges ?? []) {
		if (merge.row === undefined || merge.column === undefined || merge.row < section.from || merge.row > section.to) {
			continue;
		}
		if (merge.columnsId && merge.columnsId !== section.columnsId) {
			continue;
		}
		columns = Math.max(columns, merge.column + (merge.colSpan ?? 1));
	}
	columns = Math.max(columns, 1);
	const covered = new Set<string>();
	const spans = new Map<string, { rowSpan: number; colSpan: number }>();
	for (const merge of sheet.merges ?? []) {
		if (
			merge.row === undefined
			|| merge.column === undefined
			|| merge.row < section.from
			|| merge.row > section.to
			|| (merge.columnsId && merge.columnsId !== section.columnsId)
			|| merge.column >= columns
		) {
			continue;
		}
		const rowSpan = Math.min(merge.rowSpan ?? 1, section.to - merge.row + 1);
		const colSpan = Math.min(merge.colSpan ?? 1, columns - merge.column);
		if (rowSpan < 1 || colSpan < 1) {
			continue;
		}
		const originRow = merge.row;
		const originColumn = merge.column;
		spans.set(`${originRow}:${originColumn}`, { rowSpan, colSpan });
		for (let row = originRow; row < originRow + rowSpan; row += 1) {
			for (let col = originColumn; col < originColumn + colSpan; col += 1) {
				if (row !== originRow || col !== originColumn) {
					covered.add(`${row}:${col}`);
				}
			}
		}
	}
	const drawings = new Map<string, string>();
	for (const drawing of sheet.drawings ?? []) {
		if (drawing.row === undefined || drawing.column === undefined || !drawing.label) {
			continue;
		}
		if (drawing.row < section.from || drawing.row > section.to) {
			continue;
		}
		drawings.set(`${drawing.row}:${drawing.column}`, drawing.label);
	}
	const defaultWidth = widthPx(formatAt(sheet, sheet.defaultFormatIndex)?.width) ?? DEFAULT_COLUMN_WIDTH;
	const widths = Array<number>(columns).fill(defaultWidth);
	for (const column of set?.columns ?? []) {
		if (column.column !== undefined && column.column >= 0 && column.column < columns) {
			widths[column.column] = widthPx(formatAt(sheet, column.formatIndex)?.width) ?? defaultWidth;
		}
	}
	if (embedded) {
		widths.forEach((value, index) => { widths[index] = Math.round(value * 7 / 8); });
	}
	const width = widths.reduce((sum, value) => sum + value, embedded ? 0 : ROW_NUMBER_WIDTH);
	const cols = widths.map((value) => `<col style="width:${value}px">`).join('');
	const gutter = embedded ? '' : `<col style="width:${ROW_NUMBER_WIDTH}px">`;
	const table = `<table style="width:${width}px"><colgroup>${gutter}${cols}</colgroup>`;
	let header = '';
	if (!embedded && section.from === 0) {
		const head = widths.map((_, column) => `<th class="col">${column + 1}</th>`).join('');
		header = `${table}<thead><tr><th class="corner"></th>${head}</tr></thead></table>`;
	}
	const body: string[] = [];
	for (let index = section.from; index <= section.to; index += 1) {
		const row = rows.get(index);
		const cells = new Map((row?.cells ?? []).map((cell) => [cell.column, cell]));
		const height = heightPx(formatAt(sheet, row?.formatIndex)?.height);
		const tds = embedded ? [] : [`<td class="rn">${index + 1}</td>`];
		for (let column = 0; column < columns; column += 1) {
			const key = `${index}:${column}`;
			if (covered.has(key)) {
				continue;
			}
			const cell = cells.get(column);
			const span = spans.get(key);
			const drawing = drawings.get(key);
			const raw = cell?.text ?? '';
			const shown = cell?.parameter && raw.length > 0 ? `<${raw}>` : raw.length > 0 ? raw : (drawing ?? '');
			const spanSize = span ?? { rowSpan: 1, colSpan: 1 };
			let css = cellCss(sheet, cell);
			let borderColor: string | undefined;
			if (embedded) {
				const format = formatAt(sheet, cell?.formatIndex);
				const color = (value?: string) => value && /^#[\da-f]{6}$/i.test(value) ? value : undefined;
				if (color(format?.backColor)) {
					css += `background-color:${format?.backColor};`;
				}
				if (color(format?.textColor)) {
					css += `color:${format?.textColor};`;
				}
				if (format?.border !== undefined) {
					borderColor = color(format.borderColor) ?? '#333';
				}
			}
			css += spanBorders(sheet, formats, index, column, spanSize.rowSpan, spanSize.colSpan, borderColor);
			const title = cell?.detail ? ` title="${escapeHtml(cell.detail)}"` : '';
			const spanAttr = span ? ` rowspan="${span.rowSpan}" colspan="${span.colSpan}"` : '';
			const mark = cell?.parameter ? ' class="param"' : !raw && drawing ? ' class="drawing"' : '';
			const block = cell?.placement === 'block' ? ' data-block' : '';
			const editAttr = !readonly && cell?.editable
				? ` data-edit="1" data-src-row="${index}" data-src-col="${column}" data-text="${escapeHtml(raw)}"${cell.parameter ? ' data-parameter="1"' : ''}`
				: '';
			tds.push(`<td data-col="${column}" style="${escapeHtml(css)}"${spanAttr}${title}${mark}${block}${editAttr}>${escapeHtml(shown)}</td>`);
		}
		body.push(`<tr data-row="${index}"${height ? ` style="height:${height}px"` : ''}>${tds.join('')}</tr>`);
	}
	return `${header}${table}<tbody>${body.join('')}</tbody></table>`;
}

/** Возвращает сетку только для чтения внутри поля управляемой формы. */
export function renderEmbeddedSpreadsheet(sheet: SpreadsheetDto): string {
	const rows = new Map<number, SpreadsheetRow>();
	for (const row of sheet.rows ?? []) {
		if (row.index !== undefined && row.index < MAX_ROWS) {
			rows.set(row.index, row);
		}
	}
	const count = Math.min(MAX_ROWS, Math.max(sheet.rowCount ?? 0, Math.max(-1, ...rows.keys()) + 1));
	return sectionsOf(rows, count).map((section) => renderSection(sheet, section, rows, true, true)).join('')
		.replaceAll(' style="', ' data-sheet-style="');
}

/** Область на весь лист не показываем: это сам документ, а не секция макета. */
function sectionAreas(areas: SpreadsheetArea[], rowCount: number): SpreadsheetArea[] {
	return areas.filter((area) => {
		if (!area.name || rowCount <= 1) {
			return Boolean(area.name);
		}
		const allRows = (area.beginRow ?? 0) <= 0 && (area.endRow ?? 0) >= rowCount - 1;
		const allColumns = (area.beginColumn ?? -1) < 0 && (area.endColumn ?? -1) < 0;
		return !(allRows && allColumns);
	});
}

/** Каталог страницы внутри расширения. */
export function spreadsheetWebviewDir(extensionPath: string): string {
	return path.join(extensionPath, 'resources', 'webview');
}

/** HTML вкладки просмотра. */
export function renderSpreadsheetHtml(
	sheet: SpreadsheetDto, title: string, nonce: string, webviewDir: string, version: string, readonlyReason = ''
): string {
	const declared = sheet.rowCount ?? 0;
	const last = (sheet.rows ?? []).reduce((max, row) => Math.max(max, (row.index ?? 0) + 1), 0);
	const rowCount = Math.min(Math.max(declared, last), MAX_ROWS);
	const truncated = Math.max(declared, last) > rowCount;
	const rows = new Map(
		(sheet.rows ?? [])
			.filter((row) => row.index !== undefined && row.index < rowCount)
			.map((row) => [row.index as number, row])
	);
	const areas = sectionAreas(sheet.areas ?? [], rowCount);
	const columnCount = Math.max(...(sheet.columnSets ?? []).map((set) => set.size ?? 0), 0);
	const stateJson = JSON.stringify({
		version,
		rowCount,
		columnCount,
		areas: areas.map((area) => ({
			name: area.name,
			kind: area.kind ?? 'rows',
			beginRow: area.beginRow ?? 0,
			endRow: area.endRow ?? 0,
			beginColumn: area.beginColumn ?? -1,
			endColumn: area.endColumn ?? -1,
		})),
	}).replace(/</g, '\\u003c');
	const chip = (area: (typeof areas)[number], index: number): string =>
		`<button type="button" class="chip" aria-pressed="false" data-area="${index}">${escapeHtml(area.name ?? '')}</button>`;
	const sideAreas = areas
		.map((area, index) => ((area.kind ?? 'rows') === 'columns' ? '' : chip(area, index)))
		.join('');
	const topAreas = areas
		.map((area, index) => ((area.kind ?? 'rows') === 'columns' ? chip(area, index) : ''))
		.join('');
	const tables = rowCount > 0 ? sectionsOf(rows, rowCount).map((section) => renderSection(sheet, section, rows, Boolean(readonlyReason))).join('') : '';
	const note = truncated ? `<div class="note">Показаны первые ${rowCount} строк</div>` : '';
	const sheetHtml = tables ? `${note}<div class="paper">${tables}</div>` : '<div class="empty">В документе нет строк</div>';
	const split = readonlyReason.indexOf('. ');
	const slots: Record<string, string> = {
		READONLY_LEAD: escapeHtml(split > 0 ? readonlyReason.slice(0, split + 1) : readonlyReason),
		READONLY_NEXT: escapeHtml(split > 0 ? readonlyReason.slice(split + 2) : ''),
		TITLE: escapeHtml(title),
		NONCE: nonce,
		CSS: [webviewFile(webviewDir, 'shared/ui.css'), webviewFile(webviewDir, 'spreadsheet.css')].join('\n'),
		JS: webviewFile(webviewDir, 'spreadsheet.js'),
		STATE_JSON: stateJson,
		SIDE_AREAS: sideAreas,
		TOP_AREAS: topAreas,
		SHEET: sheetHtml,
	};
	return webviewFile(webviewDir, 'spreadsheet.html').replace(
		/\{\{(TITLE|NONCE|CSS|JS|STATE_JSON|SIDE_AREAS|TOP_AREAS|SHEET|READONLY_LEAD|READONLY_NEXT)\}\}/g,
		(_match, key: string) => slots[key] ?? ''
	);
}

/**
 * @param title - Заголовок вкладки
 * @param message - Ошибка чтения листа
 * @param webviewDir - Каталог ресурсов вкладки
 * @returns Страница с сообщением об ошибке
 */
export function renderSpreadsheetMessageHtml(title: string, message: string, webviewDir: string, textSource = false): string {
	const detail = message.replace(/^(?:Табличный документ не прочитан[.:]\s*)+/, '');
	const parts: Record<string, string> = {
		NONCE: randomUUID(),
		UI_STYLES: webviewFile(webviewDir, 'shared/ui.css'),
		TITLE: escapeHtml(title),
		SOURCE_HIDDEN: textSource ? '' : ' hidden',
		DETAILS_HIDDEN: detail ? '' : ' hidden',
		MESSAGE: escapeHtml(detail)
	};
	return webviewFile(webviewDir, 'spreadsheet-error.html').replace(
		/\{\{(TITLE|MESSAGE|NONCE|UI_STYLES|SOURCE_HIDDEN|DETAILS_HIDDEN)\}\}/g,
		(_match, key: string) => parts[key]
	);
}

function webviewFile(dir: string, name: string): string {
	try {
		return fs.readFileSync(path.join(dir, name), 'utf8');
	} catch {
		throw new Error('Страница табличного документа не найдена.');
	}
}
