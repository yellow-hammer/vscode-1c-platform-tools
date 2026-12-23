import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { confirmEmptyConfigurationRoot } from '../../features/metadata/emptyConfigurationRoot';
import { runWithProject } from '../../shared/workspaceProjects';

suite('каталог новой конфигурации', () => {
	let root: string;
	let cfRoot: string;
	let answer: string | undefined;
	let questions: string[];
	let refusals: string[];

	const confirm = (directory: string) =>
		runWithProject(root, () => confirmEmptyConfigurationRoot(root, directory));

	setup(async () => {
		root = vscode.Uri.file(await fs.mkdtemp(path.join(os.tmpdir(), 'empty-cf-'))).fsPath;
		cfRoot = path.join(root, 'src', 'cf');
		await fs.mkdir(cfRoot, { recursive: true });
		answer = 'Продолжить';
		questions = [];
		refusals = [];
		mock.method(vscode.window, 'showWarningMessage', async (message: string, options?: vscode.MessageOptions) => {
			(options?.modal ? questions : refusals).push(message);
			return options?.modal ? answer : undefined;
		});
	});

	teardown(async () => {
		mock.restoreAll();
		await fs.rm(root, { recursive: true, force: true });
	});

	test('в пустом и в ещё не созданном каталоге вопросов нет', async () => {
		assert.equal(await confirm(cfRoot), true);
		assert.equal(await confirm(path.join(root, 'новая')), true);
		assert.deepEqual([...questions, ...refusals], []);
	});

	test('непустой каталог выгрузки очищается только после подтверждения', async () => {
		await fs.writeFile(path.join(cfRoot, 'Configuration.xml'), '');
		assert.equal(await confirm(cfRoot), true);
		answer = undefined;
		assert.equal(await confirm(cfRoot), false);
		assert.equal(questions.length, 2);
		assert.match(questions[0], /^Каталог src\/cf не пуст/);
		assert.deepEqual(refusals, []);
	});

	test('корень проекта и каталог над ним не очищаются', async () => {
		await fs.writeFile(path.join(root, 'Configuration.xml'), '');
		for (const directory of [root, path.dirname(root)]) {
			assert.equal(await confirm(directory), false);
			assert.ok(refusals.at(-1)?.includes(directory), refusals.at(-1));
		}
		assert.deepEqual(questions, []);
	});

	test('каталог с другой папкой окна не очищается', async () => {
		const nested = path.join(cfRoot, 'tools');
		await fs.mkdir(nested);
		mock.getter(vscode.workspace, 'workspaceFolders', () => [root, nested].map((dir, index) => ({
			uri: vscode.Uri.file(dir), name: path.basename(dir), index,
		})));
		assert.equal(await confirm(cfRoot), false);
		assert.equal(refusals.length, 1);
		assert.deepEqual(questions, []);
	});

	for (const name of ['.git', 'packagedef']) {
		test(`каталог, в котором есть ${name}, не очищается`, async () => {
			await fs.writeFile(path.join(cfRoot, name), '');
			assert.equal(await confirm(cfRoot), false);
			assert.equal(refusals.length, 1);
			assert.deepEqual(questions, []);
		});
	}
});
