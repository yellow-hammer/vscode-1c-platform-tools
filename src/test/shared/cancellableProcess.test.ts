import * as assert from 'node:assert';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { runCancellableCommand } from '../../shared/cancellableProcess';
import { fixturePath } from '../fixtures/helpers/fixturePath';

/** Команда, которая живёт дольше теста: её завершает только отмена. */
const SLEEP = 'node -e "setTimeout(() => {}, 20000)"';

suite('отменяемый процесс', () => {
	test('немедленная отмена выполняет уборку до запуска программы', async () => {
		const cts = new vscode.CancellationTokenSource();
		const calls: string[] = [];
		// Нулевой байт заставит spawn бросить исключение, если запуск всё же начнётся.
		const running = runCancellableCommand({ file: 'invalid\0program', args: [] }, {
			token: cts.token,
			onCancel: () => { calls.push('cancel'); },
			onCancelled: () => calls.push('cancelled'),
			onExit: () => calls.push('exit'),
		});
		cts.cancel();

		assert.deepStrictEqual(await running, { success: false, stdout: '', stderr: '', exitCode: -1, cancelled: true });
		assert.deepStrictEqual(calls, ['cancel', 'cancelled', 'exit']);
	});

	test('отменённый заранее запуск не стартует и уборку не вызывает', async () => {
		const cts = new vscode.CancellationTokenSource();
		cts.cancel();
		const calls: string[] = [];
		const startedAt = Date.now();

		const result = await runCancellableCommand(SLEEP, {
			token: cts.token,
			onCancel: () => { calls.push('cancel'); },
			onCancelled: () => calls.push('cancelled'),
		});

		assert.deepStrictEqual(result, { success: false, stdout: '', stderr: '', exitCode: -1, cancelled: true });
		assert.deepStrictEqual(calls, []);
		assert.ok(Date.now() - startedAt < 1000, 'отменённый запуск не ждёт процесс');
	});

	test('отмена по ходу: уборка при отмене, потом уборка после выхода процесса', async function () {
		this.timeout(15000);
		const cts = new vscode.CancellationTokenSource();
		const calls: string[] = [];
		const result = await runCancellableCommand('node -e "console.log(process.pid); setTimeout(() => {}, 20000)"', {
			token: cts.token,
			onOutput: () => cts.cancel(),
			onCancel: () => { calls.push('cancel'); },
			onCancelled: () => calls.push('cancelled'),
		});

		assert.match(result.stdout, /^\d+\r?\n$/);
		assert.strictEqual(result.cancelled, true);
		assert.strictEqual(result.success, false);
		assert.deepStrictEqual(calls, ['cancel', 'cancelled']);
	});

	test('процесс завершается после уборки при отмене', async function () {
		this.timeout(15000);
		const cts = new vscode.CancellationTokenSource();
		let cleaned = false;
		const running = runCancellableCommand(SLEEP, {
			token: cts.token,
			onCancel: () =>
				new Promise<void>((resolve) =>
					setTimeout(() => {
						cleaned = true;
						resolve();
					}, 700)
				),
		});
		setTimeout(() => cts.cancel(), 300);

		const result = await running;

		assert.strictEqual(result.cancelled, true);
		assert.ok(cleaned, 'процесс завершён до конца уборки');
	});

	test('процесс, вышедший сам во время уборки, сохраняет свой код', async function () {
		this.timeout(15000);
		const cts = new vscode.CancellationTokenSource();
		const calls: string[] = [];
		const running = runCancellableCommand('node -e "setTimeout(() => process.exit(5), 700)"', {
			token: cts.token,
			onCancel: async () => {
				await new Promise((resolve) => setTimeout(resolve, 3000));
				calls.push('cancel');
			},
			onCancelled: () => calls.push('cancelled'),
			onExit: () => calls.push('exit'),
		});
		setTimeout(() => cts.cancel(), 200);

		const result = await running;

		assert.strictEqual(result.cancelled, true);
		assert.strictEqual(result.exitCode, 5);
		assert.deepStrictEqual(calls, ['cancel', 'cancelled', 'exit']);
	});

	for (const [name, command] of [
		['сам процесс', { file: 'node', args: ['ignoreSigterm.cjs'] }],
		['потомок, переживший оболочку', 'node ignoreSigterm.cjs & wait'],
	] as const) {
		test(`отмена при игнорировании SIGTERM: ${name}`, async function () {
			if (process.platform === 'win32') {
				this.skip();
			}
			this.timeout(15000);
			const cts = new vscode.CancellationTokenSource();
			const result = await runCancellableCommand(command, {
				cwd: fixturePath('cancellableProcess'),
				token: cts.token,
				onOutput: (chunk) => {
					if (chunk.includes('ready')) {
						cts.cancel();
					}
				},
			});

			assert.strictEqual(result.cancelled, true);
			assert.strictEqual(result.success, false);
			assert.strictEqual(result.stderr.trim(), 'term');
			assert.strictEqual(result.stdout.trim(), 'ready');
			assert.strictEqual(result.exitCode, -1);
		});
	}

	test('без отмены уборка не вызывается', async function () {
		this.timeout(15000);
		const calls: string[] = [];

		const result = await runCancellableCommand('node -e "process.exit(3)"', {
			token: new vscode.CancellationTokenSource().token,
			onCancel: () => { calls.push('cancel'); },
			onCancelled: () => calls.push('cancelled'),
		});

		assert.strictEqual(result.exitCode, 3);
		assert.strictEqual(result.cancelled, false);
		assert.deepStrictEqual(calls, []);
	});
});

suite('отменяемый процесс: программа с аргументами', () => {
	/** Программа, которая печатает свои аргументы через «|». */
	const echoArgs = (...args: string[]) => ({
		file: process.execPath,
		args: ['-e', 'process.stdout.write(process.argv.slice(1).join("|"))', ...args],
	});

	test('аргументы доходят как есть: оболочка их не разбирает и не подставляет', async function () {
		this.timeout(15000);
		const args = ['a b', 'в"г', '%PATH%', '$HOME', 'x&y', ''];

		const result = await runCancellableCommand(echoArgs(...args));

		assert.strictEqual(result.exitCode, 0);
		assert.strictEqual(result.stdout, args.join('|'));
	});

	test('код возврата программы', async function () {
		this.timeout(15000);
		const result = await runCancellableCommand({ file: process.execPath, args: ['-e', 'process.exit(3)'] });

		assert.strictEqual(result.exitCode, 3);
		assert.strictEqual(result.success, false);
	});

	test('ограничение вывода считает байты и не выдаёт переполнение за отмену по токену', async function () {
		this.timeout(15000);
		const result = await runCancellableCommand(echoArgs('абвг'), { maxBuffer: 6 });
		assert.strictEqual(result.success, false);
		assert.strictEqual(result.cancelled, false);
		assert.strictEqual(result.exitCode, -1);
		assert.strictEqual(result.stdout, 'абв');
	});

	test('отмена по ходу: уборка при отмене, потом уборка после выхода процесса', async function () {
		this.timeout(15000);
		const cts = new vscode.CancellationTokenSource();
		const calls: string[] = [];
		const running = runCancellableCommand(
			{ file: process.execPath, args: ['-e', 'setTimeout(() => {}, 20000)'] },
			{
				token: cts.token,
				onCancel: () => { calls.push('cancel'); },
				onCancelled: () => calls.push('cancelled'),
			}
		);
		setTimeout(() => cts.cancel(), 300);

		const result = await running;

		assert.strictEqual(result.cancelled, true);
		assert.deepStrictEqual(calls, ['cancel', 'cancelled']);
	});

	test('отменённый заранее запуск не стартует', async () => {
		const cts = new vscode.CancellationTokenSource();
		cts.cancel();

		const result = await runCancellableCommand(echoArgs('x'), { token: cts.token });

		assert.deepStrictEqual(result, { success: false, stdout: '', stderr: '', exitCode: -1, cancelled: true });
	});

	test('ненайденная программа даёт ошибку запуска, а не исключение', async () => {
		const result = await runCancellableCommand({ file: path.join(os.tmpdir(), 'нет-такой-программы'), args: [] });

		assert.strictEqual(result.exitCode, -1);
		assert.strictEqual(result.success, false);
		assert.notStrictEqual(result.stderr, '');
	});

	test('уборка по окончании: при выходе, после отмены и когда процесс не стартовал', async function () {
		this.timeout(15000);
		const calls: string[] = [];
		const track = (label: string) => ({
			onCancelled: () => calls.push(`${label}: после отмены`),
			onExit: () => calls.push(`${label}: по окончании`),
		});

		await runCancellableCommand(echoArgs('x'), track('выход'));
		const cts = new vscode.CancellationTokenSource();
		const running = runCancellableCommand(
			{ file: process.execPath, args: ['-e', 'setTimeout(() => {}, 20000)'] },
			{ token: cts.token, ...track('отмена') }
		);
		setTimeout(() => cts.cancel(), 300);
		await running;
		await runCancellableCommand({ file: path.join(os.tmpdir(), 'нет-такой-программы'), args: [] }, track('не стартовал'));
		const cancelledBefore = new vscode.CancellationTokenSource();
		cancelledBefore.cancel();
		await runCancellableCommand(echoArgs('x'), { token: cancelledBefore.token, ...track('отменён заранее') });

		assert.deepStrictEqual(calls, [
			'выход: по окончании',
			'отмена: после отмены',
			'отмена: по окончании',
			'не стартовал: по окончании',
			'отменён заранее: по окончании',
		]);
	});

	test('пакетный файл Windows без оболочки не запускается, промис не отклоняется', async function () {
		if (process.platform !== 'win32') {
			this.skip();
		}
		const result = await runCancellableCommand({ file: path.join(os.tmpdir(), 'обёртка.bat'), args: [] });

		assert.strictEqual(result.exitCode, -1);
		assert.match(result.stderr, /EINVAL/);
	});
});
