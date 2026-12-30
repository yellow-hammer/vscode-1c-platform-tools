import * as assert from 'node:assert';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { debugSourceFields, OnecDebugConfigurationProvoider } from '../../features/debug/debugConfigurations';
import { configuredDebugServerUrl } from '../../features/debug/debugServerAddress';
import { projectConfiguration } from '../../shared/projectConfiguration';
import { projectPaths } from '../../shared/projectPaths';
import { setTestsDirectory } from '../../shared/projectLayout';
import { VRunnerManager } from '../../shared/vrunnerManager';
import { runWithProject } from '../../shared/workspaceProjects';
import { fixturePath } from '../fixtures/helpers/fixturePath';
import { cleanupTestWorkspace, createTestWorkspace } from '../fixtures/helpers/testWorkspace';

const DESIGNER = fixturePath('projectLayout', 'designer');

suite('отладка: каталоги исходного кода проекта', () => {
	test('новый launch.json содержит запуск и единственное подключение для отладки тестов файловой ИБ', async () => {
		const folder = { uri: vscode.Uri.file(DESIGNER), name: 'designer', index: 0 };
		const provider = new OnecDebugConfigurationProvoider(VRunnerManager.getInstance());
		const configs = await runWithProject(DESIGNER, () => provider.provideDebugConfigurations(folder));
		assert.deepStrictEqual(configs.map(config => config.request), ['launch', 'attach']);
		const [launch, attach] = configs;
		assert.strictEqual(launch.rootProject, '${workspaceFolder}/src/cf');
		assert.ok(launch.extensions.includes('${workspaceFolder}/tests/cfe/Тесты'));
		assert.ok(launch.externalFilesSrc.includes('${workspaceFolder}/tests/epf'));
		assert.ok(launch.externalFilesBuilds.includes('${workspaceFolder}/build/out/tests/epf'));
		for (const key of ['rootProject', 'extensions', 'externalFilesSrc', 'externalFilesBuilds']) {
			assert.deepStrictEqual(attach[key], launch[key]);
		}
		assert.ok(attach.autoAttachTypes.includes('ServerEmulation'));
		const urls = configs.map(config => configuredDebugServerUrl({ ...config, connectionString: '/F./build/ib' }));
		const port = projectConfiguration(DESIGNER).get<number>('server.debugPort', 1550);
		assert.deepStrictEqual(urls, [undefined, `http://127.0.0.1:${port}`]);
	});

	test('для каталога test обе конфигурации включают test/cfe и test/epf', async () => {
		const root = await createTestWorkspace({ template: 'empty-project' });
		try {
			await Promise.all(['src', 'tests'].map(dir =>
				fs.cp(path.join(DESIGNER, dir), path.join(root, dir === 'tests' ? 'test' : dir), { recursive: true })));
			setTestsDirectory(() => 'test');
			const folder = { uri: vscode.Uri.file(root), name: 'designer', index: 0 };
			const provider = new OnecDebugConfigurationProvoider(VRunnerManager.getInstance());
			const configs = await runWithProject(root, () => provider.provideDebugConfigurations(folder));
			assert.deepStrictEqual(configs.map(config => config.request), ['launch', 'attach']);
			for (const config of configs) {
				assert.ok(config.extensions.includes('${workspaceFolder}/test/cfe/Тесты'));
				assert.ok(config.externalFilesSrc.includes('${workspaceFolder}/test/epf'));
			}
		} finally {
			setTestsDirectory(() => 'tests');
			await cleanupTestWorkspace(root);
		}
	});

	test('абсолютный каталог сборки сохраняет корень в путях отладчика', () => {
		const out = '/Общие сборки';
		const fields = debugSourceFields(undefined, out, (file) => path.resolve(DESIGNER, file));
		assert.deepStrictEqual(fields.externalFilesBuilds, [
			path.resolve(DESIGNER, out, 'epf'),
			path.resolve(DESIGNER, out, 'erf'),
			path.resolve(DESIGNER, out, 'tests', 'epf'),
		]);
	});

	test('кроме конфигурации адаптер получает расширения и внешние обработки с их сборками', async () => {
		const fields = debugSourceFields(await projectPaths(DESIGNER), './build/out', (relative) => relative.replace(/\\/g, '/'));

		assert.strictEqual(fields.rootProject, 'src/cf');
		assert.ok((fields.extensions as string[]).includes('src/cfe/МоёРасширение'));
		assert.ok((fields.extensions as string[]).includes('tests/cfe/Тесты'));
		assert.deepStrictEqual(fields.externalFilesSrc, ['src/epf', 'src/erf', 'tests/epf']);
		assert.deepStrictEqual(fields.externalFilesBuilds, ['build/out/epf', 'build/out/erf', 'build/out/tests/epf']);
	});
});
