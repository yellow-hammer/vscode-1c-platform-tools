import * as assert from 'node:assert';
import * as path from 'node:path';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { DEFAULT_TESTING } from '../../shared/pathDefaults';
import { invalidateProjectLayout, setLayoutExclusions, setTestsDirectory, testsDirectoryName } from '../../shared/projectLayout';
import { registerProjectLayoutWatch } from '../../shared/projectLayoutWatch';
import { CONVENTIONAL_PATHS, projectPaths } from '../../shared/projectPaths';
import { currentRoot, runWithProject } from '../../shared/workspaceProjects';
import { createMockExtensionContext } from '../fixtures/mocks/vscodeMocks';

/** Рабочие области с исходным кодом в обоих форматах. */
const FIXTURES = path.resolve(__dirname, '../../../src/test/fixtures/projectLayout');
const DESIGNER_WORKSPACE = path.join(FIXTURES, 'designer');
const EDT_WORKSPACE = path.join(FIXTURES, 'edt-workspace');
const MIXED_WORKSPACE = path.join(FIXTURES, 'mixed-externals');

suite('пути раскладки', () => {
	setup(() => {
		setLayoutExclusions(() => []);
		invalidateProjectLayout();
	});

	test('разборка тестов учитывает настройку папки проекта до появления исходников', () => {
		const context = createMockExtensionContext();
		const original = vscode.workspace.getConfiguration;
		const config = mock.method(vscode.workspace, 'getConfiguration', (section?: string, scope?: vscode.ConfigurationScope | null) => {
			const settings = original(section, scope);
			if (section !== '1c-platform-tools' || !(scope instanceof vscode.Uri) || path.relative(DESIGNER_WORKSPACE, scope.fsPath)) {
				return settings;
			}
			return { ...settings, get: (key: string, fallback: unknown) => key === 'test.directoryName' ? 'test' : settings.get(key, fallback) };
		});
		try {
			registerProjectLayoutWatch(context, currentRoot);
			const paths = () => [CONVENTIONAL_PATHS.tests, CONVENTIONAL_PATHS.testsEpf, CONVENTIONAL_PATHS.testsCfe];
			runWithProject(DESIGNER_WORKSPACE, () => {
				assert.deepStrictEqual(paths(), ['test', 'test/epf', 'test/cfe']);
				assert.strictEqual(testsDirectoryName(EDT_WORKSPACE), 'tests');
				assert.deepStrictEqual(runWithProject(EDT_WORKSPACE, paths), ['tests', 'tests/epf', 'tests/cfe']);
				assert.deepStrictEqual(paths(), ['test', 'test/epf', 'test/cfe']);
			});
		} finally {
			context.subscriptions.forEach((item) => item.dispose());
			config.mock.restore();
			setTestsDirectory(() => DEFAULT_TESTING.directoryName);
			setLayoutExclusions(() => []);
		}
	});

	test('выгрузка конфигуратора: общий каталог у расширений и у внешних объектов', async () => {
		const paths = await projectPaths(DESIGNER_WORKSPACE);

		assert.strictEqual(paths.extensionsContainer, 'src/cfe');
		assert.strictEqual(paths.testExtensionsContainer, 'tests/cfe');
		assert.strictEqual(paths.processorsContainer, 'src/epf');
		assert.strictEqual(paths.reportsContainer, 'src/erf');
		assert.strictEqual(paths.testProcessorsContainer, 'tests/epf');
	});

	test('проект EDT: у внешних объектов каталог проектов, у расширений базой остаётся рабочая область', async () => {
		const paths = await projectPaths(EDT_WORKSPACE);

		// Проекты внешних объектов лежат прямо в рабочей области: она и есть их каталог
		assert.strictEqual(paths.processorsContainer, '.');
		assert.strictEqual(paths.reportsContainer, '.');
		assert.strictEqual(paths.testProcessorsContainer, 'tests/epf');
		assert.strictEqual(paths.extensionsContainer, undefined);
		assert.strictEqual(paths.testExtensionsContainer, undefined);
	});

	test('проект внешних объектов EDT, открытый как рабочая область, сам себе каталог', async () => {
		const paths = await projectPaths(path.join(EDT_WORKSPACE, 'dp'));

		assert.strictEqual(paths.processorsContainer, '.');
		assert.strictEqual(paths.reportsContainer, '.');
		assert.deepStrictEqual(paths.processors.map((processor) => processor.dir), ['.']);
	});

	test('рядом с проектами EDT каталог задают объекты выгрузки конфигуратора', async () => {
		const paths = await projectPaths(MIXED_WORKSPACE);

		assert.strictEqual(paths.processorsContainer, 'src/epf');
		assert.deepStrictEqual(
			paths.processors.map((processor) => [processor.name, processor.format]),
			[['Загрузка', 'edt'], ['Печать', 'designer']]
		);
	});
});
