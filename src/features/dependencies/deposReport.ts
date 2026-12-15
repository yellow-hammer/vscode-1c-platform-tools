/**
 * Разбор JSON-отчётов depos.
 * @module deposReport
 */

import type { PackageDependency } from '../../shared/packagedef';

export interface DeposVersionUpdate extends PackageDependency {
	available?: string;
	resolutionStatus: 'resolved' | 'unresolved' | 'notChecked';
	engineVersion?: string;
}

export interface DeposPackageProblem {
	code: string;
	isDev: boolean;
	text: string;
	severity: 'error' | 'warning' | 'recommendation';
	detail?: string;
}

export interface DeposPackageDiagnosis {
	name: string;
	problems: DeposPackageProblem[];
}

interface DoctorSummary {
	errorCount: number;
	warningCount: number;
	recommendationCount: number;
}

export interface DeposUpgrade {
	command: 'upgrade';
	modified: boolean;
	updates: { name: string; dev: boolean; from: string; to: string }[];
	unresolvedDependencies: { packageName: string; isDev: boolean }[];
}

type DeposReport =
	| { command: 'check'; updates: Map<string, DeposVersionUpdate>; engineVersion: string | null }
	| { command: 'doctor'; problems: Map<string, DeposPackageDiagnosis>; summary: DoctorSummary }
	| DeposUpgrade;

export type DeposAction = DeposReport['command'];

const LABELS: Readonly<Record<string, string>> = {
	'dependency.not_declared': 'нет в packagedef',
	'dependency.not_used_directly': 'не используется в коде',
	'dependency.transitive_marker_unconfirmed': 'пометка не подтверждена',
	'package.not_installed': 'не установлен',
	'package.corrupted': 'повреждён',
	'dependency.version_mismatch': 'версия не совпадает',
	'dependency.engine_incompatible': 'нужен новее OneScript',
	'dependency.transitive_conflict': 'конфликт версий',
	'dependency.redundant_version_constraint': 'ограничение версии лишнее',
	'dependency.duplicate_declaration': 'повторное объявление',
	'dependency.development_used_in_production': 'зависимость для разработки в рабочем коде',
	'dependency.redundant_development_declaration': 'лишняя зависимость для разработки',
	'dependency.production_used_only_in_development': 'используется только для разработки',
	'dependency.obsolete_marker': 'устаревшая пометка',
	'dependency.transitive_marker_missing': 'нет пометки о транзитивности',
};

/**
 * Читает файл --output. В строгом режиме doctor возвращает 1 при наличии ошибок.
 *
 * @param action - Запущенная команда
 * @param body - Содержимое файла, если он был создан
 * @param exitCode - Код завершения depos
 * @returns Проверенный отчёт или undefined при сбое
 */
export function parseDeposReport(action: DeposAction, body: string | undefined, exitCode: number): DeposReport | undefined {
	const report = parseJson(body);
	if (!isRecord(report) || report.schemaVersion !== 1 || report.command !== action || !isRecord(report.data)) {
		return undefined;
	}
	const data = report.data;
	if (!isRecord(data.summary)) {
		return undefined;
	}
	const findings = action === 'doctor' && report.status === 'findings' && exitCode === 1;
	if (!findings && (report.status !== 'ok' || exitCode !== 0)) {
		return undefined;
	}
	switch (action) {
		case 'check':
			return checkReport(data, data.summary);
		case 'doctor':
			return doctorReport(data.diagnostics, data.summary, findings);
		case 'upgrade':
			return upgradeReport(data, data.summary);
	}
}

/**
 * Даже с --output ошибки depos приходят в stdout.
 *
 * @param action - Запущенная команда
 * @param stdout - Стандартный вывод depos
 * @returns Код и сообщение ошибки, если ответ соответствует схеме
 */
export function parseDeposError(action: DeposAction, stdout: string): { code: string; message: string } | undefined {
	const report = parseJson(stdout);
	if (!isRecord(report) || report.schemaVersion !== 1 || report.command !== action || report.status !== 'error' || !isRecord(report.error)) {
		return undefined;
	}
	const { code, message, details } = report.error;
	if (!isText(code) || !isText(message)) {
		return undefined;
	}
	if (code === 'depos.manifest.restore_failed') {
		const backup = isRecord(details) && isText(details.backupPath) ? ` Резервная копия: ${details.backupPath}` : '';
		return { code, message: `Не удалось восстановить packagedef. Состояние файла неизвестно.${backup}` };
	}
	return { code, message: message.trim() };
}

function checkReport(data: Record<string, unknown>, summary: Record<string, unknown>): DeposReport | undefined {
	const { dependencies, engineVersion } = data;
	if (!Array.isArray(dependencies) || dependencies.length !== summary.dependencyCount || !isVersionOrNull(engineVersion)) {
		return undefined;
	}
	const updates = new Map<string, DeposVersionUpdate>();
	const counts = { resolvedCount: 0, notCheckedCount: 0, unresolvedCount: 0, updateCount: 0 };
	for (const item of dependencies) {
		if (!isPackage(item)) {
			return undefined;
		}
		const { resolutionStatus, updateAvailable, resolvedVersion, currentMinVersion } = item;
		if ((resolutionStatus !== 'resolved' && resolutionStatus !== 'unresolved' && resolutionStatus !== 'notChecked')
			|| typeof updateAvailable !== 'boolean' || !isVersionOrNull(currentMinVersion) || !isVersionOrNull(resolvedVersion)) {
			return undefined;
		}
		if ((resolutionStatus === 'resolved') !== (resolvedVersion !== null)) {
			return undefined;
		}
		counts[`${resolutionStatus}Count`]++;
		let available: string | undefined;
		if (updateAvailable) {
			if (resolvedVersion === null || currentMinVersion === null || item.eligibleForUpgrade !== true) {
				return undefined;
			}
			available = resolvedVersion;
			counts.updateCount++;
		}
		const key = item.packageName.toLowerCase();
		if (!item.isDev || !updates.has(key)) {
			updates.set(key, {
				name: item.packageName,
				dev: item.isDev,
				version: currentMinVersion ?? undefined,
				resolutionStatus,
				available,
				engineVersion: engineVersion ?? undefined,
			});
		}
	}
	if (counts.resolvedCount !== summary.resolvedCount || counts.notCheckedCount !== summary.notCheckedCount
		|| counts.unresolvedCount !== summary.unresolvedCount || counts.updateCount !== summary.updateCount) {
		return undefined;
	}
	return { command: 'check', updates, engineVersion };
}

function doctorReport(diagnostics: unknown, summary: Record<string, unknown>, findings: boolean): DeposReport | undefined {
	if (!Array.isArray(diagnostics)) {
		return undefined;
	}
	const problems = new Map<string, DeposPackageDiagnosis>();
	const counts: DoctorSummary = { errorCount: 0, warningCount: 0, recommendationCount: 0 };
	for (const item of diagnostics) {
		if (!isPackage(item)) {
			return undefined;
		}
		const { code, message, severity, details } = item;
		if (!isText(code) || !isText(message) || (severity !== 'error' && severity !== 'warning' && severity !== 'recommendation')) {
			return undefined;
		}
		counts[`${severity}Count`]++;
		const text = code === 'dependency.not_declared' && item.isDev
			? 'нет в зависимостях для разработки'
			: LABELS[code] ?? message;
		const detail = problemDetail(item.reason, isRecord(details) ? details : {});
		const name = item.packageName;
		const key = name.toLowerCase();
		const diagnosis = problems.get(key) ?? { name, problems: [] };
		diagnosis.problems.push({ code, isDev: item.isDev, text, severity, detail });
		problems.set(key, diagnosis);
	}
	if ((findings && counts.errorCount === 0) || counts.errorCount !== summary.errorCount || counts.warningCount !== summary.warningCount
		|| counts.recommendationCount !== summary.recommendationCount) {
		return undefined;
	}
	return { command: 'doctor', problems, summary: counts };
}

function problemDetail(reason: unknown, details: Record<string, unknown>): string | undefined {
	const lines: string[] = [];
	if (isText(reason)) {
		lines.push(reason);
	}
	if (isText(details.installedVersion)) {
		lines.push(`установлено ${details.installedVersion}`);
	}
	const required = details.versionConstraint;
	if (isText(required)) {
		lines.push(`в packagedef ${required}`);
	}
	if (Array.isArray(details.requirements)) {
		for (const item of details.requirements) {
			if (isRecord(item) && Array.isArray(item.dependencyChain) && item.dependencyChain.every(isText)) {
				lines.push(item.dependencyChain.join(' → '));
			}
		}
	}
	return lines.length > 0 ? lines.join('\n') : undefined;
}

function upgradeReport(data: Record<string, unknown>, summary: Record<string, unknown>): DeposUpgrade | undefined {
	const { changes, modified, unresolvedDependencies } = data;
	if (!Array.isArray(changes) || changes.length !== summary.changeCount || modified !== (changes.length > 0)
		|| !Array.isArray(unresolvedDependencies) || unresolvedDependencies.length !== summary.unresolvedCount
		|| !unresolvedDependencies.every(isPackage)) {
		return undefined;
	}
	const updates: DeposUpgrade['updates'] = [];
	for (const item of changes) {
		if (!isPackage(item) || !isText(item.fromMinVersion) || !isText(item.toMinVersion)) {
			return undefined;
		}
		updates.push({ name: item.packageName, dev: item.isDev, from: item.fromMinVersion, to: item.toMinVersion });
	}
	return { command: 'upgrade', modified, updates, unresolvedDependencies };
}

function parseJson(text: string | undefined): unknown {
	if (!text) {
		return undefined;
	}
	try {
		return JSON.parse(text.replace(/^\uFEFF/, '')) as unknown;
	} catch {
		return undefined;
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
	return typeof value === 'string' && value.trim() !== '';
}

function isVersionOrNull(value: unknown): value is string | null {
	return value === null || isText(value);
}

function isPackage(value: unknown): value is Record<string, unknown> & { packageName: string; isDev: boolean } {
	return isRecord(value) && isText(value.packageName) && typeof value.isDev === 'boolean';
}
