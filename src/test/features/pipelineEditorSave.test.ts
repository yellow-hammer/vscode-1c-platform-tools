import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { PipelineEditorProvider } from '../../features/pipelines/pipelineEditorProvider';
import { VRunnerManager } from '../../shared/vrunnerManager';

const OWN = '{"id":"my","name":"Моя сборка","nodes":[],"edges":[]}';
const NEW = { id: 'new', name: 'Новый пайплайн', nodes: [], edges: [] };

suite('редактор пайплайнов: сохранение', () => {
	let root: string;
	let file: string;
	let dispose: () => void;

	setup(() => {
		root = fs.mkdtempSync(path.join(os.tmpdir(), 'pipeline-editor-'));
		file = path.join(root, '.1cpt', 'pipelines.json');
		fs.mkdirSync(path.dirname(file));
		dispose = () => undefined;
		mock.method(VRunnerManager.getInstance(), 'getVRunnerVersion', async () => undefined);
	});

	teardown(() => {
		dispose();
		mock.restoreAll();
		fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
	});

	/** Открывает файл в редакторе и сохраняет форму. Возвращает типы ответов форме. */
	async function save(text: string): Promise<string[]> {
		fs.writeFileSync(file, text, 'utf8');
		const posted: string[] = [];
		const onDispose: (() => void)[] = [];
		let receive: ((message: unknown) => Promise<void>) | undefined;
		const panel = {
			webview: {
				postMessage: async (message: { type: string }) => {
					posted.push(message.type);
					return true;
				},
				onDidReceiveMessage: (handler: (message: unknown) => Promise<void>) => {
					receive = handler;
					return new vscode.Disposable(() => undefined);
				},
			},
			onDidDispose: (handler: () => void) => {
				onDispose.push(handler);
				return new vscode.Disposable(() => undefined);
			},
		} as unknown as vscode.WebviewPanel;
		dispose = () => onDispose.forEach((handler) => handler());
		const provider = new PipelineEditorProvider(vscode.Uri.file(path.resolve(__dirname, '../../..')));
		await provider.resolveCustomTextEditor(await vscode.workspace.openTextDocument(file), panel);
		assert.ok(receive, 'редактор не слушает форму');
		await receive({ type: 'save', data: [NEW] });
		return posted;
	}

	test('файл с ошибкой не перезаписывается', async () => {
		const broken = `{"pipelines":[${OWN},]}`;

		const posted = await save(broken);

		assert.strictEqual(fs.readFileSync(file, 'utf8'), broken);
		assert.ok(posted.includes('saveFailed'));
		assert.ok(!posted.includes('saved'));
	});

	test('исправный файл сохраняется', async () => {
		const posted = await save(`{"pipelines":[${OWN}]}`);

		const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as { pipelines: { id: string }[] };
		assert.deepStrictEqual(saved.pipelines.map((item) => item.id), ['new']);
		assert.ok(posted.includes('saved'));
	});
});
