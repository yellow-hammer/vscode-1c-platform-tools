import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { edtDockerArgs, readEdtSettings } from '../../features/edt/edtRunner';
import type { CommandRun } from '../../shared/cancellableProcess';
import { localDockerImage } from '../../shared/dockerBuild';
import { VRunnerManager } from '../../shared/vrunnerManager';
import { runWithProject } from '../../shared/workspaceProjects';
import { writeLocalRunner } from '../fixtures/helpers/vrunnerStub';

const PROJECT = path.resolve(__dirname, '../../../src/test/fixtures/projectLayout/designer');

suite('Docker: режим проекта', () => {
	const config = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('1c-platform-tools');

	teardown(async () => {
		await config().update('docker.enabled', undefined, vscode.ConfigurationTarget.Workspace);
	});

	test('без явного образа vrunner и 1cedtcli используют локальную сборку без загрузки из реестра', async () => {
		const vrunner = VRunnerManager.getInstance();
		await config().update('docker.enabled', true, vscode.ConfigurationTarget.Workspace);
		await runWithProject(PROJECT, async () => {
			assert.strictEqual(vrunner.getDockerImage(), localDockerImage(PROJECT));
			assert.strictEqual(readEdtSettings(PROJECT).dockerImage, localDockerImage(PROJECT));
			assert.ok(vrunner.dockerProject(PROJECT, []).options.runArgs?.includes('--pull=never'));
			assert.strictEqual(vrunner.runOnThisMachine(() => vrunner.getDockerImage()), undefined);
		});
	});

	test('клиент с окном выполняется на этой машине', async () => {
		await config().update('docker.enabled', true, vscode.ConfigurationTarget.Workspace);
		const vrunner = VRunnerManager.getInstance();

		await runWithProject(PROJECT, async () => {
			assert.strictEqual(await vrunner.shouldUseDocker(), true);
			assert.strictEqual(await vrunner.runOnThisMachine(() => vrunner.shouldUseDocker()), false);
		});
	});

	test('1cedtcli и vrunner используют общий образ и рабочую область, GUI остаётся на хосте', async () => {
		const image = 'registry.example/vrunner:8.3.27-edt';
		const workspaceDir = path.resolve(PROJECT, '..', 'Область EDT');
		const vrunner = VRunnerManager.getInstance();
		try {
			await config().update('edt.workspace', workspaceDir, vscode.ConfigurationTarget.Workspace);
			await config().update('docker.image', image, vscode.ConfigurationTarget.Workspace);
			await config().update('docker.enabled', true, vscode.ConfigurationTarget.Workspace);
			await runWithProject(PROJECT, async () => {
				const settings = readEdtSettings(PROJECT);
				assert.strictEqual(settings.dockerImage, image);
				assert.ok(!vrunner.dockerProject(PROJECT, []).options.runArgs?.includes('--pull=never'));
				assert.strictEqual(vrunner.runOnThisMachine(() => readEdtSettings(PROJECT).dockerImage), undefined);
				const direct = edtDockerArgs({
					cwd: PROJECT, workspaceDir, title: 'Проверка', command: 'validate', args: [],
				}, settings);
				assert.ok('args' in direct);
				const runner = vrunner['dockerPlan']([['cf', 'load', '--increment', '--src-format', 'edt', '--edt-workspace', workspaceDir]]);
				assert.ok(!('error' in runner), 'error' in runner ? runner.error : '');
				assert.strictEqual(runner.image, image);
				assert.deepStrictEqual(runner.options.mounts, direct.mounts);
				assert.strictEqual(runner.argsArray[0].at(-1), direct.args[1]);
			});
			await config().update('docker.enabled', false, vscode.ConfigurationTarget.Workspace);
			assert.strictEqual(readEdtSettings(PROJECT).dockerImage, undefined);
		} finally {
			await config().update('edt.workspace', undefined, vscode.ConfigurationTarget.Workspace);
			await config().update('docker.image', undefined, vscode.ConfigurationTarget.Workspace);
		}
	});

	test('порты из docker.runArgs публикуются только клиенту с окном', async () => {
		await config().update('docker.enabled', true, vscode.ConfigurationTarget.Workspace);
		await config().update('docker.image', 'vrunner:8.3.27-vnc', vscode.ConfigurationTarget.Workspace);
		await config().update('docker.runArgs', ['-p', '127.0.0.1:6080:6080', '--network', 'host'], vscode.ConfigurationTarget.Workspace);
		const vrunner = VRunnerManager.getInstance();
		const internals = vrunner as unknown as {
			dockerPlan(argsArray: string[][]): { options: { runArgs?: string[] } } | { error: string };
		};
		const runArgs = (): string[] | undefined => {
			const plan = internals.dockerPlan([['--version']]);
			assert.ok(!('error' in plan), 'error' in plan ? plan.error : '');
			return plan.options.runArgs;
		};

		try {
			await runWithProject(PROJECT, async () => {
				assert.deepStrictEqual(runArgs(), ['--network', 'host']);
				assert.deepStrictEqual(
					await vrunner.runWithWindow(async () => runArgs()),
					['-p', '127.0.0.1:6080:6080', '--network', 'host']
				);
			});
		} finally {
			await config().update('docker.image', undefined, vscode.ConfigurationTarget.Workspace);
			await config().update('docker.runArgs', undefined, vscode.ConfigurationTarget.Workspace);
		}
	});

	test('путь файла проекта для раннера в Docker ведёт в /workspace', async () => {
		const vrunner = VRunnerManager.getInstance();
		const report = path.join(PROJECT, 'build', 'test-reports', 'xunit.xml');
		const outside = path.join(path.dirname(PROJECT), 'другой', 'xunit.xml');

		await runWithProject(PROJECT, async () => {
			assert.strictEqual(await vrunner.runnerPath(report), report);
			await config().update('docker.enabled', true, vscode.ConfigurationTarget.Workspace);
			assert.strictEqual(await vrunner.runnerPath(report), '/workspace/build/test-reports/xunit.xml');
			assert.strictEqual(await vrunner.runnerPath(outside), outside);
		});
	});
});

suite('Docker: пакет расширений с ожиданием результата', () => {
	test('связанные шаги идут в одном контейнере, отказ подготовки пропускает только одно расширение', async function () {
		this.timeout(15_000);
		const vrunner = VRunnerManager.getInstance();
		type Build = { run: () => CommandRun } | { error: string };
		const internals = vrunner as unknown as {
			dockerSequenceRun(argsArray: readonly string[][]): Build;
			buildExecRun(args: string[], useDocker: boolean): Build;
		};
		const { dockerSequenceRun, buildExecRun } = internals;
		const { shouldUseDocker } = vrunner;
		const containers: string[][][] = [];
		const succeeded: number[] = [];
		vrunner.shouldUseDocker = async () => true;
		const container = (args: string[][], output: string): Build => ({ run: () => {
			containers.push(args);
			return { command: { file: process.execPath, args: ['-e', 'process.stdout.write(process.argv[1])', output] } };
		} });
		internals.dockerSequenceRun = (args) => container([...args], 'два шага');
		internals.buildExecRun = (args) => args[0] === 'outside'
			? { error: 'Файл лежит вне проекта' }
			: container([args], 'ещё один шаг');
		try {
			const result = await vrunner.executeVRunnerBatch([['load'], ['decompile'], ['outside'], ['unload']], {
				cwd: os.tmpdir(),
				groups: [{ end: 2 }, { end: 3 }, { end: 4 }],
				onGroupSuccess: (index) => succeeded.push(index),
			});
			assert.strictEqual(result.exitCode, 1);
			assert.strictEqual(result.success, false);
			assert.deepStrictEqual(containers, [[['load'], ['decompile']], [['unload']]]);
			assert.deepStrictEqual(succeeded, [0, 2]);
			assert.strictEqual(result.stdout, 'два шагаещё один шаг');
			assert.strictEqual(result.stderr, 'Файл лежит вне проекта\n');
		} finally {
			vrunner.shouldUseDocker = shouldUseDocker;
			internals.dockerSequenceRun = dockerSequenceRun;
			internals.buildExecRun = buildExecRun;
		}
	});
});

suite('Docker: версия vrunner', () => {
	const config = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('1c-platform-tools');
	const vrunner = VRunnerManager.getInstance();
	let root: string;

	setup(() => {
		root = fs.mkdtempSync(path.join(os.tmpdir(), 'vrunner-docker-'));
	});

	teardown(async () => {
		await config().update('docker.enabled', undefined, vscode.ConfigurationTarget.Workspace);
		fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
	});

	test('в Docker версия не берётся из установки в проекте', async () => {
		writeLocalRunner(root, '3.0.0');
		const packageDir = path.join(root, 'oscript_modules', 'vanessa-runner');
		fs.mkdirSync(packageDir, { recursive: true });
		fs.writeFileSync(path.join(packageDir, 'opm-metadata.xml'), '<opm-metadata><version>3.0.0</version></opm-metadata>', 'utf8');

		await vrunner.runWithProjectRoot(root, async () => {
			assert.strictEqual((await vrunner.getVRunnerVersion())?.raw, '3.0.0');

			await config().update('docker.enabled', true, vscode.ConfigurationTarget.Workspace);
			assert.strictEqual(await vrunner.getVRunnerVersion(), undefined);
			assert.strictEqual(vrunner.getActiveSettingsSchema(), 'v3');

			await config().update('docker.enabled', undefined, vscode.ConfigurationTarget.Workspace);
			assert.strictEqual(vrunner.getCachedVRunnerVersionLabel(), '3.0.0');
		});
	});

	test('смена настроек Docker оповещает подписчиков версии', async () => {
		const watch = vrunner.watchVRunnerInstallation();
		let subscription: vscode.Disposable | undefined;
		const changed = new Promise<void>((resolve) => {
			subscription = vrunner.onDidChangeVRunnerVersion(() => resolve());
		});
		try {
			await config().update('docker.enabled', true, vscode.ConfigurationTarget.Workspace);
			await changed;
		} finally {
			subscription?.dispose();
			watch.dispose();
		}
	});
});
