import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { HooksEditorProvider } from '../../features/hooks/hooksEditorProvider';

const OWN = '"1c-platform-tools.test.configure":{"pre":"echo 1"}';
const NEW = { '1c-platform-tools.test.allure': { post: [{ command: 'echo 2' }] } };

suite('редактор хуков: сохранение', () => {
	let root: string;
	let file: string;
	let dispose: () => void;

	setup(() => {
		root = fs.mkdtempSync(path.join(os.tmpdir(), 'hooks-editor-'));
		file = path.join(root, '.1cpt', 'hooks.json');
		fs.mkdirSync(path.dirname(file));
		dispose = () => undefined;
	});

	teardown(() => {
		dispose();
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
		const provider = new HooksEditorProvider(vscode.Uri.file(path.resolve(__dirname, '../../..')));
		await provider.resolveCustomTextEditor(await vscode.workspace.openTextDocument(file), panel);
		assert.ok(receive, 'редактор не слушает форму');
		await receive({ type: 'save', data: NEW });
		return posted;
	}

	for (const [name, broken] of [
		['с ошибкой JSON', `{"hooks":{${OWN},}}`],
		['без объекта hooks', `{${OWN}}`],
	]) {
		test(`файл ${name} не перезаписывается`, async () => {
			const posted = await save(broken);

			assert.strictEqual(fs.readFileSync(file, 'utf8'), broken);
			assert.ok(posted.includes('saveFailed'));
			assert.ok(!posted.includes('saved'));
		});
	}

	for (const [name, text] of [
		['исправный', `{"hooks":{${OWN}}}`],
		['пустой', ''],
	]) {
		test(`${name} файл сохраняется`, async () => {
			const posted = await save(text);

			const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as { hooks: Record<string, unknown> };
			assert.deepStrictEqual(Object.keys(saved.hooks), Object.keys(NEW));
			assert.ok(posted.includes('saved'));
		});
	}
});
