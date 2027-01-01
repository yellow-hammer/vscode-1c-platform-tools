import * as assert from 'node:assert';
import * as fs from 'node:fs/promises';
import { parseFeatureFile } from '../../features/testing/parsers/featureParser';
import { fixturePath } from '../fixtures/helpers/fixturePath';

suite('featureParser', () => {
	test('разбирает русский feature-файл с функционалом и сценариями', () => {
		const content = [
			'# language: ru',
			'',
			'Функционал: Проверка справочников',
			'',
			'Контекст:',
			'\tДано Я запускаю сценарий открытия TestClient',
			'',
			'Сценарий: Создание элемента справочника',
			'\tКогда Я нажимаю кнопку "Создать"',
			'',
			'Сценарий: Удаление элемента справочника',
			'\tКогда Я нажимаю кнопку "Удалить"'
		].join('\n');

		const result = parseFeatureFile(content);
		assert.ok(result, 'Файл должен быть распознан');
		assert.strictEqual(result.label, 'Проверка справочников');
		assert.strictEqual(result.labelLine, 2);
		assert.strictEqual(result.cases.length, 2);
		assert.strictEqual(result.cases[0].name, 'Создание элемента справочника');
		assert.strictEqual(result.cases[0].line, 7);
		assert.strictEqual(result.cases[1].name, 'Удаление элемента справочника');
		assert.strictEqual(result.cases[1].line, 10);
	});

	test('разбирает английский feature-файл со Scenario Outline', () => {
		const content = [
			'Feature: Catalog checks',
			'',
			'Scenario: Create item',
			'\tWhen I click "Create"',
			'',
			'Scenario Outline: Parameterized check',
			'\tWhen I enter <value>',
			'',
			'Examples:',
			'\t| value |',
			'\t| 1     |'
		].join('\n');

		const result = parseFeatureFile(content);
		assert.ok(result);
		assert.strictEqual(result.label, 'Catalog checks');
		assert.strictEqual(result.cases.length, 2);
		assert.strictEqual(result.cases[1].name, 'Parameterized check');
		assert.strictEqual(result.cases[1].line, 5);
	});

	const parseFixture = async (name: string) => {
		const text = await fs.readFile(fixturePath('gherkin', name), 'utf8');
		return parseFeatureFile(text)?.cases;
	};

	test('теги таблицы примеров и комментария не попадают к сценариям', async () => {
		assert.deepStrictEqual(await parseFixture('examples-ru.feature'), [
			{ name: 'Ввод', line: 5, tags: ['smoke', 'sales'] },
			{ name: 'Проверка', line: 13, tags: ['sales'] },
		]);
	});

	test('Examples и Scenarios забирают свои теги, решётка внутри тега сохраняется', async () => {
		assert.deepStrictEqual(await parseFixture('examples-en.feature'), [
			{ name: 'First', line: 2, tags: undefined },
			{ name: 'Second', line: 10, tags: undefined },
			{ name: 'Last', line: 19, tags: ['issue#42'] },
		]);
	});

	test('в многострочных параметрах заголовки и теги остаются текстом до парного разделителя', async () => {
		assert.deepStrictEqual(await parseFixture('docstrings.feature'), [
			{ name: 'Первый', line: 3, tags: undefined },
			{ name: 'Второй', line: 11, tags: undefined },
			{ name: 'Третий', line: 19, tags: undefined },
		]);
	});

	test('учитывает BOM и CRLF', () => {
		const content = '﻿# language: ru\r\nФункционал: С BOM\r\n\r\nСценарий: Первый\r\n';
		const result = parseFeatureFile(content);
		assert.ok(result);
		assert.strictEqual(result.label, 'С BOM');
		assert.strictEqual(result.cases.length, 1);
		assert.strictEqual(result.cases[0].line, 3);
	});

	test('привязывает теги к следующему сценарию', () => {
		const content = [
			'Функционал: Теги',
			'',
			'@smoke @tree',
			'Сценарий: С тегами',
			'',
			'Сценарий: Без тегов'
		].join('\n');

		const result = parseFeatureFile(content);
		assert.ok(result);
		assert.deepStrictEqual(result.cases[0].tags, ['smoke', 'tree']);
		assert.strictEqual(result.cases[1].tags, undefined);
	});

	test('теги функционала достаются всем его сценариям без повторов', () => {
		const content = [
			'@smoke @sales',
			'Функционал: Заказы',
			'',
			'@fast @smoke',
			'Сценарий: Первый',
			'',
			'Сценарий: Второй'
		].join('\n');

		const result = parseFeatureFile(content);
		assert.ok(result);
		assert.deepStrictEqual(result.cases[0].tags, ['fast', 'smoke', 'sales']);
		assert.deepStrictEqual(result.cases[1].tags, ['smoke', 'sales']);
	});

	test('различает Сценарий и Структура сценария', () => {
		const content = [
			'Функционал: Структуры',
			'',
			'Структура сценария: Параметризованный',
			'\tКогда Я ввожу <значение>'
		].join('\n');

		const result = parseFeatureFile(content);
		assert.ok(result);
		assert.strictEqual(result.cases.length, 1);
		assert.strictEqual(result.cases[0].name, 'Параметризованный');
	});

	test('возвращает undefined для файла без функционала и сценариев', () => {
		assert.strictEqual(parseFeatureFile('# просто комментарий\n\n'), undefined);
		assert.strictEqual(parseFeatureFile(''), undefined);
	});

	test('файл с функционалом без сценариев распознаётся', () => {
		const result = parseFeatureFile('Функционал: Пустой\n');
		assert.ok(result);
		assert.strictEqual(result.cases.length, 0);
	});
});
