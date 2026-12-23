import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { PipelineCommands } from '../../commands/pipelineCommands';
import { VRunnerManager } from '../../shared/vrunnerManager';
import { runWithProject } from '../../shared/workspaceProjects';

const OWN = '{"id":"my","name":"Моя сборка","nodes":[],"edges":[]}';

suite('типовые пайплайны: добавление в проект', () => {
	let root: string;
	let file: string;
	let errors: string[];

	setup(() => {
		root = fs.mkdtempSync(path.join(os.tmpdir(), 'pipeline-templates-'));
		file = path.join(root, '.1cpt', 'pipelines.json');
		fs.mkdirSync(path.dirname(file));
		errors = [];
		mock.method(VRunnerManager.getInstance(), 'getExtensionPath', () => path.resolve(__dirname, '../../..'));
		mock.method(vscode.window, 'showQuickPick', async (items: vscode.QuickPickItem[]) => items);
		mock.method(vscode.window, 'showErrorMessage', async (message: string) => {
			errors.push(message);
		});
	});

	teardown(() => {
		mock.restoreAll();
		fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
	});

	const add = (): Promise<void> => runWithProject(root, () => new PipelineCommands().addTemplates());
	const ids = (): string[] =>
		(JSON.parse(fs.readFileSync(file, 'utf8')) as { pipelines: { id: string }[] }).pipelines.map((item) => item.id);

	for (const [name, broken] of [
		['с ошибкой JSON', `{"pipelines":[${OWN},]}`],
		['без списка pipelines', `[${OWN}]`],
	]) {
		test(`файл ${name} не перезаписывается`, async () => {
			fs.writeFileSync(file, broken, 'utf8');

			await add();

			assert.strictEqual(fs.readFileSync(file, 'utf8'), broken);
			assert.strictEqual(errors.length, 1);
			assert.match(errors[0], /pipelines\.json/);
		});
	}

	test('свои цепочки остаются, типовые добавляются', async () => {
		fs.writeFileSync(file, `{"pipelines":[${OWN}]}`, 'utf8');

		await add();

		assert.strictEqual(ids()[0], 'my');
		assert.ok(ids().length > 1, 'типовые цепочки не добавлены');
		assert.deepStrictEqual(errors, []);
	});

	test('пустой файл заполняется типовыми цепочками', async () => {
		fs.writeFileSync(file, '', 'utf8');

		await add();

		assert.ok(ids().length > 0);
		assert.deepStrictEqual(errors, []);
	});
});
