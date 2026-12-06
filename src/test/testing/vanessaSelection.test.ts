import * as assert from 'node:assert';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { singlePathForSelection, VanessaAdapter } from '../../features/testing/adapters/vanessaAdapter';
import { runsVanessaAutomation } from '../../features/testing/vanessaSession';
import type { VRunnerManager } from '../../shared/vrunnerManager';
import { parseVRunnerVersion } from '../../shared/vrunnerVersion';
import { V3CliAdapter } from '../../shared/vrunnerCli/v3Adapter';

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
	test('два выбранных сценария в сеансе дают два адресных прогона', async () => {
		const cli = new V3CliAdapter();
		const vrunner: Pick<VRunnerManager, 'getWorkspaceRoot' | 'getVRunnerVersion' | 'readActiveSettings' | 'planIntent' | 'planIntents' | 'runOnThisMachine'> = {
			getWorkspaceRoot: () => root,
			getVRunnerVersion: async () => parseVRunnerVersion('3.1.0'),
			readActiveSettings: async () => ({ settings: {}, schema: 'v3' }),
			planIntent: async (intent) => cli.plan(intent),
			planIntents: async (intents) => intents.flatMap((intent) => cli.plan(intent)),
			runOnThisMachine: (action) => action(),
		};
		const fileUri = catalogs[0];
		const plan = await new VanessaAdapter(vrunner as VRunnerManager).buildRunPlan({
			fileUri, session: true, caseNames: ['Открыть список', 'Закрыть форму'],
		}, '');
		assert.deepStrictEqual(plan.sessionControl, {
			status: ['test', 'vanessa-mcp', 'status'], stop: ['test', 'vanessa-mcp', 'stop'],
		});
		assert.deepStrictEqual([plan.args, ...(plan.additionalArgs ?? [])], [
			['test', 'vanessa-mcp', 'run', '--feature-path', fileUri.fsPath, '--scenario', 'Открыть список', '--no-wait'],
			['test', 'vanessa-mcp', 'run', '--feature-path', fileUri.fsPath, '--scenario', 'Закрыть форму', '--no-wait'],
		]);
	});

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
