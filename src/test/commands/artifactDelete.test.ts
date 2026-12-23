import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { ArtifactCommands } from '../../commands/artifactCommands';
import { runWithProject } from '../../shared/workspaceProjects';

suite('удаление артефакта', () => {
	let root: string;
	let confirmed: boolean;
	let questions: number;
	let errors: number;
	let trashUnavailable: boolean;
	let removed: { path: string; recursive?: boolean; useTrash?: boolean }[];

	const remove = (target: string) =>
		runWithProject(root, () => new ArtifactCommands().delete(vscode.Uri.file(target)));

	setup(async () => {
		root = vscode.Uri.file(await fs.mkdtemp(path.join(os.tmpdir(), 'artifact-delete-'))).fsPath;
		await fs.mkdir(path.join(root, 'src', 'cf'), { recursive: true });
		confirmed = true;
		questions = 0;
		errors = 0;
		trashUnavailable = false;
		removed = [];
		mock.method(vscode.window, 'showWarningMessage', async (_: string, options?: vscode.MessageOptions, action?: string) => {
			if (options?.modal) {
				questions++;
				return confirmed ? action : undefined;
			}
			return undefined;
		});
		mock.method(vscode.window, 'showErrorMessage', async () => { errors++; });
		const fileSystem: vscode.FileSystem = {
			...vscode.workspace.fs,
			async delete(uri, options) {
				removed.push({ path: uri.fsPath, ...options });
				if (trashUnavailable) {
					throw new Error('Корзина недоступна');
				}
			},
		};
		mock.getter(vscode.workspace, 'fs', () => fileSystem);
	});

	teardown(async () => {
		mock.restoreAll();
		await fs.rm(root, { recursive: true, force: true });
	});

	test('после подтверждения каталог переносится в корзину', async () => {
		const target = path.join(root, 'src', 'cf');
		await remove(target);
		assert.equal(questions, 1);
		assert.deepEqual(removed, [{ path: target, recursive: true, useTrash: true }]);
	});

	test('без подтверждения ничего не удаляется', async () => {
		confirmed = false;
		await remove(path.join(root, 'src', 'cf'));
		assert.equal(questions, 1);
		assert.deepEqual(removed, []);
	});

	test('каталог самого проекта не удаляется', async () => {
		await remove(root);
		assert.deepEqual(removed, []);
		assert.equal(questions, 0);
	});

	test('каталог с другой папкой окна внутри не удаляется', async () => {
		const target = path.join(root, 'src', 'cf');
		const nested = path.join(target, 'tools');
		mock.getter(vscode.workspace, 'workspaceFolders', () => [root, nested].map((dir, index) => ({
			uri: vscode.Uri.file(dir), name: path.basename(dir), index,
		})));
		await remove(target);
		assert.deepEqual(removed, []);
		assert.equal(questions, 0);
	});

	test('при ошибке корзины команда сообщает об ошибке и не предлагает окончательное удаление', async () => {
		const target = path.join(root, 'src', 'cf');
		trashUnavailable = true;
		await remove(target);
		assert.equal(questions, 1);
		assert.equal(errors, 1);
		assert.deepEqual(removed, [{ path: target, recursive: true, useTrash: true }]);
		assert.ok((await fs.stat(target)).isDirectory());
	});

	test('пункт «Удалить» есть только у артефактов', async () => {
		const manifest = JSON.parse(await fs.readFile(path.resolve(__dirname, '../../../package.json'), 'utf8')) as {
			contributes: { menus: Record<string, Array<{ command?: string; when?: string }>> };
		};
		const entry = manifest.contributes.menus['view/item/context']
			.find((item) => item.command === '1c-platform-tools.artifacts.delete');
		const pattern = /viewItem =~ \/(.+)\/$/.exec(entry?.when ?? '');
		assert.ok(pattern, entry?.when);
		const visible = new RegExp(pattern[1]);
		for (const row of ['artifactsConfigurationSource', 'artifactsExtensionBinary', 'artifactsPackageSource']) {
			assert.ok(visible.test(row), row);
		}
		for (const row of ['artifactsProject', 'artifactsSection', 'artifactsFolderGroup']) {
			assert.ok(!visible.test(row), row);
		}
	});
});
