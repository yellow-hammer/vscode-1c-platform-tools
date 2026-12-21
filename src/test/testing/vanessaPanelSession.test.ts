import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { fixturePath } from '../fixtures/helpers/fixturePath';
import { openSessionDebuggerUrl, runPanelSession, startVanessaRun, vanessaCancellationMessage, vanessaRunControl, waitForSessionRun } from '../../features/testing/vanessaPanelSession';

const url = 'http://localhost:31550';
const settings = '/project/build/out/vanessa-session/VAParams.json';
const live = {
	ok: true, launch_file: { path: settings },
	items: [
		{ key: 'АдресОтладчика', current: url },
		{ key: 'ЗапускатьТестКлиентВРежимеОтладки', current: 'true' },
		{ key: 'КлючиОтладки', current: '-http -attach' },
	],
};

suite('Vanessa: повторная отладка и отмена из панели', () => {
	test('при смене менеджера или прогона на том же порту не выполняем чужую команду', async () => {
		const state = JSON.parse(fs.readFileSync(fixturePath('vanessa-session', 'state-running.json'), 'utf8'));
		const previous = JSON.parse(fs.readFileSync(fixturePath('vanessa-session', 'status-stopped.json'), 'utf8'));
		const calls: string[] = [];
		const responses = new Map<string, unknown>([
			['get_va_settings', live], ['get_vanessa_automation_state', state],
			['get_test_results', previous.results], ['stop_scenario', {}],
		]);
		const server = createServer(async (req, res) => {
			if (req.method !== 'POST') {
				res.writeHead(405).end();
				return;
			}
			let body = '';
			for await (const chunk of req.setEncoding('utf8')) {
				body += chunk;
			}
			const { id, method, params } = JSON.parse(body);
			if (id === undefined) {
				res.writeHead(202).end();
				return;
			}
			if (method === 'tools/call') {
				calls.push(params.name);
			}
			const result = method === 'initialize'
				? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'VA', version: '1' } }
				: { content: [{ type: 'text', text: JSON.stringify(responses.get(params.name)) }] };
			res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result }));
		});
		server.listen(0, '127.0.0.1');
		try {
			await once(server, 'listening');
			const address = server.address();
			assert.ok(address && typeof address === 'object');
			const endpoint = `http://127.0.0.1:${address.port}/mcp`;
			const other = { endpoint, settingsFile: '/other/VAParams.json' };
			await assert.rejects(startVanessaRun(other, 'Валюты.feature'), /Сеанс VA изменился/);
			assert.equal((await vanessaRunControl(other).stop()).success, false);
			assert.equal((await vanessaRunControl(other).status()).success, false);
			assert.deepEqual(calls, ['get_va_settings', 'get_va_settings', 'get_va_settings']);
			const control = vanessaRunControl({ endpoint, settingsFile: settings });
			assert.match((await control.stop(previous.runId)).stderr, /уже недоступен/);
			assert.match((await control.status(previous.runId)).stderr, /уже недоступен/);
			assert.ok(!calls.includes('stop_scenario') && !calls.includes('get_test_results'));
			assert.match((await control.status(state.runId)).stderr, /сменился/);
			assert.ok((await control.stop(state.runId)).success);
			assert.equal(calls.at(-1), 'stop_scenario');
		} finally {
			server.close();
		}
	});

	test('после остановки через MCP панель не принимает неполный прогон за завершённый', async () => {
		const stdout = fs.readFileSync(fixturePath('vanessa-session', 'status-stopped.json'), 'utf8');
		const { runId } = JSON.parse(stdout);
		const result = await runPanelSession(async () => runId, {
			stop: async () => assert.fail('Повторная остановка'),
			status: async id => {
				assert.equal(id, runId);
				return { success: true, stdout, stderr: '', exitCode: 0, cancelled: false };
			},
		}, { isCancellationRequested: false });
		assert.equal(result.cancelled, true);
		assert.equal(result.success, false);
		const file = fixturePath('vanessa-session', 'features', 'Справочники', 'Валюты.feature');
		const scenario = 'Открытие списка валют повторно';
		assert.equal(await vanessaCancellationMessage(result.stdout, file, scenario), 'Прогон остановлен. Выполнен только контекст.');
		assert.equal(await vanessaCancellationMessage(result.stdout, file), 'Прогон остановлен.');
		assert.equal(await vanessaCancellationMessage(result.stdout, file, 'Открытие списка валют'), 'Прогон остановлен.');
	});

	test('при асинхронной остановке дожидаемся результата последнего шага того же прогона', async () => {
		const snapshots = JSON.parse(fs.readFileSync(fixturePath('vanessa-session', 'stop-progress.json'), 'utf8'));
		const [first, last] = snapshots;
		assert.equal(first.isRunning, false);
		assert.equal(first.results.finishedAt, '');
		assert.equal(first.results.steps.length, 2);
		assert.ok(last.results.finishedAt);
		let calls = 0;
		const result = await waitForSessionRun(first.runId, async () => {
			const stdout = JSON.stringify(snapshots[calls++], null, 2);
			return { success: true, stdout, stderr: '', exitCode: 0, cancelled: false };
		});
		assert.equal(calls, 2);
		assert.equal(result.cancelled, true);
		const file = fixturePath('vanessa-session', 'features', 'Справочники', 'Валюты.feature');
		assert.equal(await vanessaCancellationMessage(result.stdout, file, last.results.scenarioName),
			'Прогон остановлен. Выполнен только контекст.');
	});

	test('после первого шага сценария показываем число успешных шагов', async () => {
		const stdout = fs.readFileSync(fixturePath('vanessa-session', 'status-stopped-after-step.json'), 'utf8');
		const file = fixturePath('vanessa-session', 'features', 'Справочники', 'Валюты.feature');
		assert.equal(await vanessaCancellationMessage(stdout, file, 'Открытие списка валют повторно'),
			'Прогон остановлен. Успешных шагов: 4.');
	});

	test('таймаут запроса во время останова не завершает прогон до продолжения', async () => {
		let paused = false;
		const status = async () => {
			const success = paused;
			paused = true;
			const stdout = success ? JSON.stringify({
				runId: 'ours', isRunning: false, results: { runId: 'ours', isComplete: true, status: 'success' },
			}, null, 2) : '';
			return { success, stdout, stderr: success ? '' : 'timeout', exitCode: success ? 0 : 1, cancelled: false };
		};
		let stopped = true;
		const result = await waitForSessionRun('ours', status, undefined, undefined, () => {
			if (paused && stopped) {
				stopped = false;
				return true;
			}
			return false;
		});
		assert.ok(result.success);
	});

	test('принимает только фактические настройки менеджера проекта', () => {
		assert.equal(openSessionDebuggerUrl(live, url, [settings]), url);
		assert.equal(openSessionDebuggerUrl(live, 'http://localhost:1234', [settings]), undefined);
		assert.equal(openSessionDebuggerUrl(live, url, ['/other/VAParams.json']), undefined);
		assert.equal(openSessionDebuggerUrl({ ...live, items: live.items.slice(0, 1) }, url, [settings]), undefined);
	});

	test('отмена во время запуска дожидается runId, останавливает его и проверяет результат', async () => {
		const calls: string[][] = [];
		const token = { isCancellationRequested: false };
		let running = true;
		const execute = async (args: string[]) => {
			calls.push(args);
			if (args[0] === 'stop') {
				running = false;
			}
			return { success: true, stdout: JSON.stringify({ runId: 'ours', isRunning: running }, null, 2),
				stderr: '', exitCode: 0, cancelled: false };
		};
		const start = async () => {
			calls.push(['run']);
			token.isCancellationRequested = true;
			return 'ours';
		};
		const result = await runPanelSession(start, {
			status: id => execute(['status', String(id)]),
			stop: id => execute(['stop', String(id)]),
		}, token);
		assert.equal(result.cancelled, true);
		assert.deepEqual(calls, [['run'], ['status', 'ours'], ['stop', 'ours'], ['status', 'ours']]);
	});

	test('завершённый status сохраняет ошибку сценария при нулевом коде команды status', async () => {
		const status = async () => {
			const state = { runId: 'ours', isRunning: false, results: { runId: 'ours', isComplete: true, status: 'failed' },
				state: { currentScenario: { counters: { failed: 1, broken: 0 } } } };
			return { success: true, stdout: JSON.stringify(state, null, 2), stderr: '', exitCode: 0, cancelled: false };
		};
		const result = await runPanelSession(async () => 'ours', { status, stop: async () => assert.fail() }, { isCancellationRequested: false });
		assert.equal(result.success, false);
	});

	test('чужой runId после отмены не получает stop', async () => {
		const calls: string[] = [];
		const token = { isCancellationRequested: false };
		const execute = async (args: string[]) => {
			calls.push(args[0]);
			token.isCancellationRequested = true;
			const runId = 'foreign';
			return { success: true, stdout: JSON.stringify({ runId, isRunning: true }, null, 2),
				stderr: '', exitCode: 0, cancelled: false };
		};
		await assert.rejects(runPanelSession(async () => 'ours', {
			status: () => execute(['status']), stop: () => execute(['stop']),
		}, token), /ours/);
		assert.deepEqual(calls, ['status']);
	});
});
