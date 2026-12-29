import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { mock } from 'node:test';
import { TestCommands } from '../../commands/testCommands';
import { VRunnerManager } from '../../shared/vrunnerManager';
import { parseVRunnerVersion } from '../../shared/vrunnerVersion';
import { runWithProject } from '../../shared/workspaceProjects';

/** Отчёт vrunner syntax-check с одной ошибкой. */
const REPORT = `<?xml version="1.0" encoding="utf-8"?>
<testsuites name="CheckConfig.base" tests="1" failures="1">
	<testsuite name="CheckConfig.base">
		<testcase classname="CheckConfig.base.Ошибка" name="HTTPСервис.Биллинг.Модуль">
			<failure type="ERROR" message="Возможно ошибочный метод: &quot;УдалитьЗапись&quot;"/>
		</testcase>
	</testsuite>
</testsuites>`;

const BUSY = { success: false, exitCode: 1, stdout: '', stderr: 'База заблокирована' };

suite('Синтаксический контроль с ожиданием результата', () => {
	let root: string;
	let report: string;
	let run: () => Promise<typeof BUSY>;

	setup(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-syntax-'));
		report = path.join(root, 'build', 'junit.xml');
		await fs.mkdir(path.dirname(report));
		const runner = VRunnerManager.getInstance();
		mock.method(runner, 'getVRunnerVersion', async () => parseVRunnerVersion('2.6.0'));
		mock.method(runner, 'shouldUseDocker', async () => true);
		mock.method(runner, 'ensureProfileSettingsFile', async () => true);
		mock.method(runner, 'getIbConnectionParam', async () => []);
		mock.method(runner, 'getConfiguredIbConnection', async () => undefined);
		mock.method(runner, 'getActiveEnvOverrideArgs', () => []);
		mock.method(runner, 'getActiveSettingsParamIfExists', () => []);
		mock.method(runner, 'readActiveSettings', async () => ({
			settings: { 'syntax-check': { '--junitpath': 'build/junit.xml' } }, schema: 'v2',
		}));
		mock.method(runner, 'executeVRunner', () => run());
	});

	teardown(async () => {
		mock.restoreAll();
		await fs.rm(root, { force: true, recursive: true });
	});

	const check = () => runWithProject(root, async () => {
		const commands = new TestCommands(undefined, {} as ConstructorParameters<typeof TestCommands>[1]);
		const result = await commands.runSyntaxCheck({ wait: true });
		assert.ok(result);
		return result;
	});

	test('проверка не запустилась: ошибок прошлого отчёта в ответе нет, причина названа', async () => {
		await fs.writeFile(report, REPORT);
		const yesterday = new Date(Date.now() - 86_400_000);
		await fs.utimes(report, yesterday, yesterday);
		run = async () => BUSY;
		const result = await check();
		assert.equal(result.success, false);
		assert.equal(result.errors, undefined);
		assert.match(result.stderr, /База заблокирована/);
		assert.match(result.stderr, /не обновился/);
		assert.match(result.stderr, /ожидался: .*build[\\/]junit\.xml/);
	});

	test('отчёта нет: пустой список ошибок пояснён', async () => {
		run = async () => BUSY;
		const result = await check();
		assert.equal(result.errors, undefined);
		assert.match(result.stderr, /список ошибок неизвестен/);
	});

	test('отчёт записан этой проверкой: ошибки возвращаются без пояснения', async () => {
		run = async () => {
			await fs.writeFile(report, REPORT);
			return { ...BUSY, stderr: '' };
		};
		const result = await check();
		assert.deepEqual(result.errors?.map((error) => error.metadataPath), ['HTTPСервис.Биллинг.Модуль']);
		assert.equal(result.stderr, '');
	});
});
