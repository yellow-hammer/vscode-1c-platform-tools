import * as assert from 'node:assert';
import * as path from 'node:path';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import type { ClusterService } from '../../features/clusters/clusterService';
import type { ClustersProvider } from '../../features/clusters/clustersProvider';
import { ClusterConnectionsEditor } from '../../features/clusters/connectionsEditor';
import type { ConnectionStore } from '../../features/clusters/connectionStore';
import type { ClusterCredentialStore } from '../../features/clusters/credentials';

const EXTENSION_ROOT = vscode.Uri.file(path.resolve(__dirname, '../../..'));

const CONNECTION = {
	id: 'connection-1',
	name: 'Тестовый сервер',
	host: 'srv-1c',
	port: 1545,
	platformVersion: '',
	clusterSetId: '',
	agentSetId: '',
};
const SET = { id: 'set-1', name: 'Администратор', user: 'admin', kind: 'cluster', hasPassword: false };

suite('форма подключений к кластерам: ответ проверки', () => {
	let posted: Record<string, unknown>[];
	let send: (message: unknown) => Promise<void>;
	let dispose: () => void;

	setup(async () => {
		posted = [];
		const onDispose: (() => void)[] = [];
		dispose = () => onDispose.forEach((handler) => handler());
		mock.method(vscode.window, 'createWebviewPanel', () => ({
			webview: {
				html: '',
				postMessage: async (message: Record<string, unknown>) => {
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
		}));
		const none = () => [];
		const editor = new ClusterConnectionsEditor(
			{ list: none } as unknown as ConnectionStore,
			{
				list: none,
				listConnectionBindings: none,
				listBindings: none,
				listClusterBindings: none,
				password: async () => undefined,
			} as unknown as ClusterCredentialStore,
			{
				checkConnection: async () => ({ ok: false, failure: { message: 'сервер не отвечает' } }),
			} as unknown as ClusterService,
			{} as unknown as ClustersProvider,
			EXTENSION_ROOT
		);
		await editor.open();
	});

	teardown(() => {
		dispose();
		mock.restoreAll();
	});

	for (const [name, message, expected] of [
		['подключения', { type: 'check', data: CONNECTION }, { kind: 'connection', id: 'connection-1' }],
		['подключения без адреса', { type: 'check', data: { ...CONNECTION, host: '' } }, { kind: 'connection', id: 'connection-1' }],
		['набора', { type: 'checkSet', data: SET }, { kind: 'set', id: 'set-1' }],
	] as const) {
		test(`в ответе на проверку ${name} названа проверенная запись`, async () => {
			await send(message);

			const result = posted.find((item) => item.type === 'checkResult');
			assert.ok(result, 'форма не получила ответ');
			assert.strictEqual(result.ok, false);
			assert.deepStrictEqual({ kind: result.kind, id: result.id }, expected);
		});
	}
});
