import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
	VANESSA_SESSION_DIR,
	parseSessionOutput,
	prepareVanessaSession,
	sessionReportSettings,
	sessionSettingsDocument,
	vanessaSessionEndpoint,
} from '../../features/testing/vanessaSession';
import { isVanessaManager } from '../../features/testing/vanessaManagerProcess';
import { vanessaProfileIdentity } from '../../features/testing/vanessaSessionControls';
import { TestCommands } from '../../commands/testCommands';
import { parseVRunnerVersion } from '../../shared/vrunnerVersion';
import { testingVRunner } from '../fixtures/helpers/testingVRunner';

function fixturePath(name: string): string {
	let dir = __dirname;
	for (let i = 0; i < 10; i++) {
		if (fs.existsSync(path.join(dir, 'package.json'))) {
			return path.join(dir, 'src', 'test', 'fixtures', 'vanessa-session', name);
		}
		dir = path.dirname(dir);
	}
	throw new Error(`Не найден корень проекта при поиске ${name}`);
}

function fixture(name: string): string {
	return fs.readFileSync(fixturePath(name), 'utf8');
}

suite('vanessa: ответ сеанса', () => {
	test('упавший прогон: JSON до строки ошибки', () => {
		const data = parseSessionOutput(fixture('run-failed.txt')) as {
			runId: string;
			results: { status: string; failedStep: { lineNumber: number; error: { message: string } } };
		};
		assert.strictEqual(data.runId, 'ee44af55-f5ee-42ad-9553-72f453b03f4a');
		assert.strictEqual(data.results.status, 'failed');
		assert.strictEqual(data.results.failedStep.lineNumber, 15);
		assert.ok(data.results.failedStep.error.message.includes('Клиент тестирования не подключен'));
	});

	test('успешный прогон сценария', () => {
		const data = parseSessionOutput(fixture('run-passed.txt')) as { results: { scenarioName: string; status: string } };
		assert.strictEqual(data.results.scenarioName, 'Открытие списка валют');
		assert.strictEqual(data.results.status, 'success');
	});

	test('без ответа в выводе', () => {
		assert.strictEqual(parseSessionOutput('ОШИБКА - Vanessa Automation не ответила'), undefined);
	});
});

suite('vanessa: настройки сеанса', () => {
	test('менеджер принадлежит проекту, профилю и ИБ, относительные пути профиля равнозначны', () => {
		const runner = testingVRunner();
		const root = path.resolve('project');
		const current = vanessaProfileIdentity(root, runner, {});
		assert.strictEqual(vanessaProfileIdentity(root, runner, {}, { settingsFile: './autumn-properties.json' }), current);
		assert.notStrictEqual(vanessaProfileIdentity(root, runner, {}, { settingsFile: 'other.json' }), current);
		assert.notStrictEqual(vanessaProfileIdentity(root, runner, {}, { ibConnection: '/Fother' }), current);
		assert.notStrictEqual(vanessaProfileIdentity(path.resolve('other'), runner, {}, {
			settingsFile: path.join(root, 'autumn-properties.json'),
		}), current);
	});

	test('при любом wait отказ возвращается агенту без запуска менеджера или подмены сценария файлом', async () => {
		const commands = new TestCommands(undefined, {
			observeVanessaRun: async () => assert.fail('Прогон не принят'),
			runYaxunitSession: async () => assert.fail('Запуск YAxUnit не ожидался')
		});
		Object.defineProperty(commands, 'vrunner', { value: testingVRunner({
			getWorkspaceRoot: () => path.dirname(fixturePath('VAParams.json')),
			getVRunnerVersion: async () => parseVRunnerVersion('3.1.0'),
			usesVanessaRunner: () => true,
			getOutPath: () => 'build/out',
		}) });
		let starts = 0;
		commands.startVanessaSession = async () => { starts++; };
		for (const wait of [false, true]) {
			const opts = { wait, featurePath: 'features/Справочники/Валюты.feature' };
			const blank = await commands.runVanessaSession({ ...opts, scenario: '  ' });
			assert.ok(blank && !blank.success && blank.stderr.includes('scenario'));
			for (const result of [await commands.runVanessaSession(opts), await commands.vanessaSessionStatus({ wait }),
				await commands.stopVanessaSession({ wait })]) {
				assert.ok(result && !result.success && result.stderr.includes('нет готового сеанса'));
			}
			const stop = await commands.stopVanessaSession({ wait, runId: '  ' });
			assert.ok(stop && !stop.success && stop.stderr.includes('runId'));
		}
		assert.strictEqual(starts, 0);
	});

	test('адрес MCP следует настройкам запуска, общим настройкам и окружению', () => {
		const env = { VRUNNER_VANESSA_MCP_PORT: '12500' };
		assert.strictEqual(vanessaSessionEndpoint({}, env), 'http://localhost:12500/mcp');
		const settings = { vrunner: { 'mcp-host': '127.0.0.1', test: { 'vanessa-mcp': { start: { 'mcp-port': 13000 } } } } };
		assert.strictEqual(vanessaSessionEndpoint(settings, env), 'http://127.0.0.1:13000/mcp');
	});

	test('закрытие относится к менеджеру с тем же портом и файлом настроек', () => {
		const manager = { settingsFile: path.resolve('test db', 'VAParams.json'), endpoint: 'http://localhost:9874/mcp' };
		const command = `1cv8c /C"runMcp;mcpPort=9874;VBParams=${manager.settingsFile}" /TESTMANAGER`;
		assert.ok(isVanessaManager(command, manager));
		assert.ok(isVanessaManager(command.replaceAll('"', ''), manager));
		assert.ok(!isVanessaManager(command.replace('9874', '9875'), manager));
		assert.ok(!isVanessaManager(command.replace('VAParams.json', 'VAParams.json.other'), manager));
		assert.ok(!isVanessaManager(command.replace('/TESTMANAGER', '/TESTCLIENT'), manager));
	});
	const project = {
		'ВыполнитьСценарии': true,
		'ЗавершитьРаботуСистемы': true,
		'ЗакрытьTestClientПослеЗапускаСценариев': true,
		'КаталогФич': '$workspaceRoot/features',
		'ОтчетCucumber': { 'КаталогВыгрузкиCucumberJson': '$workspaceRoot/build/out/cucumber' },
		'КаталогиБиблиотек': ['$workspaceRoot/features'],
	};

	test('сеанс не запускает сценарии и не закрывает 1С', () => {
		const result = sessionSettingsDocument(project, 'C:\\project') as Record<string, unknown>;
		assert.strictEqual(result['ВыполнитьСценарии'], false);
		assert.strictEqual(result['ЗавершитьРаботуСистемы'], false);
		assert.strictEqual(result['ЗакрытьTestClientПослеЗапускаСценариев'], false);
	});

	test('вложенные настройки и имена VA на английском отключены только в копии', () => {
		const source = { VanessaRun: true, VanessaShutdown: true, КлиентТестирования: { CloseTestClient: true } };
		const copy = sessionSettingsDocument(source, '') as typeof source;
		assert.strictEqual(copy.VanessaRun, false);
		assert.strictEqual(copy.VanessaShutdown, false);
		assert.strictEqual(copy.КлиентТестирования.CloseTestClient, false);
		assert.strictEqual(source.КлиентТестирования.CloseTestClient, true);
	});

	test('пути от корня проекта раскрыты, исходный документ не меняется', () => {
		const result = sessionSettingsDocument(project, 'C:\\project') as typeof project;
		assert.strictEqual(result['КаталогФич'], 'C:/project/features');
		assert.strictEqual(result['ОтчетCucumber']['КаталогВыгрузкиCucumberJson'], 'C:/project/build/out/cucumber');
		assert.deepStrictEqual(result['КаталогиБиблиотек'], ['C:/project/features']);
		assert.strictEqual(project['КаталогФич'], '$workspaceRoot/features');
	});

	suite('открытие сеанса в проекте', () => {
		const runner = './oscript_modules/vanessa-automation-single/vanessa-automation-single.epf';
		const profile = (vanessa: Record<string, unknown>, session?: Record<string, unknown>) => ({
			vrunner: { test: { vanessa, ...(session ? { 'vanessa-mcp': session } : {}) } },
		});
		let root: string;

		setup(() => {
			root = fs.mkdtempSync(path.join(os.tmpdir(), 'vanessa-session-'));
			fs.mkdirSync(path.join(root, 'tools'));
			fs.copyFileSync(fixturePath('VAParams.json'), path.join(root, 'tools', 'VAParams.json'));
		});

		teardown(() => {
			fs.rmSync(root, { recursive: true, force: true });
		});

		test('обработка из bddrunner-path и копия настроек проекта', async () => {
			const outDir = path.join(root, 'build', 'out');
			const launch = await prepareVanessaSession(
				profile({ 'bddrunner-path': runner, vanessasettings: './tools/VAParams.json' }), {}, root, outDir
			);
			assert.strictEqual(launch.vanessaPath, runner);
			assert.ok(launch.vanessaSettings);
			assert.strictEqual(path.dirname(path.dirname(launch.vanessaSettings)), path.join(outDir, VANESSA_SESSION_DIR));
			const other = await prepareVanessaSession(profile({ 'bddrunner-path': runner, vanessasettings: './tools/VAParams.json' }),
				{}, root, outDir, undefined, 'другая ИБ');
			assert.notEqual(other.vanessaSettings, launch.vanessaSettings);
			const written = JSON.parse(fs.readFileSync(launch.vanessaSettings, 'utf8')) as Record<string, unknown>;
			assert.strictEqual(written['ВыполнитьСценарии'], false);
			assert.strictEqual(written['ЗавершитьРаботуСистемы'], false);
			assert.strictEqual(written['КаталогФич'], `${root.replace(/\\/g, '/')}/features`);
		});

		test('bddRunner.epf из Vanessa-ADD сеанс не открывает', async () => {
			await assert.rejects(
				prepareVanessaSession(profile({ 'bddrunner-path': './oscript_modules/add/bddRunner.epf' }), {}, root, root),
				/Vanessa Automation/
			);
		});

		test('настройки сеанса имеют приоритет и получают проверяемый путь даже без файла в профиле', async () => {
			fs.writeFileSync(path.join(root, 'tools', 'own.json'), '{"КаталогФич":"свой"}');
			const launch = await prepareVanessaSession(
				profile({ vanessasettings: './tools/VAParams.json' }, { 'vanessa-path': './va.epf', start: { vanessasettings: './tools/own.json' } }),
				{}, root, root
			);
			assert.equal(launch.vanessaPath, undefined);
			assert.ok(launch.vanessaSettings);
			assert.equal(JSON.parse(fs.readFileSync(launch.vanessaSettings, 'utf8')).КаталогФич, 'свой');
			const fromEnv = await prepareVanessaSession(profile({}), { VRUNNER_VANESSA_AUTOMATION_PATH: './va.epf' }, root, root);
			assert.equal(fromEnv.vanessaPath, undefined);
			assert.ok(fromEnv.vanessaSettings && fs.existsSync(fromEnv.vanessaSettings));
		});
	});

	test('отчёт пишется по настройкам сеанса, без них по настройкам проекта', () => {
		const projectOnly = { vrunner: { test: { vanessa: { vanessasettings: './tools/VAParams.json' } } } };
		assert.strictEqual(sessionReportSettings(projectOnly), './tools/VAParams.json');
		const own = { vrunner: { test: { ...projectOnly.vrunner.test, 'vanessa-mcp': { start: { vanessasettings: './tools/VAParams.session.json' } } } } };
		assert.strictEqual(sessionReportSettings(own), './tools/VAParams.session.json');
	});
});
