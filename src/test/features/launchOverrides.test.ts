import * as assert from 'node:assert';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { fixturePath } from '../fixtures/helpers/fixturePath';
import type { StructuredCommandResult } from '../../shared/commandExecutionTypes';

suite('Временные параметры запуска', () => {
	test('задача получает линейку платформы из профиля без подбора установленной сборки', async () => {
		const folders = Object.getOwnPropertyDescriptor(vscode.workspace, 'workspaceFolders');
		assert.ok(folders);
		const uri = vscode.Uri.file(fixturePath('settingsLayers'));
		try {
			Object.defineProperty(vscode.workspace, 'workspaceFolders', {
				value: [{ uri, name: 'settingsLayers', index: 0 }], configurable: true,
			});
			await vscode.commands.executeCommand('1c-platform-tools.project.refresh');
			assert.strictEqual(await vscode.commands.executeCommand('1c-platform-tools.env.getPlatformVersion'), '8.3.23');
		} finally {
			Object.defineProperty(vscode.workspace, 'workspaceFolders', folders);
			await vscode.commands.executeCommand('1c-platform-tools.project.refresh');
		}
	});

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
			assert.strictEqual(await vscode.commands.executeCommand('1c-platform-tools.env.getPlatformVersion'), undefined);
		} finally {
			picker.mock.restore();
			error.mock.restore();
			Object.defineProperty(vscode.workspace, 'workspaceFolders', folders);
			await vscode.commands.executeCommand('1c-platform-tools.project.refresh');
		}
	});
});
