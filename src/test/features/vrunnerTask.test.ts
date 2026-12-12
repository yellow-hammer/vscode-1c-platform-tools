import * as assert from 'node:assert';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { createVRunnerTask, createVRunnerTaskTerminal, taskProjectRoot, TaskOutputChain } from '../../features/tasks/vrunnerTask';
import { buildPipelineTask } from '../../features/pipelines/pipelineTaskProvider';
import { VRunnerManager } from '../../shared/vrunnerManager';
import { currentRoot, workspaceFolderOf } from '../../shared/workspaceProjects';
import { createMockWorkspaceFolder } from '../fixtures/mocks/vscodeMocks';

const FIXTURES = path.resolve(__dirname, '..', '..', '..', 'src', 'test', 'fixtures', 'workspaceProjects');
const PROJECT = path.join(FIXTURES, 'проект');

suite('вывод задач одной команды', () => {
	test('первая задача цепочки очищает терминал, остальные дописывают', () => {
		const chain = new TaskOutputChain();

		assert.strictEqual(chain.append(), false);
		assert.strictEqual(chain.append(), true);
		assert.strictEqual(chain.append(), true);
	});

	test('одиночная задача очищает терминал, задача цепочки сохраняет вывод предыдущей', () => {
		const single = createVRunnerTask({ name: 'Сборка', command: 'vrunner compile', cwd: '.' });
		const chained = createVRunnerTask({ name: 'Сборка', command: 'vrunner compile', cwd: '.', appendOutput: true });

		assert.strictEqual(single.presentationOptions.clear, true);
		assert.strictEqual(single.presentationOptions.echo, false);
		assert.strictEqual(chained.presentationOptions.clear, false);
	});
});

suite('пакетная задача vrunner', () => {
	test('одна задача обрабатывает 51 расширение по очереди, включая файлы после ошибки второго', async function () {
		this.timeout(90_000);
		const cwd = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-cfe-'));
		const vrunner = VRunnerManager.getInstance();
		const name = 'Пакетный разбор расширений';
		let taskCount = 0;
		const subscription = vscode.tasks.onDidStartTask(({ execution }) => {
			if (execution.task.name === name) {
				taskCount++;
			}
		});
		const { getVRunnerPath, shouldUseDocker, shouldUseTasks } = vrunner;
		const files = Array.from({ length: 51 }, (_, i) => `Расширение ${i + 1} & (тест) ${'x'.repeat(150)}.cfe`);
		const script = path.join(cwd, 'runner.cjs');
		try {
			assert.ok(files.join(' ').length > 8191, 'сумма длин имён превышает предел cmd.exe');
			await fs.writeFile(script, `#!/usr/bin/env node
				const fs = require('node:fs');
				const name = process.argv.at(-1);
				fs.closeSync(fs.openSync('active', 'wx'));
				fs.appendFileSync('trace.txt', 'start ' + name + '\\n');
				setTimeout(() => {
					fs.appendFileSync('trace.txt', 'end ' + name + '\\n');
					fs.unlinkSync('active');
					process.exitCode = name === process.env.FAIL_CFE ? 7 : 0;
				}, 25);
			`, { mode: 0o755 });
			let runner = script;
			if (process.platform === 'win32') {
				runner = path.join(cwd, 'vrunner.bat');
				await fs.writeFile(runner, '@call node "%~dp0runner.cjs" %*\r\n@exit /b %ERRORLEVEL%\r\n');
			}
			vrunner.getVRunnerPath = () => runner;
			vrunner.shouldUseDocker = async () => false;
			vrunner.shouldUseTasks = () => true;
			const commands = files.map((file) => ['cfe', 'decompile', '--cfe-file', file]);
			const exitCode = await vrunner.executeVRunnerCommandsInSequenceAndWait(commands, {
				cwd,
				name,
				env: { FAIL_CFE: files[1] },
				appendOverrides: false,
				groups: files.map((_, index) => ({ end: index + 1 })),
			});
			assert.strictEqual(exitCode, 7);
			assert.strictEqual(taskCount, 1);
			assert.deepStrictEqual(
				(await fs.readFile(path.join(cwd, 'trace.txt'), 'utf8')).trimEnd().split('\n'),
				files.flatMap((file) => [`start ${file}`, `end ${file}`])
			);
		} finally {
			subscription.dispose();
			vrunner.getVRunnerPath = getVRunnerPath;
			vrunner.shouldUseDocker = shouldUseDocker;
			vrunner.shouldUseTasks = shouldUseTasks;
			await fs.rm(cwd, { recursive: true, force: true });
		}
	});

	test('общий терминал сохраняет вывод и пропускает зависимый шаг сбойного расширения', async function () {
		this.timeout(15_000);
		const stdout = 'Строка раннера\n  продолжение\n';
		const stderr = '\x1b[33mСообщение инструмента Z-917\x1b[0m\n\tстрока стека\nхвост без перевода';
		const last = 'Последнее расширение\n';
		const script = 'process[process.argv[1]].write(Buffer.from(process.argv[2], "base64"), () => { process.exitCode = Number(process.argv[3]); })';
		const run = (stream: string, message: string, code = 0) => ({
			command: { file: 'node', args: ['-e', script, stream, Buffer.from(message).toString('base64'), String(code)] },
		});
		const terminal = createVRunnerTaskTerminal({
			name: 'Разобрать расширения',
			cwd: os.tmpdir(),
			command: () => [
				run('stdout', stdout),
				run('stderr', stderr, 4),
				{ command: 'echo зависимый-шаг' },
				run('stdout', last),
			],
			groups: [{ end: 1 }, { end: 3 }, { end: 4 }],
		});
		let transcript = '';
		terminal.onDidWrite((data) => { transcript += data; });
		const exitCode = await new Promise<number | void>((resolve) => {
			terminal.onDidClose?.(resolve);
			terminal.open(undefined);
		});
		assert.strictEqual(exitCode, 4);
		// Сравниваем сами сообщения в терминале, включая цвет, отступы и хвост stderr.
		const output = transcript.replaceAll('\r\n', '\n');
		assert.ok(output.includes(stdout));
		assert.ok(output.includes(stderr));
		assert.ok(output.endsWith(last));
		assert.doesNotMatch(output, /зависимый-шаг/);
	});

	test('ошибка подготовки или импорта EDT не мешает следующему расширению', async function () {
		this.timeout(15_000);
		const output: string[] = [];
		const terminal = createVRunnerTaskTerminal({
			name: 'Выгрузить расширения',
			cwd: os.tmpdir(),
			command: () => [
				{ command: 'echo vrunner-skipped' },
				{ command: 'echo vrunner-before-import' },
				{ command: 'echo vrunner-last' },
			],
			groups: [
				{
					end: 1,
					prepare: async () => ({ exitCode: 6, error: 'Выгрузка EDT не удалась' }),
					cleanup: async ({ onOutput }) => {
						onOutput?.('временный файл удалён\n', 'stdout');
						return { exitCode: 0 };
					},
				},
				{ end: 2, finish: async ({ onOutput }) => {
					onOutput?.('вывод-импорта\n', 'stdout');
					return { exitCode: 8, error: 'Импорт EDT не удался' };
				} },
				{ end: 3 },
			],
			onOutput: (chunk) => output.push(chunk),
		});
		const exitCode = await new Promise<number | void>((resolve) => {
			terminal.onDidClose?.(resolve);
			terminal.open(undefined);
		});
		assert.strictEqual(exitCode, 6);
		assert.deepStrictEqual(output.join('').trimEnd().split(/\r?\n/), [
			'Выгрузка EDT не удалась',
			'временный файл удалён',
			'vrunner-before-import',
			'вывод-импорта',
			'Импорт EDT не удался',
			'vrunner-last',
		]);
	});

	test('в режиме без задач ожидание возвращает код ошибки и оставляет терминал открытым', async function () {
		this.timeout(15_000);
		const vrunner = VRunnerManager.getInstance();
		const { getVRunnerPath, shouldUseDocker, shouldUseTasks } = vrunner;
		const name = 'Загрузка расширений в обычном терминале';
		vrunner.getVRunnerPath = () => 'node';
		vrunner.shouldUseDocker = async () => false;
		vrunner.shouldUseTasks = () => false;
		try {
			const exitCode = await vrunner.executeVRunnerCommandsInSequenceAndWait(
				[['-e', 'process.exit(5)'], ['-e', 'process.exit(0)']],
				{ name, appendOverrides: false, groups: [{ end: 1 }, { end: 2 }] }
			);
			assert.strictEqual(exitCode, 5);
			assert.ok(vscode.window.terminals.some((terminal) => terminal.name === name));
		} finally {
			vrunner.getVRunnerPath = getVRunnerPath;
			vrunner.shouldUseDocker = shouldUseDocker;
			vrunner.shouldUseTasks = shouldUseTasks;
			vscode.window.terminals.find((terminal) => terminal.name === name)?.dispose();
		}
	});
});

suite('задачи в проекте', () => {
	test('задача vrunner помнит корень проекта и лежит в его папке рабочей области', () => {
		const task = createVRunnerTask({ name: 'Сборка', command: 'vrunner compile', cwd: PROJECT, root: PROJECT });

		assert.strictEqual(task.definition.project, PROJECT);
		assert.strictEqual(task.scope, workspaceFolderOf(PROJECT) ?? vscode.TaskScope.Workspace);
	});

	test('задача пайплайна помнит корень проекта, определение из tasks.json не меняется', () => {
		const provided = buildPipelineTask(PROJECT, 'p-build', 'Сборка');
		assert.deepStrictEqual(provided.definition, { type: '1c-pipeline', pipeline: 'p-build', project: PROJECT });

		const fromFile = { type: '1c-pipeline' as const, pipeline: 'p-build' };
		assert.strictEqual(buildPipelineTask(PROJECT, 'p-build', 'Сборка', undefined, fromFile).definition, fromFile);
	});

	test('project из tasks.json берётся от папки задачи', () => {
		const folder = createMockWorkspaceFolder(FIXTURES);

		assert.strictEqual(taskProjectRoot(folder, 'проект'), PROJECT);
		assert.strictEqual(taskProjectRoot(folder, PROJECT), PROJECT);
		assert.strictEqual(taskProjectRoot(vscode.TaskScope.Workspace, PROJECT), PROJECT);
	});

	test('без project задача без папки идёт в текущем проекте', () => {
		assert.strictEqual(taskProjectRoot(vscode.TaskScope.Workspace, undefined), currentRoot());
		assert.strictEqual(taskProjectRoot(undefined, ''), currentRoot());
	});

	test('без project задача папки вне текущего проекта идёт в своей папке', () => {
		const outside = path.parse(FIXTURES).root;
		const folder = createMockWorkspaceFolder(path.join(outside, 'папка-задачи'));

		assert.strictEqual(taskProjectRoot(folder, undefined), folder.uri.fsPath);
	});
});
