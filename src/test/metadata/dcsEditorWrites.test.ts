import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { openDcsEditorPanel, type DcsInfoDto } from '../../features/metadata/dcsEditorPanel';
import { closingDcsEdits } from '../../features/metadata/dcsEditQueue';
import { createMdSparrowMutationRunner } from '../../features/metadata/mdSparrowMutationQueue';
import { runMdSparrowParamsRead } from '../../features/metadata/mdSparrowParams';
import { notifyMetadataFileMoved } from '../../features/metadata/metadataFileChanges';
import { fixturePath } from '../fixtures/helpers/fixturePath';
import { createMockExtensionContext } from '../fixtures/mocks/vscodeMocks';

suite('запись СКД после закрытия вкладки', () => {
	teardown(() => mock.restoreAll());

	for (const scenario of ['закрытие', 'конфликт', 'удаление макета'] as const) {
		test(scenario, async function () {
			const jarPath = process.env.MD_SPARROW_JAR;
			if (!jarPath) { this.skip(); return; }
			this.timeout(30_000);
			const java = process.env.MD_SPARROW_JAVA || 'java';
			const original = vscode.workspace.getConfiguration;
			mock.method(vscode.workspace, 'getConfiguration', (section?: string, scope?: vscode.ConfigurationScope | null) => {
				const settings = original(section, scope);
				if (section !== '1c-platform-tools') { return settings; }
				const paths: Record<string, string> = { 'components.path.metadataJar': jarPath, 'components.path.java': java };
				return { ...settings, get: (key: string, fallback: unknown) => paths[key] ?? settings.get(key, fallback) };
			});
			const messages = new vscode.EventEmitter<unknown>();
			const closed = new vscode.EventEmitter<void>();
			const errors = mock.method(vscode.window, 'showErrorMessage', async () => undefined);
			mock.method(vscode.window, 'createWebviewPanel', () => ({
				onDidDispose: closed.event,
				dispose: () => closed.fire(),
				webview: {
					onDidReceiveMessage: messages.event, asWebviewUri: (uri: vscode.Uri) => uri,
					postMessage: async () => true, cspSource: '',
				},
			}));
			const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'dcs-pending-'));
			const file = path.join(cwd, 'Template.xml');
			const source = fixturePath('dcs', 'Template.xml');
			const enqueueMutation = createMdSparrowMutationRunner();
			try {
				await fs.copyFile(source, file);
				const context = { ...createMockExtensionContext(), globalStorageUri: vscode.Uri.file(cwd) };
				const panel = await openDcsEditorPanel(context, {
					templateXmlFsPath: file, cwd, schemaFlag: 'V2_20', title: 'Схема', enqueueMutation,
				});
				assert.ok(panel);
				// Эта задача выполнится перед правкой, но после синхронного закрытия вкладки.
				const other = fixturePath('dcs', 'Template-variants.xml');
				if (scenario === 'конфликт') {
					void enqueueMutation(() => fs.copyFile(other, file));
				}
				const edit = { type: 'dcs/set-field', dataSet: 'ОсновнойЗапрос', dataPath: 'Выявлено', payload: { title: 'Проверено' } };
				messages.fire(edit);
				if (scenario === 'конфликт') {
					// Несколько отказов для одной закрытой вкладки дают одно уведомление.
					messages.fire({ ...edit, dataPath: 'ВидПроверки' });
				}
				if (scenario === 'удаление макета') {
					// Оставляем файл с тем же содержимым, чтобы проверка версии не скрыла ошибку отмены.
					notifyMetadataFileMoved({ from: cwd, directory: true });
				} else {
					panel.dispose();
					const closing = closingDcsEdits(file);
					assert.ok(closing);
					await closing;
				}
				await enqueueMutation(async () => undefined);
				assert.equal(errors.mock.callCount(), scenario === 'конфликт' ? 1 : 0);
				if (scenario !== 'закрытие') {
					assert.deepEqual(await fs.readFile(file), await fs.readFile(scenario === 'конфликт' ? other : source));
					return;
				}
				const result = await runMdSparrowParamsRead({ java, jarPath, javaVersion: 25 }, {
					op: 'cf-dcs-info', objectXml: file, schemaVersion: 'V2_20',
				}, { cwd });
				assert.equal(result.exitCode, 0, result.stderr);
				const info = JSON.parse(result.stdout) as DcsInfoDto;
				const field = info.dataSets?.find(set => set.name === 'ОсновнойЗапрос')?.fields?.find(item => item.dataPath === 'Выявлено');
				assert.equal(field?.title, 'Проверено');
			} finally {
				messages.dispose();
				closed.dispose();
				await fs.rm(cwd, { recursive: true, force: true, maxRetries: 5 });
			}
		});
	}
});
