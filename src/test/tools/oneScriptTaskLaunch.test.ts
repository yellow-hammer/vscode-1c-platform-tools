import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { OscriptTasksCommands } from '../../commands/oscriptTasksCommands';
import { runOneScriptTaskTemplate } from '../../commands/runOneScriptTaskTemplate';
import { setWorkspaceTrustProbe } from '../../shared/workspaceTrust';
import { VRunnerManager } from '../../shared/vrunnerManager';
import { runWithProject } from '../../shared/workspaceProjects';
import { runWithLaunchSelection } from '../../shared/launchSelection';
import { testingVRunner } from '../fixtures/helpers/testingVRunner';

suite('запуск шаблона OneScript', () => {
	let root: string;
	const connection = '/Sсервер\\База с пробелом';
	const password = 'пароль с пробелом & $';
	const engine = path.resolve('OneScript', 'bin', 'oscript');
	const manager = testingVRunner({
		getResolvedOscriptPath: () => engine,
		readOneScriptTaskProfile: () => ({ connection, version: '8.3.27', user: 'Сотрудник', password }),
		oneScriptEnv: async () => ({ PROJECT_VAR: 'из .env', ONECPT_EXTENSION: 'лишнее', ONECPT_PASSWORD: 'старый' }),
	});
	const window = vscode.window as {
		showQuickPick: (items: readonly vscode.QuickPickItem[]) => Thenable<vscode.QuickPickItem | undefined>;
		showOpenDialog: typeof vscode.window.showOpenDialog;
		showSaveDialog: typeof vscode.window.showSaveDialog;
		showInputBox: typeof vscode.window.showInputBox;
		showWarningMessage: (message: string, options?: vscode.MessageOptions, action?: string) => Thenable<string | undefined>;
	};
	const { showOpenDialog, showSaveDialog, showInputBox, showQuickPick, showWarningMessage } = window;
	const { executeTask } = vscode.tasks;
	let launched: vscode.Task[];

	setup(async () => {
		root = vscode.Uri.file(await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-oscript-launch-'))).fsPath;
		launched = [];
		vscode.tasks.executeTask = async (task) => {
			launched.push(task);
			return { task, terminate: () => undefined };
		};
	});

	teardown(async () => {
		setWorkspaceTrustProbe();
		vscode.tasks.executeTask = executeTask;
		Object.assign(window, { showOpenDialog, showSaveDialog, showInputBox, showQuickPick, showWarningMessage });
		await fs.rm(root, { recursive: true, force: true, maxRetries: 3 });
	});

	test('переименованный скрипт получает профиль и окружение только в переменных процесса', async () => {
		const file = path.join(root, 'Мой запуск.os');
		await fs.writeFile(file, '\uFEFF// 1cpt: enterprise\r\n');
		await runOneScriptTaskTemplate(manager, root, file, 'enterprise');
		assert.equal(launched.length, 1);
		const task = launched[0];
		assert.equal(task.name, 'Мой запуск');
		assert.ok(task.execution instanceof vscode.ProcessExecution);
		assert.equal(task.execution.process, engine);
		assert.deepEqual(task.execution.args, [file]);
		assert.equal(task.execution.options?.cwd, root);
		assert.deepEqual(task.execution.options?.env, {
			ONECPT_CONNECTION: connection, ONECPT_USER: 'Сотрудник', ONECPT_PASSWORD: password,
			ONECPT_PLATFORM_VERSION: '8.3.27', ONECPT_SOURCE: '', ONECPT_TARGET: '', ONECPT_EXTENSION: '',
			PROJECT_VAR: 'из .env',
		});
		assert.ok(!JSON.stringify(task.definition).includes(password));
	});

	for (const choice of ['cancel', 'confirm', 'edited'] as const) {
		test(`восстановление DT проверяет файл и базу в подтверждении (${choice})`, async () => {
			const file = path.join(root, 'restore-dt.os');
			const dt = path.join(root, 'Архив базы.dt');
			const completed = path.join(root, 'restored.json');
			await fs.writeFile(file, [
				'// 1cpt: restore-dt',
				'require("node:fs").writeFileSync("restored.json", JSON.stringify({',
				'  source: process.env.ONECPT_SOURCE, connection: process.env.ONECPT_CONNECTION, args: process.argv.slice(2)',
				'}));',
			].join('\n'));
			window.showOpenDialog = async (options) => {
				assert.equal(options?.canSelectFolders, false);
				return [vscode.Uri.file(dt)];
			};
			let confirmed = 0;
			window.showWarningMessage = async (message, options, action) => {
				if (choice === 'edited' && !options) {
					assert.match(message, /изменился/);
					return undefined;
				}
				assert.equal(options?.modal, true);
				assert.ok(options.detail?.includes(dt));
				assert.ok(options.detail?.includes(connection));
				assert.ok(!options.detail?.includes(password));
				confirmed++;
				if (choice === 'edited') {
					await fs.writeFile(file, '// 1cpt: update-db\n');
				}
				return choice === 'cancel' ? undefined : action;
			};
			const restoreManager = testingVRunner({ ...manager,
				getResolvedOscriptPath: () => process.execPath,
				oneScriptEnv: async () => ({ ELECTRON_RUN_AS_NODE: '1' }),
			});
			await runOneScriptTaskTemplate(restoreManager, root, file, 'restore-dt');
			assert.equal(confirmed, 1);
			assert.equal(launched.length, 0, 'повтор последней задачи VS Code не должен восстановить базу');
			if (choice === 'confirm') {
				assert.deepEqual(JSON.parse(await fs.readFile(completed, 'utf8')), { source: dt, connection, args: [] });
			} else {
				await assert.rejects(fs.stat(completed), { code: 'ENOENT' });
			}
		});
	}

	test('задачи XML, сборки и разборки запускают сам скрипт из корня проекта без выбора путей', async () => {
		window.showQuickPick = window.showOpenDialog = window.showSaveDialog = async () => assert.fail('Пути заданы в .os');
		const ids = [
			'xml-dump-cf', 'xml-dump-cfe', 'xml-load-cf', 'xml-load-cfe',
			'compile-cf', 'compile-cfe', 'compile-epf', 'compile-erf',
			'decompile-cf', 'decompile-cfe', 'decompile-epf', 'decompile-erf',
		] as const;
		for (const id of ids) {
			const file = path.join(root, id + '.os');
			await fs.copyFile(path.resolve(__dirname, '../../../resources/templates/onescript-tasks', id + '.os'), file);
			await runOneScriptTaskTemplate(manager, root, file, id);
			const task = launched.at(-1)!;
			assert.equal(task.name, id);
			assert.ok(task.execution instanceof vscode.ProcessExecution);
			assert.deepEqual(task.execution.args, [file]);
			assert.equal(task.execution.options?.cwd, root);
			assert.equal(task.execution.options.env?.ONECPT_CONNECTION, connection);
		}
		assert.equal(launched.length, ids.length);
	});

	test('одноимённую рукописную задачу запускает opm, недоверенную папку отвергает до запуска', async () => {
		const instance = VRunnerManager.getInstance();
		const { executeOpmInTerminal, ensureEnvironmentReady } = instance;
		const commands: string[][] = [];
		const tasksDir = path.join(root, 'tasks');
		await fs.mkdir(tasksDir);
		await fs.writeFile(path.join(tasksDir, 'designer.os'), '// задача проекта\n');
		class Commands extends OscriptTasksCommands {
			protected override async ensureLocalOscriptAvailable(requireOpm = true): Promise<boolean> {
				assert.equal(requireOpm, true);
				return true;
			}
		}
		try {
			instance.executeOpmInTerminal = (args) => { commands.push(args); };
			instance.ensureEnvironmentReady = () => true;
			window.showWarningMessage = async () => undefined;
			await runWithProject(root, () => new Commands().runOscriptTask('designer'));
			setWorkspaceTrustProbe(() => false);
			await runWithProject(root, () => new Commands().runOscriptTask('designer'));
			assert.deepEqual(commands, [['run', 'designer']]);
			assert.equal(launched.length, 0);
		} finally {
			Object.assign(instance, { executeOpmInTerminal, ensureEnvironmentReady });
		}
	});

	test('без vrunner читает именованный autumn-профиль вместе с базой и окружением', async () => {
		const instance = VRunnerManager.getInstance();
		await fs.writeFile(path.join(root, 'autumn-properties.json'), JSON.stringify({ vrunner: {
			ibconnection: '/Fосновная', 'db-user': 'базовый', v8version: '8.3.26',
		} }));
		await fs.writeFile(path.join(root, 'autumn-properties.dev.json'), JSON.stringify({ vrunner: {
			ibconnection: connection, 'db-pwd': password,
		} }));
		await fs.writeFile(path.join(root, '.env'), 'VRUNNER_DBUSER=переопределённый');
		runWithProject(root, () => runWithLaunchSelection({ profile: 'dev' }, () => {
			assert.equal(instance.getActiveEnvFile(), 'autumn-properties.dev.json');
			assert.deepEqual(instance.readOneScriptTaskProfile(), {
				connection, user: 'переопределённый', password, version: '8.3.26',
			});
		}));
	});

	test('без vrunner единственный env.json задаёт старую схему, а два файла сохраняют выбор 3.x', async () => {
		const instance = VRunnerManager.getInstance();
		await fs.writeFile(path.join(root, 'env.json'), JSON.stringify({ default: { '--ibconnection': '/Fстарый' } }));
		const read = () => runWithProject(root, () => instance.readOneScriptTaskProfile());
		assert.equal(read().connection, '/Fстарый');
		await fs.writeFile(path.join(root, 'autumn-properties.json'), JSON.stringify({ vrunner: { ibconnection: '/Fновый' } }));
		assert.equal(read().connection, '/Fновый');
	});

	test('повреждённый слой профиля, отсутствующее наложение и ошибочные перекрытия блокируют запуск', async () => {
		const instance = VRunnerManager.getInstance();
		const base = path.join(root, 'autumn-properties.json');
		const overlay = path.join(root, 'autumn-properties.local.json');
		const read = () => runWithProject(root, () => instance.readOneScriptTaskProfile());
		assert.equal(read().connection, undefined);
		await fs.writeFile(base, '{');
		assert.throws(read, /autumn-properties.json/);
		await fs.writeFile(base, JSON.stringify({ vrunner: { settings: 'autumn-properties.local.json', ibconnection: connection } }));
		assert.throws(read, /autumn-properties.local.json/);
		await fs.writeFile(overlay, JSON.stringify({ default: {} }));
		assert.throws(read, /формат.*autumn-properties.local.json/);
		await fs.writeFile(overlay, JSON.stringify({ vrunner: {} }));
		await fs.writeFile(path.join(root, 'env.local.json'), '{invalid');
		assert.throws(read, /env.local.json/);
	});
});
