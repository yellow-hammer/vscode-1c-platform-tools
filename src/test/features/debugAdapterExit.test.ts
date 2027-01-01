import * as assert from 'node:assert';
import * as fs from 'node:fs';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import {
	adapterExitMessage,
	isAdapterShutdownNoise,
	OnecDebugAdapterTrackerFactory,
} from '../../features/debug/registerDebugFeature';
import { fixturePath } from '../fixtures/helpers/fixturePath';

suite('debugAdapterExit', () => {
	const disconnect: Record<string, unknown> = JSON.parse(
		fs.readFileSync(fixturePath('debug', 'disconnect.json'), 'utf8')
	);

	test('подтверждённый disconnect действует только в своём сеансе при любом порядке закрытия TCP', () => {
		const factory = new OnecDebugAdapterTrackerFactory();
		const active = factory.createDebugAdapterTracker();
		const error = mock.method(vscode.window, 'showErrorMessage', async () => undefined);
		try {
			for (const stopFirst of [true, false]) {
				const stopped = factory.createDebugAdapterTracker();
				stopped.onDidSendMessage?.(disconnect);
				if (stopFirst) {
					stopped.onWillStopSession?.();
				}
				stopped.onError?.(new Error('connection closed'));
			}
			assert.strictEqual(error.mock.callCount(), 0);

			active.onDidSendMessage?.({ ...disconnect, command: 'continue' });
			active.onError?.(new Error('connection closed'));
			assert.strictEqual(error.mock.callCount(), 1);
		} finally {
			error.mock.restore();
		}
	});

	test('остановка без подтверждения disconnect и ошибки сокета остаются видны', () => {
		const tracker = new OnecDebugAdapterTrackerFactory().createDebugAdapterTracker();
		const error = mock.method(vscode.window, 'showErrorMessage', async () => undefined);
		try {
			tracker.onWillStopSession?.();
			tracker.onError?.(new Error('connection closed'));
			tracker.onDidSendMessage?.({ ...disconnect, success: false });
			tracker.onError?.(new Error('connection closed'));
			assert.strictEqual(error.mock.callCount(), 2);

			tracker.onDidSendMessage?.(disconnect);
			tracker.onError?.(new Error('connect ECONNREFUSED'));
			tracker.onError?.(new Error('read ECONNRESET'));
			tracker.onError?.(new Error('connection closed unexpectedly'));
			assert.strictEqual(error.mock.callCount(), 5);
		} finally {
			error.mock.restore();
		}
	});

	test('штатное завершение адаптера не сообщается', () => {
		assert.strictEqual(adapterExitMessage(0, undefined), undefined);
	});

	test('ненулевой код возврата попадает в сообщение', () => {
		assert.strictEqual(
			adapterExitMessage(134, undefined),
			'процесс адаптера отладки завершился аварийно: код возврата 134'
		);
	});

	test('остановка сессии не показывает код 1; обрыв канала — штатный шум', () => {
		assert.strictEqual(adapterExitMessage(1, undefined, true), undefined);
		assert.strictEqual(adapterExitMessage(undefined, undefined, true), undefined);
		assert.strictEqual(
			adapterExitMessage(134, undefined, true),
			'процесс адаптера отладки завершился аварийно: код возврата 134'
		);
		assert.ok(isAdapterShutdownNoise(new Error('read error')));
		assert.ok(isAdapterShutdownNoise(new Error('write EPIPE')));
		assert.ok(!isAdapterShutdownNoise(new Error('hostpolicy.dll not found')));
	});

	test('завершение по сигналу описывается сигналом', () => {
		assert.strictEqual(
			adapterExitMessage(undefined, 'SIGTERM'),
			'процесс адаптера отладки завершился аварийно: сигнал SIGTERM'
		);
		assert.strictEqual(
			adapterExitMessage(undefined, undefined),
			'процесс адаптера отладки завершился аварийно: сигнал неизвестен'
		);
	});
});
