import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { AdapterRunPlan, RunUnit } from '../../features/testing/frameworkAdapter';
import { YaxunitAdapter } from '../../features/testing/adapters/yaxunitAdapter';
import { TestingController } from '../../features/testing/testController';
import { invalidateProjectLayout } from '../../shared/projectLayout';
import type { VRunnerManager } from '../../shared/vrunnerManager';
import { testingVRunner } from '../fixtures/helpers/testingVRunner';
import type { ProjectScanRoot } from '../../shared/workspaceProjects';
import { buildProcessCommand } from '../../utils/commandUtils';
import { fixturePath } from '../fixtures/helpers/fixturePath';

const PROJECT = fixturePath('yaxunit', 'project');
const REPORTS = fixturePath('yaxunit', 'reports');

/** Вместо запуска 1С записываем готовый отчёт заново, как при повторном прогоне YAxUnit. */
class ReplayedYaxunitAdapter extends YaxunitAdapter {
	public readonly usesReportDir = false;
	public report = '';
	public batchSizes: number[] = [];

	constructor(vrunner: VRunnerManager, private readonly target: string) {
		super(vrunner);
	}

	public override async buildRunPlan(): Promise<AdapterRunPlan> {
		return this.replay();
	}

	public override async buildBatchRunPlan(units: RunUnit[]): Promise<AdapterRunPlan> {
		this.batchSizes.push(units.length);
		return this.replay();
	}

	private replay(): AdapterRunPlan {
		const script = `const fs = require('fs'); fs.writeFileSync(${JSON.stringify(this.target)}, fs.readFileSync(${JSON.stringify(this.report)}))`;
		return {
			tool: 'shell',
			args: [buildProcessCommand('node', ['-e', script])],
			reportTarget: { format: 'junit', path: this.target },
		};
	}
}

type Status = 'passed' | 'failed' | 'errored' | 'skipped';

/** Прогон, который запоминает итог каждого узла. */
class RecordingRun {
	public readonly statuses = new Map<string, Status>();
	public output = '';

	public readonly queued: string[] = [];
	public readonly running: string[] = [];
	public enqueued(item: vscode.TestItem): void { this.queued.push(item.id); }
	public started(item: vscode.TestItem): void { this.running.push(item.id); }
	public passed(item: vscode.TestItem): void {
		this.statuses.set(item.id, 'passed');
	}
	public failed(item: vscode.TestItem): void {
		this.statuses.set(item.id, 'failed');
	}
	public errored(item: vscode.TestItem): void {
		this.statuses.set(item.id, 'errored');
	}
	public skipped(item: vscode.TestItem): void {
		this.statuses.set(item.id, 'skipped');
	}
	public appendOutput(text: string): void {
		this.output += text;
	}
	public end(): void {}
}

interface ControllerInternals {
	controller: vscode.TestController;
	runHandler(request: vscode.TestRunRequest, token: vscode.CancellationToken): Promise<void>;
}

/** Узлы модулей по имени «Расширение.Модуль»: кейсы под модулем ссылаются на тот же файл. */
function moduleItems(controller: vscode.TestController): Map<string, vscode.TestItem> {
	const modules = new Map<string, vscode.TestItem>();
	const visit = (item: vscode.TestItem) => {
		if (item.uri && path.basename(item.uri.fsPath) === 'Module.bsl') {
			modules.set(`${item.parent?.label}.${item.label}`, item);
			return;
		}
		item.children.forEach(visit);
	};
	controller.items.forEach(visit);
	return modules;
}

suite('YAxUnit: результаты прогона в дереве', () => {
	let target: string;
	let testing: TestingController;
	let adapter: ReplayedYaxunitAdapter;
	let internals: ControllerInternals;
	let modules: Map<string, vscode.TestItem>;

	suiteSetup(async function () {
		this.timeout(60_000);
		target = fs.mkdtempSync(path.join(os.tmpdir(), '1cpt-yaxunit-run-'));
		invalidateProjectLayout();
		const vrunner = testingVRunner({
			getWorkspaceRoot: () => PROJECT,
			oneScriptEnv: async (extra?: NodeJS.ProcessEnv) => ({ ...process.env, ...extra }),
		});
		adapter = new ReplayedYaxunitAdapter(vrunner, path.join(target, 'junit.xml'));
		testing = new TestingController([adapter], vrunner, { current: true }, {
			id: '1c-platform-tools-tests-yaxunit-results',
			scanRootOf: async (root: string): Promise<ProjectScanRoot> => ({ root, excludeDirs: [] }),
		});
		internals = testing as unknown as ControllerInternals;
		testing.setProject(PROJECT);
		await testing.enqueueRebuild();
		modules = moduleItems(internals.controller);
	});

	suiteTeardown(() => {
		testing?.dispose();
		fs.rmSync(target, { recursive: true, force: true });
		invalidateProjectLayout();
	});

	async function record(report: string, request: vscode.TestRunRequest) {
		adapter.report = path.join(REPORTS, report);
		adapter.batchSizes = [];
		const run = new RecordingRun();
		internals.controller.createTestRun = () => run as unknown as vscode.TestRun;
		const cancellation = new vscode.CancellationTokenSource();
		try {
			await internals.runHandler(request, cancellation.token);
			return run;
		} finally {
			cancellation.dispose();
		}
	}

	/** Итоги по узлам «Расширение.Модуль» и «Расширение.Модуль.Процедура». */
	async function runWith(report: string, keys: string[]) {
		const items = keys.map((key) => modules.get(key)!);
		const run = await record(report, new vscode.TestRunRequest(items));
		const statuses: Record<string, Status | undefined> = {};
		items.forEach((module, index) => {
			statuses[keys[index]] = run.statuses.get(module.id);
			module.children.forEach((item) => {
				statuses[`${keys[index]}.${item.label}`] = run.statuses.get(item.id);
			});
		});
		return { run, statuses };
	}

	test('фикстура: в дереве модули трёх расширений', () => {
		assert.deepStrictEqual([...modules.keys()].sort(), [
			'YAXUNIT.Док_АктыВыполненныхРабот',
			'_ДемоПустоеРасширение.ОМ_Тест_Арифметика',
			'Тесты.ОМ_Тест_Арифметика',
			'Тесты.ОМ_Тест_ПримерыПадений',
			'Тесты.ОМ_Тест_РаботаСоСтроками',
		]);
	});

	test('один метод получает один статус даже при полном отчёте модуля', async function () {
		this.timeout(60_000);
		const key = 'Тесты.ОМ_Тест_Арифметика';
		await runWith('ssl31.xml', [key]);
		const module = modules.get(key)!;
		const selected = [...module.children].map(([, item]) => item).find(item => item.label === 'СложениеЧисел')!;
		const run = await record('ssl31.xml', new vscode.TestRunRequest([selected]));
		assert.deepStrictEqual(run.queued, [selected.id]);
		assert.deepStrictEqual(run.running, [selected.id]);
		assert.deepStrictEqual([...run.statuses], [[selected.id, 'passed']]);
		assert.match(run.output, /вне выбора: 2/);
	});

	test('исключённые из запуска ошибки видны в выводе, но не попадают в счётчик', async function () {
		this.timeout(60_000);
		const module = modules.get('Тесты.ОМ_Тест_ПримерыПадений')!;
		await internals.controller.resolveHandler?.(module);
		const tests = [...module.children].map(([, item]) => item);
		const selected = tests.find(item => item.label === 'Пройти_ДляКонтраста')!;
		const excluded = tests.filter(item => item !== selected);
		const run = await record('ssl31.xml', new vscode.TestRunRequest([module], excluded));
		assert.deepStrictEqual(run.queued, [selected.id]);
		assert.deepStrictEqual(run.running, [selected.id]);
		assert.deepStrictEqual([...run.statuses], [[selected.id, 'passed']]);
		assert.match(run.output, /Ошибки: .*Упасть_НеверноеОжидание/);
		assert.match(run.output, /Ошибки: .*Упасть_Исключение/);
	});

	test('тест с описанием и тегом получает статус своей процедуры', async function () {
		this.timeout(60_000);
		const { run, statuses } = await runWith('test-presentation.xml', ['YAXUNIT.Док_АктыВыполненныхРабот']);

		assert.ok(run.output.startsWith('Профиль запуска    '), run.output);
		assert.ok(!run.output.includes('==='), run.output);
		assert.ok(!/(?<!\r)\n/.test(run.output), run.output);
		assert.deepStrictEqual(statuses, {
			'YAXUNIT.Док_АктыВыполненныхРабот': undefined,
			'YAXUNIT.Док_АктыВыполненныхРабот.АктВыполненныхРабот_Корректный': 'passed',
			'YAXUNIT.Док_АктыВыполненныхРабот.АктВыполненныхРабот_ОшибкаПроведения': 'passed',
		});
		assert.ok(!run.output.includes('не сопоставлен'), run.output);
	});

	test('общий отчёт расходится по модулям, одноимённый модуль другого расширения чужих статусов не получает', async function () {
		this.timeout(60_000);
		const { run, statuses } = await runWith('ssl31.xml', [
			'Тесты.ОМ_Тест_Арифметика',
			'Тесты.ОМ_Тест_ПримерыПадений',
			'Тесты.ОМ_Тест_РаботаСоСтроками',
			'_ДемоПустоеРасширение.ОМ_Тест_Арифметика',
		]);

		assert.deepStrictEqual(adapter.batchSizes, [4]);
		assert.strictEqual(run.output.match(/^Профиль запуска /gm)?.length, 1, run.output);
		assert.ok(!run.output.includes('==='), run.output);
		assert.deepStrictEqual(statuses, {
			'Тесты.ОМ_Тест_Арифметика': undefined,
			'Тесты.ОМ_Тест_Арифметика.СложениеЧисел': 'passed',
			'Тесты.ОМ_Тест_Арифметика.УмножениеЧисел': 'passed',
			'Тесты.ОМ_Тест_Арифметика.ОкруглениеЧисел': 'passed',
			'Тесты.ОМ_Тест_ПримерыПадений': undefined,
			'Тесты.ОМ_Тест_ПримерыПадений.Упасть_НеверноеОжидание': 'failed',
			'Тесты.ОМ_Тест_ПримерыПадений.Упасть_Исключение': 'errored',
			'Тесты.ОМ_Тест_ПримерыПадений.Пройти_ДляКонтраста': 'passed',
			'Тесты.ОМ_Тест_РаботаСоСтроками': undefined,
			'Тесты.ОМ_Тест_РаботаСоСтроками.СокращениеПробелов': 'passed',
			'Тесты.ОМ_Тест_РаботаСоСтроками.ПреобразованиеРегистра': 'passed',
			'Тесты.ОМ_Тест_РаботаСоСтроками.РазделениеСтроки': 'passed',
			'_ДемоПустоеРасширение.ОМ_Тест_Арифметика': undefined,
			'_ДемоПустоеРасширение.ОМ_Тест_Арифметика.СложениеЧисел': 'skipped',
			'_ДемоПустоеРасширение.ОМ_Тест_Арифметика.УмножениеЧисел': 'skipped',
			'_ДемоПустоеРасширение.ОМ_Тест_Арифметика.ОкруглениеЧисел': 'skipped',
		});
		assert.ok(!run.output.includes('не сопоставлен'), run.output);
	});
});
