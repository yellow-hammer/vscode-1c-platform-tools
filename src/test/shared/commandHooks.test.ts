import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { runHookPhaseDry, runWithHooks } from '../../shared/commandHooks';
import { buildProcessCommand } from '../../utils/commandUtils';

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
