import * as assert from 'node:assert';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import {
	loadSourcePropertyDictionaries,
	openMetadataSourcePropertiesPanel,
	sourceDraft,
	type SourcePropertiesDto,
} from '../../features/metadata/metadataSourcePropertiesPanel';
import { createMockExtensionContext } from '../fixtures/mocks/vscodeMocks';

suite('свойства конфигурации: ответ на сохранение', () => {
	teardown(() => mock.restoreAll());

	test('ошибка чтения ролей не сбрасывает словарь значений и набор вариантов конфигурации', async () => {
		const labels = { values: { RUSSIAN: 'Русский' }, byProperty: {} };
		const variants = ['RUSSIAN', 'ENGLISH'];
		const result = await loadSourcePropertyDictionaries('Configuration.xml', 'V2_20', async (params) => {
			if (params.op === 'cf-list-child-objects') { throw new Error('Нет доступа к списку ролей'); }
			return { exitCode: 0, stderr: '', stdout: JSON.stringify(params.op === 'cf-enum-labels' ? labels : {
				'configuration.scriptVariant': variants,
				'commonModule.returnValuesReuse': ['DONT_USE'],
			}) };
		});
		assert.deepStrictEqual(result, { enums: { scriptVariant: variants }, labels, roleNames: [] });
	});

	test('после закрытия сохраняются только правки, включая ввод во время записи', () => {
		const before = { name: 'Проект', comment: 'Исходный', defaultRoles: [] } as unknown as SourcePropertiesDto;
		const sent = { ...before, comment: 'Отправлен' };
		const edited = { ...sent, comment: 'Изменён', defaultRoles: ['Role.Оператор'] };
		assert.strictEqual(sourceDraft(sent, sent), undefined);
		const pending = sourceDraft(sent, edited);
		assert.deepStrictEqual(pending?.base, { comment: sent.comment, defaultRoles: [] });
		const current = { ...sent, name: 'НаДиске' };
		assert.deepStrictEqual({ ...current, ...pending?.changes }, { ...edited, name: current.name });
	});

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
					{ configurationXmlAbs: 'C:/ws/src/cf/Configuration.xml', label: 'Конфигурация', sourceKind: 'main',
						dictionaries: { enums: {}, labels: { values: {}, byProperty: {} } } },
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
