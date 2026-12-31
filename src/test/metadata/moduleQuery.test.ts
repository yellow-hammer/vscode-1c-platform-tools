import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { moduleQueryAt, moduleQueryLiteral } from '../../features/metadata/moduleQuery';
import { fixturePath } from '../fixtures/helpers/fixturePath';

suite('конструктор в модуле', () => {
	test('запросы БСП сохраняют кавычки, отступы и границы BSL', () => {
		const { queries } = JSON.parse(fs.readFileSync(fixturePath('dcs', 'queries-ssl31.json'), 'utf8')) as { queries: { text: string }[] };
		let checked = 0;
		for (const { text } of queries) {
			if (!/^\s*выбрать\s/iu.test(text)) { continue; }
			const raw = '"' + text.replaceAll('"', '""').replace(/\r?\n/g, '\r\n\t|') + '"';
			const left = '// "Пример"\r\n\tЗапрос.Текст = ';
			const source = left + raw + '; // комментарий';
			const query = moduleQueryAt(source, left.length + Math.floor(raw.length / 2));
			assert.ok(query);
			assert.equal(query.text, text.replace(/\r\n/g, '\n'));
			assert.equal(source.slice(query.start, query.end), raw);
			assert.equal(moduleQueryLiteral(query, query.text), raw);
			assert.equal(moduleQueryAt(source, query.end - 1)?.caret, query.text.length);
			checked++;
		}
		assert.ok(checked > 0);
	});

	test('точечная правка, вставка и удаление сохраняют разные отступы строк', () => {
		const raw = '"\r\n\t|ВЫБРАТЬ\r\n\t|\tПоле\r\n    |ИЗ\r\n    |\tТаблица"';
		const query = moduleQueryAt(raw, raw.indexOf('Поле'))!;
		assert.equal(moduleQueryLiteral(query, query.text), raw);
		assert.equal(moduleQueryLiteral(query, query.text.replace('Поле', 'Другое')), raw.replace('Поле', 'Другое'));
		assert.equal(moduleQueryLiteral(query, query.text.replace('Поле', 'Поле,\n\tНовое')), raw.replace('Поле', 'Поле,\r\n\t|\tНовое'));
		assert.equal(moduleQueryLiteral(query, query.text.replace('\tПоле\n', '')), raw.replace('\t|\tПоле\r\n', ''));
	});

	test('вставка поля и правка условия сохраняют разделители между ними', () => {
		const raw = '"ВЫБРАТЬ\r\n\t|\tКод\n    |ИЗ\r\n  |\tТаблица\r\n\t|ГДЕ Код = 1"';
		const query = moduleQueryAt(raw, raw.indexOf('Код'))!;
		const after = query.text.replace('Код\n', 'Код,\n\tИмя\n').replace('= 1', '= 2');
		const result = raw.replace('Код\n', 'Код,\r\n\t|\tИмя\n').replace('= 1', '= 2');
		assert.equal(moduleQueryLiteral(query, after), result);
		assert.equal(moduleQueryLiteral(moduleQueryAt(result, result.indexOf('Имя'))!, query.text), raw);
	});

	test('обрабатывает только строку под курсором, без комментариев и склейки', () => {
		const source = '// "SELECT 0"\nA = "Строка"; B = "SELECT ""X"""; C = "ВЫБРАТЬ 2";';
		for (const value of ['SELECT 0', 'Строка', 'B =']) {
			assert.equal(moduleQueryAt(source, source.indexOf(value)), undefined);
		}
		assert.equal(moduleQueryAt(source, source.indexOf('X'))?.text, 'SELECT "X"');
		assert.equal(moduleQueryAt(source, source.indexOf('2'))?.text, 'ВЫБРАТЬ 2');
		for (const value of ['"SELECT 1" + T', 'T + "SELECT 1"', 'T + // x\n"SELECT 1"', '"SELECT 1" // x\n + T', '"SELECT 1']) {
			assert.equal(moduleQueryAt(value, value.indexOf('SELECT')), undefined);
		}
	});
});
