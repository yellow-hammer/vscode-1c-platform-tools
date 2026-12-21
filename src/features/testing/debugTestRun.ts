/**
 * Запуск отладки 1С перед прогоном из панели тестирования.
 */

import * as vscode from 'vscode';
import { DEBUG_TYPE } from '../debug/debugConstants';
import { debugRootProjectDir, getOnecConfigurations } from '../debug/debugConfigurations';
import { configuredDebugServerUrl, testDebugProblem } from '../debug/debugServerAddress';
import { logger } from '../../shared/logger';
import { VRunnerManager } from '../../shared/vrunnerManager';
import { deepestProject, projectOf, sameProjectRoot, workspaceFolderOf } from '../../shared/workspaceProjects';

/** Принадлежит ли конфигурация отладки проекту прогона. */
function targetsProject(root: string, folder: vscode.WorkspaceFolder | undefined, config: vscode.DebugConfiguration): boolean {
	const source = debugRootProjectDir(config, folder?.uri.fsPath);
	const owner = source === undefined ? undefined : projectOf(source) ?? deepestProject([{ root }], source)?.root;
	return owner !== undefined && sameProjectRoot(owner, root);
}

/** Активная сессия отладки 1С для проекта, открытого пользователем или выбранного агентом. */
export function activeOnecDebugSession(root: string): vscode.DebugSession | undefined {
	const session = vscode.debug.activeDebugSession;
	return session?.type === DEBUG_TYPE && targetsProject(root, session.workspaceFolder, session.configuration) ? session : undefined;
}

/**
 * Адрес уже идущей отладки 1С или только что запущенной конфигурации.
 *
 * @param root - Корень проекта прогона
 * @returns Адрес работающего подключения или причину, по которой тест не запустился
 */
export async function ensureOnecDebugSession(root: string): Promise<{ url: string } | { problem: string }> {
	const current = activeOnecDebugSession(root);
	if (current) {
		const url = configuredDebugServerUrl(current.configuration);
		return url ? { url } : {
			problem: 'Тест не запущен. Завершите текущую отладку и запустите конфигурацию подключения 1С с адресом и портом сервера отладки.'
		};
	}
	const folder = workspaceFolderOf(root);
	const connectionString = VRunnerManager.getInstance().readActiveProfileSettingSync('ibconnection');
	const candidates = getOnecConfigurations(folder).flatMap(target => {
		const url = configuredDebugServerUrl({ ...target, connectionString });
		return url && targetsProject(root, folder, target) ? [{ target, url }] : [];
	});
	if (!candidates.length) {
		return { problem: testDebugProblem() };
	}
	if (candidates.length > 1) {
		return { problem: 'Тест не запущен. В «Запуск и отладка» запустите нужную конфигурацию 1С и повторите тест.' };
	}
	const [{ target, url }] = candidates;
	let launched: vscode.DebugSession | undefined;
	const listener = vscode.debug.onDidStartDebugSession((session) => {
		if (session.type === DEBUG_TYPE && session.name === target.name && targetsProject(root, session.workspaceFolder, session.configuration)) {
			launched = session;
		}
	});
	try {
		const started = await vscode.debug.startDebugging(folder, target);
		const session = launched ?? activeOnecDebugSession(root);
		const connected = started && session?.name === target.name && configuredDebugServerUrl(session.configuration);
		return connected ? { url: connected } : { problem: testDebugProblem(url) };
	} catch (error) {
		logger.scope('testing').warn(`Отладка «${target.name}»: ${String(error)}`);
		return { problem: testDebugProblem(url) };
	} finally {
		listener.dispose();
	}
}
