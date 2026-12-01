import * as assert from 'node:assert';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { singlePathForSelection } from '../../features/testing/adapters/vanessaAdapter';
import { runsVanessaAutomation } from '../../features/testing/vanessaSession';

/** Фичи проекта: две в «Смоук», три в «Справочники» — как в ssl_3_1. */
const root = path.join('C:', 'проект', 'features');
const smoke = ['ЗапускПриложения.feature', 'ПерваяИнициализация.feature']
	.map((name) => vscode.Uri.file(path.join(root, 'Смоук', name)));
const catalogs = ['Валюты.feature', 'ДемоНоменклатура.feature', 'ПримерыПадений.feature']
	.map((name) => vscode.Uri.file(path.join(root, 'Справочники', name)));
const discovered = [...smoke, ...catalogs];

const units = (uris: vscode.Uri[]) => uris.map((fileUri) => ({ fileUri }));

suite('vanessa: состав прогона по выбору', () => {
	test('выбран весь набор — прогон без пути, одним сеансом', () => {
		assert.strictEqual(singlePathForSelection(units(discovered), discovered), '');
	});

	test('выбран каталог целиком — прогон по каталогу', () => {
		assert.strictEqual(
			singlePathForSelection(units(catalogs), discovered),
			path.dirname(catalogs[0].fsPath)
		);
	});

	test('часть каталога — одним путём не выразить', () => {
		assert.strictEqual(singlePathForSelection(units(catalogs.slice(0, 2)), discovered), undefined);
	});

	test('файлы из разных каталогов — одним путём не выразить', () => {
		assert.strictEqual(
			singlePathForSelection(units([smoke[0], catalogs[0]]), discovered),
			undefined
		);
	});

	test('один файл из каталога с единственной фичей — это весь каталог', () => {
		const single = [vscode.Uri.file(path.join(root, 'Одна', 'Единственная.feature'))];
		assert.strictEqual(
			singlePathForSelection(units(single), [...discovered, ...single]),
			path.dirname(single[0].fsPath)
		);
	});

	test('пустой список обнаруженных не выдаёт прогон всего набора', () => {
		assert.strictEqual(singlePathForSelection(units(catalogs), []), path.dirname(catalogs[0].fsPath));
	});
});

suite('vanessa: отбор сценариев', () => {
	test('обработка Vanessa Automation принимает --scenario', () => {
		assert.strictEqual(runsVanessaAutomation('./oscript_modules/vanessa-automation-single/vanessa-automation-single.epf'), true);
		assert.strictEqual(runsVanessaAutomation('C:\\tools\\VA\\vanessa-automation.epf'), true);
	});

	test('bddRunner.epf из Vanessa-ADD отбора не знает', () => {
		assert.strictEqual(runsVanessaAutomation('./oscript_modules/add/bddRunner.epf'), false);
		assert.strictEqual(runsVanessaAutomation('C:\\add\\BDDRUNNER.EPF'), false);
	});

	test('без пути vanessa-runner берёт bddRunner.epf', () => {
		assert.strictEqual(runsVanessaAutomation(undefined), false);
		assert.strictEqual(runsVanessaAutomation('  '), false);
	});
});
