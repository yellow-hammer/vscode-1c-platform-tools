import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { VRunnerManager } from '../../shared/vrunnerManager';
import { runOneScriptTool } from '../../shared/oneScriptProcess';

suite('Запуск инструментов OneScript', () => {
	test('возвращает код завершения и оба потока вывода', async () => {
		const result = await runOneScriptTool('node', ['-e', "process.stdout.write('вывод'); process.stderr.write('ошибка'); process.exitCode = 7"], { env: process.env });
		assert.deepEqual(result, { success: false, stdout: 'вывод', stderr: 'ошибка', exitCode: 7 });
	});

	test('при превышении буфера сохраняет начало вывода и сообщает об ошибке', async () => {
		const result = await runOneScriptTool('node', ['-e', "process.stdout.write('123456')"], { env: process.env, maxBuffer: 4 });
		assert.equal(result.success, false);
		assert.equal(result.stdout, '1234');
		assert.match(result.stderr, /4/);
	});

	test('выбирает движок из каталога с буквальным процентом и передаёт opm аргументы по отдельности', async function () {
		this.timeout(15000);
		const root = fs.mkdtempSync(path.join(os.tmpdir(), 'OneScript %OS% '));
		const bin = path.join(root, 'current', 'bin');
		const windows = process.platform === 'win32';
		const engine = path.join(bin, windows ? 'oscript.bat' : 'oscript');
		const opm = path.join(bin, windows ? 'opm.cmd' : 'opm');
		const previousOvm = process.env.OVM_INSTALL_PATH;
		try {
			fs.mkdirSync(bin, { recursive: true });
			fs.writeFileSync(engine, windows ? '@echo 2.2.1\r\n' : '#!/bin/sh\necho 2.2.1\n', { mode: 0o755 });
			fs.writeFileSync(path.join(bin, 'args.cjs'), 'console.log(JSON.stringify(process.argv.slice(2)))');
			fs.writeFileSync(opm, windows
				? '@node "%~dp0args.cjs" %*\r\n'
				: '#!/bin/sh\nexec node "$(dirname "$0")/args.cjs" "$@"\n', { mode: 0o755 });
			process.env.OVM_INSTALL_PATH = root;
			const manager = VRunnerManager.getInstance();
			await manager.runWithProjectRoot(root, async () => {
				assert.equal(await manager.checkOscriptAvailable(), true);
				assert.equal(manager.getResolvedOscriptPath(), engine);
				assert.equal((await manager.engineVersion())?.text, '2.2.1');
				assert.equal(await manager.checkOpmAvailable(), true);
				const args = ['build', '-o', 'Пакеты & архив (%OS%)', ''];
				const result = await manager.executeOpm(args);
				assert.equal(result.success, true, result.stderr);
				assert.deepEqual(JSON.parse(result.stdout), args);
			});
		} finally {
			if (previousOvm === undefined) {
				delete process.env.OVM_INSTALL_PATH;
			} else {
				process.env.OVM_INSTALL_PATH = previousOvm;
			}
			fs.rmSync(root, { recursive: true, force: true });
		}
	});
});
