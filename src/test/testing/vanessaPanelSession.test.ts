import assert from 'node:assert/strict';
import { openSessionDebuggerUrl, runPanelSession } from '../../features/testing/vanessaPanelSession';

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
		const result = await runPanelSession(start, { status: ['status'], stop: ['stop'] }, token, execute);
		assert.equal(result.cancelled, true);
		assert.deepEqual(calls, [['run'], ['status', '--run-id', 'ours'], ['stop'], ['status', '--run-id', 'ours']]);
	});

	test('завершённый status сохраняет ошибку сценария при нулевом коде команды status', async () => {
		const execute = async (args: string[]) => {
			const state = { runId: 'ours', isRunning: args[0] === 'run', results: { runId: 'ours', isComplete: true, status: 'failed' },
				state: { currentScenario: { counters: { failed: 1, broken: 0 } } } };
			return { success: true, stdout: JSON.stringify(state, null, 2), stderr: '', exitCode: 0, cancelled: false };
		};
		const result = await runPanelSession(async () => 'ours', { status: ['status'], stop: ['stop'] }, { isCancellationRequested: false }, execute);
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
		await assert.rejects(runPanelSession(async () => 'ours', { status: ['status'], stop: ['stop'] }, token, execute), /ours/);
		assert.deepEqual(calls, ['status']);
	});
});
