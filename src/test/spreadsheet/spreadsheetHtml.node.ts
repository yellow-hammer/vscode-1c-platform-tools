/**
 * Показ табличного документа из ответа md-sparrow.
 * Запуск: npm run compile && node --test out/test/spreadsheet/spreadsheetHtml.node.js
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { renderSpreadsheetHtml, spreadsheetWebviewDir, type SpreadsheetDto } from '../../features/spreadsheet/spreadsheetHtml';
import { fixturePath } from '../fixtures/helpers/fixturePath';

const webviewDir = spreadsheetWebviewDir(path.resolve(fixturePath(), '../../..'));
const { sheet, version } = JSON.parse(
	fs.readFileSync(fixturePath('spreadsheet', 'invoice.json'), 'utf8')
) as { sheet: SpreadsheetDto; version: string };

describe('табличный документ', () => {
	const html = renderSpreadsheetHtml(sheet, 'Накладная', 'nonce', webviewDir, version);

	test('показывает текст, параметр и области', () => {
		assert.match(html, /<colgroup><col [^>]+><col style="width:24px">/);
		assert.match(html, />Организация:<\/td>/);
		assert.match(html, /class="param"[^>]*>&#60;ОрганизацияПредставление&#62;/);
		assert.match(html, /<nav class="areas">/);
		assert.match(html, /<nav class="areas-top">/);
		assert.match(html, /Заголовок/);
		assert.match(html, /Товар/);
		assert.match(html, /border-bottom:1px solid #222/);
		assert.match(html, /border-right:1px solid #222/);
		assert.doesNotMatch(html, /<h1>/);
		assert.equal(html.split('<thead>').length - 1, 1);
		assert.match(html, /nonce-nonce/);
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
