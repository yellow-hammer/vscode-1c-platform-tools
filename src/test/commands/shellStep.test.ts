import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { PipelineCommands } from '../../commands/pipelineCommands';
import { processAlive } from '../../shared/cacheDir';
import { runHookPhaseDry, runWithHooks } from '../../shared/commandHooks';
import { runWithProject } from '../../shared/workspaceProjects';
import { fixturePath } from '../fixtures/helpers/fixturePath';

suite('ограничение времени шага оболочки', function () {
	this.timeout(30_000);
	const root = fixturePath('shellStep');
	const run = (pipeline: string, projectPath = root) => runWithProject(projectPath, () =>
		new PipelineCommands().run({ projectPath, pipeline, wait: true }));

	test('в отчёте пайплайна причина остановки вместо первой строки вывода', async () => {
		const result = await run('timeout');
		assert.ok(result && !result.success);
		assert.match(result.stderr, /превышено время.*1 с/);
		assert.match(result.stdout, /превышено время.*1 с/);
		assert.doesNotMatch(result.stderr, /Loading/);
	});

	test('обычная ошибка до истечения времени сохраняет вывод программы', async () => {
		const result = await run('failure');
		assert.ok(result && !result.success);
		assert.ok(result.stderr.endsWith('failure'), result.stderr);
	});

	test('повтор начинается после выхода дочернего процесса первой попытки', async () => {
		const project = fs.mkdtempSync(path.join(os.tmpdir(), 'pipeline-retry-'));
		try {
			fs.cpSync(root, project, { recursive: true });
			const result = await run('retry', project);
			assert.ok(result?.success, result?.stderr);
			assert.match(result.stdout, /попыток: 2/);
			assert.ok(!fs.existsSync(path.join(project, 'alive.txt')));
		} finally {
			fs.rmSync(project, { recursive: true, force: true, maxRetries: 10 });
		}
	});

	test('хук без вывода сообщает о тайм-ауте при проверке и запуске команды', async () => {
		const commandId = '1c-platform-tools.cfe.compile';
		const checked = await runHookPhaseDry(root, commandId, 'pre');
		assert.equal(checked.success, false);
		assert.match(checked.output, /превышено время.*1 с/);
		const result = await runWithHooks({
			commandId, cwd: root, workspaceRoot: root, args: [],
			run: async () => assert.fail('после тайм-аута pre команда запустилась'),
		});
		assert.equal(result.success, false);
		assert.match(result.stderr, /превышено время.*1 с/);
	});

	test('проверка хука возвращает вывод уже остановленной программы', async () => {
		const result = await runHookPhaseDry(root, '1c-platform-tools.cfe.compile', 'post');
		assert.equal(result.success, false);
		assert.match(result.output, /превышено время.*1 с/);
		const match = /pid=(\d+)/.exec(result.output);
		assert.ok(match, result.output);
		assert.equal(processAlive(Number(match[1])), false);
	});
});
