import * as assert from 'node:assert';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import {
	openMetadataSourcePropertiesPanel,
	type SourcePropertiesDto,
} from '../../features/metadata/metadataSourcePropertiesPanel';
import { createMockExtensionContext } from '../fixtures/mocks/vscodeMocks';

suite('свойства конфигурации: ответ на сохранение', () => {
	teardown(() => mock.restoreAll());

	for (const ok of [true, false]) {
		test(ok ? 'сохранённое возвращается в форму' : 'после неудачи поля формы не заменяются', async () => {
			const posted: { type: string; ok?: boolean; payload?: SourcePropertiesDto }[] = [];
			const onDispose: (() => void)[] = [];
			let send: ((message: unknown) => Promise<void>) | undefined;
			mock.method(vscode.window, 'createWebviewPanel', () => ({
				webview: {
					html: '',
					cspSource: '',
					asWebviewUri: (uri: vscode.Uri) => uri,
					postMessage: async (message: { type: string }) => {
						posted.push(message);
						return true;
					},
					onDidReceiveMessage: (handler: (message: unknown) => Promise<void>) => {
						send = handler;
						return new vscode.Disposable(() => undefined);
					},
				},
				active: true,
				visible: true,
				reveal: () => undefined,
				onDidChangeViewState: () => new vscode.Disposable(() => undefined),
				onDidDispose: (handler: () => void) => {
					onDispose.push(handler);
					return new vscode.Disposable(() => undefined);
				},
			}));
			const before = { name: 'Конфигурация', synonym: 'Прежний' } as SourcePropertiesDto;
			const edited = { ...before, synonym: 'Новый' };
			try {
				await openMetadataSourcePropertiesPanel(
					createMockExtensionContext(),
					{ configurationXmlAbs: 'C:/ws/src/cf/Configuration.xml', label: 'Конфигурация', sourceKind: 'main' } as
						Parameters<typeof openMetadataSourcePropertiesPanel>[1],
					before,
					async () => ok,
					async () => undefined
				);
				assert.ok(send, 'вкладка не слушает форму');
				await send({ type: 'save', payload: edited });

				const saved = posted.find((message) => message.type === 'saved');
				assert.strictEqual(saved?.ok, ok);
				assert.strictEqual(saved.payload?.synonym, ok ? 'Новый' : undefined);
			} finally {
				onDispose.forEach((handler) => handler());
			}
		});
	}
});
