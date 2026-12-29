import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { TestingController } from '../../features/testing/testController';
import { VanessaAdapter } from '../../features/testing/adapters/vanessaAdapter';
import { parseSessionOutput } from '../../features/testing/vanessaSession';
import { testingVRunner } from '../fixtures/helpers/testingVRunner';
import { fixturePath } from '../fixtures/helpers/fixturePath';

const root = fixturePath('vanessa-session');
const file = path.join(root, 'features/Справочники/Валюты.feature');
const report = { path: path.join(root, 'cucumber-file.json'), format: 'cucumber' as const };
const scenario = 'Открытие списка валют';

function statusOf(fileName: string) {
	const stdout = fs.readFileSync(path.join(root, fileName), 'utf8');
	const runId = parseSessionOutput(stdout)?.runId;
	assert.ok(typeof runId === 'string');
	return { runId, status: async () => ({ success: true, stdout, stderr: '', exitCode: 0, cancelled: false }) };
}

suite('VA из MCP в Test Results', () => {
	let testing: TestingController;
	let events: string[];
	let finished: Promise<void>;
	let cancel: vscode.CancellationTokenSource;

	setup(async () => {
		const runner = testingVRunner({ getWorkspaceRoot: () => root });
		const adapter = new VanessaAdapter(runner);
		adapter.isEnabled = async () => true;
		testing = new TestingController([adapter], runner, { current: true }, {
			id: 'va-mcp-results', scanRootOf: async () => ({ root, excludeDirs: [] }),
		});
		testing.setProject(root);
		await testing.enqueueRebuild();
		events = [];
		cancel = new vscode.CancellationTokenSource();
		const { controller } = testing as unknown as { controller: vscode.TestController };
		const create = controller.createTestRun.bind(controller);
		finished = new Promise(resolve => {
			controller.createTestRun = (request, name) => {
				const run = create(request, name);
				events.push(`запрос ${request.include?.map(item => item.label).join(',')}`);
				return {
					name, token: cancel.token, isPersisted: run.isPersisted, onDidDispose: run.onDidDispose,
					enqueued: item => run.enqueued(item),
					addCoverage: coverage => run.addCoverage(coverage),
					started(item) { events.push(`старт ${item.label}`); run.started(item); },
					passed(item, ms) { events.push(`успех ${item.label}`); run.passed(item, ms); },
					skipped(item) { events.push(`пропуск ${item.label}`); run.skipped(item); },
					failed(item, message, ms) { events.push(`сбой ${item.label}`); run.failed(item, message, ms); },
					errored(item, message, ms) { events.push(`ошибка ${item.label}`); run.errored(item, message, ms); },
					appendOutput(text, location, item) { events.push(text); run.appendOutput(text, location, item); },
					end() { events.push('конец'); run.end(); resolve(); },
				};
			};
		});
	});

	teardown(() => {
		testing.dispose();
		cancel.dispose();
	});

	test('wait false возвращает runId до результата и отмечает только выбранный сценарий', async () => {
		const { runId, status } = statusOf('run-passed.txt');
		let release!: () => void;
		const pending = new Promise<void>(resolve => { release = resolve; });
		const result = await testing.observeVanessaRun({
			root, file, scenario, runId, wait: false, startedAtMs: 0,
			status: async () => { await pending; return status(); },
		});
		assert.deepEqual(result?.data, { runId, isRunning: true });
		assert.ok(events.includes(`запрос ${scenario}`));
		assert.ok(events.includes(`старт ${scenario}`));
		assert.ok(!events.includes('конец'));
		release();
		await finished;
		assert.ok(events.some(text => text.includes(runId)));
		assert.deepEqual(events.filter(text => text.startsWith('успех ')), [`успех ${scenario}`]);
		assert.ok(!events.some(text => text.includes('повторно')));
		assert.equal(events.at(-1), 'конец');
	});

	test('для файла показывает оба сценария свежего отчёта, статус VA содержит только один', async () => {
		const result = await testing.observeVanessaRun({
			root, file, report, startedAtMs: 0, wait: true, ...statusOf('run-passed.txt'),
		});
		assert.equal(result?.tests?.passed, 2);
		assert.deepEqual(events.filter(e => e.startsWith('успех ')),
			[`успех ${scenario}`, `успех ${scenario} повторно`]);
		assert.ok(!events.includes('старт Валюты.feature'));
		assert.equal(events.at(-1), 'конец');
	});

	test('без свежего отчёта результат последнего сценария не распространяется на файл', async () => {
		await testing.observeVanessaRun({
			root, file, report, startedAtMs: fs.statSync(report.path).mtimeMs + 1,
			wait: true, ...statusOf('run-passed.txt'),
		});
		assert.deepEqual(events.filter(e => e.startsWith('ошибка ')), [`ошибка ${scenario}`, `ошибка ${scenario} повторно`]);
		assert.ok(!events.some(text => text.startsWith('успех ')));
		assert.equal(events.at(-1), 'конец');
	});

	test('оборванный файл отчёта делает прогон файла неуспешным', async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'va-report-'));
		try {
			const content = fs.readFileSync(report.path, 'utf8').trimEnd();
			const broken = path.join(dir, 'b.json');
			fs.writeFileSync(path.join(dir, 'a.json'), content, 'utf8');
			fs.writeFileSync(broken, content.slice(0, -1), 'utf8');
			const request = { root, file, report: { ...report, path: dir }, startedAtMs: 0, wait: true };
			const result = await testing.observeVanessaRun({ ...request, ...statusOf('run-passed.txt') });
			assert.equal(result.success, false);
			assert.ok(result.stderr.includes(broken));
			assert.equal(result.tests?.passed, 2);
			// Упавший сценарий мог остаться в оборванном файле: это не противоречие отчёта и статуса
			const failed = await testing.observeVanessaRun({ ...request, ...statusOf('run-failed.txt') });
			assert.equal(failed.success, false);
			assert.ok(failed.stderr.includes(broken));
			// Итог одного сценария подтверждает сама VA
			const single = await testing.observeVanessaRun({ ...request, scenario, ...statusOf('run-passed.txt') });
			assert.equal(single.success, true);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test('упавший сценарий не зеленеет из-за отчёта прошлого запуска', async () => {
		const result = await testing.observeVanessaRun({
			root, file, scenario, report, startedAtMs: fs.statSync(report.path).mtimeMs + 1,
			wait: true, ...statusOf('run-failed.txt'),
		});
		assert.equal(result?.success, false);
		assert.ok(events.includes(`сбой ${scenario}`));
		assert.ok(!events.some(text => text.startsWith('успех ')));
		assert.equal(events.at(-1), 'конец');
	});

	test('чужой runId не получает результат соседнего прогона и завершает ожидание', async () => {
		const { runId } = statusOf('run-failed.txt');
		const { status } = statusOf('run-passed.txt');
		await assert.rejects(testing.observeVanessaRun({
			root, file, scenario, report, startedAtMs: 0, runId, status, wait: true,
		}), /прогон/);
		assert.ok(events.includes(`ошибка ${scenario}`));
		assert.equal(events.at(-1), 'конец');
	});

	test('панель не записывает результат в одноимённый файл другого проекта', async () => {
		const result = await testing.observeVanessaRun({
			root: path.dirname(root), file, scenario, startedAtMs: 0, wait: true, ...statusOf('run-passed.txt'),
		});
		assert.ok(result.success);
		assert.deepEqual(events, []);
	});

	test('отмена из панели не выдаёт прошедший сценарий за результат отменённого прогона', async () => {
		const { runId, status } = statusOf('run-passed.txt');
		const result = await testing.observeVanessaRun({
			root, file, scenario, runId, startedAtMs: 0, wait: true,
			status: async () => { cancel.cancel(); return status(); },
		});
		assert.equal(result.success, false);
		assert.ok(events.includes(`пропуск ${scenario}`));
		assert.ok(!events.some(text => text.startsWith('успех ')));
		assert.equal(events.at(-1), 'конец');
	});

	test('ошибка по runId не даёт целому файлу получить успех по чужому зелёному отчёту', async () => {
		await assert.rejects(testing.observeVanessaRun({
			root, file, report, startedAtMs: 0, wait: true, ...statusOf('run-failed.txt'),
		}), /противоречит/);
		assert.deepEqual(events.filter(e => e.startsWith('ошибка ')), [`ошибка ${scenario}`, `ошибка ${scenario} повторно`]);
		assert.ok(!events.some(text => text.startsWith('успех ')));
	});

	test('остановка через MCP пропускает сценарий даже с зелёными шагами Контекста', async () => {
		const selected = `${scenario} повторно`;
		const result = await testing.observeVanessaRun({
			root, file, scenario: selected, wait: true, startedAtMs: 0, ...statusOf('status-stopped.json'),
			report: { ...report, path: path.join(root, 'cucumber-context.json') },
		});
		assert.equal(result.success, false);
		assert.equal(result.tests, undefined);
		assert.ok(events.includes(`пропуск ${selected}`));
		assert.ok(events.includes('Прогон остановлен. Выполнен только контекст.\r\n'));
		assert.ok(!events.some(text => /^(успех|ошибка|сбой) /.test(text)));
		assert.equal(events.at(-1), 'конец');
	});

	test('ошибка по runId важнее противоречащего ей отчёта, соседний тест не входит в сводку', async () => {
		const result = await testing.observeVanessaRun({
			root, file, scenario, report, startedAtMs: 0, wait: true, ...statusOf('run-failed.txt'),
		});
		assert.equal(result.success, false);
		assert.ok(events.includes(`сбой ${scenario}`));
		assert.ok(!events.some(text => text.startsWith('успех ')));
		assert.notEqual(result.tests?.passed, 2);
	});
});
