import * as assert from 'node:assert';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import type { StructuredCommandResult } from '../../shared/commandExecutionTypes';

suite('Временные параметры запуска', () => {
	test('в пустом окне команды просят открыть папку, агенту возвращают ошибку без диалога', async () => {
		const folders = Object.getOwnPropertyDescriptor(vscode.workspace, 'workspaceFolders');
		assert.ok(folders);
		const error = mock.method(vscode.window, 'showErrorMessage', async () => undefined);
		const picker = mock.method(vscode.window, 'createQuickPick', () => assert.fail('Открылась форма параметров'));
		try {
			Object.defineProperty(vscode.workspace, 'workspaceFolders', { value: undefined, configurable: true });
			await vscode.commands.executeCommand('1c-platform-tools.project.refresh');
			await vscode.commands.executeCommand('1c-platform-tools.env.setOverrides');
			await vscode.commands.executeCommand('1c-platform-tools.env.clearOverrides');
			assert.strictEqual(error.mock.callCount(), 2);

			const result = await vscode.commands.executeCommand<StructuredCommandResult>(
				'1c-platform-tools.env.clearOverrides', { wait: true }
			);
			assert.strictEqual(result.success, false);
			assert.match(result.stderr, /рабочую область/);
			assert.strictEqual(error.mock.callCount(), 2);
		} finally {
			picker.mock.restore();
			error.mock.restore();
			Object.defineProperty(vscode.workspace, 'workspaceFolders', folders);
			await vscode.commands.executeCommand('1c-platform-tools.project.refresh');
		}
	});
});
