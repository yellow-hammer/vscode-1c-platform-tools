import * as assert from 'node:assert';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { mock } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import * as vscode from 'vscode';
import { scanArtifacts } from '../../features/artifacts/artifactsScanner';
import { ProjectArtifactsTreeDataProvider } from '../../features/artifacts/projectArtifactsView';
import { registerArtifactsFeature } from '../../features/artifacts/registerArtifactsFeature';
import { OneScriptAdapter } from '../../features/testing/adapters/onescriptAdapter';
import { registerTestExplorer } from '../../features/testing/registerTestingFeature';
import { registerProjectLayoutWatch } from '../../shared/projectLayoutWatch';
import { setLayoutExclusions, setTestsDirectory } from '../../shared/projectLayout';
import { DEFAULT_TESTING } from '../../shared/pathDefaults';
import { fixturePath } from '../fixtures/helpers/fixturePath';
import { testingVRunner } from '../fixtures/helpers/testingVRunner';
import { createMockExtensionContext } from '../fixtures/mocks/vscodeMocks';

suite('деревья проекта', () => {
	test('перенос каталогов вне VS Code и возврат обновляют артефакты и тесты', async function () {
		this.timeout(60_000);
		const workspace = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(__filename))?.uri.fsPath;
		assert.ok(workspace);
		const temp = await fs.mkdtemp(path.join(workspace, 'moved-folders-'));
		const root = path.join(temp, 'project');
		const scanRoot = { root, excludeDirs: [] };
		const context = createMockExtensionContext(root);
		try {
			const out = path.join(root, 'build', 'out');
			const tests = path.join(root, 'tests');
			await fs.mkdir(out, { recursive: true });
			await fs.mkdir(tests);
			await fs.writeFile(path.join(out, 'Demo.cf'), '');
			await fs.mkdir(path.join(root, 'build2'));
			await fs.writeFile(path.join(root, 'build2', 'Other.cf'), '');
			await fs.copyFile(fixturePath('mutatos', 'panel', 'tests', '1Проверка.калькулятора.os'), path.join(tests, 'Check.os'));

			registerProjectLayoutWatch(context, () => root);
			const artifacts = new ProjectArtifactsTreeDataProvider(context, token => scanArtifacts(token, [scanRoot]));
			const commands = mock.method(vscode.commands, 'registerCommand', () => new vscode.Disposable(() => undefined));
			try {
				context.subscriptions.push(...registerArtifactsFeature({
					artifactsProvider: artifacts, isProjectRef: { current: true }, showNot1CProjectMessage: () => undefined,
				}).disposables);
			} finally {
				commands.mock.restore();
			}
			const vrunner = testingVRunner({ getWorkspaceRoot: () => root });
			const explorer = registerTestExplorer({
				adapters: [new OneScriptAdapter(vrunner)], vrunner, isProjectRef: { current: true },
				controllerOptions: { id: 'moved-test-folders', scanRootOf: async () => scanRoot },
			});
			context.subscriptions.push(...explorer.disposables);
			explorer.controller.setProject(root);
			await explorer.controller.enqueueRebuild();
			const { controller } = explorer.controller as unknown as { controller: vscode.TestController };
			const counts = async () => {
				const sections = await artifacts.getChildren();
				const files = await Promise.all(sections.map(section => artifacts.getChildren(section)));
				return [files.flat().length, controller.items.size];
			};
			await delay(1200);
			assert.deepStrictEqual(await counts(), [2, 1]);

			await fs.rename(path.join(root, 'build'), path.join(temp, 'build'));
			await fs.rename(tests, path.join(temp, 'tests'));
			const expectCounts = async (artifactsCount: number, testsCount: number) => {
				for (let i = 0; i < 120; i++) {
					const [artifactsLeft, testsLeft] = await counts();
					if (artifactsLeft === artifactsCount && testsLeft === testsCount) {
						return;
					}
					await delay(100);
				}
				assert.deepStrictEqual(await counts(), [artifactsCount, testsCount]);
			};
			await expectCounts(1, 0);
			await fs.rename(path.join(temp, 'build'), path.join(root, 'build'));
			await fs.rename(path.join(temp, 'tests'), tests);
			await expectCounts(2, 1);

			// Папку с артефактом могут вернуть вместе с её родителем.
			await fs.rename(out, path.join(temp, 'out'));
			await expectCounts(1, 1);
			await fs.rename(path.join(root, 'build'), path.join(temp, 'build'));
			await delay(1200);
			await fs.rename(path.join(temp, 'out'), path.join(temp, 'build', 'out'));
			await fs.rename(path.join(temp, 'build'), path.join(root, 'build'));
			await expectCounts(2, 1);
		} finally {
			context.subscriptions.forEach(item => item.dispose());
			setTestsDirectory(() => DEFAULT_TESTING.directoryName);
			setLayoutExclusions(() => []);
			await fs.rm(temp, { recursive: true, force: true, maxRetries: 3 });
		}
	});
});
