import * as assert from 'node:assert';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import type { StructuredCommandResult } from '../../shared/commandExecutionTypes';
import { startServerDebug } from '../../features/launch/platformServerFeature';
import type { PlatformServerManager } from '../../features/launch/platformServerManager';
import type { ServerDebugSessions } from '../../features/launch/serverDebugSessions';
import { runWithProject } from '../../shared/workspaceProjects';
import { isAgentOptions, uiOnlyHandler } from '../../shared/agentGate';
import { rootArgument } from '../../features/projects/workspaceProjectCommands';
import { PlatformTreeItem, TreeItemType } from '../../features/tools/treeViewProvider';

class RootNode extends vscode.TreeItem {
	readonly root = 'C:/projects/other';
}

suite('agentGate: агентный вызов или элемент дерева', () => {
	const treeItem = new PlatformTreeItem('Команда', TreeItemType.Task, vscode.TreeItemCollapsibleState.None);

	test('опции MCP распознаются, в том числе пустые и пришедшие через JSON', () => {
		assert.strictEqual(isAgentOptions({ wait: true, projectPath: 'C:/projects/app' }), true);
		assert.strictEqual(isAgentOptions({}), true);
		assert.strictEqual(isAgentOptions(JSON.parse('{"command":"x"}')), true);
	});

	test('элемент дерева с полем command не считается агентом', () => {
		assert.ok('command' in treeItem);
		assert.strictEqual(isAgentOptions(treeItem), false);
		assert.strictEqual(isAgentOptions(undefined), false);
		assert.strictEqual(isAgentOptions([]), false);
	});

	test('интерактивная команда из кнопки панели доходит до обработчика', () => {
		const handler = uiOnlyHandler('подсказка', () => 'открыто');
		assert.strictEqual(handler(treeItem), 'открыто');
		assert.notStrictEqual(handler({ wait: true }), 'открыто');
	});

	test('команды сервера с ручным выбором возвращают отказ агенту до открытия окна', async () => {
		const pick = mock.method(vscode.window, 'showQuickPick', () => assert.fail('Открыт выбор адреса'));
		const services = mock.method(vscode.window, 'createQuickPick', () => assert.fail('Открыт выбор сервисов'));
		try {
			for (const command of ['server.openInBrowser', 'server.selectServices']) {
				for (const wait of [false, true]) {
					const result = await vscode.commands.executeCommand<StructuredCommandResult>(`1c-platform-tools.${command}`, { wait });
					assert.strictEqual(result?.success, false);
					assert.ok(result.stderr);
				}
			}
		} finally {
			pick.mock.restore();
			services.mock.restore();
		}
	});

	test('агент не включает порт отладки и не меняет состояние сеанса без настройки server.debug', async () => {
		const root = vscode.workspace.workspaceFolders?.find((folder) => folder.uri.scheme === 'file')?.uri.fsPath;
		assert.ok(root);
		const prompt = mock.method(vscode.window, 'showInformationMessage', async () => undefined);
		const forgetResume = mock.fn();
		const sessions = { active: false, forgetResume } as unknown as ServerDebugSessions;
		const manager = {} as PlatformServerManager;
		try {
			const result = await runWithProject(root, () => startServerDebug(manager, sessions, true));
			assert.strictEqual(result?.success, false);
			assert.match(result?.stderr ?? '', /server\.debug/);
			assert.strictEqual(prompt.mock.callCount(), 0);
			assert.strictEqual(forgetResume.mock.callCount(), 0);
			await runWithProject(root, () => startServerDebug(manager, sessions));
			assert.strictEqual(prompt.mock.callCount(), 1);
		} finally {
			prompt.mock.restore();
		}
	});

	test('корень берётся из простого объекта, но не из чужого элемента дерева', () => {
		assert.strictEqual(rootArgument({ root: ' C:/projects/app ' }), 'C:/projects/app');
		assert.strictEqual(rootArgument(new RootNode('Узел')), undefined);
		assert.strictEqual(rootArgument(treeItem), undefined);
	});
});
