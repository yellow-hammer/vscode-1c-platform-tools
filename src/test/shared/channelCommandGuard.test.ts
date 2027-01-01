import * as assert from 'node:assert';
import * as os from 'node:os';
import * as path from 'node:path';
import { handleExecuteCommand } from '../../shared/channelServer';
import type { StructuredCommandResult } from '../../shared/commandExecutionTypes';
import { detectedProjects, PROJECT } from '../projects/workspaceProjectsFixture';

/** Ответ канала с отказом. */
function errorOf(response: { error?: { code?: string } }): string | undefined {
	return response.error?.code;
}

/** Каталог, который не лежит ни в одной папке рабочей области хоста тестов. */
const OUTSIDE_WORKSPACE = path.join(path.parse(os.tmpdir()).root, '__1cpt-outside-workspace__', 'erp');

suite('канал исполняет только опубликованные агенту команды', () => {
	test('чужая команда редактора отклоняется', async () => {
		const response = await handleExecuteCommand(
			{ id: '1', method: 'executeCommand' },
			{ commandId: 'workbench.action.terminal.sendSequence', args: ['rm -rf /'] }
		);

		assert.strictEqual(errorOf(response), 'COMMAND_NOT_EXPOSED');
	});

	test('своя, но скрытая от агента команда отклоняется', async () => {
		const response = await handleExecuteCommand(
			{ id: '2', method: 'executeCommand' },
			{ commandId: '1c-platform-tools.clusters.terminateSession' }
		);

		assert.strictEqual(errorOf(response), 'COMMAND_NOT_EXPOSED');
	});

	test('пустой идентификатор отклоняется раньше проверки публикации', async () => {
		const response = await handleExecuteCommand(
			{ id: '3', method: 'executeCommand' },
			{ commandId: '  ' }
		);

		assert.strictEqual(errorOf(response), 'INVALID_COMMAND_ID');
	});
});

suite('канал: проект вызова', () => {
	test('текст обоих потоков приходит без кодов терминала, данные команды остаются исходными', async () => {
		const fixture = await detectedProjects([PROJECT]);
		const original = {
			success: false, exitCode: 1,
			stdout: 'Настройки xUnit  \u001b[33mreportsxunit не задан\u001b[0m\n',
			stderr: '\u001b[1;31mОшибка\u001b[0m\r\nСтрока 2',
			data: { value: '\u001b[32m' },
		};
		try {
			const response = await handleExecuteCommand(
				{ id: '7', method: 'executeCommand' },
				{ commandId: '1c-platform-tools.test.xunit', projectPath: PROJECT, args: [{ wait: true }] },
				{ projects: fixture.source, executeCommand: async () => original }
			);
			const { commandResult } = response.result as { commandResult: StructuredCommandResult };
			assert.strictEqual(commandResult.stdout, 'Настройки xUnit  reportsxunit не задан\n');
			assert.strictEqual(commandResult.stderr, 'Ошибка\r\nСтрока 2');
			assert.deepStrictEqual(commandResult.data, original.data);
			assert.ok(original.stdout.includes('\u001b'));
		} finally {
			fixture.instance.dispose();
		}
	});

	test('при частичной ошибке канал передаёт список собранных расширений', async () => {
		const fixture = await detectedProjects([PROJECT]);
		const artifacts = ['build/out/cfe/One.cfe', 'build/out/cfe/Three.cfe'];
		try {
			const response = await handleExecuteCommand(
				{ id: '6', method: 'executeCommand' },
				{ commandId: '1c-platform-tools.cfe.compile', projectPath: PROJECT, args: [{ wait: true }] },
				{
					projects: fixture.source,
					executeCommand: async () => ({ success: false, exitCode: 7, stdout: '', stderr: 'Two', artifacts }),
				}
			);
			const { commandResult } = response.result as { commandResult: StructuredCommandResult };
			assert.strictEqual(commandResult.success, false);
			assert.strictEqual(commandResult.exitCode, 7);
			assert.strictEqual(commandResult.stderr, 'Two');
			assert.deepStrictEqual(commandResult.artifacts, artifacts);
		} finally {
			fixture.instance.dispose();
		}
	});

	test('путь вне папок рабочей области отклоняется до выполнения', async function () {
		this.timeout(60_000);
		const response = await handleExecuteCommand(
			{ id: '4', method: 'executeCommand' },
			{ commandId: '1c-platform-tools.cf.load', args: [{ wait: true }], projectPath: OUTSIDE_WORKSPACE }
		);

		assert.strictEqual(errorOf(response), 'WORKSPACE_MISMATCH');
	});

	test('команде окна projectPath не мешает', async function () {
		this.timeout(60_000);
		const response = await handleExecuteCommand(
			{ id: '5', method: 'executeCommand' },
			{ commandId: '1c-platform-tools.project.list', args: [{ wait: true }], projectPath: OUTSIDE_WORKSPACE }
		);

		assert.notStrictEqual(errorOf(response), 'WORKSPACE_MISMATCH');
		assert.notStrictEqual(errorOf(response), 'PROJECT_NOT_FOUND');
	});
});
