import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as vscode from 'vscode';
import { tasksForFolder } from '../../commands/workspaceTasksCommands';
import { fixturePath } from '../fixtures/helpers/fixturePath';
import { createMockWorkspaceFolder } from '../fixtures/mocks/vscodeMocks';

suite('Задачи рабочей области', () => {
	test('при совпадении имён остаются задачи выбранной папки и общие задачи', () => {
		const file = fixturePath('workspaceTasks', 'tasks.json');
		const entries: { name: string; folder?: string; definition: vscode.TaskDefinition }[] = JSON.parse(readFileSync(file, 'utf8'));
		const folder = (name: string) => createMockWorkspaceFolder(fixturePath('workspaceTasks', name));
		const tasks = entries.map(entry => new vscode.Task(
			entry.definition, entry.folder ? folder(entry.folder) : vscode.TaskScope.Workspace, entry.name, 'Workspace'
		));
		const [opm, bdd, testing, shared] = tasks;

		assert.equal(opm.name, bdd.name);
		assert.deepEqual(tasksForFolder(tasks, folder('1bdd')), [bdd, testing, shared]);
		assert.deepEqual(tasksForFolder(tasks, folder('opm')), [opm, shared]);
	});
});
