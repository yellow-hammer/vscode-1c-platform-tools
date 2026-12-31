import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { INFOBASE_BUSY } from '../../commands/baseCommand';
import { PipelineCommands } from '../../commands/pipelineCommands';
import { TestCommands } from '../../commands/testCommands';
import type { CommandExecutionOptions } from '../../shared/commandExecutionTypes';
import { registerInfobaseHolder } from '../../shared/exclusiveInfobase';
import { VRunnerManager } from '../../shared/vrunnerManager';
import { parseVRunnerVersion } from '../../shared/vrunnerVersion';
import { runWithProject } from '../../shared/workspaceProjects';
import { fixturePath } from '../fixtures/helpers/fixturePath';

const COMMAND = '1c-platform-tools.syntaxCheck.run';
const RUNNER_FAILURE = readFileSync(fixturePath('syntax-check', 'unknown-format.txt'), 'utf8').trim();

suite('Синтаксический контроль с ожиданием результата', () => {
	let root: string;
	let report: string;
	const holders: { dispose(): void }[] = [];

	setup(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-syntax-'));
		report = path.join(root, 'build', 'junit.xml');
		await fs.mkdir(path.dirname(report));
		const runner = VRunnerManager.getInstance();
		mock.method(runner, 'getVRunnerVersion', async () => parseVRunnerVersion('3.1.0'));
		mock.method(runner, 'shouldUseDocker', async () => true);
		mock.method(runner, 'ensureProfileSettingsFile', async () => true);
		mock.method(runner, 'readActiveSettings', async () => ({
			settings: { vrunner: { validate: { 'syntax-check': { 'report-format': ['junit'], 'report-path': 'build/junit.xml' } } } },
			schema: 'v3',
		}));
		mock.method(runner, 'executeVRunner', async () => ({ success: false, exitCode: 1, stdout: RUNNER_FAILURE, stderr: '' }));
	});

	teardown(async () => {
		holders.splice(0).forEach((holder) => holder.dispose());
		mock.restoreAll();
		await fs.rm(root, { force: true, recursive: true });
	});

	async function writeReport(time: Date): Promise<void> {
		await fs.copyFile(fixturePath('syntax-check', 'junit.xml'), report);
		await fs.utimes(report, time, time);
	}

	function holdInfobase(): void {
		mock.method(vscode.window, 'showErrorMessage', async () => undefined);
		holders.push(registerInfobaseHolder({
			label: 'Автономный сервер',
			heldInfobase: () => path.join(root, 'build', 'ib'),
			release: async () => false,
			restore: async () => undefined,
		}));
	}

	const runCommand = (opts?: CommandExecutionOptions) =>
		new TestCommands(undefined, {} as ConstructorParameters<typeof TestCommands>[1]).runSyntaxCheck(opts);

	const check = () => runWithProject(root, async () => {
		const result = await runCommand({ wait: true });
		assert.ok(result);
		return result;
	});

	test('база занята: ошибок прошлого отчёта в ответе нет, причина отказа на месте', async () => {
		await writeReport(new Date(0));
		holdInfobase();
		const result = await check();
		assert.equal(result.success, false);
		assert.equal(result.errors, undefined);
		assert.equal(result.stderr, INFOBASE_BUSY);
		assert.match(result.stdout, /ожидался: .*build[\\/]junit\.xml\); список ошибок неизвестен/);
	});

	test('раннер упал, отчёта нет: пояснение стоит перед его выводом', async () => {
		const result = await check();
		assert.equal(result.errors, undefined);
		assert.match(result.stdout.split('\n')[0], /список ошибок неизвестен/);
		assert.ok(result.stdout.endsWith(RUNNER_FAILURE), result.stdout);
	});

	test('отчёт записан этой проверкой: ошибки возвращаются без пояснения', async () => {
		mock.method(VRunnerManager.getInstance(), 'executeVRunner', async () => {
			// Время записи файла бывает на доли миллисекунды меньше Date.now()
			await writeReport(new Date(Date.now() + 1000));
			return { success: false, exitCode: 1, stdout: '', stderr: '' };
		});
		const result = await check();
		assert.deepEqual(result.errors?.map((error) => error.metadataPath), ['ОбщийМодуль.ОбщийМодуль1.Модуль']);
		assert.doesNotMatch(result.stdout, /список ошибок неизвестен/);
	});

	test('шаг пайплайна называет причину сбоя', async () => {
		await fs.mkdir(path.join(root, '.1cpt'));
		await fs.writeFile(path.join(root, '.1cpt', 'pipelines.json'), JSON.stringify({
			version: 2,
			pipelines: [{ id: 'p', name: 'P', nodes: [{ id: 'check', type: 'command', command: COMMAND }], edges: [] }],
		}));
		mock.method(vscode.commands, 'executeCommand', async (command: string, opts?: CommandExecutionOptions) =>
			command === COMMAND ? runCommand(opts) : undefined);
		const runPipeline = () => runWithProject(root, () =>
			new PipelineCommands().run({ projectPath: root, pipeline: 'p', wait: true }));

		const failed = await runPipeline();
		assert.ok(failed?.stderr.endsWith(RUNNER_FAILURE), failed?.stderr);

		holdInfobase();
		const refused = await runPipeline();
		assert.ok(refused?.stderr.endsWith(INFOBASE_BUSY), refused?.stderr);
	});
});
