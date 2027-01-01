import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { mock } from 'node:test';
import { ServiceFilesCommands } from '../../commands/serviceFilesCommands';
import { ensureBslMcpReady } from '../../features/serviceFiles/bslMcp';
import { VRunnerManager } from '../../shared/vrunnerManager';

suite('Служебные файлы через MCP', () => {
	test('настройка работающего BSL MCP оставляет сервер доступным', async () => {
		const restart = mock.fn(async () => {});
		await ensureBslMcpReady(async () => true, restart, 0);
		assert.equal(restart.mock.callCount(), 0);
	});

	test('после тайм-аута остановки BSL MCP запускается повторно', async () => {
		let restarts = 0;
		await ensureBslMcpReady(async () => restarts === 2, async () => {
			if (++restarts === 1) {
				throw new Error('Stopping the server timed out');
			}
		}, 0);
		assert.equal(restarts, 2);
	});

	test('команда перезапуска без ответа BSL MCP не подтверждает готовность', async () => {
		await assert.rejects(ensureBslMcpReady(async () => false, async () => {}, 0), /не ответил/);
	});

	for (const afterTimeout of [false, true]) {
		test(`BSL MCP дожидается ответа при состоянии starting ${afterTimeout ? 'после тайм-аута' : 'при первом запуске'}`, async () => {
			let probes = 0;
			let restarts = 0;
			const restart = async () => {
				restarts++;
				if (afterTimeout && restarts === 1) {
					throw new Error('Stopping the server timed out');
				}
				throw new Error("Client is not running and can't be stopped. It's current state is: starting");
			};
			await ensureBslMcpReady(async () => ++probes === 2, restart, 0);
			assert.equal(probes, 2);
			assert.equal(restarts, afterTimeout ? 2 : 1);
		});
	}

	test('отдельный файл создаётся один раз, ошибка записи возвращается агенту', async () => {
		const root = await fs.mkdtemp(path.join(os.tmpdir(), 'service-files-mcp-'));
		const runner = VRunnerManager.getInstance();
		mock.method(runner, 'getExtensionPath', () => path.resolve(__dirname, '../../..'));
		mock.method(runner, 'setActiveEnvProfileId', async () => {});
		try {
			const command = new ServiceFilesCommands();
			const opts = { wait: true, projectPath: root };
			for (const id of ['gitignore', 'gitattributes', 'env'] as const) {
				const name = id === 'env' ? 'env.json' : `.${id}`;
				const file = path.join(root, name);
				const made = await command.createFile(id, opts);
				assert.ok(made?.success, made?.stderr);
				assert.deepEqual(made.data, { created: [name] });
				assert.ok((await fs.stat(file)).size > 0);
				const again = await command.createFile(id, opts);
				assert.ok(again?.success);
				assert.deepEqual(again.data, { created: [] });
				await fs.unlink(file);
				await fs.mkdir(file);
				const failed = await command.createFile(id, opts);
				assert.equal(failed?.success, false);
				assert.ok(failed?.stderr.includes(name));
			}
		} finally {
			mock.restoreAll();
			await fs.rm(root, { recursive: true, force: true });
		}
	});

	test('базовый набор сообщает записанные файлы, повтор и ошибку записи', async () => {
		const root = await fs.mkdtemp(path.join(os.tmpdir(), 'service-files-mcp-'));
		const vrunner = VRunnerManager.getInstance();
		mock.method(vrunner, 'getWorkspaceRoot', () => root);
		mock.method(vrunner, 'getExtensionPath', () => path.resolve(__dirname, '../../..'));
		mock.method(vrunner, 'getVRunnerVersion', async () => '3.1.0');
		mock.method(vrunner, 'getActiveSettingsSchema', () => 'v3');
		try {
			await fs.writeFile(path.join(root, 'autumn-properties.json'), '{}');
			await fs.writeFile(path.join(root, '.gitignore'), 'мой файл');
			const command = new ServiceFilesCommands();
			const create = () => command.createRecommendedSet({ wait: true, projectPath: root });
			const made = await create();
			assert.ok(made?.success);
			assert.match(made.stdout, /\.gitattributes/);
			assert.match(made.stdout, /\.bsl-language-server\.json/);
			assert.equal(await fs.readFile(path.join(root, '.gitignore'), 'utf8'), 'мой файл');
			assert.equal(JSON.parse(await fs.readFile(path.join(root, '.bsl-language-server.json'), 'utf8')).language, 'ru');
			const again = await create();
			assert.ok(again?.success);
			assert.match(again.stdout, /уже есть/);
			await fs.unlink(path.join(root, '.bsl-language-server.json'));
			await fs.mkdir(path.join(root, '.bsl-language-server.json'));
			const failed = await create();
			assert.equal(failed?.success, false);
			assert.match(failed?.stderr ?? '', /\.bsl-language-server\.json/);
		} finally {
			mock.restoreAll();
			await fs.rm(root, { recursive: true, force: true });
		}
	});
});
