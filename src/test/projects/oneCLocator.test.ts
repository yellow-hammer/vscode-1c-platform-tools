import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { OneCLocator } from '../../features/projects/oneCLocator';
import { createMockExtensionContext } from '../fixtures/mocks/vscodeMocks';
import { copyFixtures } from './workspaceProjectsFixture';

suite('Все проекты: кэш поиска', () => {
	test('список между сессиями учитывает папки, исключения и глубину поиска', async () => {
		const fixture = copyFixtures('розница', 'проект');
		const [retail, project] = fixture.roots;
		const nested = path.join(project, 'src', 'cfe', 'подпроект');
		const context = createMockExtensionContext(undefined, path.dirname(project));
		const settings: Record<string, unknown> = {
			'projects.path.baseFolders': [retail],
			'projects.ignorePatterns': ['src', 'oscript_modules'],
		};
		const config = mock.method(vscode.workspace, 'getConfiguration', () => ({
			get: (key: string, fallback: unknown) => settings[key] ?? fallback,
		}));
		const locate = () => new OneCLocator(context).locateProjects();
		try {
			assert.deepStrictEqual(await locate(), [retail]);
			settings['projects.path.baseFolders'] = [project];
			assert.deepStrictEqual(await locate(), [project]);

			settings['projects.ignorePatterns'] = ['oscript_modules'];
			assert.deepStrictEqual(await locate(), [project, nested]);
			settings['projects.maxDepthRecursion'] = 1;
			assert.deepStrictEqual(await locate(), [project]);

			fs.unlinkSync(path.join(project, 'packagedef'));
			const next = new OneCLocator(context);
			assert.deepStrictEqual(await next.locateProjects(), [project]);
			await next.locateProjects(true);
			assert.deepStrictEqual(next.projectList, []);
		} finally {
			config.mock.restore();
			fixture.dispose();
		}
	});
});
