import * as assert from 'node:assert';
import * as fs from 'node:fs';
import { parseJUnitXml } from '../../features/testing/parsers/junitParser';
import { fixturePath } from '../fixtures/helpers/fixturePath';

suite('junitParser', () => {
	test('разбирает отчёт с корнем testsuites', () => {
		const xml = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites>
	<testsuite name="ТестыСложения" tests="2" failures="1" time="1.5">
		<testcase classname="ТестыСложения" name="ТестДолжен_ПроверитьСложение" time="0.5"/>
		<testcase classname="ТестыСложения" name="ТестДолжен_Упасть" time="1.0">
			<failure message="Ожидали 4, получили 5">Подробности падения
со второй строкой</failure>
		</testcase>
	</testsuite>
</testsuites>`;

		const cases = parseJUnitXml(xml);
		assert.strictEqual(cases.length, 2);
		assert.strictEqual(cases[0].status, 'passed');
		assert.strictEqual(cases[0].name, 'ТестДолжен_ПроверитьСложение');
		assert.strictEqual(cases[0].suiteName, 'ТестыСложения');
		assert.strictEqual(cases[0].timeMs, 500);
		assert.strictEqual(cases[1].status, 'failed');
		assert.strictEqual(cases[1].message, 'Ожидали 4, получили 5');
		assert.ok(cases[1].details?.includes('со второй строкой'));
	});

	test('разбирает отчёт с одиночным корнем testsuite', () => {
		const xml = `<testsuite name="Один">
	<testcase classname="Один" name="Тест1"/>
</testsuite>`;

		const cases = parseJUnitXml(xml);
		assert.strictEqual(cases.length, 1);
		assert.strictEqual(cases[0].status, 'passed');
	});

	test('распознаёт error и skipped', () => {
		const xml = `<testsuites>
	<testsuite name="S">
		<testcase name="С ошибкой"><error message="Исключение"/></testcase>
		<testcase name="Пропущен"><skipped/></testcase>
	</testsuite>
</testsuites>`;

		const cases = parseJUnitXml(xml);
		assert.strictEqual(cases[0].status, 'error');
		assert.strictEqual(cases[0].message, 'Исключение');
		assert.strictEqual(cases[1].status, 'skipped');
	});

	test('раскрывает переносы строк, записанные числовыми сущностями', () => {
		const [first, second] = parseJUnitXml(`<testsuite name="S">
	<testcase name="Hex"><failure message="Ожидали: 5&#xA;Получили: 6"/></testcase>
	<testcase name="Dec"><failure message="Ожидали: 5&#10;Получили: 6">Код &amp;#10;</failure></testcase>
</testsuite>`);

		assert.strictEqual(first.message, 'Ожидали: 5\nПолучили: 6');
		assert.strictEqual(first.expected, '5');
		assert.strictEqual(second.message, 'Ожидали: 5\nПолучили: 6');
		assert.strictEqual(second.details, 'Код &#10;');
	});

	test('поддерживает CDATA и спецсимволы в сообщениях', () => {
		const xml = `<testsuite name="S">
	<testcase name="Кавычки">
		<failure message="Поле &quot;Наименование&quot; не заполнено"><![CDATA[Стек <вызовов> & детали]]></failure>
	</testcase>
</testsuite>`;

		const cases = parseJUnitXml(xml);
		assert.strictEqual(cases[0].message, 'Поле "Наименование" не заполнено');
		assert.strictEqual(cases[0].details, 'Стек <вызовов> & детали');
	});

	test('поддерживает вложенные testsuite и время с запятой', () => {
		const xml = `<testsuites>
	<testsuite name="Внешний">
		<testsuite name="Внутренний">
			<testcase name="Тест" time="0,25"/>
		</testsuite>
	</testsuite>
</testsuites>`;

		const cases = parseJUnitXml(xml);
		assert.strictEqual(cases.length, 1);
		assert.strictEqual(cases[0].suiteName, 'Внутренний');
		assert.strictEqual(cases[0].timeMs, 250);
	});

	test('извлекает expected/actual из текста падения (классический assertEquals)', () => {
		const xml = `<testsuite name="S">
	<testcase name="Сложение">
		<failure message="expected:&lt;4&gt; but was:&lt;5&gt;">Стек вызовов</failure>
	</testcase>
</testsuite>`;

		const cases = parseJUnitXml(xml);
		assert.strictEqual(cases[0].expected, '4');
		assert.strictEqual(cases[0].actual, '5');
	});

	test('без распознанной пары expected/actual остаются undefined', () => {
		const xml = `<testsuite name="S">
	<testcase name="Без пары">
		<failure message="Объект не найден">детали</failure>
	</testcase>
</testsuite>`;

		const cases = parseJUnitXml(xml);
		assert.strictEqual(cases[0].expected, undefined);
		assert.strictEqual(cases[0].actual, undefined);
	});

	test('пустой testsuite даёт пустой список', () => {
		assert.deepStrictEqual(parseJUnitXml('<testsuite name="Пусто"/>'), []);
	});

	test('читает атрибут file у testcase и наследует его у набора', () => {
		const xml = `<testsuites>
	<testsuite name="Набор" file="tests/Набор.os">
		<testcase name="Свой" file="tests/Свой.os"/>
		<testcase name="Унаследованный"/>
	</testsuite>
</testsuites>`;
		const cases = parseJUnitXml(xml);
		assert.strictEqual(cases[0].file, 'tests/Свой.os', 'берётся file самого testcase');
		assert.strictEqual(cases[1].file, 'tests/Набор.os', 'наследуется file набора');
	});

	test('читает package набора: YAxUnit пишет в него имя расширения', () => {
		const cases = parseJUnitXml(fs.readFileSync(fixturePath('yaxunit', 'reports', 'test-presentation.xml'), 'utf8'));
		assert.deepStrictEqual(cases.map((testCase) => testCase.suitePackage), ['YAXUNIT', 'YAXUNIT']);
	});

	test('XML без testsuite вызывает ошибку', () => {
		assert.throws(() => parseJUnitXml('<root/>'), /testsuites\/testsuite/);
	});
});
