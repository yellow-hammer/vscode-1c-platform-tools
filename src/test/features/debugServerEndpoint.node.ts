/**
 * Адрес сервера отладки для клиента тестирования.
 * Запуск: npm run test:node
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
	attachedDebugServerUrl,
	chooseDebugServerPort,
	parseDebugSnapshot,
	parseListeningDebugPorts,
	parseUnixDebugSnapshot,
	portOfOwnedDebugServer,
} from '../../features/debug/debugServerAddress';
import { attachTestClientToDebugger, prepareVanessaSession } from '../../features/testing/vanessaSession';

const NETSTAT = [
	'  TCP    127.0.0.1:1549         0.0.0.0:0              LISTENING       10',
	'  TCP    127.0.0.1:1550         0.0.0.0:0              LISTENING       20',
	'  TCP    0.0.0.0:1552           0.0.0.0:0              LISTENING       30',
	'  TCP    127.0.0.1:8236         0.0.0.0:0              LISTENING       20',
].join('\n');

describe('порт сервера отладки', () => {
	test('из netstat берутся только порты диапазона dbgs', () => {
		const ports = parseListeningDebugPorts(NETSTAT);
		assert.deepStrictEqual(ports.get(20), [1550]);
		assert.deepStrictEqual(ports.get(30), [1552]);
		assert.strictEqual(ports.has(10), false);
	});

	test('порт dbgs этого окна', () => {
		const snapshot = parseDebugSnapshot([
			'CHAIN',
			'20 40 100',
			'30 50 200',
			'PORT',
			NETSTAT,
		].join('\n'));
		assert.strictEqual(portOfOwnedDebugServer(snapshot.chains, snapshot.portsByPid, 100), 1550);
		assert.strictEqual(portOfOwnedDebugServer(snapshot.chains, snapshot.portsByPid, 200), 1552);
		assert.strictEqual(portOfOwnedDebugServer(snapshot.chains, snapshot.portsByPid, 999), undefined);
	});

	test('два порта этого окна не выбираются', () => {
		assert.strictEqual(chooseDebugServerPort([1550, 1551]), undefined);
		assert.strictEqual(chooseDebugServerPort([1550, 1550]), 1550);
	});

	test('снимок ps и ss', () => {
		const processes = ['  20  40 dbgs.exe', '  40  100 dotnet', '  30  200 dbgs'].join('\n');
		const sockets = 'LISTEN 0 128 127.0.0.1:1550 0.0.0.0:* users:(("dbgs",pid=20,fd=4))';
		const snapshot = parseUnixDebugSnapshot(processes, sockets);
		assert.strictEqual(portOfOwnedDebugServer(snapshot.chains, snapshot.portsByPid, 100), 1550);
	});

	test('подключение к серверной базе берёт адрес из конфигурации', () => {
		assert.strictEqual(attachedDebugServerUrl({
			request: 'attach',
			debugServerHost: 'srv-1c',
			debugServerPort: 1560,
		}), 'http://srv-1c:1560');
		assert.strictEqual(attachedDebugServerUrl({ request: 'launch' }), undefined);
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
});
