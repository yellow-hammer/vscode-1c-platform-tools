/**
 * Запуск отладки 1С перед прогоном из панели тестирования.
 */

import * as vscode from 'vscode';
import { DEBUG_TYPE } from '../debug/debugConstants';
import { debugRootProjectDir, getOnecConfigurations } from '../debug/debugConfigurations';
import { configuredDebugServerUrl } from '../debug/debugServerAddress';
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
 * @returns Настроенный адрес внешнего сервера отладки
 */
export async function ensureOnecDebugSession(root: string): Promise<string | undefined> {
	const current = activeOnecDebugSession(root);
	if (current) {
		return configuredDebugServerUrl(current.configuration);
	}
	const folder = workspaceFolderOf(root);
	const connectionString = VRunnerManager.getInstance().readActiveProfileSettingSync('ibconnection');
	const candidates = getOnecConfigurations(folder).filter((config) =>
		targetsProject(root, folder, config) && configuredDebugServerUrl({ ...config, connectionString }) !== undefined
	);
	if (candidates.length !== 1) {
		return undefined;
	}
	const [target] = candidates;
	let launched: vscode.DebugSession | undefined;
	const listener = vscode.debug.onDidStartDebugSession((session) => {
		if (session.type === DEBUG_TYPE && session.name === target.name && targetsProject(root, session.workspaceFolder, session.configuration)) {
			launched = session;
		}
	});
	try {
		const started = await vscode.debug.startDebugging(folder, target);
		const session = launched ?? activeOnecDebugSession(root);
		return started && session?.name === target.name ? configuredDebugServerUrl(session.configuration) : undefined;
	} finally {
		listener.dispose();
	}
}
