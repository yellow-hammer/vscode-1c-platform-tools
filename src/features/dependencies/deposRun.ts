/**
 * Запуск depos: человеку задачей VS Code, агенту процессом без окон.
 *
 * Исполняемый файл ищется в `oscript_modules/bin` проекта, иначе в установке
 * OneScript, как vrunner. Если его нет ни там, ни там, команда не ставит пакет
 * сама: предлагает дописать зависимость и выполнить «Установить зависимости».
 * @module deposRun
 */

import * as fs from 'node:fs';
import * as fsPromises from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { runCancellableCommand } from '../../shared/cancellableProcess';
import type { CommandExecutionOptions, StructuredCommandResult } from '../../shared/commandExecutionTypes';
import { logger } from '../../shared/logger';
import { notifyQuiet, notifyQuietFailure } from '../../shared/notify';
import { readPackageManifest } from '../../shared/oneScriptLayout';
import { localPackageProgram, packageProgram } from '../../shared/oneScriptModules';
import { engineVersionSupported, parseEngineVersion } from '../../shared/oneScriptEngine';
import { PROJECT_FILE } from '../../shared/projectLayout';
import { dependsOn } from '../../shared/packagedef';
import type { VRunnerManager } from '../../shared/vrunnerManager';
import { buildProcessCommand } from '../../utils/commandUtils';
import { createVRunnerTask } from '../tasks/vrunnerTask';
import {
	getCheckDependenciesCommandName,
	getDiagnoseDependenciesCommandName,
	getUpgradeDependenciesCommandName,
} from '../tools/commandNames';
import { dependencySnapshot } from './dependencyTree';
import { readInstalledPackage } from './installedPackages';
import { parseDeposError, parseDeposReport, type DeposAction, type DeposUpgrade } from './deposReport';
import { forgetDependencyInsight, rememberDependencyCheck, rememberDependencyDoctor } from './dependencyInsight';

const log = logger.scope('commands');

/** Меньше этой версии движка depos не запускается. */
const DEPOS_MIN_ENGINE: readonly number[] = [2, 2, 0];
const DEPOS_MIN_VERSION: readonly number[] = [0, 9, 0];

const INSTALL_DEPENDENCIES = 'Установить зависимости';
const OPEN_PACKAGEDEF = 'Открыть packagedef';

interface NotStarted {
	message: string;
	actions?: { title: string; run: () => Thenable<unknown> }[];
}

/**
 * Сравнивает версии зависимостей с доступными и обновляет список пакетов.
 *
 * @param vrunner - Менеджер инструментов проекта
 * @param opts - Опции вызова; с `wait: true` возвращает список пакетов
 */
export async function checkDepos(
	vrunner: VRunnerManager,
	opts?: CommandExecutionOptions,
): Promise<StructuredCommandResult | void> {
	return runDepos(vrunner, 'check', getCheckDependenciesCommandName().title, [], opts);
}

/**
 * Ищет проблемы зависимостей и обновляет отметки в списке пакетов.
 *
 * @param vrunner - Менеджер инструментов проекта
 * @param opts - Опции вызова; с `wait: true` возвращает список пакетов
 */
export async function diagnoseDepos(
	vrunner: VRunnerManager,
	opts?: CommandExecutionOptions,
): Promise<StructuredCommandResult | void> {
	return runDepos(vrunner, 'doctor', getDiagnoseDependenciesCommandName().title, [], opts);
}

/**
 * Записывает в packagedef более новые версии зависимостей.
 *
 * @param vrunner - Менеджер инструментов проекта
 * @param opts - Опции вызова; агенту нужен `dependencyTarget`
 * @param packageName - Пакет из строки дерева
 */
export async function upgradeDepos(
	vrunner: VRunnerManager,
	opts?: CommandExecutionOptions,
	packageName?: string,
): Promise<StructuredCommandResult | void> {
	const name = opts?.packageName?.trim() || packageName?.trim() || undefined;
	const target = await targetOf(opts);
	if (target === undefined) {
		return opts?.wait === true
			? { success: false, exitCode: -1, stdout: '', stderr: 'Укажите dependencyTarget: latest, minor или patch' }
			: undefined;
	}
	const extra = ['--target', target, ...(name !== undefined ? ['-f', name] : [])];
	return runDepos(vrunner, 'upgrade', getUpgradeDependenciesCommandName().title, extra, opts);
}

async function showUpgrade(report: DeposUpgrade): Promise<void> {
	const unresolved = report.unresolvedDependencies.map((item) => item.packageName).join(', ');
	const skipped = unresolved ? `Не удалось подобрать версии: ${unresolved}` : '';
	if (!report.modified) {
		notifyQuiet(skipped || 'Менять нечего');
		return;
	}
	const changes = report.updates.map((item) => `${item.name} ${item.from} → ${item.to}`).join(', ');
	const message = [`Обновлено в packagedef: ${changes}`, skipped].filter(Boolean).join('\n');
	const install = await vscode.window.showInformationMessage(message, INSTALL_DEPENDENCIES);
	if (install === INSTALL_DEPENDENCIES) {
		await vscode.commands.executeCommand('1c-platform-tools.dependencies.install');
	}
}

async function runDepos(
	vrunner: VRunnerManager,
	action: DeposAction,
	title: string,
	extra: string[],
	opts: CommandExecutionOptions | undefined,
): Promise<StructuredCommandResult | void> {
	const gate = await gateDepos(vrunner, opts);
	if (!gate.ok) {
		return gate.result;
	}
	const { root, program, env } = gate;
	if (action === 'upgrade') {
		const local = program === localPackageProgram(root, 'depos') ? readInstalledPackage(root, 'depos') : undefined;
		let installed = local?.version ? parseEngineVersion(local.version) : undefined;
		if (installed === undefined) {
			const version = await runCancellableCommand(buildProcessCommand(program, ['--version']), { cwd: root, env });
			installed = version.success ? parseEngineVersion(version.stdout) : undefined;
			if (installed === undefined) {
				return notStarted({ message: firstLine(version.stderr) || 'Не удалось определить версию Depos.' }, opts);
			}
		}
		if (!engineVersionSupported(installed.parts, DEPOS_MIN_VERSION)) {
			return notStarted({ message: `Для обновления packagedef нужен Depos ${DEPOS_MIN_VERSION.join('.')} или новее.` }, opts);
		}
	}
	const file = path.join(os.tmpdir(), `depos-${process.pid}-${Date.now()}.json`);
	const args = [
		action,
		'--manifest', path.join(root, PROJECT_FILE),
		'--format', 'json',
		'--output', file,
		...(action === 'doctor' ? [] : ['--engine', 'auto']),
		...extra,
	];
	const command = buildProcessCommand(program, args);
	try {
		const ran = opts?.wait === true
			? await runCancellableCommand(command, { cwd: root, env })
			: await runTask(title, command, root, env);
		const body = await fsPromises.readFile(file, 'utf8').catch(() => undefined);
		const error = parseDeposError(action, ran.stdout);
		const report = parseDeposReport(action, body, ran.exitCode);
		if (error !== undefined || report === undefined) {
			const reason = ran.success ? `Не удалось прочитать отчёт. Нужен Depos ${DEPOS_MIN_VERSION.join('.')} или новее.`
				: firstLine(ran.stderr || ran.stdout) || 'Команда не выполнилась';
			const message = error?.message ?? reason;
			log.error(`${title}: ${message}`);
			if (opts?.wait === true) {
				return { success: false, exitCode: ran.exitCode || -1, stdout: ran.stdout, stderr: message };
			}
			if (error?.code === 'depos.manifest.restore_failed') {
				void vscode.window.showErrorMessage(message);
			} else {
				notifyQuietFailure(firstLine(message));
			}
			return;
		}
		if (report.command === 'upgrade') {
			if (report.modified) {
				forgetDependencyInsight(root);
			}
			if (opts?.wait === true) {
				const { updates, modified, unresolvedDependencies } = report;
				return { success: true, exitCode: 0, stdout: ran.stdout, stderr: ran.stderr, data: { updates, modified, unresolvedDependencies } };
			}
			return showUpgrade(report);
		}
		if (report.command === 'check') {
			rememberDependencyCheck(root, report.updates);
		} else {
			rememberDependencyDoctor(root, report.problems);
		}
		const snapshot = dependencySnapshot(root);
		if (opts?.wait === true) {
			const details = report.command === 'check' ? { engineVersion: report.engineVersion } : { summary: report.summary };
			return { success: true, exitCode: 0, stdout: '', stderr: '', data: { packages: snapshot.packages, ...details } };
		}
		notifyQuiet(snapshot.summary);
	} finally {
		await fsPromises.unlink(file).catch(() => undefined);
	}
}

async function gateDepos(
	vrunner: VRunnerManager,
	opts: CommandExecutionOptions | undefined,
): Promise<{ ok: true; root: string; program: string; env: NodeJS.ProcessEnv } | { ok: false; result?: StructuredCommandResult }> {
	const root = vrunner.getWorkspaceRoot();
	if (root === undefined) {
		return { ok: false, result: await notStarted({ message: 'Откройте проект' }, opts) };
	}
	const env = await vrunner.oneScriptEnv();
	const version = await vrunner.engineVersion();
	if (version !== undefined && !engineVersionSupported(version.parts, DEPOS_MIN_ENGINE)) {
		return {
			ok: false,
			result: await notStarted({
				message: `Нужен OneScript не ниже ${DEPOS_MIN_ENGINE.join('.')}, выбран ${version.text}.`,
			}, opts),
		};
	}
	const program = packageProgram(root, 'depos', env);
	if (program === undefined) {
		return { ok: false, result: await notStarted(deposMissing(root), opts) };
	}
	return { ok: true, root, program, env };
}

function deposMissing(root: string): NotStarted {
	const packagedef = path.join(root, PROJECT_FILE);
	const declared = dependsDeclared(root);
	const install = {
		title: INSTALL_DEPENDENCIES,
		run: () => vscode.commands.executeCommand('1c-platform-tools.dependencies.install'),
	};
	if (declared) {
		return {
			message: 'depos объявлен в packagedef, но не установлен: выполните «Установить зависимости».',
			actions: [install],
		};
	}
	const open = { title: OPEN_PACKAGEDEF, run: () => vscode.window.showTextDocument(vscode.Uri.file(packagedef)) };
	return {
		message: 'depos не установлен в проекте: добавьте в packagedef .РазработкаЗависитОт("depos") и выполните «Установить зависимости».',
		actions: fs.existsSync(packagedef) ? [open, install] : [install],
	};
}

function dependsDeclared(root: string): boolean {
	const manifest = readPackageManifest(root);
	return manifest !== undefined && dependsOn(manifest, 'depos');
}

async function notStarted(reason: NotStarted, opts: CommandExecutionOptions | undefined): Promise<StructuredCommandResult | undefined> {
	log.warn(`depos не запущен: ${reason.message}`);
	if (opts?.wait === true) {
		return { success: false, exitCode: -1, stdout: '', stderr: reason.message };
	}
	const actions = reason.actions ?? [];
	const picked = await vscode.window.showErrorMessage(reason.message, ...actions.map((action) => action.title));
	await actions.find((action) => action.title === picked)?.run();
	return undefined;
}

function runTask(
	title: string,
	command: string,
	root: string,
	env: NodeJS.ProcessEnv,
): Promise<{ success: boolean; exitCode: number; stdout: string; stderr: string }> {
	return new Promise((resolve) => {
		let ended: vscode.Disposable | undefined;
		const output = { stdout: '', stderr: '' };
		const finish = (exitCode: number) => {
			ended?.dispose();
			resolve({ success: exitCode === 0, exitCode, ...output });
		};
		const task = createVRunnerTask({
			name: title,
			command,
			cwd: root,
			env,
			root,
			onOutput: (chunk, stream) => {
				output[stream] += chunk;
			},
			exitCallback: finish,
		});
		ended = vscode.tasks.onDidEndTask((event) => {
			if (event.execution.task === task) {
				finish(1);
			}
		});
		vscode.tasks.executeTask(task).then(undefined, (error: Error) => {
			log.error(`Задача не запустилась: ${error.message}`);
			finish(1);
		});
	});
}

async function targetOf(opts: CommandExecutionOptions | undefined): Promise<'latest' | 'minor' | 'patch' | undefined> {
	const given = opts?.dependencyTarget;
	if (given === 'latest' || given === 'minor' || given === 'patch') {
		return given;
	}
	if (opts?.wait === true) {
		return undefined;
	}
	const picked = await vscode.window.showQuickPick(
		[
			{ label: 'Последние версии', target: 'latest' as const },
			{ label: 'Без смены старшей версии', target: 'minor' as const },
			{ label: 'Только исправления', target: 'patch' as const },
		],
		{ title: 'Какие версии записать в packagedef', ignoreFocusOut: true },
	);
	return picked?.target;
}

function firstLine(text: string): string {
	const line = text.split(/\r?\n/).map((item) => item.trim()).find((item) => item !== '') ?? '';
	return line.length > 240 ? `${line.slice(0, 237)}…` : line;
}
