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
} from '../../features/testing/vanessaSession';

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
			assert.strictEqual(launch.vanessaSettings, path.join(outDir, VANESSA_SESSION_DIR, 'VAParams.json'));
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

		test('заданные для сеанса обработка и настройки остаются за vanessa-runner', async () => {
			const launch = await prepareVanessaSession(
				profile({ vanessasettings: './tools/VAParams.json' }, { 'vanessa-path': './va.epf', start: { vanessasettings: './tools/own.json' } }),
				{}, root, root
			);
			assert.deepStrictEqual(launch, {});
			const fromEnv = await prepareVanessaSession(profile({}), { VRUNNER_VANESSA_AUTOMATION_PATH: './va.epf' }, root, root);
			assert.deepStrictEqual(fromEnv, {});
		});
	});

	test('отчёт пишется по настройкам сеанса, без них по настройкам проекта', () => {
		const projectOnly = { vrunner: { test: { vanessa: { vanessasettings: './tools/VAParams.json' } } } };
		assert.strictEqual(sessionReportSettings(projectOnly), './tools/VAParams.json');
		const own = { vrunner: { test: { ...projectOnly.vrunner.test, 'vanessa-mcp': { start: { vanessasettings: './tools/VAParams.session.json' } } } } };
		assert.strictEqual(sessionReportSettings(own), './tools/VAParams.session.json');
	});
});
