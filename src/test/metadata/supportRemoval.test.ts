import * as assert from 'node:assert/strict';
import * as path from 'node:path';
import { mock } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import * as vscode from 'vscode';
import { MetadataSourceTreeItem } from '../../features/metadata/metadataTreeView';
import { runMdSparrowMutation } from '../../features/metadata/mdSparrowMutationQueue';
import { registerMetadataFeature, type RegisterMetadataFeatureParams } from '../../features/metadata/registerMetadataFeature';
import { fixturePath } from '../fixtures/helpers/fixturePath';
import { createMockExtensionContext } from '../fixtures/mocks/vscodeMocks';

suite('поддержка конфигурации', () => {
	test('ожидание подтверждения снятия с поддержки не задерживает запись метаданных', async () => {
		const root = fixturePath('projectLayout', 'designer');
		const folder = path.join(root, 'src', 'cf');
		const source = new MetadataSourceTreeItem('cf', 'Учёт', 'main', path.join(folder, 'Configuration.xml'), folder);
		let remove: ((item: MetadataSourceTreeItem) => Promise<void>) | undefined;
		let cancel: (() => void) | undefined;
		const disposable = () => new vscode.Disposable(() => undefined);
		const subscriptions: vscode.Disposable[] = [];
		mock.method(vscode.commands, 'registerCommand', (id: string, handler: (item: MetadataSourceTreeItem) => Promise<void>) => {
			if (id === '1c-platform-tools.metadata.supportRemove') {
				remove = handler;
			}
			return disposable();
		});
		mock.method(vscode.window, 'registerCustomEditorProvider', disposable);
		mock.method(vscode.window, 'showWarningMessage', () => new Promise<undefined>(resolve => {
			cancel = () => resolve(undefined);
		}));
		try {
			subscriptions.push(...registerMetadataFeature({
				context: createMockExtensionContext(root),
				metadataTreeProvider: { projectRoot: root },
				metadataTreeView: { onDidChangeSelection: disposable },
				propertyPaletteProvider: { onDidChangeVisibility: disposable },
			} as unknown as RegisterMetadataFeatureParams));
			assert.ok(remove);
			const removal = remove(source);
			await setImmediate();
			assert.ok(cancel);
			let saved = false;
			const save = runMdSparrowMutation(async () => { saved = true; });
			await setImmediate();
			const savedBeforeAnswer = saved;
			cancel();
			await Promise.all([removal, save]);
			assert.ok(savedBeforeAnswer, 'запись дождалась закрытия вопроса');
		} finally {
			cancel?.();
			subscriptions.forEach(item => item.dispose());
			mock.restoreAll();
		}
	});
});
