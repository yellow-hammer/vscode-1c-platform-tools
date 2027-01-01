import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { registerFormEditor } from '../../features/metadata/formViewerPanel';
import type { PropertyListEditor, PropertyPaletteViewProvider } from '../../features/properties/propertyPaletteView';
import { fixturePath } from '../fixtures/helpers/fixturePath';
import { createMockExtensionContext } from '../fixtures/mocks/vscodeMocks';

/** Сообщения идут через штатные обработчики формы и конструктора. */
function testPanel() {
	let initialized!: () => void;
	const ready = new Promise<void>(resolve => { initialized = resolve; });
	const messages = new vscode.EventEmitter<unknown>();
	const closed = new vscode.EventEmitter<void>();
	const replies = new vscode.EventEmitter<{ type: string; ok?: boolean; error?: string }>();
	const panel = {
		onDidDispose: closed.event,
		onDidChangeViewState: () => new vscode.Disposable(() => undefined),
		dispose: () => closed.fire(),
		webview: {
			asWebviewUri: (uri: vscode.Uri) => uri, cspSource: '',
			onDidReceiveMessage: (listener: (message: unknown) => void) => {
				initialized();
				return messages.event(listener);
			},
			postMessage: async (message: { type: string }) => { replies.fire(message); return true; },
		},
	} as unknown as vscode.WebviewPanel;
	function submit(message: object): Promise<string | undefined> {
		return new Promise(resolve => {
			closed.event(() => resolve(undefined));
			replies.event(reply => { if (reply.type === 'saved') { resolve(reply.error); } });
			messages.fire(message);
		});
	}
	return { panel, messages, closed, replies, ready, submit };
}

suite('динамический список формы через md-sparrow', () => {
	for (const scenario of ['тот же реквизит', 'другое выделение', 'настройки списка', 'изменённая форма'] as const) {
		test(scenario, async function () {
			const jarPath = process.env.MD_SPARROW_JAR;
			if (!jarPath) { this.skip(); return; }
			this.timeout(60_000);
			const root = await fs.mkdtemp(path.join(os.tmpdir(), 'form-list-'));
			const file = path.join(root, 'Ext', 'Form.xml');
			const form = testPanel();
			const editor = testPanel();
			const context = { ...createMockExtensionContext(), globalStorageUri: vscode.Uri.file(root) };
			const token = new vscode.CancellationTokenSource();
			const config = vscode.workspace.getConfiguration;
			mock.method(vscode.workspace, 'getConfiguration', (section?: string) => {
				const settings = config(section);
				if (section !== '1c-platform-tools') { return settings; }
				const paths: Record<string, string> = {
					'components.path.metadataJar': jarPath, 'components.path.java': process.env.MD_SPARROW_JAVA || 'java',
				};
				return { ...settings, get: (key: string, fallback: unknown) => paths[key] ?? settings.get(key, fallback) };
			});
			let provider!: vscode.CustomTextEditorProvider;
			let editList!: PropertyListEditor;
			mock.method(vscode.window, 'registerCustomEditorProvider', (_id: string, value: vscode.CustomTextEditorProvider) => {
				provider = value;
				return new vscode.Disposable(() => undefined);
			});
			mock.method(vscode.commands, 'registerCommand', () => new vscode.Disposable(() => undefined));
			mock.method(vscode.window, 'createWebviewPanel', () => editor.panel);
			const palette = {
				show: (_file: string, _state: unknown, _apply: unknown, _preview: unknown, edit: PropertyListEditor) => { editList = edit; },
				clear: () => undefined,
			} as unknown as PropertyPaletteViewProvider;
			const registration = registerFormEditor(context, palette);
			try {
				await fs.mkdir(path.dirname(file));
				await fs.copyFile(fixturePath('metadata', 'dynamic-list', 'Form.xml'), file);
				const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
				const select = (selection: object) => form.messages.fire({ type: 'select', selection, version: document.version });
				await provider.resolveCustomTextEditor(document, form.panel, token.token);
				select({ kind: 'attributes', name: 'Список' });
				const settings = scenario === 'настройки списка';
				const text = 'ВЫБРАТЬ 1 КАК НовыйЗапрос';
				const expected = settings ? '<dcsset:field>Код</dcsset:field>' : text;
				assert.ok(!document.getText().includes(expected));
				const opened = editList(settings ? 'dynamicList.settings' : 'dynamicList.queryText', '', {}, async () => undefined);
				await Promise.race([editor.ready, opened.then(() => assert.fail('Конструктор не открылся'))]);
				select(scenario === 'тот же реквизит' ? { kind: 'attributes', name: 'Список' } : { kind: 'form' });
				if (settings) {
					assert.ifError(await editor.submit({
						type: 'dcs/set-order', variant: 'Основной', payload: { path: [], items: [{ kind: 'field', field: 'Код', orderType: 'Asc' }] },
					}));
				}
				if (scenario === 'изменённая форма') {
					const change = new vscode.WorkspaceEdit();
					change.insert(document.uri, document.positionAt(document.getText().length), '\n');
					assert.ok(await vscode.workspace.applyEdit(change));
				}
				const error = await editor.submit(settings ? { type: 'formList/accept' }
					: { type: 'dcs/apply-query', dataSet: 'Список', text, addParameters: [], autofill: false });
				if (scenario === 'изменённая форма') {
					assert.ok(error);
					assert.ok(!document.getText().includes(text));
					editor.panel.dispose();
				} else {
					assert.ifError(error);
					assert.ok(document.getText().includes(expected));
					assert.ok(document.isDirty);
				}
				await opened;
				await document.save();
			} finally {
				form.panel.dispose();
				editor.panel.dispose();
				for (const page of [form, editor]) {
					vscode.Disposable.from(page.closed, page.messages, page.replies).dispose();
				}
				vscode.Disposable.from(registration, token, ...context.subscriptions).dispose();
				mock.restoreAll();
				await fs.rm(root, { force: true, recursive: true, maxRetries: 5 });
			}
		});
	}
});
