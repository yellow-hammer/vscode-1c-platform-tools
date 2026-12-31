import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { openErCanvasPanel, type ErGraphLoader } from '../../features/metadata/er/erCanvasPanel';
import { MdSparrowOutdatedError } from '../../features/metadata/mdSparrowErrors';
import type { ErGraph, ErScope } from '../../features/metadata/er/erTypes';
import { sameProjectRoot } from '../../shared/workspaceProjects';
import { fixturePath } from '../fixtures/helpers/fixturePath';
import { createMockExtensionContext } from '../fixtures/mocks/vscodeMocks';

const EXTENSION_ROOT = path.resolve(__dirname, '../../..');
const FIXTURE_GRAPH = fixturePath('er', 'ssl31-anketirovanie.json');
const ANKETA_DOC = 'Document.Анкета';

interface PostedMessage {
	readonly type: string;
	readonly payload?: {
		readonly defaultFormat?: string;
		readonly catalog?: readonly { readonly key: string }[];
		readonly subgraph?: { readonly nodes: readonly { readonly key: string }[] };
		readonly scope?: { readonly seeds: readonly string[] };
	};
}

interface FakePanel {
	readonly posted: PostedMessage[];
	send(message: unknown): void;
	dispose(): void;
}

/** Панели webview без окна: сообщения в webview копятся, из webview шлёт тест. */
function stubWebviewPanels(ready = true): { panels: FakePanel[]; restore: () => void } {
	const original = Object.getOwnPropertyDescriptor(vscode.window, 'createWebviewPanel');
	const panels: FakePanel[] = [];
	const create = (): vscode.WebviewPanel => {
		const posted: PostedMessage[] = [];
		let receive: (message: unknown) => void = () => undefined;
		const disposeListeners: (() => void)[] = [];
		const webview = {
			html: '',
			cspSource: 'test',
			asWebviewUri: (uri: vscode.Uri) => uri,
			postMessage: async (message: PostedMessage) => {
				posted.push(message);
				return true;
			},
			onDidReceiveMessage: (listener: (message: unknown) => void) => {
				receive = listener;
				if (ready) { listener({ type: 'ready' }); }
				return new vscode.Disposable(() => undefined);
			},
		};
		const dispose = () => {
			for (const listener of disposeListeners) {
				listener();
			}
		};
		panels.push({ posted, send: (message) => receive(message), dispose });
		return {
			webview,
			reveal: () => undefined,
			onDidDispose: (listener: () => void) => {
				disposeListeners.push(listener);
				return new vscode.Disposable(() => undefined);
			},
			dispose,
		} as unknown as vscode.WebviewPanel;
	};
	Object.defineProperty(vscode.window, 'createWebviewPanel', { value: create, configurable: true, writable: true });
	return {
		panels,
		restore: () => {
			if (original) {
				Object.defineProperty(vscode.window, 'createWebviewPanel', original);
			}
		},
	};
}

function graphOf(root: string, keys?: readonly string[]): ErGraph {
	const fixture = JSON.parse(fs.readFileSync(FIXTURE_GRAPH, 'utf8')) as ErGraph;
	const nodes = keys ? fixture.nodes.filter((node) => keys.includes(node.key)) : fixture.nodes;
	const edges = keys ? [] : fixture.edges;
	return { ...fixture, projectRoot: root, nodes, edges, nodeCount: nodes.length, edgeCount: edges.length };
}

function selection(seeds: readonly string[], hops: number): ErScope {
	return { kind: 'selection', label: seeds.join(', '), seeds, hops, objectTypes: [], relationKinds: null };
}

const catalogs = (panel: FakePanel) =>
	panel.posted
		.filter((message) => message.type === 'graphReady')
		.map((message) => (message.payload?.catalog ?? []).map((entry) => entry.key));

const subgraphs = (panel: FakePanel) =>
	panel.posted
		.filter((message) => message.type === 'setSubgraph')
		.map((message) => (message.payload?.subgraph?.nodes ?? []).map((node) => node.key));

async function waitFor(condition: () => boolean): Promise<void> {
	const deadline = Date.now() + 10_000;
	while (!condition()) {
		assert.ok(Date.now() < deadline, 'не дождались');
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
}

async function exportDiagram(panel: FakePanel, message: unknown, dir: string): Promise<string> {
	const status = mock.method(vscode.window, 'setStatusBarMessage');
	try {
		panel.send(message);
		// Файл появляется до окончания записи. Подтверждение с его именем приходит после закрытия.
		await waitFor(() => {
			const [name] = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
			return !!name && status.mock.calls.some(call => call.arguments[0].includes(name));
		});
		const files = fs.readdirSync(dir);
		assert.strictEqual(files.length, 1);
		return fs.readFileSync(path.join(dir, files[0]), 'utf8');
	} finally {
		status.mock.restore();
	}
}

suite('ER-диаграмма: смена проекта', () => {
	let stub: { panels: FakePanel[]; restore: () => void };
	let restoreConfiguration: () => void;
	let temp: string;
	let first: string;
	let second: string;
	let metadataJar: string;
	const context = createMockExtensionContext(undefined, EXTENSION_ROOT);

	setup(() => {
		stub = stubWebviewPanels();
		temp = fs.mkdtempSync(path.join(os.tmpdir(), 'er-canvas-'));
		metadataJar = '';
		first = path.join(temp, 'учёт');
		second = path.join(temp, 'склад');
		const original = vscode.workspace.getConfiguration;
		const config = mock.method(vscode.workspace, 'getConfiguration', (section?: string, scope?: vscode.ConfigurationScope | null) => {
			const settings = original(section, scope);
			if (section !== '1c-platform-tools' || !(scope instanceof vscode.Uri) || !sameProjectRoot(scope.fsPath, second)) {
				return settings;
			}
			const values: Record<string, string> = { 'components.path.metadataJar': metadataJar, 'metadata.er.defaultExportFormat': 'png', 'metadata.er.path.export': 'docs/diagrams' };
			return { ...settings, get: (key: string, fallback: unknown) => values[key] ?? settings.get(key, fallback) };
		});
		restoreConfiguration = () => config.mock.restore();
	});

	teardown(() => {
		for (const panel of stub.panels) {
			panel.dispose();
		}
		restoreConfiguration();
		stub.restore();
		fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
	});

	test('устаревший JAR из настроек проекта не запускается повторно', async () => {
		metadataJar = path.join(second, 'md-sparrow.jar');
		let attempts = 0;
		await openErCanvasPanel({
			context, workspaceRoot: second, initialScope: selection([ANKETA_DOC], 0),
			loadGraph: async () => {
				attempts++;
				throw new MdSparrowOutdatedError();
			},
		});
		const [panel] = stub.panels;
		await waitFor(() => panel.posted.some(message => message.type === 'loadError'));
		assert.strictEqual(attempts, 1);
		assert.match(JSON.stringify(panel.posted.find(message => message.type === 'loadError')?.payload), /components\.path\.metadataJar/);
	});

	test('панель получает граф из кэша даже при позднем запуске webview', async () => {
		stub.restore();
		stub = stubWebviewPanels(false);
		await openErCanvasPanel({
			context, workspaceRoot: first, initialScope: selection([ANKETA_DOC], 0),
			loadGraph: async () => graphOf(first, [ANKETA_DOC]),
		});
		const [panel] = stub.panels;
		await new Promise<void>((resolve) => setImmediate(resolve));
		assert.deepStrictEqual(catalogs(panel), []);
		panel.send({ type: 'ready' });
		await waitFor(() => catalogs(panel).length === 1);
		assert.deepStrictEqual(catalogs(panel)[0], [ANKETA_DOC]);
	});

	test('полный экспорт сохраняет глубину выборки при ограничении числа узлов на экране', async () => {
		const fixture = graphOf(second);
		const [seed, template] = fixture.nodes;
		const targets = Array.from({ length: 501 }, (_, i) => ({
			...template, key: template.key + i, name: template.name + i, synonym: '',
		}));
		const nodes = [seed, ...targets];
		const edges = targets.map((target) => ({ ...fixture.edges[0], sourceKey: seed.key, targetKey: target.key }));
		await openErCanvasPanel({
			context, workspaceRoot: second, initialScope: selection([seed.key], 1),
			loadGraph: async () => ({ ...fixture, nodes, edges, nodeCount: nodes.length, edgeCount: edges.length }),
		});
		const [panel] = stub.panels;
		await waitFor(() => catalogs(panel).length === 1);
		const picker = mock.method(vscode.window, 'showQuickPick', async () => 'Mermaid');
		try {
			const dir = path.join(second, 'docs', 'diagrams');
			const diagram = await exportDiagram(panel, { type: 'exportFull' }, dir);
			for (const node of targets) { assert.ok(diagram.includes(node.name), node.key); }
		} finally {
			picker.mock.restore();
		}
	});

	test('открытая панель показывает граф другого проекта и сохраняет экспорт в него', async () => {
		const loaded: string[] = [];
		const loadGraph: ErGraphLoader = async (_context, root) => {
			loaded.push(root);
			return sameProjectRoot(root, first) ? graphOf(first) : graphOf(second, [ANKETA_DOC]);
		};

		await openErCanvasPanel({ context, workspaceRoot: first, initialScope: selection([], 0), loadGraph });
		const [panel] = stub.panels;
		await waitFor(() => catalogs(panel).length === 1);
		await openErCanvasPanel({ context, workspaceRoot: second, initialScope: selection([ANKETA_DOC], 1), loadGraph });
		await waitFor(() => catalogs(panel).length === 2);

		assert.strictEqual(stub.panels.length, 1);
		assert.deepStrictEqual(loaded, [first, second]);
		assert.strictEqual(panel.posted.find(message => message.type === 'init')?.payload?.defaultFormat, 'png');
		assert.deepStrictEqual(catalogs(panel).at(-1), [ANKETA_DOC]);

		const diagram = await exportDiagram(panel, {
			type: 'exportContent',
			payload: { format: 'mermaid', fileExtension: 'md', scopeLabel: 'Анкета', content: 'flowchart LR', base64: false },
		}, path.join(second, 'docs', 'diagrams'));
		assert.strictEqual(diagram, 'flowchart LR');
		assert.ok(!fs.existsSync(first));
	});

	test('если вместо папки экспорта указан файл, панель сообщает об ошибке без подтверждения сохранения', async () => {
		const exportDir = path.join(second, 'docs', 'diagrams');
		fs.mkdirSync(path.dirname(exportDir), { recursive: true });
		fs.writeFileSync(exportDir, 'файл на месте каталога', 'utf8');
		const loadGraph: ErGraphLoader = async () => graphOf(second, [ANKETA_DOC]);
		await openErCanvasPanel({ context, workspaceRoot: second, initialScope: selection([ANKETA_DOC], 1), loadGraph });
		const [panel] = stub.panels;
		await waitFor(() => catalogs(panel).length === 1);

		const showError = mock.method(vscode.window, 'showErrorMessage', async () => undefined);
		const status = mock.method(vscode.window, 'setStatusBarMessage');
		try {
			panel.send({
				type: 'exportContent',
				payload: { format: 'mermaid', fileExtension: 'md', scopeLabel: 'Анкета', content: 'flowchart LR', base64: false },
			});

			await waitFor(() => showError.mock.callCount() > 0);
			assert.strictEqual(showError.mock.callCount(), 1);
			assert.strictEqual(status.mock.callCount(), 0);
		} finally {
			status.mock.restore();
			showError.mock.restore();
		}
	});

	test('до загрузки графа другого проекта панель пуста, действия над прежним графом не выполняются', async () => {
		let releaseSecond: () => void = () => undefined;
		const secondLoaded = new Promise<void>((resolve) => {
			releaseSecond = resolve;
		});
		const loadGraph: ErGraphLoader = async (_context, root) => {
			if (sameProjectRoot(root, first)) {
				return graphOf(first);
			}
			await secondLoaded;
			return graphOf(second, [ANKETA_DOC]);
		};
		const opened: string[] = [];
		const openTextDocument = Object.getOwnPropertyDescriptor(vscode.workspace, 'openTextDocument');
		Object.defineProperty(vscode.workspace, 'openTextDocument', {
			value: async (uri: vscode.Uri) => {
				opened.push(uri.fsPath);
				throw new Error('открытие файла в тесте');
			},
			configurable: true,
			writable: true,
		});
		try {
			await openErCanvasPanel({ context, workspaceRoot: first, initialScope: selection([], 0), loadGraph });
			const [panel] = stub.panels;
			await waitFor(() => catalogs(panel).length === 1);
			await openErCanvasPanel({ context, workspaceRoot: second, initialScope: selection([ANKETA_DOC], 1), loadGraph });

			const resets = panel.posted.filter((message) => message.type === 'init');
			assert.strictEqual(resets.length, 1);
			assert.deepStrictEqual(resets[0].payload?.catalog, []);
			assert.deepStrictEqual(resets[0].payload?.subgraph?.nodes, []);
			assert.deepStrictEqual(resets[0].payload?.scope?.seeds, [ANKETA_DOC]);

			panel.send({ type: 'openObject', payload: { key: ANKETA_DOC, sourceId: '', relativePath: 'src/cf/Documents/Анкета.xml' } });
			panel.send({
				type: 'exportContent',
				payload: { format: 'mermaid', fileExtension: 'md', scopeLabel: 'Анкета', content: 'flowchart LR', base64: false },
			});
			panel.send({ type: 'requestScope', payload: { scope: selection(['Catalog.Прежний'], 0) } });
			await new Promise((resolve) => setTimeout(resolve, 50));

			assert.deepStrictEqual(opened, []);
			assert.ok(!fs.existsSync(second));
			assert.deepStrictEqual(subgraphs(panel), []);

			releaseSecond();
			await waitFor(() => catalogs(panel).length === 2);
			const ready = panel.posted.filter((message) => message.type === 'graphReady').at(-1);
			assert.deepStrictEqual(ready?.payload?.scope?.seeds, [ANKETA_DOC]);
			assert.deepStrictEqual(ready?.payload?.subgraph?.nodes.map((node) => node.key), [ANKETA_DOC]);
		} finally {
			if (openTextDocument) {
				Object.defineProperty(vscode.workspace, 'openTextDocument', openTextDocument);
			}
		}
	});

	test('граф прежнего проекта, загруженный позже, в панель не попадает', async () => {
		let releaseFirst: () => void = () => undefined;
		const firstLoaded = new Promise<void>((resolve) => {
			releaseFirst = resolve;
		});
		let firstDone = false;
		const loadGraph: ErGraphLoader = async (_context, root) => {
			if (sameProjectRoot(root, first)) {
				await firstLoaded;
				firstDone = true;
				return graphOf(first);
			}
			return graphOf(second, [ANKETA_DOC]);
		};

		await openErCanvasPanel({ context, workspaceRoot: first, initialScope: selection([], 0), loadGraph });
		const [panel] = stub.panels;
		await openErCanvasPanel({ context, workspaceRoot: second, initialScope: selection([ANKETA_DOC], 1), loadGraph });
		await waitFor(() => catalogs(panel).length === 1);
		releaseFirst();
		await waitFor(() => firstDone);
		await new Promise((resolve) => setTimeout(resolve, 50));

		assert.deepStrictEqual(catalogs(panel), [[ANKETA_DOC]]);
		panel.send({ type: 'requestScope', payload: { scope: selection([ANKETA_DOC], 1) } });
		await waitFor(() => subgraphs(panel).length === 1);
		assert.deepStrictEqual(subgraphs(panel), [[ANKETA_DOC]]);
	});
});
