import * as assert from 'node:assert';
import * as vscode from 'vscode';
import type { StructuredCommandResult } from '../../shared/commandExecutionTypes';

suite('Настроить тесты', () => {
	test('в пустом окне команда возвращает ошибку до выбора фреймворков', async () => {
		const folders = Object.getOwnPropertyDescriptor(vscode.workspace, 'workspaceFolders');
		assert.ok(folders);
		Object.defineProperty(vscode.workspace, 'workspaceFolders', { value: undefined, configurable: true });
		try {
			const result = await vscode.commands.executeCommand<StructuredCommandResult>(
				'1c-platform-tools.test.configure', { wait: true }
			);
			assert.strictEqual(result.success, false);
			assert.match(result.stderr, /рабочая область/i);
		} finally {
			Object.defineProperty(vscode.workspace, 'workspaceFolders', folders);
		}
	});
});
