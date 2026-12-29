/**
 * HTML-страницы webview лежат файлами в `resources/webview`, а не строками в коде.
 * @module webviewTemplate
 */

import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';

const decoder = new TextDecoder('utf-8');

/** Общий скрипт для страниц с внешними ресурсами и собственным CSP. */
export function webviewUiScriptUri(webview: vscode.Webview, extensionUri: vscode.Uri): string {
	return webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'resources', 'webview', 'shared', 'ui.js')).toString();
}

/**
 * Читает страницу из `resources/webview`.
 *
 * @param extensionUri - Корень расширения
 * @param file - Имя файла страницы
 * @returns Разметка страницы
 */
export async function loadWebviewTemplate(extensionUri: vscode.Uri, file: string): Promise<string> {
	const uri = vscode.Uri.joinPath(extensionUri, 'resources', 'webview', file);
	const template = decoder.decode(await vscode.workspace.fs.readFile(uri));
	// Встроенные страницы не требуют расширять CSP и область доступа к файлам.
	if (!/\{\{UI_(STYLES|SCRIPT|NONCE)\}\}/.test(template)) {
		return template;
	}
	const values: Record<string, string> = {};
	if (template.includes('{{UI_NONCE}}')) {
		values.UI_NONCE = randomUUID();
	}
	if (template.includes('{{UI_STYLES}}')) {
		values.UI_STYLES = await loadWebviewTemplate(extensionUri, 'shared/ui.css');
	}
	if (template.includes('{{UI_SCRIPT}}')) {
		values.UI_SCRIPT = await loadWebviewTemplate(extensionUri, 'shared/ui.js');
	}
	return fillWebviewTemplate(template, values);
}

/**
 * Подставляет значения в `{{ИМЯ}}` страницы.
 *
 * @param template - Разметка с местозаполнителями
 * @param values - Значения по именам
 * @returns Готовая разметка
 */
export function fillWebviewTemplate(template: string, values: Readonly<Record<string, string>>): string {
	return template.replace(/\{\{([A-Z0-9_]+)\}\}/g, (placeholder, name: string) => values[name] ?? placeholder);
}
