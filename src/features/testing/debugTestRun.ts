/**
 * Запуск отладки 1С перед прогоном из панели тестирования.
 */

import * as vscode from 'vscode';
import { DEBUG_TYPE } from '../debug/debugConstants';
import { getOnecConfigurations } from '../debug/debugConfigurations';
import { resolveDebugServerUrl } from '../debug/debugServerEndpoint';

const LAUNCH_NAME = 'Отладка 1С (запуск)';

/**
 * Адрес уже идущей отладки 1С или только что запущенной конфигурации.
 *
 * @param root - Корень проекта прогона
 * @returns Адрес сервера отладки; undefined, если сессия не запустилась или порт не найден
 */
export async function ensureOnecDebugSession(root: string): Promise<string | undefined> {
	const current = vscode.debug.activeDebugSession;
	if (current?.type === DEBUG_TYPE) {
		return waitForDebugServerUrl(current);
	}
	const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(root));
	const named = getOnecConfigurations(folder).find((config) => config.request !== 'attach');
	const target: string | vscode.DebugConfiguration = named?.name ?? {
		type: DEBUG_TYPE,
		request: 'launch',
		name: LAUNCH_NAME,
	};
	const started = await vscode.debug.startDebugging(folder, target);
	const session = vscode.debug.activeDebugSession;
	if (!started || session?.type !== DEBUG_TYPE) {
		return undefined;
	}
	return waitForDebugServerUrl(session);
}

/**
 * Ждёт, пока сервер отладки начнёт слушать порт.
 *
 * @param session - Сессия отладки 1С
 */
async function waitForDebugServerUrl(session: vscode.DebugSession): Promise<string | undefined> {
	for (let attempt = 0; attempt < 10; attempt++) {
		const url = await resolveDebugServerUrl(session.configuration);
		if (url) {
			return url;
		}
		await new Promise((resolve) => setTimeout(resolve, 500));
	}
	return undefined;
}
