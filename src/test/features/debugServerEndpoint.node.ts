/**
 * Адрес сервера отладки для клиента тестирования.
 * Запуск: npm run test:node
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { configuredDebugServerUrl, testDebugProblem } from '../../features/debug/debugServerAddress';
import { attachTestClientToDebugger, prepareVanessaSession } from '../../features/testing/vanessaSession';

describe('адрес внешнего сервера отладки', () => {
	test('причина пропуска показывает выбранный сервер, без конфигурации не подставляет адрес', () => {
		const url = configuredDebugServerUrl({ request: 'attach', debugServerHost: 'srv-1c', debugServerPort: 1560 });
		assert.strictEqual(testDebugProblem(url), 'Тест не запущен. Проверьте сервер отладки srv-1c:1560.');
		assert.match(testDebugProblem(), /launch\.json/);
		assert.doesNotMatch(testDebugProblem(), /1550|localhost/);
	});

	test('подключение к серверной базе берёт адрес из конфигурации', () => {
		assert.strictEqual(configuredDebugServerUrl({
			request: 'attach',
			debugServerHost: 'srv-1c',
			debugServerPort: 1560,
		}), 'http://srv-1c:1560');
		assert.strictEqual(configuredDebugServerUrl({ request: 'launch' }), undefined);
	});

	test('подключение требует заданные адрес и порт', () => {
		assert.strictEqual(configuredDebugServerUrl({ request: 'attach', debugServerHost: 'srv-1c' }), undefined);
		assert.strictEqual(configuredDebugServerUrl({ request: 'attach', debugServerPort: 1560 }), undefined);
		assert.strictEqual(configuredDebugServerUrl({
			request: 'attach',
			debugServerHost: 'srv-1c',
			debugServerPort: 65536,
		}), undefined);
	});

	test('запуск клиента серверной базы использует внешний сервер отладки', () => {
		assert.strictEqual(configuredDebugServerUrl({
			request: 'launch',
			connectionString: '/S srv-1c/base',
			debugServerHost: 'srv-1c',
			debugServerPort: 1560,
		}), 'http://srv-1c:1560');
		assert.strictEqual(configuredDebugServerUrl({
			request: 'launch',
			connectionString: '/F ./base',
			debugServerHost: 'localhost',
			debugServerPort: 1560,
		}), undefined);
	});
});

describe('клиент тестирования в отладке', () => {
	test('в настройки сеанса записывается адрес отладчика', async () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vanessa-debug-'));
		const tools = path.join(root, 'tools');
		fs.mkdirSync(tools);
		fs.writeFileSync(path.join(tools, 'VAParams.json'), JSON.stringify({
			'ВыполнитьСценарии': true,
			'КлиентТестирования': { 'ЗапускатьТестКлиентВРежимеОтладки': false, 'АдресОтладчика': '' },
		}));
		try {
			const launch = await prepareVanessaSession(
				{ vrunner: { test: { vanessa: { 'bddrunner-path': './va.epf', vanessasettings: './tools/VAParams.json' } } } },
				{},
				root,
				path.join(root, 'build'),
				'http://localhost:1550'
			);
			assert.strictEqual(launch.debuggerUrl, 'http://localhost:1550');
			const written = JSON.parse(fs.readFileSync(launch.vanessaSettings ?? '', 'utf8')) as {
				ВыполнитьСценарии: boolean;
				КлиентТестирования: Record<string, unknown>;
			};
			assert.strictEqual(written.ВыполнитьСценарии, false);
			assert.strictEqual(written.КлиентТестирования['ЗапускатьТестКлиентВРежимеОтладки'], true);
			assert.strictEqual(written.КлиентТестирования['КлючиОтладки'], '-http -attach');
			assert.strictEqual(written.КлиентТестирования['АдресОтладчика'], 'http://localhost:1550');
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	test('свой файл настроек сеанса не переписывается', () => {
		const client = attachTestClientToDebugger({}, 'http://localhost:1551') as {
			КлиентТестирования: Record<string, unknown>;
		};
		assert.strictEqual(client.КлиентТестирования['АдресОтладчика'], 'http://localhost:1551');
	});

	test('отладка использует копию настроек, заданных для сеанса', async () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vanessa-debug-'));
		const ownSettings = path.join(root, 'session.json');
		const source = JSON.stringify({ 'ВыполнитьСценарии': true, 'КаталогФич': '$workspaceRoot/features' });
		fs.writeFileSync(ownSettings, source);
		try {
			const launch = await prepareVanessaSession(
				{ vrunner: { test: { 'vanessa-mcp': { start: {
					'vanessa-path': './va.epf', vanessasettings: './session.json',
				} } } } },
				{}, root, path.join(root, 'build'), 'http://localhost:1550'
			);
			assert.strictEqual(launch.debuggerUrl, 'http://localhost:1550');
			assert.strictEqual(fs.readFileSync(ownSettings, 'utf8'), source);
			const copied = JSON.parse(fs.readFileSync(launch.vanessaSettings ?? '', 'utf8')) as Record<string, unknown>;
			assert.strictEqual(copied['ВыполнитьСценарии'], false);
			assert.strictEqual(copied['КаталогФич'], `${root.replace(/\\/g, '/')}/features`);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});
});
