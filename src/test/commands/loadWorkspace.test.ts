import * as assert from 'node:assert';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { ConfigurationCommands } from '../../commands/configurationCommands';
import { ExtensionsCommands } from '../../commands/extensionsCommands';
import { VRunnerManager } from '../../shared/vrunnerManager';
import { createMockExtensionContext } from '../fixtures/mocks/vscodeMocks';

suite('загрузка без рабочей области', () => {
	test('команды не спрашивают об обновлении БД и сообщают агенту об отсутствии проекта', async () => {
		const context = createMockExtensionContext();
		const cf = new ConfigurationCommands(context);
		const cfe = new ExtensionsCommands(context);
		const root = mock.method(VRunnerManager.getInstance(), 'getWorkspaceRoot', () => undefined);
		const pick = mock.method(vscode.window, 'showQuickPick', async () => undefined);
		try {
			await cf.loadFromCf();
			await cfe.loadFromSrc();
			await cf.loadFromSrc('loadIncrement');
			await cfe.loadFromSrc('loadIncrement');
			assert.strictEqual(pick.mock.callCount(), 0);
			const result = await cf.loadFromSrc('load', { wait: true });
			assert.strictEqual(result?.success, false);
			assert.match(result.stderr, /рабочую область/);
		} finally {
			pick.mock.restore();
			root.mock.restore();
		}
	});
});
