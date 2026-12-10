/**
 * Показ табличного документа из ответа md-sparrow.
 * Запуск: npm run compile && node --test out/test/spreadsheet/spreadsheetHtml.node.js
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { renderSpreadsheetHtml, type SpreadsheetDto } from '../../features/spreadsheet/spreadsheetHtml';
import { fixturePath } from '../fixtures/helpers/fixturePath';

const webviewDir = path.resolve(__dirname, '../../../resources/webview');
const sheet = JSON.parse(
	fs.readFileSync(path.resolve(__dirname, '../../../src/test/spreadsheet/sheet.json'), 'utf8')
) as SpreadsheetDto;
const border = JSON.parse(fs.readFileSync(fixturePath('spreadsheet', 'border.json'), 'utf8')) as SpreadsheetDto;

/** Рамки ячеек листа по номеру колонки: только объявления border-*. */
function cellBorders(html: string): Record<string, string> {
	const out: Record<string, string> = {};
	for (const match of html.matchAll(/<td data-col="(\d+)" style="([^"]*)"/g)) {
		out[match[1]] = match[2].split(';').filter((part) => part.startsWith('border-')).join(';');
	}
	return out;
}

describe('табличный документ', () => {
	test('показывает текст, параметр и область', () => {
		const html = renderSpreadsheetHtml(sheet, 'Накладная', 'nonce', webviewDir);
		assert.match(html, /Накладная/);
		assert.match(html, /class="param"[^>]*>&#60;Организация&#62;/);
		assert.match(html, /<nav class="areas">/);
		assert.match(html, /<nav class="areas-top">/);
		assert.match(html, /Заголовок/);
		assert.match(html, /Колонка/);
		assert.match(html, /border-bottom:1px solid #222/);
		assert.match(html, /border-right:1px solid #222/);
		assert.doesNotMatch(html, /<h1>/);
		assert.equal(html.split('<thead>').length - 1, 1);
		assert.match(html, /nonce-nonce/);
	});
});

describe('рамки табличного документа', () => {
	test('фикстура: формат с рамкой border и формат со своими сторонами', () => {
		const [all, own] = border.formats ?? [];
		assert.equal(all?.border, 1);
		assert.deepEqual([all?.leftBorder, all?.topBorder, all?.rightBorder, all?.bottomBorder], [undefined, undefined, undefined, undefined]);
		assert.equal(own?.border, undefined);
		assert.deepEqual([own?.leftBorder, own?.topBorder, own?.rightBorder, own?.bottomBorder], [0, undefined, undefined, 1]);
	});

	test('рамку border ставит на все стороны, рамки сторон только на свои стороны', () => {
		const html = renderSpreadsheetHtml(border, 'Рамки', 'nonce', webviewDir);
		assert.deepEqual(cellBorders(html), {
			'0': 'border-left:2px solid #222;border-top:2px solid #222;border-right:2px solid #222;border-bottom:2px solid #222',
			'1': 'border-left:1px solid #222;border-bottom:2px solid #222',
		});
	});
});
