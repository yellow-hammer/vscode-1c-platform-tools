import * as assert from 'node:assert';
import { once } from 'node:events';
import * as fs from 'node:fs';
import * as vscode from 'vscode';
import { WebSocket } from 'ws';
import { testingVRunner } from '../fixtures/helpers/testingVRunner';
import { sessionReports, YaxunitSessions } from '../../features/testing/yaxunitSession';
import { selectYaxunitModule, sessionModuleText } from '../../features/testing/yaxunitModule';
import { YaxunitPeer, parseYaxunitReport, type YaxunitModule } from '../../features/testing/yaxunitPeer';
import { fixturePath } from '../fixtures/helpers/fixturePath';

const root = fixturePath('yaxunit', 'project');
const modulePath = 'tests/cfe/yaxunit-test/CommonModules/ОМ_Тест_Арифметика/Ext/Module.bsl';
const config = JSON.parse(fs.readFileSync(fixturePath('yaxunit', 'session.json'), 'utf8'));
const report = JSON.parse(fs.readFileSync(fixturePath('yaxunit', 'reports', 'repeat.json'), 'utf8'));

suite('YAxUnit без перезапуска 1С', () => {
	test('запускается выбранный метод или модуль, ошибка в имени не снимает отбор', async () => {
		const selected = await selectYaxunitModule(root, modulePath, ['СложениеЧисел']);
		assert.deepStrictEqual(selected.methods, ['ОМ_Тест_Арифметика.СложениеЧисел']);
		assert.ok(selected.text.includes('Процедура СложениеЧисел'));
		assert.deepStrictEqual((await selectYaxunitModule(root, modulePath)).methods, []);
		for (const methods of [[], [''], ['НетМетода']]) {
			await assert.rejects(selectYaxunitModule(root, modulePath, methods), /имена/);
		}
		await assert.rejects(selectYaxunitModule(root, '../ServerOnlyTests.bsl'), /Module.bsl/);
	});

	test('первый запуск сохраняет отчёты профиля и пишет отдельный jUnit для панели', () => {
		const path = 'session/junit.xml';
		assert.deepStrictEqual(sessionReports({}, path), []);
		assert.deepStrictEqual(sessionReports(config, path), [...config.reports, { format: 'jUnit', path }]);
		const reports = config.reports.map(({ format }: { format: string }) => ({ format }));
		assert.deepStrictEqual(sessionReports({ ...config, reports }, path)[0], { format: 'jUnit', path: config.reportPath });
		assert.strictEqual(config.reports.length, 1);
	});

	test('повтор передаёт настройки до регистрации тестов и сохраняет отбор и номера строк', async () => {
		const selected = await selectYaxunitModule(root, modulePath, ['СложениеЧисел']);
		const text = sessionModuleText(selected, config);
		const calls = [...text.matchAll(/ЮТОбщий\.ЗначениеИзJSON\("((?:""|[^"])*)"\)/g)];
		assert.deepStrictEqual(calls.map(match => JSON.parse(match[1].replaceAll('""', '"'))), [
			config.settings, { filter: { ...config.filter, tests: selected.methods } },
		]);
		assert.ok(text.indexOf('ЮТТесты.НастройкаИсполнения') > 0);
		assert.ok(text.indexOf('ЮТТесты.НастройкаИсполнения') < text.indexOf('.ДобавитьТест('));
		assert.strictEqual(text.split('\n').length, selected.text.split('\n').length);
		assert.strictEqual(sessionModuleText(selected, {}), selected.text);
		assert.strictEqual(selected.text, fs.readFileSync(selected.file, 'utf8').replace(/^\uFEFF/, ''));
	});

	test('отказ до выполнения, если нельзя применить настройки однозначно', async () => {
		const selected = await selectYaxunitModule(root, modulePath);
		for (const text of ['', selected.text + '\n' + selected.text]) {
			assert.throws(() => sessionModuleText({ ...selected, text }, config), /ИсполняемыеСценарии/);
		}
	});

	test('режим не переносится на другой проект, профиль, окружение или базу', () => {
		let profile = 'autumn-properties.json';
		let environment = 'local';
		let connection = '/F./build/ib';
		const manager = testingVRunner({
			getActiveEnvFile: () => profile,
			getActiveEnvironmentId: () => environment,
			getEffectiveEnvOverrides: () => undefined,
			readActiveProfileSettingSync: () => undefined,
			linkedInfobaseConnection: () => connection,
		});
		const sessions = new YaxunitSessions({} as vscode.ExtensionContext, manager);
		try {
			assert.strictEqual(sessions.state(root).enabled, false);
			sessions.setEnabled(root, true);
			assert.strictEqual(sessions.state(root).enabled, true);
			assert.strictEqual(sessions.state(fixturePath('yaxunit')).enabled, false);
			profile = 'autumn-properties.dev.json';
			assert.strictEqual(sessions.state(root).enabled, false);
			profile = 'autumn-properties.json';
			environment = 'test';
			assert.strictEqual(sessions.state(root).enabled, false);
			environment = 'local';
			connection = '/F./build/other';
			assert.strictEqual(sessions.state(root).enabled, false);
			connection = '/F./build/ib';
			assert.strictEqual(sessions.state(root).enabled, true);
			sessions.setEnabled(root, false);
			assert.strictEqual(sessions.state(root).enabled, false);
		} finally {
			sessions.dispose();
		}
	});

	test('несовпадение числа ошибок и детального результата не даёт ложный успех', () => {
		assert.throws(() => parseYaxunitReport([{ ...report.data[0], failures: 0 }]), /итогом/);
	});

	test('принимает reportFile до hello, проверяет ключ и не засчитывает запоздавшие ответы', async () => {
		const selected = await selectYaxunitModule(root, modulePath, ['СложениеЧисел']);
		const payload: YaxunitModule = {
			moduleName: selected.moduleName, module: selected.text, methods: selected.methods,
			server: true, client: false, ordinaryClient: false,
		};
		let closed = 0;
		const peer = new YaxunitPeer(() => closed++);
		const first = new vscode.CancellationTokenSource();
		const next = new vscode.CancellationTokenSource();
		try {
			const { port, key } = await peer.listen();
			const connect = async (secret: string) => {
				const socket = new WebSocket('ws://127.0.0.1:' + port);
				await once(socket, 'open');
				// На 8.3.27.2214 сообщение о файле приходит раньше hello.
				socket.send(JSON.stringify({ type: 'reportFile', data: { reportFile: 'junit.xml' } }));
				socket.send(JSON.stringify({ type: 'hello', data: { key: secret, protocolVersion: '1.0.0' } }));
				return socket;
			};
			await once(await connect('другой ключ'), 'close');
			assert.strictEqual(peer.connected, false);
			const client = await connect(key);
			client.ping();
			await once(client, 'pong');
			assert.strictEqual(peer.connected, true);
			const received = once(client, 'message');
			const aborted = peer.run(payload, first.token, 2000);
			assert.deepStrictEqual(JSON.parse(String((await received)[0])), { type: 'runTest', id: 1, data: payload });
			await assert.rejects(peer.run(payload, next.token, 2000), /уже выполняется/);
			first.cancel();
			await assert.rejects(aborted, /отменено/);
			await assert.rejects(peer.run(payload, next.token, 10), /вовремя/);
			const repeat = peer.run(payload, next.token, 2000);
			client.send(JSON.stringify({ type: 'report', id: 1, data: [] }));
			client.send(JSON.stringify({ type: 'report', id: 2, data: [] }));
			client.send(JSON.stringify({ ...report, id: 3 }));
			const [actual] = await repeat;
			assert.strictEqual(actual.status, 'failed');
			assert.strictEqual(actual.timeMs, 17);
			assert.strictEqual(actual.expected, '5');
			assert.strictEqual(actual.actual, '4');
			assert.ok(actual.details?.includes('(28)'));
			const interrupted = peer.run(payload, next.token, 2000);
			client.close();
			await assert.rejects(interrupted, /закрыто/);
			assert.strictEqual(peer.connected, false);
		} finally {
			first.dispose();
			next.dispose();
			peer.dispose();
		}
		assert.strictEqual(closed, 1);
	});
});
