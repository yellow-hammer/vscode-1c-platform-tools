/**
 * Результаты и сводка прогона тестов по jUnit или Cucumber JSON.
 *
 * Код возврата процесса vrunner не отражает результат тестов: упавшие тесты
 * и несозданный отчёт выглядят как «успех». Модуль читает jUnit-отчёт прогона
 * (файл или каталог), отбрасывает отчёты старше времени старта прогона и
 * строит сводку для структурированного результата.
 */

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { XMLValidator } from 'fast-xml-parser';
import { parseJUnitXml, JUnitCase } from './parsers/junitParser';
import { parseCucumberJson } from './parsers/cucumberParser';
import type { TestRunStats } from '../../shared/commandExecutionTypes';

/** Максимум упавших тестов в сводке (защита от гигантских ответов). */
const MAX_FAILED_IN_SUMMARY = 20;

/** Формат отчёта прогона. */
export type RunReportFormat = 'junit' | 'cucumber';

/**
 * Собирает список файлов отчёта по пути.
 *
 * @param reportPath - Файл отчёта или каталог с файлами
 * @param extension - Расширение файлов отчёта ('.xml' | '.json')
 * @returns Абсолютные пути к файлам (пусто, если путь не существует)
 */
async function collectReportFiles(reportPath: string, extension: string): Promise<string[]> {
	try {
		const stat = await fs.stat(reportPath);
		if (stat.isFile()) {
			return [reportPath];
		}
		const entries = await fs.readdir(reportPath, { withFileTypes: true });
		return entries
			.filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(extension))
			.map((entry) => path.join(reportPath, entry.name));
	} catch {
		return [];
	}
}

/**
 * Дописан ли файл отчёта до конца.
 *
 * Разбор jUnit терпим к незакрытым тегам: файл, оборванный между тестами,
 * он читает как целый и теряет остальные результаты.
 *
 * @param content - Содержимое файла без BOM
 * @param format - Формат отчёта
 */
function isWellFormed(content: string, format: RunReportFormat): boolean {
	if (format === 'junit') {
		return XMLValidator.validate(content) === true;
	}
	try {
		JSON.parse(content);
		return true;
	} catch {
		return false;
	}
}

/**
 * Читает jUnit-отчёт прогона и строит сводку.
 *
 * Файлы старше notBeforeMs игнорируются: отчёт предыдущего прогона не должен
 * выдаваться за результат текущего. Свежие файлы, которые не прочитаны,
 * перечислены в damagedReports.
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
	notBeforeMs: number,
	format: RunReportFormat
): Promise<{ cases: JUnitCase[]; stats: TestRunStats } | undefined> {
	const files = await collectReportFiles(reportPath, format === 'cucumber' ? '.json' : '.xml');
	const cases: JUnitCase[] = [];
	const damaged: string[] = [];
	let freshFiles = 0;
	for (const file of files) {
		let content: string;
		try {
			const stat = await fs.stat(file);
			if (stat.mtimeMs < notBeforeMs) {
				continue;
			}
			content = (await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, '');
		} catch (error) {
			// Файл, исчезнувший после чтения каталога, отчётом прогона не был
			if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
				damaged.push(file);
			}
			continue;
		}
		if (!isWellFormed(content, format)) {
			damaged.push(file);
			continue;
		}
		try {
			cases.push(...(format === 'cucumber' ? parseCucumberJson(content) : parseJUnitXml(content)));
			freshFiles++;
		} catch {
			// Целый файл другого содержания: в каталоге отчётов бывают посторонние файлы
		}
	}
	if (freshFiles === 0 && damaged.length === 0) {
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
		...(damaged.length > 0 ? { damagedReports: damaged } : {}),
	};
	return { cases, stats };
}

/**
 * Прошёл ли прогон: тесты есть, упавших нет, все файлы отчёта прочитаны.
 *
 * @param stats - Сводка прогона
 */
export function isRunGreen(stats: TestRunStats): boolean {
	return stats.total > 0 && stats.failed === 0 && stats.errors === 0 && damagedReportsProblem(stats) === undefined;
}

/**
 * Почему результат прогона неполный.
 *
 * @param stats - Сводка прогона
 * @returns Текст с файлами; undefined, если прочитаны все
 */
export function damagedReportsProblem(stats: TestRunStats): string | undefined {
	return stats.damagedReports?.length
		? `Не прочитаны файлы отчёта: ${stats.damagedReports.join(', ')}. Результат тестов из них неизвестен.`
		: undefined;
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
