import * as assert from 'node:assert';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { ProfileEditorProvider } from '../../features/profileEditor/profileEditorProvider';

suite('редактор профиля запуска', () => {
	test('повтор после отказа записи сохраняет выбранный параметр без повторного подбора', async () => {
		const root = await fs.mkdtemp(path.join(os.tmpdir(), 'profile-retry-'));
		const file = path.join(root, 'env.json');
		const extension = path.resolve(__dirname, '../../..');
		let receive: (message: unknown) => Promise<void>;
		let dispose: (() => void) | undefined;
		const responses: { type: string; request?: unknown }[] = [];
		const panel = {
			webview: {
				onDidReceiveMessage(handler: typeof receive) { receive = handler; },
				postMessage(message: typeof responses[number]) { responses.push(message); },
			},
			onDidDispose(handler: () => void) { dispose = handler; },
		} as unknown as vscode.WebviewPanel;
		try {
			await fs.writeFile(file, '{}');
			const doc = await vscode.workspace.openTextDocument(file);
			let attempts = 0;
			let picks = 0;
			const session = Object.create(doc, {
				save: { value: async () => ++attempts > 1 && await doc.save() },
			}) as vscode.TextDocument;
			mock.method(vscode.window, 'showQuickPick', async (items: { option?: unknown }[]) =>
				++picks === 1 ? items.find(item => item.option) : undefined);
			const provider = new ProfileEditorProvider(extension, vscode.Uri.file(extension));
			await provider.resolveCustomTextEditor(session, panel);
			await receive!({ type: 'pickAdd', sectionId: 'default' });
			const failure = responses.at(-1);
			assert.strictEqual(failure?.type, 'saveFailed');
			assert.strictEqual(await fs.readFile(file, 'utf8'), '{}');
			assert.ok(failure?.request);
			const selected = doc.getText();
			assert.notStrictEqual(selected, '{}');
			await receive!(failure.request);
			assert.strictEqual(picks, 1);
			assert.strictEqual(attempts, 2);
			assert.strictEqual(responses.at(-1)?.type, 'model');
			assert.strictEqual(await fs.readFile(file, 'utf8'), selected);
			assert.ok(!doc.isDirty);
		} finally {
			dispose?.();
			mock.restoreAll();
			await fs.rm(root, { recursive: true, force: true, maxRetries: 3 });
		}
	});
});
