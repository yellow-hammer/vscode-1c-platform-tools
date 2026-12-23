import * as assert from 'node:assert';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { ConfigurationCommands } from '../../commands/configurationCommands';
import type { VRunnerIntent } from '../../shared/vrunnerCli';
import { VRunnerManager } from '../../shared/vrunnerManager';
import { fixturePath } from '../fixtures/helpers/fixturePath';
import { cleanupTestWorkspace, createTestWorkspace, readFixtureFile } from '../fixtures/helpers/testWorkspace';
import { createMockExtensionContext } from '../fixtures/mocks/vscodeMocks';

class DumpCommands extends ConfigurationCommands {
	readonly runs: VRunnerIntent[] = [];

	protected override async runIntent(intent: VRunnerIntent): Promise<void> {
		this.runs.push(intent);
	}
}

suite('выгрузка изменений конфигурации', () => {
	let root: string;
	let commands: DumpCommands;

	setup(async () => {
		root = await createTestWorkspace({ template: 'empty-project' });
		const runner = VRunnerManager.getInstance();
		mock.method(runner, 'getWorkspaceRoot', () => root);
		mock.method(runner, 'shouldUseDocker', async () => true);
		mock.method(runner, 'getIbConnectionParam', async () => []);
		commands = new DumpCommands(createMockExtensionContext(root));
	});

	teardown(async () => {
		mock.restoreAll();
		await cleanupTestWorkspace(root);
	});

	for (const dir of ['.', 'src/cf']) {
		test(`без ConfigDumpInfo.xml в ${dir} файлы остаются на месте, vrunner не запускается`, async () => {
			const src = path.join(root, dir);
			await fs.mkdir(src, { recursive: true });
			const xml = await fs.readFile(fixturePath('projectLayout', 'designer', 'src', 'cf', 'Configuration.xml'));
			await fs.writeFile(path.join(src, 'Configuration.xml'), xml);
			await fs.writeFile(path.join(src, 'notes.txt'), 'заметки');
			await fs.mkdir(path.join(root, '.git'));
			const warning = mock.method(vscode.window, 'showWarningMessage', async (_message: string, first?: string) => first);
			const error = mock.method(vscode.window, 'showErrorMessage', async () => undefined);

			await commands.dumpIncrementToSrc();
			assert.strictEqual(warning.mock.callCount(), 0);
			assert.strictEqual(error.mock.callCount(), 1);
			const result = await commands.dumpIncrementToSrc({ wait: true, projectPath: root });
			assert.strictEqual(result?.success, false);
			assert.match(result.stderr, /ConfigDumpInfo\.xml/);
			assert.strictEqual(error.mock.callCount(), 1);
			assert.deepStrictEqual(commands.runs, []);
			assert.deepStrictEqual(await fs.readFile(path.join(src, 'Configuration.xml')), xml);
			assert.strictEqual(await fs.readFile(path.join(src, 'notes.txt'), 'utf8'), 'заметки');
			assert.ok((await fs.stat(path.join(root, '.git'))).isDirectory());
		});
	}

	test('с ConfigDumpInfo.xml команда передаёт vrunner каталог конфигурации', async () => {
		await fs.copyFile(fixturePath('projectLayout', 'designer', 'src', 'cf', 'Configuration.xml'), path.join(root, 'Configuration.xml'));
		const info = await readFixtureFile('full-1c-project', 'src/cfe/Расширение1/ConfigDumpInfo.xml');
		await fs.writeFile(path.join(root, 'ConfigDumpInfo.xml'), info);
		await commands.dumpIncrementToSrc({ wait: true });
		assert.deepStrictEqual(commands.runs, [{ kind: 'cf.dumpIbToSrc', out: '.', common: [] }]);
	});
});
