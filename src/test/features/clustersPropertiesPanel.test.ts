import * as assert from 'node:assert';
import * as path from 'node:path';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { adminSections, toAdminForm, validateAdminForm } from '../../features/clusters/adminProperties';
import { registerClustersCommands, type ClustersCommandsDeps } from '../../features/clusters/clustersCommands';
import { toAdminInfo, type ClusterConnection } from '../../features/clusters/model';
import { AdminNode, ConnectionNode, GroupNode } from '../../features/clusters/nodes';
import { PropertiesPanel, type PropertiesDescriptor } from '../../features/clusters/propertiesPanel';

const EXTENSION_ROOT = vscode.Uri.file(path.resolve(__dirname, '../../..'));

/** Введённое в карточку нового администратора. */
const FILLED = { ...toAdminForm(), name: 'rac', descr: 'Администратор', pwd: 'secret' };

interface PostedMessage {
	readonly type: string;
	readonly message?: string;
	readonly acceptSubmitted?: boolean;
}

suite('карточка объекта кластера', () => {
	let posted: PostedMessage[];
	let send: (message: unknown) => Promise<void>;
	let panel: PropertiesPanel;
	let reveals: number;

	setup(() => {
		posted = [];
		reveals = 0;
		mock.method(vscode.window, 'createWebviewPanel', () => {
			const onDispose: (() => void)[] = [];
			return {
				reveal: () => { reveals++; },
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
			};
		});
		panel = new PropertiesPanel('test', EXTENSION_ROOT);
	});

	teardown(() => {
		panel.dispose();
		mock.restoreAll();
	});

	test('быстрый повторный вызов открывает одну вкладку, перечитывание идёт по запросу формы', async () => {
		const descriptor: PropertiesDescriptor = {
			key: 'admin-new', title: 'Администратор', subtitle: '',
			sections: adminSections(false), validate: validateAdminForm,
			load: async () => ({ ok: true, values: toAdminForm() }),
			save: async () => ({ ok: true, changed: false }),
		};
		await Promise.all([panel.open(descriptor), panel.open(descriptor)]);
		assert.strictEqual(reveals, 1);
		assert.deepStrictEqual(posted.map(message => message.type), ['model']);
		await panel.open(descriptor);
		assert.strictEqual(reveals, 2);
		assert.deepStrictEqual(posted.map(message => message.type), ['model', 'reloadIfClean']);
		await send({ type: 'reload' });
		assert.strictEqual(posted.at(-1)?.type, 'model');
	});

	for (const creating of [false, true]) {
		test(`${creating ? 'новый администратор' : 'администратор'}: у каждого подключения и уровня своя вкладка и адрес записи`, async () => {
			const commands = new Map<string, (node: AdminNode | GroupNode) => Promise<void>>();
			mock.method(vscode.commands, 'registerCommand', (id: string, handler: (node: AdminNode | GroupNode) => Promise<void>) => {
				commands.set(id, handler);
				return new vscode.Disposable(() => undefined);
			});
			const saved: string[] = [];
			const register = async (connection: ClusterConnection, cluster?: string) => {
				saved.push(`${connection.id}/${cluster ?? 'agent'}`);
				return { ok: true };
			};
			registerClustersCommands({
				adminProperties: panel,
				provider: { refresh: () => undefined },
				service: { registerAgentAdmin: (connection: ClusterConnection) => register(connection), registerClusterAdmin: register },
			} as unknown as ClustersCommandsDeps);
			const open = commands.get(creating ? '1c-platform-tools.clusters.addAdmin' : '1c-platform-tools.clusters.properties');
			assert.ok(open);
			const cards: (typeof send)[] = [];
			for (const id of ['one', 'two']) {
				const connection = { id, name: id, host: 'localhost', port: 1545 };
				for (const cluster of [undefined, 'cluster']) {
					const group = cluster
						? new GroupNode(connection, cluster, 'clusterAdmins')
						: new GroupNode(connection, '', 'agentAdmins', {}, new ConnectionNode(connection).cacheKey);
					const node = creating ? group : new AdminNode(connection, cluster, toAdminInfo({ name: FILLED.name }));
					await open(node);
					cards.push(send);
					await open(node);
				}
			}
			for (const submit of cards) {
				await submit({ type: 'save', data: FILLED });
			}
			assert.deepStrictEqual(saved, ['one/agent', 'one/cluster', 'two/agent', 'two/cluster']);
			assert.strictEqual(reveals, 4);
		});
	}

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
		assert.strictEqual(saved.acceptSubmitted, !changed);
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
