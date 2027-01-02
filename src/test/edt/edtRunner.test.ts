import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { ConfigurationCommands } from '../../commands/configurationCommands';
import { ExtensionsCommands } from '../../commands/extensionsCommands';
import { invalidateProjectLayout, resolveProjectLayout } from '../../shared/projectLayout';
import { runWithProject } from '../../shared/workspaceProjects';
import { VRunnerManager } from '../../shared/vrunnerManager';
import { parseVRunnerVersion } from '../../shared/vrunnerVersion';
import { buildProcessCommand } from '../../utils/commandUtils';
import { runEdtImports } from '../../features/edt/edtBridgeRunner';
import {
	buildEdtArgs,
	edtDockerArgs,
	resolveEdtCli,
	describeEdtFailure,
	detachProject,
	EDT_NOT_FOUND_MESSAGE,
	edtErrorLine,
	edtEditorTaskDefinition,
	edtFailureMessage,
	edtRunResult,
	edtStagingRoot,
	edtWorkspaceDir,
	ensureProjectRegistered,
	isEdtProjectRegistered,
	explainEdtFailure,
	outputTail,
	runEdtCommand,
	type EdtCommand,
	type EdtSettings,
} from '../../features/edt/edtRunner';
import { exportFromEdt, formatEdtModules, importToEdt, registerEdtExtension, showEdtProjectInfo, sortEdtProject, unregisterEdtExtension, validateEdtProject } from '../../features/edt/edtCommands';
import { TaskOutputChain } from '../../features/tasks/vrunnerTask';
import { decodeProcessOutput } from '../../shared/processOutput';
import { fixturePath } from '../fixtures/helpers/fixturePath';
import { createMockExtensionContext } from '../fixtures/mocks/vscodeMocks';

type GetConfiguration = typeof vscode.workspace.getConfiguration;
type ShowErrorMessage = typeof vscode.window.showErrorMessage;

/** Настройки по умолчанию для сборки вызова. */
function settings(overrides: Partial<EdtSettings> = {}): EdtSettings {
	return { path: '', version: '', workspace: '', timeoutSeconds: 3600, vmargs: [], java: '', ...overrides };
}

suite('команды 1C:EDT в Docker', () => {
	const cwd = fixturePath('projectLayout', 'edt-workspace');
	const docker = settings({ dockerImage: 'registry.example/vrunner:8.3.27-edt', vmargs: ['-Xmx4g'] });
	const workspaceDir = edtWorkspaceDir(cwd, 'build', docker);

	test('образ выбирается без локальной установки, пустая настройка не включает локальный запуск', () => {
		assert.deepStrictEqual(resolveEdtCli(docker), { image: docker.dockerImage });
		const missing = resolveEdtCli(settings({ dockerImage: '' }));
		assert.ok('error' in missing && missing.error.includes('docker.image'));
		assert.notStrictEqual(workspaceDir, edtWorkspaceDir(cwd, 'build', settings()));
	});

	test('если в образе есть только vrunner, ошибка указывает на недостающий CLI', () => {
		const output = '[FATAL tini (7)] exec 1cedtcli failed: No such file or directory';
		assert.ok(explainEdtFailure(output)?.includes('1cedtcli'));
	});

	test('проверка пишет отчёт в проект, сохраняя имя проекта и параметры JVM', () => {
		const report = path.join(cwd, 'build', 'Мой отчёт.tsv');
		const request = {
			cwd, workspaceDir, command: 'validate', title: 'Проверка',
			args: ['--file', report, '--project-name-list', 'УчётДемо'],
		};
		assert.deepStrictEqual(edtDockerArgs(request, docker), {
			mounts: [],
			args: ['-data', '/workspace/build/edt-workspace-docker', '-timeout', '3600', '-vmargs', '-Xmx4g',
				'-command', 'validate', '--file', '/workspace/build/Мой отчёт.tsv', '--project-name-list', 'УчётДемо'],
		});
		assert.strictEqual(request.args[1], report);
	});

	test('импорт и выгрузка используют тот же временный том, что и vrunner', () => {
		const project = path.join(cwd, 'ssl31');
		const staging = edtStagingRoot(project, 'build');
		const request = {
			cwd: project, workspaceDir: edtWorkspaceDir(project, 'build', docker), title: 'Импорт', command: 'import',
			args: ['--configuration-files', path.join(staging, 'cf'), '--project', project],
		};
		const plan = edtDockerArgs(request, docker);
		assert.ok('args' in plan);
		assert.deepStrictEqual(plan.mounts, [{ host: staging, container: '/edt-staging' }]);
		assert.strictEqual(plan.args[1], '/edt-staging/edt-workspace-docker');
		assert.deepStrictEqual(plan.args.slice(-4), ['--configuration-files', '/edt-staging/cf', '--project', '/workspace']);
	});

	test('отдельная рабочая область монтируется, произвольный путь за пределами проекта отклоняется', () => {
		const area = path.resolve(cwd, '..', 'Область EDT');
		const request = {
			cwd, workspaceDir: area, command: 'export', title: 'Выгрузка',
			args: ['--project-name', 'УчётДемо', '--configuration-files', 'build/cf'],
		};
		const plan = edtDockerArgs(request, docker);
		assert.ok('args' in plan);
		assert.deepStrictEqual(plan.mounts, [{ host: area, container: '/edt-workspace' }]);
		assert.strictEqual(plan.args[1], '/edt-workspace');
		assert.strictEqual(plan.args.at(-1), '/workspace/build/cf');
		request.args[3] = '../рядом';
		assert.ok('error' in edtDockerArgs(request, docker));
	});
});

suite('запуск команд EDT', () => {
	test('рабочая область и общие параметры идут до -command', () => {
		const args = buildEdtArgs(
			{
				command: 'validate',
				args: ['--project-list', 'ssl31'],
				title: 'Проверить проект EDT',
				workspaceDir: 'C:/проект/build/edt-workspace',
				cwd: 'C:/проект',
			},
			settings()
		);

		assert.deepStrictEqual(args, [
			'-data',
			'C:/проект/build/edt-workspace',
			'-timeout',
			'3600',
			'-command',
			'validate',
			'--project-list',
			'ssl31',
		]);
	});

	test('аргументы JVM идут одним -vmargs перед -command', () => {
		const args = buildEdtArgs(
			{ command: 'build', args: [], title: 'Сборка', workspaceDir: 'ws', cwd: '.' },
			settings({ vmargs: ['-Xmx8g', '-Dfile.encoding=UTF-8'] })
		);

		assert.deepStrictEqual(args, [
			'-data',
			'ws',
			'-timeout',
			'3600',
			'-vmargs',
			'-Xmx8g',
			'-Dfile.encoding=UTF-8',
			'-command',
			'build',
		]);
	});

	test('свой ini идёт до -command', () => {
		const args = buildEdtArgs(
			{ command: 'import', args: [], title: 'Импорт', workspaceDir: 'ws', cwd: '.' },
			settings(),
			'C:/tmp/1cedt.ini'
		);

		assert.deepStrictEqual(args.slice(0, 2), ['-ini-file', 'C:/tmp/1cedt.ini']);
		assert.ok(args.indexOf('-ini-file') < args.indexOf('-command'));
	});

	test('таймаут берётся из настроек', () => {
		const args = buildEdtArgs(
			{ command: 'export', args: [], title: 'Выгрузка', workspaceDir: 'ws', cwd: '.' },
			settings({ timeoutSeconds: 7200 })
		);

		assert.strictEqual(args[args.indexOf('-timeout') + 1], '7200');
	});

	test('рабочая область по умолчанию лежит в каталоге сборки', () => {
		const root = path.resolve('проект');
		const dir = edtWorkspaceDir(root, 'build', settings());

		assert.strictEqual(dir, path.join(root, 'build', 'edt-workspace'));
	});

	test('абсолютный каталог сборки задаёт рабочую область EDT вне проекта', () => {
		const out = path.resolve('Общие сборки');
		assert.strictEqual(edtWorkspaceDir(path.resolve('проект'), out, settings()), path.join(out, 'edt-workspace'));
	});

	test('у проекта EDT, открытого как рабочая область, рабочая область во временном каталоге', () => {
		const project = path.resolve(__dirname, '../../../src/test/fixtures/projectLayout/edt-workspace/ssl31');

		const dir = edtWorkspaceDir(project, 'build', settings());

		assert.ok(dir.startsWith(os.tmpdir()), dir);
		assert.ok(!dir.startsWith(project), dir);
		assert.strictEqual(path.basename(dir), 'edt-workspace');
		assert.ok(path.basename(path.dirname(dir)).startsWith('ssl31-'), dir);
		assert.strictEqual(edtStagingRoot(project, 'build'), path.dirname(dir));
		assert.strictEqual(edtStagingRoot('C:/проект', 'build'), 'build');
	});

	test('настроенная рабочая область может быть относительной и абсолютной', () => {
		// Абсолютный путь берётся от корня текущей системы: на Linux «D:/ws» не абсолютен
		const absolute = path.join(path.parse(process.cwd()).root, 'едт-рабочая-область');

		assert.strictEqual(
			edtWorkspaceDir('C:/проект', 'build', settings({ workspace: 'едт' })),
			path.join('C:/проект', 'едт')
		);
		assert.strictEqual(edtWorkspaceDir('C:/проект', 'build', settings({ workspace: absolute })), absolute);
	});
});

suite('причина неудачной команды 1cedtcli', () => {
	// Строки вывода 1С:EDT 2026.1
	test('занятая рабочая область', () => {
		const output =
			"Не удалось запустить 1C:EDT CLI по причине того, что рабочая область 'C:\\проект\\build\\edt-workspace' уже используется другим приложением.";

		assert.ok(explainEdtFailure(output)?.includes('Рабочая область 1С:EDT занята'));
		assert.ok(
			explainEdtFailure(
				"Could not launch 1C:EDT CLI because the associated workspace 'C:\\ws' is currently in use by another application."
			)?.includes('занята')
		);
	});

	test('проект уже подключён или его нет', () => {
		assert.strictEqual(
			explainEdtFailure('edtsh: Проект с именем ext-edt уже существует в рабочей области'),
			'Проект ext-edt уже подключён к рабочей области 1С:EDT.'
		);
		assert.strictEqual(
			explainEdtFailure('Project not found: НетТакогоПроекта\n'),
			'Проекта НетТакогоПроекта нет в рабочей области 1С:EDT.'
		);
	});

	test('английский текст отказов о проекте в рабочей области', () => {
		assert.strictEqual(
			explainEdtFailure('edtsh: Workspace project with name tiny-edt already exist\r\n'),
			'Проект tiny-edt уже подключён к рабочей области 1С:EDT.'
		);
		assert.strictEqual(
			explainEdtFailure('edtsh: Workspace project with name NoSuchProject does not exist\r\n'),
			'Проекта NoSuchProject нет в рабочей области 1С:EDT.'
		);
	});

	test('нераспознанный вывод не объясняется', () => {
		assert.strictEqual(explainEdtFailure('java.lang.OutOfMemoryError: Java heap space'), undefined);
	});

	test('распознанный отказ объясняется и в сообщении', () => {
		assert.strictEqual(
			describeEdtFailure('edtsh: Не найдено проекта с именем НетТакогоПроекта в рабочей области\r\n', 204),
			'Проекта НетТакогоПроекта нет в рабочей области 1С:EDT.'
		);
	});
});

suite('нераспознанный отказ 1cedtcli', () => {
	// Вывод 1С:EDT 2026.1 целиком, код возврата 204; английский текст с -nl en
	const UNKNOWN_COMMAND = "Команда не найдена. Введите 'help' для получения списка доступных команд.\r\n";
	const UNKNOWN_COMMAND_EN = "Command not found. Run 'help' for the list of available commands.\r\n";
	const NO_CALL_VARIANT = [
		'Не найден вариант вызова команды, подходящий под переданные аргументы.',
		'Варианты вызова:',
		'1. export --project "строка" --configuration-files "строка"',
		'2. export --project-name "строка" --configuration-files "строка"',
		'',
	].join('\r\n');
	const NO_CALL_VARIANT_EN = [
		'No command call variant was found that matched the passed arguments.',
		'Call variants:',
		'1. export --project "string" --configuration-files "string"',
		'2. export --project-name "string" --configuration-files "string"',
		'',
	].join('\r\n');

	test('неизвестная команда показывается строкой 1cedtcli с кодом возврата', () => {
		assert.strictEqual(
			describeEdtFailure(UNKNOWN_COMMAND, 204),
			"Команда 1С:EDT завершилась с кодом 204: Команда не найдена. Введите 'help' для получения списка доступных команд."
		);
		assert.strictEqual(
			describeEdtFailure(UNKNOWN_COMMAND_EN, 204),
			"Команда 1С:EDT завершилась с кодом 204: Command not found. Run 'help' for the list of available commands."
		);
	});

	test('неподходящие аргументы показываются первой строкой отказа', () => {
		assert.strictEqual(
			describeEdtFailure(NO_CALL_VARIANT, 204),
			'Команда 1С:EDT завершилась с кодом 204: Не найден вариант вызова команды, подходящий под переданные аргументы.'
		);
		assert.strictEqual(
			describeEdtFailure(NO_CALL_VARIANT_EN, 204),
			'Команда 1С:EDT завершилась с кодом 204: No command call variant was found that matched the passed arguments.'
		);
	});

	test('причиной берётся первая строка, а не подробность со словом «Ошибка»', () => {
		const output = [
			'edtsh: Возникли ошибки при экспорте проекта в формат платформы',
			'Ошибка экспорта во внешний поток для Languages\\Русский.xml',
			'Ошибка экспорта во внешний поток для Configuration.xml',
			'',
		].join('\r\n');

		assert.strictEqual(edtErrorLine(output), 'edtsh: Возникли ошибки при экспорте проекта в формат платформы');
	});

	test('шум EDT и стек Java причиной не становятся', () => {
		const output = [
			'[Fatal Error] :1:1: Premature end of file.',
			'',
			'org.osgi.framework.BundleException: Could not resolve module: com.e1c.edt.ai.ui',
			'  Unresolved requirement: Require-Bundle: com.e1c.edt.ai.core',
			'java.lang.IllegalArgumentException: Unsupported class file major version 65',
			'\tat org.objectweb.asm.ClassReader.<init>(ClassReader.java:199)',
			'\t... 12 more',
			'Caused by: java.lang.IllegalStateException: weaving hook failed',
			'\tat org.eclipse.equinox.weaving.hooks.WeavingHook.processClass(WeavingHook.java:120)',
			'',
			NO_CALL_VARIANT,
		].join('\r\n');

		assert.strictEqual(
			edtErrorLine(output),
			'Не найден вариант вызова команды, подходящий под переданные аргументы.'
		);
		assert.strictEqual(
			describeEdtFailure('[Fatal Error] :1:1: Premature end of file.\r\n', 204),
			'Команда 1С:EDT завершилась с кодом 204.'
		);
	});

	test('стек Java без строк шума перед ним причиной не становится', () => {
		const output = [
			'\tat a.b.C.d(C.java:1)',
			'\t... 3 more',
			'Caused by: java.lang.IllegalStateException: x',
			'\tat a.b.C.e(C.java:2)',
			'',
			NO_CALL_VARIANT,
		].join('\r\n');

		assert.strictEqual(edtErrorLine(output), 'Не найден вариант вызова команды, подходящий под переданные аргументы.');
	});

	test('пустая строка заканчивает блок шума', () => {
		const output = [
			'[Fatal Error] :1:1: Premature end of file.',
			'',
			'  edtsh: Не найдено файлов платформенной XML выгрузки в C:\\dump',
			'',
		].join('\r\n');

		assert.strictEqual(edtErrorLine(output), 'edtsh: Не найдено файлов платформенной XML выгрузки в C:\\dump');
	});

	test('без вывода остаётся код возврата', () => {
		assert.strictEqual(edtErrorLine(''), undefined);
		assert.strictEqual(edtErrorLine('\r\n  \r\n'), undefined);
		assert.strictEqual(describeEdtFailure('', 1), 'Команда 1С:EDT завершилась с кодом 1.');
	});

	test('отказ лаунчера в UTF-16LE читается', () => {
		const stderr = Buffer.from(
			'Failed to copy file C:\\edt\\1cedtcli-startup.txt to C:\\Temp\\1cedtcli-startup.txt: Процесс не может получить доступ к файлу\r\n',
			'utf16le'
		);

		assert.strictEqual(
			describeEdtFailure(decodeProcessOutput(stderr), 1),
			'Команда 1С:EDT завершилась с кодом 1: Failed to copy file C:\\edt\\1cedtcli-startup.txt to C:\\Temp\\1cedtcli-startup.txt: Процесс не может получить доступ к файлу'
		);
	});

	test('причина есть только у неудачи, которую не останавливали', () => {
		assert.deepStrictEqual(edtRunResult(0, UNKNOWN_COMMAND, false), { exitCode: 0 });
		assert.deepStrictEqual(edtRunResult(204, UNKNOWN_COMMAND, true), { exitCode: 204 });
		assert.deepStrictEqual(edtRunResult(204, UNKNOWN_COMMAND, false), {
			exitCode: 204,
			error: "Команда 1С:EDT завершилась с кодом 204: Команда не найдена. Введите 'help' для получения списка доступных команд.",
		});
	});

	test('сообщение шага дополняется причиной, если она есть', () => {
		const summary = 'Выгрузка проекта 1С:EDT не удалась, команда не запущена.';

		assert.strictEqual(
			edtFailureMessage(summary, { exitCode: 204, error: describeEdtFailure(UNKNOWN_COMMAND, 204) }),
			`${summary} Команда 1С:EDT завершилась с кодом 204: Команда не найдена. Введите 'help' для получения списка доступных команд.`
		);
		assert.strictEqual(edtFailureMessage(summary, { exitCode: 1 }), summary);
	});

	test('хвост длинного вывода начинается с целой строки', () => {
		const output = `${'прогресс\n'.repeat(10)}${UNKNOWN_COMMAND}`;

		assert.strictEqual(outputTail(output, UNKNOWN_COMMAND.length + 3), UNKNOWN_COMMAND);
		assert.strictEqual(outputTail(output, UNKNOWN_COMMAND.length + 9), `прогресс\n${UNKNOWN_COMMAND}`);
		assert.strictEqual(outputTail(output, output.length), output);
		assert.strictEqual(edtErrorLine(outputTail(output, UNKNOWN_COMMAND.length + 3)), UNKNOWN_COMMAND.trim());
	});
});

suite('команда EDT, которую ждёт вызывающий', () => {
	const workspace = vscode.workspace as unknown as { getConfiguration: GetConfiguration };
	const window = vscode.window as unknown as { showErrorMessage: ShowErrorMessage };
	const originalConfiguration = workspace.getConfiguration;
	const originalShowError = window.showErrorMessage;
	let installDir: string;
	let configuredWorkspace: string;
	let errors: string[];

	setup(() => {
		configuredWorkspace = '';
		installDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edt-установка-'));
		errors = [];
		// Настроенный каталог установки единственный: EDT этой машины тест не найдёт
		workspace.getConfiguration = ((section?: string, scope?: vscode.ConfigurationScope | null) => {
			const config = originalConfiguration(section, scope);
			if (section !== '1c-platform-tools') {
				return config;
			}
			return {
				get: (key: string, defaultValue?: unknown) => {
					if (key === 'edt.workspace') {
						return configuredWorkspace;
					}
					return key === 'edt.path' ? installDir : config.get(key, defaultValue);
				},
				has: (key: string) => config.has(key),
				inspect: (key: string) => config.inspect(key),
				update: config.update.bind(config),
			} as vscode.WorkspaceConfiguration;
		}) as GetConfiguration;
		window.showErrorMessage = ((message: string) => {
			errors.push(message);
			return Promise.resolve(undefined);
		}) as ShowErrorMessage;
	});

	teardown(() => {
		workspace.getConfiguration = originalConfiguration;
		window.showErrorMessage = originalShowError;
		fs.rmSync(installDir, { recursive: true, force: true });
	});

	const base = fixturePath('projectLayout', 'edt-workspace', 'учёт');
	const extensionFixture = fixturePath('projectLayout', 'edt-workspace', 'учёт.РасширениеУчёта');

	suite('импорт выгрузки конфигурации после vrunner', () => {
		const runner = VRunnerManager.getInstance();
		let exitCode: number;
		let imports: number;

		setup(() => {
			configuredWorkspace = installDir;
			exitCode = 0;
			imports = 0;
			fs.cpSync(base, path.join(installDir, 'УчётДемо'), { recursive: true });
			fs.writeFileSync(path.join(installDir, process.platform === 'win32' ? '1cedtcli.exe' : '1cedtcli'), '');
			mock.getter(vscode.tasks, 'taskExecutions', () => {
				imports++;
				return [{ task: { definition: edtEditorTaskDefinition(installDir) } }];
			});
			mock.method(runner, 'getVRunnerVersion', async () => parseVRunnerVersion('3.0.2'));
			mock.method(runner, 'shouldUseDocker', async () => true);
			mock.method(runner, 'ensureProfileSettingsFile', async () => true);
			mock.method(runner, 'getConfiguredIbConnection', async () => undefined);
			const dump = (args: string[]) => {
				const out = path.resolve(installDir, args.at(-1)!);
				fs.cpSync(fixturePath('projectLayout', 'designer', 'src', 'cf'), out, { recursive: true });
				return exitCode;
			};
			mock.method(runner, 'executeVRunner', async (args: string[]) => ({
				exitCode: dump(args), success: exitCode === 0, stdout: '', stderr: '',
			}));
			mock.method(runner, 'executeVRunnerCommandsInSequenceAndWait', async ([args]: string[][]) => dump(args));
		});

		teardown(() => {
			mock.restoreAll();
			invalidateProjectLayout(installDir);
		});

		test('занятая рабочая область возвращает ошибку агенту и вызывает onError вместо post', async () => {
			const hook = buildProcessCommand('node', ['-e', "require('fs').appendFileSync('phase', process.env.VRUNNER_PHASE)"]);
			fs.mkdirSync(path.join(installDir, '.1cpt'));
			fs.writeFileSync(path.join(installDir, '.1cpt', 'hooks.json'), JSON.stringify({ hooks: { '*': { post: hook, onError: hook } } }));
			const commands = new ConfigurationCommands(createMockExtensionContext());
			const result = await runWithProject(installDir, () => commands.dumpToSrc('dump', { wait: true }));
			assert.strictEqual(result?.success, false);
			assert.match(result?.stderr ?? '', /занята/);
			assert.strictEqual(fs.readFileSync(path.join(installDir, 'phase'), 'utf8'), 'onError');
			assert.deepStrictEqual(errors, []);
		});

		test('после ошибки vrunner частичная выгрузка не попадает в проект', async () => {
			exitCode = 7;
			const commands = new ConfigurationCommands(createMockExtensionContext());
			const result = await runWithProject(installDir, () => commands.decompile({ wait: true }));
			assert.strictEqual(result?.exitCode, 7);
			assert.strictEqual(imports, 0);
		});

		test('разбор cf из дерева завершается ошибкой при отказе импорта', async () => {
			class Commands extends ConfigurationCommands {
				decompileFromTree() {
					return this.runPlanned([{ kind: 'cf.decompileFile', file: '1Cv8.cf', out: 'УчётДемо' }], {
						cwd: installDir, name: 'cf', waitForCompletion: true,
					});
				}
			}
			const commands = new Commands(createMockExtensionContext());
			assert.strictEqual(await runWithProject(installDir, () => commands.decompileFromTree()), false);
			assert.ok(errors.some((message) => message.includes('занята')));
		});
	});

	test('агент получает ошибку запуска каждой команды проекта без диалогов', async () => {
		fs.cpSync(fixturePath('projectLayout', 'edt-workspace', 'учёт'), path.join(installDir, 'учёт'), { recursive: true });
		const input = mock.method(vscode.window, 'showInputBox', async () => undefined);
		try {
			await runWithProject(installDir, async () => {
				for (const command of [exportFromEdt, validateEdtProject, formatEdtModules, sortEdtProject, showEdtProjectInfo]) {
					const result = await command({ wait: true });
					assert.strictEqual(result?.success, false, command.name);
					assert.strictEqual(result?.stderr, EDT_NOT_FOUND_MESSAGE, command.name);
				}
			});
			assert.deepStrictEqual(errors, []);
			assert.strictEqual(input.mock.callCount(), 0);
		} finally {
			input.mock.restore();
			invalidateProjectLayout(installDir);
		}
	});

	test('агент указывает projectName без окна, вручную имя по-прежнему можно выбрать', async () => {
		fs.cpSync(fixturePath('projectLayout', 'designer', 'src', 'cf'), path.join(installDir, 'src', 'cf'), { recursive: true });
		const input = mock.method(vscode.window, 'showInputBox', async () => undefined);
		try {
			await runWithProject(installDir, async () => {
				for (const wait of [true, false]) {
					const missing = await importToEdt({ wait });
					assert.strictEqual(missing?.success, false);
					assert.match(missing?.stderr ?? '', /projectName/);
				}
				const result = await importToEdt({ wait: true, projectName: 'УчётДемо' });
				assert.strictEqual(result?.success, false);
				assert.strictEqual(result?.stderr, EDT_NOT_FOUND_MESSAGE);
				assert.deepStrictEqual(errors, []);
				assert.strictEqual(input.mock.callCount(), 0);
				await importToEdt();
				assert.strictEqual(input.mock.callCount(), 1);
			});
		} finally {
			input.mock.restore();
			invalidateProjectLayout(installDir);
		}
	});

	function registration(workspaceDir: string, name: string): string {
		const dir = path.join(workspaceDir, '.metadata', '.plugins', 'org.eclipse.core.resources', '.projects', name);
		fs.mkdirSync(dir, { recursive: true });
		return dir;
	}

	test('регистрация 1C:EDT в Docker относится только к каталогу проекта в /workspace', () => {
		const dir = registration(installDir, 'Учёт');
		fs.copyFileSync(fixturePath('edt', 'registration', 'docker.location'), path.join(dir, '.location'));
		const image = mock.method(VRunnerManager.getInstance(), 'getDockerImage', () => 'vrunner:8.3.27-edt');
		try {
			const registered = (dir: string) => isEdtProjectRegistered(dir, installDir, installDir);
			assert.ok(registered(path.join(installDir, 'Учёт')));
			assert.ok(!registered(path.join(installDir, 'другой', 'Учёт')));
		} finally {
			image.mock.restore();
		}
	});

	test('утрата .project не разрешает удаление подключённого расширения', async () => {
		configuredWorkspace = installDir;
		const name = 'УчётДемо.РасширениеУчёта';
		const extension = path.join(installDir, name);
		fs.cpSync(extensionFixture, extension, { recursive: true });
		registration(installDir, name);
		fs.unlinkSync(path.join(extension, '.project'));
		assert.match((await unregisterEdtExtension(installDir, extension)).error ?? '', /имя проекта/);
	});

	test('одноимённый проект из другого каталога нельзя принять за свой или отключить', async () => {
		const project = path.join(installDir, 'УчётДемо');
		fs.cpSync(base, project, { recursive: true });
		const dir = registration(installDir, 'УчётДемо');
		const output = new TaskOutputChain(true);
		const connect = () => ensureProjectRegistered(project, installDir, installDir, output);
		const disconnect = () => detachProject(project, installDir, installDir, output);
		assert.strictEqual((await connect()).exitCode, 0);

		fs.copyFileSync(fixturePath('edt', 'registration', 'project.location'), path.join(dir, '.location'));
		for (const result of [await connect(), await disconnect()]) {
			assert.notStrictEqual(result.exitCode, 0);
			assert.match(result.error ?? '', /УчётДемо.+из другого каталога/);
		}
	});

	test('конвертация конфигурации и расширения из интерфейса и через MCP использует одни каталоги без выбора пути', async function () {
		if (process.platform === 'win32') {
			// В Windows вместо сценария нужен исполняемый 1cedtcli.exe.
			this.skip();
		}
		this.timeout(15_000);
		const cli = path.join(installDir, '1cedtcli');
		fs.copyFileSync(fixturePath('edt', 'registration', '1cedtcli'), cli);
		fs.chmodSync(cli, 0o755);
		configuredWorkspace = installDir;
		for (const [source, name] of [[base, 'УчётДемо'], [extensionFixture, 'УчётДемо.РасширениеУчёта']]) {
			fs.cpSync(source, path.join(installDir, name), { recursive: true });
			registration(installDir, name);
		}
		const context = createMockExtensionContext(installDir);
		const cf = new ConfigurationCommands(context);
		const cfe = new ExtensionsCommands(context);
		const pick = mock.method(vscode.window, 'showQuickPick', async () => undefined);
		try {
			await runWithProject(installDir, async () => {
				await cf.convertSources();
				await cfe.convertExtensionSources();
				for (const result of [await cf.convertSources({ wait: true }), await cfe.convertExtensionSources({ wait: true })]) {
					assert.ok(result?.success, result?.stderr);
				}
			});
			assert.strictEqual(pick.mock.callCount(), 0);
			const args = fs.readFileSync(path.join(installDir, 'calls'), 'utf8').trim().split('\n');
			const outputs = args.filter((_, index) => args[index - 1] === '--configuration-files');
			const cfOut = path.join(installDir, 'build', 'out', 'cf-designer');
			const cfeOut = path.join(installDir, 'build', 'out', 'cfe-converted', 'РасширениеУчёта');
			assert.deepStrictEqual(outputs, [cfOut, cfeOut, cfOut, cfeOut]);
		} finally {
			pick.mock.restore();
			invalidateProjectLayout(installDir);
		}
	});

	test('импорт базы и расширения, повтор и отключение в выбранной рабочей области', async function () {
		if (process.platform === 'win32') {
			this.skip();
		}
		const cli = path.join(installDir, '1cedtcli');
		fs.copyFileSync(fixturePath('edt', 'registration', '1cedtcli'), cli);
		fs.chmodSync(cli, 0o755);
		const log = path.join(installDir, 'calls');
		const calls = () => fs.readFileSync(log, 'utf8').trim().split('\n');
		const project = path.join(installDir, 'УчётДемо');
		const extension = path.join(installDir, 'УчётДемо.РасширениеУчёта');
		fs.cpSync(base, project, { recursive: true });
		fs.cpSync(extensionFixture, extension, { recursive: true });

		const busy = path.join(installDir, 'busy');
		fs.writeFileSync(busy, '');
		const failure = await registerEdtExtension(installDir, extension);
		assert.strictEqual(failure.exitCode, 13);
		assert.match(failure.error ?? '', /занята/);
		assert.deepStrictEqual(calls(), [
			'-data', path.join(installDir, 'build', 'out', 'edt-workspace'),
			'-timeout', '3600', '-command', 'import', '--project', project,
		]);
		fs.unlinkSync(busy);
		fs.unlinkSync(log);

		configuredWorkspace = installDir;
		const args = ['-data', installDir, '-timeout', '3600', '-command'];
		assert.strictEqual((await registerEdtExtension(installDir, extension)).exitCode, 0);
		registration(installDir, path.basename(project));
		registration(installDir, path.basename(extension));
		assert.strictEqual((await registerEdtExtension(installDir, extension)).exitCode, 0);
		fs.writeFileSync(busy, '');
		assert.strictEqual((await unregisterEdtExtension(installDir, extension)).exitCode, 13);
		assert.deepStrictEqual(calls(), [
			...args, 'import', '--project', project,
			...args, 'import', '--project', extension,
			...args, 'delete', '-y', 'true', path.basename(extension),
		]);
	});

	function request(output: TaskOutputChain): EdtCommand {
		return {
			command: 'project-info',
			args: ['проект'],
			title: 'EDT: сведения о проекте',
			workspaceDir: path.join(installDir, 'edt-workspace'),
			cwd: installDir,
			output,
		};
	}

	test('первый импорт расширения обновляет раскладку без событий файловой системы', async function () {
		if (process.platform === 'win32') {
			this.skip();
		}
		const cli = path.join(installDir, '1cedtcli');
		fs.copyFileSync(fixturePath('edt', 'import', '1cedtcli'), cli);
		fs.chmodSync(cli, 0o755);
		const extension = fixturePath('projectLayout', 'edt-workspace', 'учёт.РасширениеУчёта');
		fs.cpSync(extension, path.join(installDir, 'extension'), { recursive: true });
		const workspaceRoot = path.join(installDir, 'project');
		const projectDir = 'cfe/УчётДемо.РасширениеУчёта';
		fs.mkdirSync(path.join(workspaceRoot, projectDir), { recursive: true });
		const source = fixturePath('projectLayout', 'designer', 'src', 'cfe', 'МоёРасширение');
		try {
			assert.strictEqual((await resolveProjectLayout(workspaceRoot)).extensions.length, 0);
			const result = await runEdtImports([{ source, projectDir, needsBase: true, external: false }], {
				workspaceRoot, buildDir: 'build', output: new TaskOutputChain(true),
			});
			assert.strictEqual(result.exitCode, 0);
			const extensions = (await resolveProjectLayout(workspaceRoot)).extensions;
			assert.deepStrictEqual(extensions.map((item) => item.dir), [path.join(workspaceRoot, projectDir)]);
		} finally {
			invalidateProjectLayout(workspaceRoot);
		}
	});

	test('отказ запуска уходит вызывающему без окна, при ручном запуске показывается окном', async () => {
		const notFound = { exitCode: 1, error: EDT_NOT_FOUND_MESSAGE };

		assert.deepStrictEqual(await runEdtCommand(request(new TaskOutputChain(true))), notFound);
		assert.deepStrictEqual(errors, []);

		assert.deepStrictEqual(await runEdtCommand(request(new TaskOutputChain())), notFound);
		assert.deepStrictEqual(errors, [EDT_NOT_FOUND_MESSAGE]);
	});

	test('1cedtcli идёт без терминала, причина отказа доходит до вызывающего', async function () {
		// На Windows установка EDT - это 1cedtcli.exe: сценарием её не подставить
		if (process.platform === 'win32') {
			this.skip();
		}
		this.timeout(10_000);
		const cli = path.join(installDir, '1cedtcli');
		fs.writeFileSync(cli, '#!/bin/sh\necho "edtsh: Не найдено проекта с именем проект в рабочей области" >&2\nexit 13\n', 'utf8');
		fs.chmodSync(cli, 0o755);
		const opened: vscode.Terminal[] = [];
		const listener = vscode.window.onDidOpenTerminal((terminal) => opened.push(terminal));

		try {
			const result = await runEdtCommand(request(new TaskOutputChain(true)));

			assert.deepStrictEqual(result, { exitCode: 13, error: 'Проекта проект нет в рабочей области 1С:EDT.' });
			const messages = { stdout: '', stderr: '' };
			const batch = await runEdtCommand(request(new TaskOutputChain(true, {
				onOutput: (chunk, stream) => { messages[stream] += chunk; },
			})));
			assert.deepStrictEqual(batch, { exitCode: 13 });
			assert.strictEqual(messages.stdout, '');
			assert.strictEqual(messages.stderr, 'edtsh: Не найдено проекта с именем проект в рабочей области\n');
			assert.deepStrictEqual(opened, []);
		} finally {
			listener.dispose();
		}
	});
});
