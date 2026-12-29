import type { CancellationToken } from 'vscode';
import type { StructuredCommandResult } from '../../shared/commandExecutionTypes';
import type { JUnitCase } from './parsers/junitParser';
import type { ReportTarget } from './projectTestConfig';
import { damagedReportsProblem, formatRunSummary, readRunReport } from './runReportSummary';
import { waitForSessionRun } from './vanessaPanelSession';
import { parseSessionOutput } from './vanessaSession';

type SessionCommand = () => Promise<StructuredCommandResult | void>;

/** Уже принятый VA запуск. Команды состояния и отмены привязаны к профилю вызова. */
export interface VanessaMcpRun {
	root: string;
	file: string;
	scenario?: string;
	runId: string;
	startedAtMs: number;
	report?: ReportTarget;
	wait: boolean;
	status: SessionCommand;
	stop?: SessionCommand;
}

/**
 * Читает результат только принятого прогона. VA отдаёт статус последнего сценария,
 * поэтому для файла в целом нужны результаты всех сценариев из свежего отчёта.
 */
export async function finishVanessaRun(
	request: VanessaMcpRun, token: CancellationToken | undefined, paused: () => boolean
): Promise<{ result: StructuredCommandResult; cases: JUnitCase[]; cancelled: boolean }> {
	const { runId, scenario, report, startedAtMs, status, stop } = request;
	const execute = async (command: SessionCommand) => {
		const result = await command();
		if (!result) {
			throw new Error(`Нет ответа о прогоне VA ${runId}.`);
		}
		return { ...result, cancelled: false };
	};
	const { cancelled, ...result } = await waitForSessionRun(
		runId, () => execute(status), token, stop && (() => execute(stop)), paused
	);
	const data = parseSessionOutput(result.stdout);
	if (cancelled) {
		return { result: { ...result, data }, cases: [], cancelled };
	}
	const last = data?.results as {
		runId?: string; isComplete?: boolean; scenarioName?: string;
		durationMs?: number; error?: { message?: string };
	} | undefined;
	if (last?.runId !== runId || !last.isComplete) {
		throw new Error(`VA не подтвердила результат прогона ${runId}.`);
	}
	const fresh = report && await readRunReport(report.path, startedAtMs, report.format);
	if (scenario) {
		if (last.scenarioName !== scenario) {
			throw new Error(`VA не подтвердила сценарий «${scenario}» в прогоне ${runId}.`);
		}
		// В отличие от статуса VA, общий файл отчёта не содержит runId.
		const item = fresh?.cases[0];
		if (fresh?.cases.length !== 1 || fresh.stats.damagedReports || item?.name !== scenario || (item.status === 'passed') !== result.success) {
			const selected: JUnitCase = {
				name: scenario, suiteName: '', className: '', timeMs: last.durationMs,
				status: result.success ? 'passed' : 'failed', message: last.error?.message,
			};
			return { result: { ...result, data }, cases: [selected], cancelled };
		}
	}
	const stats = fresh?.stats;
	const damaged = stats && damagedReportsProblem(stats);
	if (!result.success && stats && !stats.failed && !stats.errors && !damaged) {
		throw new Error(`Отчёт противоречит результату прогона VA ${runId}.`);
	}
	if (stats && (stats.failed || stats.errors || damaged) && result.success) {
		result.success = false;
		result.exitCode = 1;
	}
	return {
		result: {
			...result, data,
			...(stats ? { stdout: [result.stdout, formatRunSummary(stats)].filter(Boolean).join('\n'), tests: stats } : {}),
			...(damaged ? { stderr: [result.stderr, damaged].filter(Boolean).join('\n') } : {}),
		},
		cases: fresh?.cases ?? [], cancelled,
	};
}
