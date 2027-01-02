import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { holdsOpenProject, PROJECT_FILE_TEMPLATE, refreshProjects, runWithProject } from '../../shared/workspaceProjects';

suite('защита открытых проектов при удалении артефактов', () => {
	let root: string;
	let app: string;

	setup(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), 'open-project-'));
		app = path.join(root, 'apps', 'app');
		await fs.mkdir(app, { recursive: true });
	});

	teardown(async () => {
		mock.restoreAll();
		await fs.rm(root, { recursive: true, force: true });
	});

	test('корень проекта, каталог над ним и ссылка на этот каталог защищены', async () => {
		const link = path.join(root, 'link');
		await fs.symlink(path.dirname(app), link, 'junction');
		await runWithProject(app, async () => {
			for (const directory of [app, path.dirname(app), link]) {
				assert.equal(await holdsOpenProject(directory), true);
			}
			assert.equal(await holdsOpenProject(path.join(app, 'src')), false);
		});
	});

	test('папка окна защищена и без проекта', async () => {
		mock.getter(vscode.workspace, 'workspaceFolders', () => [{ uri: vscode.Uri.file(app), name: 'app', index: 0 }]);
		assert.equal(await holdsOpenProject(path.dirname(app)), true);
	});

	test('проверка дожидается обнаружения вложенного проекта', async () => {
		await fs.copyFile(path.resolve(__dirname, '../../..', PROJECT_FILE_TEMPLATE), path.join(app, 'packagedef'));
		mock.getter(vscode.workspace, 'workspaceFolders', () => [{ uri: vscode.Uri.file(root), name: 'root', index: 0 }]);
		const detection = refreshProjects();
		try {
			assert.equal(await holdsOpenProject(path.dirname(app)), true);
		} finally {
			await detection;
			mock.restoreAll();
			await refreshProjects();
		}
	});
});
