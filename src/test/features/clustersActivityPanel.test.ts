import * as assert from 'node:assert';
import * as path from 'node:path';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { ClusterActivityPanel } from '../../features/clusters/activityPanel';
import type { ActivityTarget } from '../../features/clusters/activityRequest';
import type { ActivityRow } from '../../features/clusters/activityTable';
import type { ClustersProvider } from '../../features/clusters/clustersProvider';
import type { ClusterService } from '../../features/clusters/clusterService';

const EXTENSION_ROOT = vscode.Uri.file(path.resolve(__dirname, '../../..'));

type Sessions = { ok: true; value: { record: Record<string, string> }[] } | { ok: false; failure: { message: string } };

function target(infobaseId: string): ActivityTarget {
	return {
		connection: { id: 'conn', name: 'Сервер', host: 'localhost', port: 1545 },
		clusterId: 'cluster',
		infobaseId,
		title: infobaseId,
	};
}

suite('списки кластера', () => {
	let posted: { type: string; rows?: ActivityRow[] }[];
	let answers: Map<string, (sessions: Sessions) => void>;
	let panel: ClusterActivityPanel;
	let send: (message: unknown) => Promise<void>;
	let disconnected: Parameters<ClusterService['disconnectConnection']>[2][];

	setup(() => {
		posted = [];
		disconnected = [];
		answers = new Map();
		const onDispose: (() => void)[] = [];
		mock.method(vscode.window, 'createWebviewPanel', () => ({
			webview: {
				html: '',
				postMessage: async (message: { type: string }) => {
					posted.push(message);
					return true;
				},
				onDidReceiveMessage: (handler: typeof send) => {
					send = handler;
					return new vscode.Disposable(() => undefined);
				},
			},
			reveal: () => undefined,
			onDidDispose: (handler: () => void) => {
				onDispose.push(handler);
				return new vscode.Disposable(() => undefined);
			},
			dispose: () => onDispose.splice(0).forEach((handler) => handler()),
		}));
		const service = {
			listInfobases: async () => ({ ok: true, value: [] }),
			listConnections: async () => ({ ok: true, value: [] }),
			disconnectConnection: async (...args: Parameters<ClusterService['disconnectConnection']>) => {
				disconnected.push(args[2]);
				return { ok: true };
			},
			listSessions: (_connection: unknown, _cluster: string, infobaseId: string) =>
				new Promise<Sessions>((resolve) => answers.set(infobaseId, resolve)),
		} as unknown as ClusterService;
		panel = new ClusterActivityPanel(service, { refresh() {} } as ClustersProvider, EXTENSION_ROOT);
	});

	teardown(() => {
		panel.dispose();
		mock.restoreAll();
	});

	const open = (infobaseId: string): Promise<void> => panel.open(target(infobaseId), 'sessions');

	test('одиночный и групповой разрыв передают базу каждого соединения', async () => {
		const first = { id: 'one', processId: 'proc', infobaseId: 'a' };
		const second = { id: 'two', processId: 'proc', infobaseId: 'b' };
		const confirmations: number[] = [];
		mock.method(vscode.window, 'showWarningMessage', (_title: string, _options: unknown, ...actions: unknown[]) => {
			confirmations.push(actions.length);
			return Promise.resolve(actions[0]);
		});
		await panel.open({ ...target(''), infobaseId: undefined }, 'connections');
		await send({ type: 'disconnect', ...first, label: '1' });
		await send({ type: 'disconnectMany', items: [second, first] });
		assert.deepStrictEqual(disconnected, [
			{ connectionId: 'one', processId: 'proc', infobaseId: 'a' },
			{ connectionId: 'two', processId: 'proc', infobaseId: 'b' },
			{ connectionId: 'one', processId: 'proc', infobaseId: 'a' },
		]);
		assert.deepStrictEqual(confirmations, [1, 1]);
	});

	test('отмена разрыва не затрагивает соединения', async () => {
		mock.method(vscode.window, 'showWarningMessage', async () => undefined);
		await panel.open(target('a'), 'connections');
		const item = { id: 'one', processId: 'proc', infobaseId: 'a' };
		await send({ type: 'disconnect', ...item, label: '1' });
		await send({ type: 'disconnectMany', items: [item] });
		assert.deepStrictEqual(disconnected, []);
	});

	const sessionsOf = (infobaseId: string): Sessions => ({
		ok: true,
		value: [{ record: { session: infobaseId, infobase: infobaseId } }],
	});

	for (const [name, late] of [
		['со строками', sessionsOf('первая')],
		['с ошибкой', { ok: false, failure: { message: 'сервер не отвечает' } }],
	] as [string, Sessions][]) {
		test(`ответ ${name} по прежней базе не заменяет таблицу новой`, async () => {
			const first = open('первая');
			await waitFor(() => answers.has('первая'));
			const second = open('вторая');
			await waitFor(() => answers.has('вторая'));

			answers.get('вторая')?.(sessionsOf('вторая'));
			await second;
			answers.get('первая')?.(late);
			await first;

			const shown = posted.filter((message) => message.type !== 'loading');
			assert.deepStrictEqual(shown.map((message) => message.type), ['data']);
			assert.strictEqual(shown[0].rows?.length, 1);
			assert.ok(JSON.stringify(shown[0].rows).includes('вторая'));
		});
	}

	test('после закрытия вкладки ответ никуда не отправляется', async () => {
		const opened = open('первая');
		await waitFor(() => answers.has('первая'));
		panel.dispose();
		answers.get('первая')?.(sessionsOf('первая'));

		await opened;
		assert.ok(posted.every((message) => message.type === 'loading'));
	});
});

async function waitFor(ready: () => boolean): Promise<void> {
	const deadline = Date.now() + 1500;
	while (!ready()) {
		assert.ok(Date.now() < deadline, 'панель не запросила список');
		await new Promise((resolve) => setImmediate(resolve));
	}
}
