import * as assert from 'node:assert';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { mock } from 'node:test';
import { ExternalFilesCommands } from '../../commands/externalFilesCommands';
import { InfobaseCommands } from '../../commands/infobaseCommands';
import type { VRunnerIntent } from '../../shared/vrunnerCli';
import { VRunnerManager } from '../../shared/vrunnerManager';
import { runWithProject } from '../../shared/workspaceProjects';
import { createMockExtensionContext } from '../fixtures/mocks/vscodeMocks';

suite('Каталог сборки path.out', () => {
	let temp: string;
	let root: string;
	const runner = VRunnerManager.getInstance();

	setup(async () => {
		temp = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-output-'));
		root = path.join(temp, 'проект');
		await fs.mkdir(root);
	});

	teardown(async () => {
		mock.restoreAll();
		await fs.rm(temp, { recursive: true, force: true });
	});

	test('выгрузка DT создаёт каталог по тому же пути, который получает раннер', async () => {
		class DumpCommands extends InfobaseCommands {
			output?: string;

			protected override async ensureOscriptForExecution(): Promise<boolean> {
				return true;
			}

			protected override async runIntent(intent: VRunnerIntent): Promise<void> {
				assert.strictEqual(intent.kind, 'infobase.dumpDt');
				this.output = intent.out;
			}
		}
		mock.method(runner, 'getIbConnectionParam', async () => []);
		const external = path.join(temp, 'Общие сборки');
		for (const out of ['build/out', external]) {
			const commands = new DumpCommands();
			const setting = mock.method(runner, 'getOutPath', () => out);
			await runWithProject(root, () => commands.dumpToDt({ wait: true }));
			setting.mock.restore();
			const directory = path.resolve(root, out, 'dt');
			assert.ok((await fs.stat(directory)).isDirectory());
			assert.ok(commands.output);
			assert.strictEqual(path.dirname(commands.output), path.join(out, 'dt'));
		}
	});

	test('очистка кэша vrunner не удаляет чужой cache.json рядом с каталогом сборки', async () => {
		mock.method(runner, 'getOutPath', () => path.join(temp, 'out'));
		const cache = path.join(root, 'build', 'cache.json');
		const other = path.join(temp, 'cache.json');
		await fs.mkdir(path.dirname(cache));
		await fs.writeFile(cache, '{}');
		await fs.writeFile(other, '{}');

		await runWithProject(root, () => new ExternalFilesCommands(createMockExtensionContext()).clearCache());

		await assert.rejects(fs.stat(cache), { code: 'ENOENT' });
		assert.ok((await fs.stat(other)).isFile());
	});
});
