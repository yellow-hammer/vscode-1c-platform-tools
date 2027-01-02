import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { PipelineEditorProvider } from '../../features/pipelines/pipelineEditorProvider';
import { VRunnerManager } from '../../shared/vrunnerManager';
import { emitPipelineRunEvent, type PipelineRunEvent } from '../../shared/pipelines/pipelineEvents';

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

	test('отказ VS Code применить правку не подтверждает сохранение', async () => {
		mock.method(vscode.workspace, 'applyEdit', async () => false);
		const messages = await save('');
		assert.ok(messages.includes('saveFailed'));
		assert.ok(!messages.includes('saved'));
		assert.strictEqual(fs.readFileSync(file, 'utf8'), '');
	});

	test('после отказа записи обычное сохранение не возвращает отменённую правку', async () => {
		const original = `{"pipelines":[${OWN}]}`;
		const messages = await save(original, true);
		assert.ok(messages.includes('saveFailed'));
		const doc = await vscode.workspace.openTextDocument(file);
		assert.strictEqual(doc.getText(), original);
		if (doc.isDirty) {
			assert.ok(await doc.save());
		}
		assert.strictEqual(fs.readFileSync(file, 'utf8'), original);
	});

	teardown(() => {
		dispose();
		mock.restoreAll();
		fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
	});

	/** Открывает файл в редакторе и сохраняет форму. Возвращает типы ответов форме. */
	async function save(text: string, failSave = false, version?: number): Promise<string[]> {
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
		const doc = await vscode.workspace.openTextDocument(file);
		const session = failSave ? Object.create(doc, { save: { value: async () => false } }) as vscode.TextDocument : doc;
		await provider.resolveCustomTextEditor(session, panel);
		assert.ok(receive, 'редактор не слушает форму');
		await receive({ type: 'save', data: [NEW], version: version ?? doc.version });
		return posted;
	}

	test('запоздавшая запись формы не заменяет новую версию файла', async () => {
		const original = `{"pipelines":[${OWN}]}`;
		const posted = await save(original, false, 0);
		assert.ok(posted.includes('saveFailed'));
		assert.strictEqual(fs.readFileSync(file, 'utf8'), original);
	});

	test('файл с ошибкой не перезаписывается', async () => {
		const broken = `{"pipelines":[${OWN},]}`;

		const posted = await save(broken);

		assert.strictEqual(fs.readFileSync(file, 'utf8'), broken);
		assert.ok(posted.includes('saveFailed'));
		assert.ok(!posted.includes('saved'));
	});

	test('цепочки с одинаковым идентификатором в разных проектах получают только свой отчёт', async () => {
		const posted = await save('{"pipelines":[]}');
		const finish: PipelineRunEvent = { kind: 'finish', pipelineId: NEW.id, success: true, cancelled: false, nodes: [], durationMs: 1 };
		emitPipelineRunEvent(path.join(root, 'second'), finish);
		assert.ok(!posted.includes('run'));
		emitPipelineRunEvent(root, finish);
		assert.strictEqual(posted.filter(type => type === 'run').length, 1);
	});

	test('исправный файл сохраняется', async () => {
		const posted = await save(`{"pipelines":[${OWN}]}`);

		const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as { pipelines: { id: string }[] };
		assert.deepStrictEqual(saved.pipelines.map((item) => item.id), ['new']);
		assert.ok(posted.includes('saved'));
	});
});
