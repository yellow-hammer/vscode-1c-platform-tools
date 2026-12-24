import * as assert from 'node:assert';
import * as path from 'node:path';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { adminSections, toAdminForm, validateAdminForm } from '../../features/clusters/adminProperties';
import { PropertiesPanel, type PropertiesDescriptor } from '../../features/clusters/propertiesPanel';

const EXTENSION_ROOT = vscode.Uri.file(path.resolve(__dirname, '../../..'));

/** Введённое в карточку нового администратора. */
const FILLED = { ...toAdminForm(), name: 'rac', descr: 'Администратор', pwd: 'secret' };

interface PostedMessage {
	readonly type: string;
	readonly message?: string;
}

suite('карточка объекта кластера: сообщение после сохранения', () => {
	let posted: PostedMessage[];
	let send: (message: unknown) => Promise<void>;
	let panel: PropertiesPanel;

	setup(() => {
		posted = [];
		const onDispose: (() => void)[] = [];
		mock.method(vscode.window, 'createWebviewPanel', () => ({
			webview: {
				html: '',
				postMessage: async (message: PostedMessage) => {
					posted.push(message);
					return true;
				},
				onDidReceiveMessage: (handler: (message: unknown) => Promise<void>) => {
					send = handler;
					return new vscode.Disposable(() => undefined);
				},
			},
			onDidDispose: (handler: () => void) => {
				onDispose.push(handler);
				return new vscode.Disposable(() => undefined);
			},
			dispose: () => onDispose.forEach((handler) => handler()),
		}));
		panel = new PropertiesPanel('test', EXTENSION_ROOT);
	});

	teardown(() => {
		panel.dispose();
		mock.restoreAll();
	});

	/** Сохраняет заполненную карточку и возвращает текст рядом с «Сохранено». */
	async function savedMessage(changed: boolean, reloads = true): Promise<string | undefined> {
		let loads = 0;
		const descriptor: PropertiesDescriptor = {
			key: 'admin-new',
			title: 'Новый администратор кластера',
			subtitle: '',
			sections: adminSections(false),
			validate: validateAdminForm,
			load: async () =>
				loads++ === 0 || reloads
					? { ok: true, values: toAdminForm() }
					: { ok: false, message: 'сервер не отвечает' },
			save: async () => ({ ok: true, changed }),
		};
		await panel.open(descriptor);
		await send({ type: 'save', data: FILLED });
		const saved = posted.find((message) => message.type === 'saved');
		assert.ok(saved, 'карточка не сообщила о сохранении');
		return saved.message;
	}

	test('без перечитывания введённое не считается непринятым', async () => {
		assert.strictEqual(await savedMessage(false), undefined);
	});

	test('если перечитать не удалось, введённое не считается непринятым', async () => {
		assert.strictEqual(await savedMessage(true, false), undefined);
	});

	test('после перечитывания непринятые поля названы', async () => {
		const message = await savedMessage(true);
		assert.ok(message);
		const reported = adminSections(false)
			.flatMap((section) => section.fields)
			.filter((field) => message.includes(field.title))
			.map((field) => field.key);
		assert.deepStrictEqual(new Set(reported), new Set(['name', 'descr', 'pwd']));
	});
});
