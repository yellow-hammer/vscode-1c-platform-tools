/**
 * Показ табличного документа из ответа md-sparrow.
 * Запуск: npm run compile && node --test out/test/spreadsheet/spreadsheetHtml.node.js
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { cellEdit, cellProperties } from '../../features/spreadsheet/spreadsheetCellProperties';
import { renderEmbeddedSpreadsheet, renderSpreadsheetHtml, renderSpreadsheetMessageHtml, spreadsheetWebviewDir, type SpreadsheetDto } from '../../features/spreadsheet/spreadsheetHtml';
import { fixturePath } from '../fixtures/helpers/fixturePath';

const webviewDir = spreadsheetWebviewDir(path.resolve(fixturePath(), '../../..'));
const { sheet, version, readonlyReason } = JSON.parse(
	fs.readFileSync(fixturePath('spreadsheet', 'invoice.json'), 'utf8')
) as { sheet: SpreadsheetDto; version: string; readonlyReason: string };

describe('табличный документ', () => {
	const html = renderSpreadsheetHtml(sheet, 'Накладная', 'nonce', webviewDir, version);

	test('показывает текст, параметр и области', () => {
		assert.match(html, /<colgroup><col [^>]+><col style="width:24px">/);
		assert.match(html, />Организация:<\/td>/);
		assert.match(html, /class="param"[^>]*>&#60;ОрганизацияПредставление&#62;/);
		const actions = new Map(Array.from(html.matchAll(/data-area="(\d+)"[^>]*>([^<]*)/g),
			([, index, name]) => [Number(index), name]));
		for (const [index, area] of (sheet.areas ?? []).entries()) {
			assert.equal(actions.get(index), area.name);
		}
		assert.match(html, /border-bottom:1px solid #222/);
		assert.match(html, /border-right:1px solid #222/);
		assert.equal(html.split('<thead>').length - 1, 1);
		assert.match(html, /nonce-nonce/);
	});

	test('подробности ошибки чтения показывают причину один раз и экранируют разметку', () => {
		const message = 'Табличный документ не прочитан. Табличный документ не прочитан: Unexpected EOF <row>';
		const page = renderSpreadsheetMessageHtml('broken.mxl', message, webviewDir);
		assert.equal(page.split('Табличный документ не прочитан').length - 1, 1);
		assert.ok(page.includes('Unexpected EOF &#60;row&#62;'));
		assert.ok(!page.includes('<row>'));
	});

	test('имя табличного документа с разметкой остаётся текстом', () => {
		const name = 'Накладная <b>покупателя</b>';
		const page = renderSpreadsheetHtml(sheet, name, 'nonce', webviewDir, version);
		assert.ok(!page.includes(name));
		assert.ok(page.includes('Накладная &#60;b&#62;покупателя&#60;/b&#62;'));
	});

	test('палитра показывает шрифт, размещение параметра и только линии ячеек', () => {
		const state = cellProperties(sheet, { row: 8, column: 5 });
		const rows = new Map(state.groups.flatMap((group) => group.rows).map((row) => [row.key, row]));
		assert.equal(state.title, 'Ячейка R9C6');
		assert.equal(rows.get('text')?.value, 'ОрганизацияПредставление');
		assert.equal(rows.get('bold')?.value, 'true');
		assert.equal(rows.get('sizePt')?.value, '9.8');
		assert.equal(rows.get('placement')?.value, 'wrap');
		assert.deepEqual(rows.get('leftBorder')?.options?.map((line) => line.value), ['-1', '0', '1', '2']);
	});

	test('палитра пишет имя и изменённые свойства за один вызов, сохраняя расшифровку', () => {
		const address = { row: 16, column: 2 };
		const state = cellProperties(sheet, address);
		const detail = state.groups.flatMap((group) => group.rows).find((item) => item.key === 'detail');
		assert.equal(detail?.value, 'Номенклатура');
		assert.ok(detail.readonly);
		const edit = cellEdit(sheet, address, { text: 'Товар', sizePt: '10,5', italic: 'true', leftBorder: '0' });
		assert.deepEqual(edit, {
			...address, text: 'Товар', parameter: true, format: { sizePt: 10.5, italic: true, leftBorder: 0 },
		});
	});

	test('оформление пустой ячейки не добавляет в неё текст', () => {
		const address = { row: 22, column: 4 };
		const edit = cellEdit(sheet, address, { bold: 'true' });
		assert.deepEqual(edit, { ...address, format: { bold: true } });
		assert.throws(() => cellEdit(sheet, address, { sizePt: '-1' }), /размер шрифта/);
	});

	test('на поддержке показывает причину запрета и оставляет лист только для просмотра', () => {
		const locked = renderSpreadsheetHtml(sheet, 'Накладная', 'nonce', webviewDir, version, readonlyReason);
		assert.match(locked, /<strong>Объект на поддержке поставщика/);
		assert.match(locked, /class="warning-next">Включите возможность изменения/);
		assert.match(locked, />Организация:<\/td>/);
		assert.match(locked, /data-area="/);
		assert.doesNotMatch(locked, /<td [^>]*data-edit=/);
	});

	test('общая рамка задаёт все четыре стороны, включая линию с индексом ноль', () => {
		const borders = JSON.parse(fs.readFileSync(fixturePath('spreadsheet', 'border.json'), 'utf8')) as SpreadsheetDto;
		const page = renderSpreadsheetHtml(borders, 'Ответы', 'nonce', webviewDir, version);
		for (const [name, width] of [['ИмяРаздела', 2], ['ФормулировкаВопроса', 1]]) {
			const cell = page.match(new RegExp('<td [^>]*data-text="' + name + '"'))?.[0];
			assert.ok(cell);
			for (const side of ['left', 'top', 'right', 'bottom']) {
				assert.ok(cell.includes('border-' + side + ':' + width + 'px solid'));
			}
		}
	});

	test('встроенный лист сохраняет толщину общей рамки из формата ячейки', () => {
		const borders = JSON.parse(fs.readFileSync(fixturePath('spreadsheet', 'border.json'), 'utf8')) as SpreadsheetDto;
		const page = renderEmbeddedSpreadsheet(borders);
		const style = page.match(/<td [^>]*data-sheet-style="([^"]*)"[^>]*>&#60;ИмяРаздела&#62;<\/td>/)?.[1];
		assert.ok(style);
		for (const side of ['left', 'top', 'right', 'bottom']) {
			assert.match(style, new RegExp(`(?:^|;)border-${side}:2px solid `));
		}
		assert.doesNotMatch(style, /(?:^|;)border:/);
	});

	test('позволяет повторно заполнить очищенную ячейку', () => {
		assert.ok(html.includes(`"version":"${version}"`));
		assert.match(html, /data-edit="1" data-src-row="22" data-src-col="1" data-text=""/);
		assert.doesNotMatch(html, /data-src-row="22" data-src-col="4"/);
	});

	test('в строке накладной остаются номер, товар и количество в своих колонках', () => {
		assert.match(html, /data-src-row="16" data-src-col="1" data-text="НомерСтроки"/);
		assert.match(html, /data-src-row="16" data-src-col="2" data-text="Номенклатура" data-parameter="1"/);
		assert.match(html, /border-right:2px solid #222[^>]*colspan="2"[^>]*data-src-row="16" data-src-col="3" data-text="Количество"/);
	});
});
