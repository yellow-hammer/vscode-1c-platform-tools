import * as assert from 'node:assert';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { AdapterRunPlan, FileTreeLocation, TestFrameworkAdapter } from '../../features/testing/frameworkAdapter';
import { registerTestExplorer } from '../../features/testing/registerTestingFeature';
import { TestingController } from '../../features/testing/testController';
import { OneScriptAdapter } from '../../features/testing/adapters/onescriptAdapter';
import { XUnitAdapter } from '../../features/testing/adapters/xunitAdapter';
import { fixturePath } from '../fixtures/helpers/fixturePath';
import { testingVRunner } from '../fixtures/helpers/testingVRunner';
import { runWithProject, sameProjectRoot, type ProjectScanRoot } from '../../shared/workspaceProjects';

/** Проект с подпроектом и зависимостями. */
const PROJECT = path.resolve(__dirname, '../../../src/test/fixtures/workspaceScan/проект');
const SUB_PROJECT = path.join(PROJECT, 'подпроект');

class OneScriptFilesAdapter implements TestFrameworkAdapter {
	public readonly id = 'onescript' as const;
	public readonly label = 'OneScript';
	public readonly usesVanessaRunner = false;
	public readonly usesReportDir = false;

	public async isEnabled(): Promise<boolean> {
		return true;
	}

	public getIncludeGlobs(): string[] {
		return ['tests/**/*.os'];
	}

	public parseFile(): undefined {
		return undefined;
	}

	public describeFileLocation(): FileTreeLocation {
		return { segments: [] };
	}

	public async buildRunPlan(): Promise<AdapterRunPlan> {
		throw new Error('процесс в проверке не запускается');
	}
}

/** Файлы в каталоге: в дереве есть узел каталога. */
class NestedOneScriptAdapter extends OneScriptFilesAdapter {
	public describeFileLocation(): FileTreeLocation {
		return { segments: ['tests'] };
	}
}

interface ControllerInternals {
	controller: vscode.TestController;
}

const scanRootOf = async (root: string): Promise<ProjectScanRoot> => ({
	root,
	excludeDirs: sameProjectRoot(root, PROJECT) ? [SUB_PROJECT] : [],
});

function fileLabels(controller: vscode.TestController): string[] {
	const labels: string[] = [];
	const visit = (item: vscode.TestItem) => {
		if (item.uri && path.extname(item.uri.fsPath) === '.os') {
			labels.push(item.label);
		}
		item.children.forEach(visit);
	};
	controller.items.forEach(visit);
	return labels.sort();
}

async function waitFor(condition: () => boolean, timeoutMs: number): Promise<boolean> {
	const deadline = Date.now() + timeoutMs;
	while (!condition()) {
		if (Date.now() > deadline) {
			return false;
		}
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	return true;
}

suite('тестирование: панель тестов', () => {
	test('открытие проекта сохраняет файлы других прогонов в общем path.out', async function () {
		this.timeout(60_000);
		const config = vscode.workspace.getConfiguration('1c-platform-tools');
		const previous = config.inspect<string>('path.out')?.workspaceValue;
		const out = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-reports-'));
		let subscriptions: vscode.Disposable | undefined;
		try {
			const other = path.join(out, 'testapi', 'xunit-other');
			await fs.mkdir(other, { recursive: true });
			const marker = path.join(other, 'marker');
			await fs.writeFile(marker, 'active');
			await config.update('path.out', out, vscode.ConfigurationTarget.Workspace);
			const explorer = runWithProject(PROJECT, () => registerTestExplorer({
				isProjectRef: { current: true },
				adapters: [new OneScriptFilesAdapter()],
				vrunner: testingVRunner(),
				controllerOptions: { id: '1c-platform-tools-tests-shared-output', scanRootOf },
			}));
			subscriptions = vscode.Disposable.from(...explorer.disposables);
			const tree = (explorer.controller as unknown as ControllerInternals).controller;
			assert.ok(await waitFor(() => tree.items.size > 0, 30_000), 'дерево не построено');
			assert.strictEqual(await fs.readFile(marker, 'utf8'), 'active');
		} finally {
			subscriptions?.dispose();
			await config.update('path.out', previous, vscode.ConfigurationTarget.Workspace);
			await fs.rm(out, { recursive: true, force: true });
		}
	});

	test('панель выключена у текущего проекта: дерево строится, когда её включают', async function () {
		this.timeout(60_000);
		const config = vscode.workspace.getConfiguration('1c-platform-tools');
		await config.update('test.panelEnabled', false, vscode.ConfigurationTarget.Workspace);
		const explorer = registerTestExplorer({
			isProjectRef: { current: true },
			adapters: [new OneScriptFilesAdapter()],
			vrunner: testingVRunner(),
			controllerOptions: { id: '1c-platform-tools-tests-panel-enabled', scanRootOf },
		});
		const tree = (explorer.controller as unknown as ControllerInternals).controller;
		try {
			explorer.controller.setProject(PROJECT);
			await explorer.controller.enqueueRebuild();
			assert.deepStrictEqual(fileLabels(tree), []);

			await config.update('test.panelEnabled', undefined, vscode.ConfigurationTarget.Workspace);
			assert.ok(await waitFor(() => fileLabels(tree).length > 0, 30_000), 'дерево не построено');
			assert.deepStrictEqual(fileLabels(tree), ['Проверка.os']);
		} finally {
			for (const disposable of explorer.disposables) {
				disposable.dispose();
			}
			await config.update('test.panelEnabled', undefined, vscode.ConfigurationTarget.Workspace);
		}
	});

	test('каждый узел OneScript получает тег фреймворка', async function () {
		this.timeout(60_000);
		const explorer = registerTestExplorer({
			isProjectRef: { current: true },
			adapters: [new NestedOneScriptAdapter()],
			vrunner: testingVRunner(),
			controllerOptions: { id: '1c-platform-tools-tests-framework-tag', scanRootOf },
		});
		const tree = (explorer.controller as unknown as ControllerInternals).controller;
		try {
			explorer.controller.setProject(PROJECT);
			await explorer.controller.enqueueRebuild();
			assert.ok(await waitFor(() => fileLabels(tree).length > 0, 30_000), 'дерево не построено');

			// VS Code не наследует теги от папки.
			const untagged: string[] = [];
			const visit = (item: vscode.TestItem) => {
				if (!item.tags.some((tag) => tag.id === 'framework:onescript')) {
					untagged.push(item.label);
				}
				item.children.forEach(visit);
			};
			tree.items.forEach(visit);
			assert.deepStrictEqual(untagged, []);
		} finally {
			for (const disposable of explorer.disposables) {
				disposable.dispose();
			}
		}
	});

	test('у xUnit профили запуска и отладки есть на обработке, повтор метода охватывает все тесты', async function () {
		this.timeout(60_000);
		const root = fixturePath('xunit-panel');
		const runner = testingVRunner({ getWorkspaceRoot: () => root });
		const testing = new TestingController([new XUnitAdapter(runner)], runner, { current: true }, {
			id: '1c-platform-tools-tests-xunit-profiles', scanRootOf,
		});
		const internals = testing as unknown as ControllerInternals & {
			collectRunUnits(request: vscode.TestRunRequest): { items: vscode.TestItem[]; caseNames?: string[] }[];
		};
		try {
			testing.setProject(root);
			await testing.enqueueRebuild();
			const framework = internals.controller.items.get('framework:xunit')!;
			const file = [...framework.children][0][1];
			await internals.controller.resolveHandler?.(file);
			const methods = [...file.children].map(([, item]) => item);
			assert.strictEqual(methods.length, 3);
			assert.ok(file.tags.some(tag => tag.id === '1cpt:run'));
			assert.ok(file.tags.some(tag => tag.id === '1cpt:debug'));
			for (const item of methods) {
				assert.ok(item.uri && item.range);
				assert.ok(!item.tags.some(tag => tag.id.startsWith('1cpt:')));
			}
			const [unit] = internals.collectRunUnits(new vscode.TestRunRequest([methods[0]]));
			assert.strictEqual(unit.caseNames, undefined);
			assert.deepStrictEqual(unit.items.map(item => item.id), methods.map(item => item.id));
		} finally {
			testing.dispose();
		}
	});

	test('после прогона и при ручном обновлении перечитываются раскрытые тесты', async function () {
		this.timeout(60_000);
		const workspace = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(__filename))?.uri.fsPath;
		assert.ok(workspace);
		const root = await fs.mkdtemp(path.join(workspace, 'tests-during-run-'));
		const source = await fs.readFile(fixturePath('mutatos', 'panel', 'tests', '1Проверка.калькулятора.os'), 'utf8');
		const first = source.slice(0, source.indexOf('&ПараметризованныйТест'));
		const file = path.join(root, 'tests', 'Проверка.os');
		const runner = testingVRunner({ getWorkspaceRoot: () => root });
		const testing = runWithProject(root, () => new TestingController([new OneScriptAdapter(runner)], runner, { current: true }, {
			id: '1c-platform-tools-tests-during-run', scanRootOf,
		}));
		const state = testing as unknown as ControllerInternals & {
			activeRuns: number;
			rebuildPending: boolean;
			flushPendingRebuild(): void;
			disposeWatchers(): void;
		};
		const token = new vscode.CancellationTokenSource();
		try {
			await fs.mkdir(path.dirname(file));
			await fs.writeFile(file, first);
			await testing.enqueueRebuild();
			const branch = state.controller.items.get('framework:onescript')!;
			const item = [...branch.children][0][1];
			await state.controller.resolveHandler?.(item);
			assert.strictEqual(item.children.size, 1);

			// VS Code подключает файловый наблюдатель асинхронно.
			await new Promise(resolve => setTimeout(resolve, 1000));
			state.activeRuns = 1;
			await fs.writeFile(file, source);
			assert.ok(await waitFor(() => state.rebuildPending, 10_000), 'нет события об изменении');
			assert.strictEqual(item.children.size, 1);
			state.activeRuns = 0;
			state.flushPendingRebuild();
			assert.ok(await waitFor(() => item.children.size === 3, 10_000), 'новые тесты не появились');

			// Если событие пропущено, кнопка обновления всё равно должна перечитать файл.
			state.disposeWatchers();
			await fs.writeFile(file, first);
			await state.controller.refreshHandler?.(token.token);
			assert.strictEqual(item.children.size, 1);
		} finally {
			token.dispose();
			testing.dispose();
			await fs.rm(root, { recursive: true, force: true });
		}
	});

	test('смена 1testrunner и OneUnit обновляет профили раскрытого метода без &Тег', async function () {
		this.timeout(60_000);
		const root = fixturePath('mutatos', 'panel');
		const config = vscode.workspace.getConfiguration('1c-platform-tools');
		const key = 'test.onescriptRunner';
		const previous = config.inspect<string>(key)?.workspaceValue;
		const runner = testingVRunner({ getWorkspaceRoot: () => root });
		const testing = new TestingController([new OneScriptAdapter(runner)], runner, { current: true }, {
			id: '1c-platform-tools-tests-method-profiles', scanRootOf,
		});
		const { controller } = testing as unknown as ControllerInternals;
		const profiles = (item: vscode.TestItem) => item.tags.map(tag => tag.id).filter(id => id.startsWith('1cpt:'));
		try {
			testing.setProject(root);
			const selectRunner = async (value: string) => {
				await config.update(key, value, vscode.ConfigurationTarget.Workspace);
				await testing.enqueueRebuild();
			};
			await selectRunner('1testrunner');
			const framework = controller.items.get('framework:onescript')!;
			const file = [...framework.children][0][1];
			await controller.resolveHandler?.(file);
			const method = [...file.children][0][1];
			assert.ok(method.uri && method.range);
			assert.deepStrictEqual(profiles(file), ['1cpt:run']);
			assert.deepStrictEqual(profiles(method), []);
			await selectRunner('oneunit');
			for (const item of [framework, file, method]) {
				assert.deepStrictEqual(profiles(item), ['1cpt:run', '1cpt:oneunit']);
			}
			await selectRunner('1testrunner');
			assert.deepStrictEqual(profiles(method), []);
			assert.deepStrictEqual(profiles(file), ['1cpt:run']);
		} finally {
			testing.dispose();
			await config.update(key, previous, vscode.ConfigurationTarget.Workspace);
		}
	});
});
