/**
 * Результаты и сводка прогона тестов по jUnit или Cucumber JSON.
 *
 * Код возврата процесса vrunner не отражает результат тестов: упавшие тесты
 * и несозданный отчёт выглядят как «успех». Учитываем только свежие отчёты
 * по снимку файлов или времени начала прогона.
 */

import type { Stats } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { parseJUnitXml, JUnitCase } from './parsers/junitParser';
import { parseCucumberJson } from './parsers/cucumberParser';
import type { ReportTarget } from './projectTestConfig';
import type { TestRunStats } from '../../shared/commandExecutionTypes';

/** Максимум упавших тестов в сводке (защита от гигантских ответов). */
const MAX_FAILED_IN_SUMMARY = 20;

/** Формат отчёта прогона. */
export type RunReportFormat = 'junit' | 'cucumber';

/**
 * Собирает список файлов отчёта по пути.
 *
 * @param reportPath - Файл отчёта или каталог с файлами
 * @param format - Формат отчёта
 * @returns Абсолютные пути к файлам (пусто, если путь не существует)
 */
async function collectReportFiles(reportPath: string, format: RunReportFormat): Promise<string[]> {
	try {
		const stat = await fs.stat(reportPath);
		if (stat.isFile()) {
			return [reportPath];
		}
		const extension = format === 'cucumber' ? '.json' : '.xml';
		const entries = await fs.readdir(reportPath, { withFileTypes: true });
		return entries
			.filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(extension))
			.map((entry) => path.join(reportPath, entry.name));
	} catch {
		return [];
	}
}

export type ReportSnapshot = ReadonlyMap<string, Stats>;

/**
 * Запоминает состояние файлов перед запуском. В общем каталоге могут лежать
 * настройки проекта и отчёты других прогонов, в том числе с датой в будущем.
 *
 * @param target - Файл или каталог отчётов
 * @returns Снимок файлов для сравнения после прогона
 */
export async function snapshotReports(target: ReportTarget): Promise<ReportSnapshot> {
	const before = new Map<string, Stats>();
	for (const file of await collectReportFiles(target.path, target.format)) {
		try {
			before.set(file, await fs.stat(file));
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
				throw error;
			}
		}
	}
	return before;
}

function isFresh(file: string, stat: Stats, before: number | ReportSnapshot): boolean {
	if (typeof before === 'number') {
		return stat.mtimeMs >= before;
	}
	const previous = before.get(file);
	return !previous || previous.mtimeMs !== stat.mtimeMs || previous.ctimeMs !== stat.ctimeMs
		|| previous.size !== stat.size || previous.ino !== stat.ino;
}

/**
 * Читает jUnit-отчёт прогона и строит сводку.
 *
 * Файлы старше notBeforeMs игнорируются: отчёт предыдущего прогона не должен
 * выдаваться за результат текущего.
 *
 * @param reportPath - Файл отчёта или каталог с *.xml
 * @param notBeforeMs - Время старта прогона (Date.now() перед запуском)
 * @returns Сводка либо undefined, если свежего отчёта нет
 */
export async function readRunSummary(
	reportPath: string,
	notBeforeMs: number,
	format: RunReportFormat = 'junit'
): Promise<TestRunStats | undefined> {
	return (await readRunReport(reportPath, notBeforeMs, format))?.stats;
}

/** Читает свежие результаты один раз для сводки агента и панели тестирования. */
export async function readRunReport(
	reportPath: string,
	before: number | ReportSnapshot,
	format: RunReportFormat
): Promise<{ cases: JUnitCase[]; stats: TestRunStats } | undefined> {
	const files = await collectReportFiles(reportPath, format);
	const cases: JUnitCase[] = [];
	let freshFiles = 0;
	for (const file of files) {
		try {
			const stat = await fs.stat(file);
			if (!isFresh(file, stat, before)) {
				continue;
			}
			const content = await fs.readFile(file, 'utf8');
			cases.push(...(format === 'cucumber' ? parseCucumberJson(content) : parseJUnitXml(content)));
			freshFiles++;
		} catch {
			// нечитаемый или повреждённый файл сводку не пополняет
		}
	}
	if (freshFiles === 0) {
		return undefined;
	}

	const stats: TestRunStats = {
		total: cases.length,
		passed: cases.filter((c) => c.status === 'passed').length,
		failed: cases.filter((c) => c.status === 'failed').length,
		errors: cases.filter((c) => c.status === 'error').length,
		skipped: cases.filter((c) => c.status === 'skipped').length,
		reportPath,
		failedTests: cases
			.filter((c) => c.status === 'failed' || c.status === 'error')
			.slice(0, MAX_FAILED_IN_SUMMARY)
			.map((c) => (c.suiteName && c.suiteName !== c.name ? `${c.suiteName}: ${c.name}` : c.name)),
	};
	return { cases, stats };
}

/**
 * Текстовая сводка прогона для stdout структурированного результата.
 *
 * @param stats - Сводка прогона
 * @returns Многострочный текст
 */
export function formatRunSummary(stats: TestRunStats): string {
	const lines = [
		`Тестов: ${stats.total}, успешно: ${stats.passed}, упало: ${stats.failed}, ошибок: ${stats.errors}, пропущено: ${stats.skipped}`,
		`Отчёт: ${stats.reportPath}`,
	];
	if (stats.failedTests.length > 0) {
		lines.push('Упавшие тесты:');
		for (const name of stats.failedTests) {
			lines.push(`  - ${name}`);
		}
		const hidden = stats.failed + stats.errors - stats.failedTests.length;
		if (hidden > 0) {
			lines.push(`  ... и ещё ${hidden}`);
		}
	}
	return lines.join('\n');
}
