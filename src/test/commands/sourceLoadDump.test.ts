import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { mock } from 'node:test';
import { ConfigurationCommands } from '../../commands/configurationCommands';
import { ExtensionsCommands } from '../../commands/extensionsCommands';
import { runCommandGroups, type CommandGroup } from '../../shared/commandGroups';
import { VRunnerManager } from '../../shared/vrunnerManager';
import { parseVRunnerVersion } from '../../shared/vrunnerVersion';
import { runWithProject } from '../../shared/workspaceProjects';
import { fixturePath } from '../fixtures/helpers/fixturePath';
import { createMockExtensionContext } from '../fixtures/mocks/vscodeMocks';

suite('Загрузка и выгрузка конфигурации и расширений', () => {
	let root: string;
	let version: string;
	let commands: ConfigurationCommands;
	const calls: string[][] = [];

	setup(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-sources-'));
		version = '3.2.0';
		commands = new ConfigurationCommands(createMockExtensionContext());
		calls.length = 0;
		const runner = VRunnerManager.getInstance();
		mock.method(runner, 'getVRunnerVersion', async () => parseVRunnerVersion(version));
		mock.method(runner, 'shouldUseDocker', async () => true);
		mock.method(runner, 'ensureProfileSettingsFile', async () => true);
		mock.method(runner, 'getIbConnectionParam', async () => []);
		mock.method(runner, 'getConfiguredIbConnection', async () => undefined);
		mock.method(runner, 'getActiveEnvOverrideArgs', () => []);
		mock.method(runner, 'getActiveSettingsParamIfExists', () => []);
		mock.method(runner, 'executeVRunner', async (args: string[]) => {
			calls.push(args);
			return { success: true, exitCode: 0, stdout: '', stderr: '' };
		});
		mock.method(runner, 'executeVRunnerBatch', async (steps: string[][]) => {
			calls.push(...steps);
			return { success: true, exitCode: 0, stdout: '', stderr: '' };
		});
	});

	teardown(async () => {
		mock.restoreAll();
		await fs.rm(root, { force: true, recursive: true });
	});

	async function copySources() {
		const src = path.join(root, 'src');
		await fs.cp(fixturePath('projectLayout', 'designer', 'src', 'cf'), path.join(src, 'cf'), { recursive: true });
		await fs.cp(fixturePath('projectLayout', 'designer', 'src', 'cfe', 'МоёРасширение'),
			path.join(src, 'cfe', 'МоёРасширение'), { recursive: true });
		return path.join(src, 'cf', 'lastUploadedCommit.txt');
	}

	test('обновление изменённого загружает только выбранные компоненты и не зависит от Git', async () => {
		await copySources();
		const cf = { dir: path.join(root, 'src', 'cf'), kind: 'cf', increment: true, format: 'designer', name: 'Конфигурация' } as const;
		const cfe = { dir: path.join(root, 'src', 'cfe', 'МоёРасширение'), kind: 'cfe', increment: true, format: 'designer', name: 'МоёРасширение' } as const;
		await runWithProject(root, async () => {
			await commands.loadChanged([{ ...cfe, increment: false }]);
			await commands.loadChanged([cfe]);
			await commands.loadChanged([cf]);
			version = '2.5.0';
			await commands.loadChanged([cf, cfe]);
		});
		assert.deepEqual(calls, [
			['cfe', 'load', '--extension-name', 'МоёРасширение', 'src/cfe/МоёРасширение'],
			['cfe', 'load', '--extension-name', 'МоёРасширение', '--increment', 'src/cfe/МоёРасширение'],
			['cf', 'load', '--increment', 'src/cf'],
			['update-dev', '--src', 'src/cf'],
			['compileext', 'src/cfe/МоёРасширение', 'МоёРасширение', '--updatedb'],
		]);
	});

	test('в 3.x загрузка изменений использует индекс раннера и не трогает файл SHA', async () => {
		version = '3.0.2';
		const file = await copySources();
		await runWithProject(root, async () => {
			await commands.loadFromSrc('load', { wait: true, updateDb: true });
			await commands.loadFromSrc('loadIncrement', { wait: true, updateDb: true });
			await assert.rejects(fs.access(file), { code: 'ENOENT' });
			await fs.writeFile(file, 'previous');
			await commands.loadFromSrc('loadIncrement', { wait: true, sha: 'changed', updateDb: false });
		});
		assert.equal(await fs.readFile(file, 'utf8'), 'previous');
		assert.deepEqual(calls, [
			['cf', 'load', 'src/cf'],
			['cf', 'load', '--increment', 'src/cf'],
			['cf', 'load', '--increment', '--no-update-db', 'src/cf'],
		]);
	});

	test('опечатка в явном списке отменяет всю операцию до запуска vrunner', async () => {
		await copySources();
		mock.method(VRunnerManager.getInstance(), 'getOutPath', () => 'build/out');
		const folder = path.join(root, 'build/out/cfe');
		await fs.mkdir(folder, { recursive: true });
		await fs.writeFile(path.join(folder, 'МоёРасширение.cfe'), '');
		const extensions = new ExtensionsCommands(createMockExtensionContext());
		const opts = { wait: true, extensions: ['МоёРасширение', 'Опечатка'], updateDb: true };
		await runWithProject(root, async () => {
			for (const run of [
				() => extensions.loadFromSrc('load', opts),
				() => extensions.compile(opts),
				() => extensions.updateInInfobase(opts),
				() => extensions.loadFromCfe(opts),
				() => extensions.decompile(opts),
			]) {
				const result = await run();
				assert.equal(result?.success, false);
				assert.match(result.stderr, /Опечатка/);
				assert.match(result.stderr, /МоёРасширение/);
				assert.deepEqual(calls, []);
			}
		});
	});

	test('явный выбор принимает разные имена одного расширения без повторного запуска', async () => {
		await copySources();
		const extensions = new ExtensionsCommands(createMockExtensionContext());
		const opts = { wait: true, extensions: ['моёрасширение', 'Расширение', 'src/cfe/МоёРасширение/'], updateDb: true };
		const result = await runWithProject(root, () => extensions.loadFromSrc('load', opts));
		assert.ok(result?.success);
		assert.equal(calls.length, 1);
	});

	test('загрузка изменений расширения сохраняет выбор каталога, имя из метаданных и режим обновления БД', async () => {
		await copySources();
		const extensions = new ExtensionsCommands(createMockExtensionContext());
		const opts = { wait: true, extensions: ['МоёРасширение'], updateDb: true };
		await runWithProject(root, async () => {
			await extensions.loadFromSrc('load', opts);
			await extensions.loadFromSrc('loadIncrement', opts);
			await extensions.loadFromSrc('loadIncrement', { ...opts, updateDb: false });
		});
		const load = ['cfe', 'load', '--extension-name', 'Расширение'];
		const src = 'src/cfe/МоёРасширение';
		assert.deepEqual(calls, [
			[...load, src],
			[...load, '--increment', src],
			[...load, '--increment', '--no-update-db', src],
		]);
	});

	test('обе загрузки по списку возвращают результат и не подменяют отсутствующий список полной загрузкой', async () => {
		await copySources();
		const extensions = new ExtensionsCommands(createMockExtensionContext());
		const opts = { wait: true, updateDb: false, extensions: ['МоёРасширение'] };
		await runWithProject(root, async () => {
			for (const command of [commands, extensions]) {
				const missing = await command.loadFromFilesByList(opts);
				assert.equal(missing?.success, false);
				assert.match(missing?.stderr ?? '', /\.1cpt[\\/]objlist\.txt/);
			}
			assert.equal(calls.length, 0);
			await copyList();
			const cf = await commands.loadFromFilesByList(opts);
			assert.ok(cf?.success, cf?.stderr);
			const cfe = await extensions.loadFromFilesByList(opts);
			assert.ok(cfe?.success, cfe?.stderr);
		});
		assert.equal(calls.length, 2);
		assert.ok(calls[0].includes('--list'));
		assert.match(calls[1].join(' '), /-Extension Расширение -listFile .* -partial/);
	});

	test('сбой частичной загрузки отменяет обновление БД и освобождает временный список', async () => {
		await copySources();
		await copyList();
		const runner = VRunnerManager.getInstance();
		mock.method(runner, 'getOutPath', () => 'build/out');
		const out = path.join(root, 'build/out');
		mock.method(runner, 'executeVRunnerBatch', async (steps: string[][], options: { groups: CommandGroup[] }) => {
			assert.equal(steps.length, 2);
			const exitCode = await runCommandGroups(options.groups, async (index) => {
				calls.push(steps[index]);
				const files = await fs.readdir(out);
				assert.equal(files.length, 1);
				assert.equal(await fs.readFile(path.join(out, files[0]), 'utf8'), 'Configuration.xml');
				return 7;
			}, {});
			return { success: false, exitCode, stdout: '', stderr: 'Ошибка загрузки' };
		});
		const extensions = new ExtensionsCommands(createMockExtensionContext());
		const result = await runWithProject(root, () => extensions.loadFromFilesByList({ wait: true, updateDb: true }));
		assert.equal(result?.exitCode, 7);
		assert.equal(result?.stderr, 'Ошибка загрузки');
		assert.equal(calls.length, 1);
		assert.deepEqual(await fs.readdir(out), []);
	});

	async function copyList() {
		await fs.mkdir(path.join(root, '.1cpt'));
		await fs.copyFile(fixturePath('projectLayout', 'designer', 'objlist.txt'), path.join(root, '.1cpt', 'objlist.txt'));
	}

	test('загрузка расширения по objlist.txt обновляет БД только по запросу', async () => {
		await copySources();
		await copyList();
		const extensions = new ExtensionsCommands(createMockExtensionContext());
		const opts = { wait: false, extensions: ['МоёРасширение'] };
		const batches: number[][] = [];
		mock.method(VRunnerManager.getInstance(), 'executeVRunnerCommandsInSequence',
			async (steps: string[][], options: { groups: { end: number }[] }) => {
				calls.push(...steps);
				batches.push(options.groups.map((group) => group.end));
			});
		await runWithProject(root, async () => {
			await extensions.loadFromFilesByList({ ...opts, updateDb: false });
			await extensions.loadFromFilesByList({ ...opts, updateDb: true });
		});
		assert.deepEqual(batches, [[1], [2]]);
		assert.deepEqual(calls.map((args) => args.slice(0, 2)), [['run', 'designer'], ['run', 'designer'], ['infobase', 'update']]);
		assert.deepEqual(calls[2].slice(2), ['--target', 'Расширение']);
	});

	test('в 2.x SHA нужен только для update-dev --git-increment', async () => {
		version = '2.6.2';
		const file = await copySources();
		const opts = { wait: true, updateDb: true };
		await runWithProject(root, async () => {
			const missing = await commands.loadFromSrc('loadIncrement', opts);
			assert.equal(missing?.success, false);
			await commands.loadFromSrc('loadIncrement', { ...opts, updateDb: false });
			await assert.rejects(fs.access(file), { code: 'ENOENT' });
			await commands.loadFromSrc('loadIncrement', { ...opts, sha: 'b21d612e' });
		});
		assert.equal(await fs.readFile(file, 'utf8'), 'b21d612e');
		assert.deepEqual(calls, [
			['designer', '--additional', '/LoadConfigFromFiles src/cf -updateConfigDumpInfo'],
			['update-dev', '--src', 'src/cf', '--git-increment'],
		]);
	});

	test('в 2.x загрузка изменений расширений не запускает полную загрузку', async () => {
		version = '2.6.2';
		await copySources();
		const extensions = new ExtensionsCommands(createMockExtensionContext());
		const result = await runWithProject(root, () => extensions.loadFromSrc('loadIncrement', { wait: true }));
		assert.equal(result?.success, false);
		assert.deepEqual(calls, []);
	});

	async function dumpBoth() {
		await runWithProject(root, async () => {
			await commands.dumpToSrc('dump', { wait: true });
			await commands.dumpToSrc('dumpIncrement', { wait: true });
		});
	}

	test('в корне проекта без ConfigDumpInfo.xml только выгрузка изменений получает --sync', async () => {
		await fs.copyFile(fixturePath('projectLayout', 'designer', 'src', 'cf', 'Configuration.xml'), path.join(root, 'Configuration.xml'));
		await fs.writeFile(path.join(root, '.git'), 'gitdir: ../modules/test');
		await dumpBoth();
		assert.deepEqual(calls, [['cf', 'decompile', '.'], ['cf', 'decompile', '--sync', '.']]);
		assert.equal(await fs.readFile(path.join(root, '.git'), 'utf8'), 'gitdir: ../modules/test');
	});

	test('для нового и пустого каталога выбор команды сохраняется', async () => {
		await dumpBoth();
		await fs.mkdir(path.join(root, 'src', 'cf'), { recursive: true });
		await dumpBoth();
		const expected = [['cf', 'decompile', 'src/cf'], ['cf', 'decompile', '--sync', 'src/cf']];
		assert.deepEqual(calls, [...expected, ...expected]);
	});

	test('только выгрузка изменений добавляет --sync каждому выбранному расширению', async () => {
		const extensions = new ExtensionsCommands(createMockExtensionContext());
		const opts = { wait: true, extensions: ['Первое', 'Второе'] };
		await runWithProject(root, async () => {
			await extensions.dumpToSrc('dump', opts);
			await extensions.dumpToSrc('dumpIncrement', opts);
		});
		assert.deepEqual(calls, [
			['cfe', 'decompile', '--extension-name', 'Первое', 'src/cfe/Первое'],
			['cfe', 'decompile', '--extension-name', 'Второе', 'src/cfe/Второе'],
			['cfe', 'decompile', '--extension-name', 'Первое', '--sync', 'src/cfe/Первое'],
			['cfe', 'decompile', '--extension-name', 'Второе', '--sync', 'src/cfe/Второе'],
		]);
	});

	for (const release of ['2.6.2', '3.0.2', '3.1.1']) {
		test(`обе команды запускаются без --sync в vanessa-runner ${release}`, async () => {
			version = release;
			await dumpBoth();
			const expected = release === '2.6.2' ? ['decompile', '--current', '--out', 'src/cf'] : ['cf', 'decompile', 'src/cf'];
			const extensions = new ExtensionsCommands(createMockExtensionContext());
			await runWithProject(root, () => extensions.dumpToSrc('dumpIncrement', { wait: true, extensions: ['Первое'] }));
			const cfe = release === '2.6.2'
				? ['decompileext', 'Первое', 'src/cfe/Первое']
				: ['cfe', 'decompile', '--extension-name', 'Первое', 'src/cfe/Первое'];
			assert.deepEqual(calls, [expected, expected, cfe]);
		});
	}
});
