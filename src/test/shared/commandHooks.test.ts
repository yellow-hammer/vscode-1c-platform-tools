import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { runHookPhaseDry, runHooksAroundTerminalTask, runWithHooks } from '../../shared/commandHooks';
import { runWithLaunchSelection } from '../../shared/launchSelection';
import { VRunnerManager } from '../../shared/vrunnerManager';
import { runWithProject } from '../../shared/workspaceProjects';
import { buildProcessCommand } from '../../utils/commandUtils';
import { fixturePath } from '../fixtures/helpers/fixturePath';

suite('хуки команд', () => {
	let root: string;

	setup(() => {
		root = fs.mkdtempSync(path.join(os.tmpdir(), 'hooks-cache-'));
	});

	teardown(() => {
		fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
	});

	test('отказ pre возвращает ошибку вызывающему и запускает onError один раз', async () => {
		const commandId = '1c-platform-tools.cfe.compile';
		const pre = buildProcessCommand('node', ['-e', "console.error('check failed'); process.exitCode = 7"]);
		const onError = buildProcessCommand('node', ['-e', "require('fs').appendFileSync('errors', process.env.VRUNNER_EXIT_CODE)"]);
		fs.mkdirSync(path.join(root, '.1cpt'));
		fs.writeFileSync(path.join(root, '.1cpt', 'hooks.json'), JSON.stringify({ hooks: { [commandId]: { pre, onError } } }));

		const result = await runWithHooks({
			commandId, cwd: root, workspaceRoot: root, args: [],
			run: async () => assert.fail('после отказа pre команда запустилась'),
		});

		assert.strictEqual(result.success, false);
		assert.strictEqual(result.exitCode, 7);
		assert.match(result.stderr, /check failed/);
		assert.strictEqual(fs.readFileSync(path.join(root, 'errors'), 'utf8'), '7');
	});

	test('хуки из файла с BOM выполняются', async () => {
		fs.mkdirSync(path.join(root, '.1cpt'));
		fs.writeFileSync(path.join(root, '.1cpt', 'hooks.json'), '\uFEFF' + JSON.stringify({ hooks: { '*': { pre: 'exit 7' } } }));

		const result = await runWithHooks({
			commandId: '1c-platform-tools.cfe.compile', cwd: root, workspaceRoot: root, args: [],
			run: async () => assert.fail('pre не остановил команду'),
		});

		assert.strictEqual(result.exitCode, 7);
	});

	for (const phase of ['pre', 'post', 'onError'] as const) {
		test(`проверка из редактора передаёт шагам те же переменные, что запуск команды (${phase})`, async () => {
			const commandId = '1c-platform-tools.cfe.compile';
			const names = ['COMMAND_ID', 'CWD', 'ARGS', 'PHASE', 'EXIT_CODE'].map((name) => `VRUNNER_${name}`);
			const step = buildProcessCommand('node', [
				'-e',
				`require('fs').writeFileSync('env', JSON.stringify('${names.join(' ')}'.split(' ').map((name) => process.env[name] ?? null)))`,
			]);
			const env = (): (string | null)[] => JSON.parse(fs.readFileSync(path.join(root, 'env'), 'utf8')) as (string | null)[];
			fs.mkdirSync(path.join(root, '.1cpt'));

			fs.writeFileSync(path.join(root, '.1cpt', 'hooks.json'), JSON.stringify({ hooks: { [commandId]: { [phase]: step } } }));
			const success = phase !== 'onError';
			await runWithHooks({
				commandId, cwd: root, workspaceRoot: root, args: [],
				run: async () => ({ success, exitCode: success ? 0 : 1, stdout: '', stderr: '' }),
			});
			const expected = env();
			fs.rmSync(path.join(root, 'env'));

			assert.ok((await runHookPhaseDry(root, commandId, phase)).success);
			assert.deepStrictEqual(env(), expected);
			assert.strictEqual(expected[3], phase);
		});
	}

	test('команда, терминал и проверка хука читают окружение проекта даже при другом рабочем каталоге', async function () {
		this.timeout(30_000);
		const fixture = fixturePath('hooks', 'environment');
		const cwd = path.join(root, 'work');
		fs.mkdirSync(cwd);
		fs.mkdirSync(path.join(root, '.1cpt'));
		fs.copyFileSync(path.join(fixture, 'base.env'), path.join(root, '.env'));
		fs.copyFileSync(path.join(fixture, 'dev.env'), path.join(root, '.env.dev'));
		fs.copyFileSync(path.join(fixture, 'dev.local.env'), path.join(root, '.env.dev.local'));
		fs.copyFileSync(path.join(fixture, 'hooks.json'), path.join(root, '.1cpt', 'hooks.json'));
		for (const dir of [root, cwd]) {
			fs.copyFileSync(path.join(fixture, 'record.cjs'), path.join(dir, 'record.cjs'));
		}
		const opts = { commandId: 'test', cwd, workspaceRoot: root, args: [] };
		await runWithProject(root, () => VRunnerManager.getInstance().setActiveEnvironmentId('dev'));
		const checked = await runWithProject(cwd, () => runHookPhaseDry(root, opts.commandId, 'pre'));
		assert.ok(checked.success, checked.output);
		await runWithProject(cwd, () => runWithLaunchSelection({ environment: null }, async () => {
			await runWithHooks({
				...opts,
				run: async () => ({ success: true, exitCode: 0, stdout: '', stderr: '' }),
			});
			await runHooksAroundTerminalTask({
				...opts,
				runTracked: async () => 5,
				runUntracked: () => assert.fail('хуку onError нужен код завершения'),
			});
		}));
		assert.strictEqual(fs.readFileSync(path.join(root, 'steps'), 'utf8'), 'project:local:pre:;');
		assert.strictEqual(fs.readFileSync(path.join(cwd, 'steps'), 'utf8'),
			'project:base:pre:;project:base:post:0;project:base:pre:;project:base:onError:5;');
	});

	test('правка hooks.json мимо редактора хуков действует со следующего вызова', async () => {
		const file = path.join(root, '.1cpt', 'hooks.json');
		fs.mkdirSync(path.dirname(file), { recursive: true });
		const write = (text: string, seconds: number): void => {
			fs.writeFileSync(file, JSON.stringify({ version: 1, hooks: { '*': { pre: `echo ${text}` } } }), 'utf8');
			fs.utimesSync(file, seconds, seconds);
		};

		write('hook-one', 1_700_000_000);
		assert.match((await runHookPhaseDry(root, 'команда', 'pre')).output, /hook-one/);

		write('hook-two', 1_700_000_100);
		assert.match((await runHookPhaseDry(root, 'команда', 'pre')).output, /hook-two/);

		fs.rmSync(file);
		assert.strictEqual((await runHookPhaseDry(root, 'команда', 'pre')).output, 'шагов нет');
	});
});
