/**
 * Просмотр файла табличного документа по двойному щелчку, как у файлов конфигурации.
 *
 * Лист читает md-sparrow: и XML макета, и двоичный `*.mxl`.
 */

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { fileExists } from '../metadata/dcsTargets';
import { ensureMdSparrowRuntime } from '../metadata/mdSparrowBootstrap';
import { runMdSparrowMutation } from '../metadata/mdSparrowMutationQueue';
import { mdSparrowSchemaFlagFromConfigurationXml } from '../metadata/mdSparrowSchemaVersion';
import { readSpreadsheet } from './readSpreadsheet';
import { renderSpreadsheetHtml, renderSpreadsheetMessageHtml, spreadsheetWebviewDir } from './spreadsheetHtml';
import { saveSpreadsheetCell } from './saveSpreadsheetCell';

export const SPREADSHEET_VIEW_TYPE = '1c-platform-tools.spreadsheet';

/** Версия схем, если у файла рядом нет выгрузки: модель табличного документа от версии не зависит. */
const FALLBACK_SCHEMA = 'V2_21';

export class SpreadsheetEditorProvider implements vscode.CustomReadonlyEditorProvider {
	private constructor(private readonly context: vscode.ExtensionContext) {}

	static register(context: vscode.ExtensionContext): vscode.Disposable {
		return vscode.window.registerCustomEditorProvider(
			SPREADSHEET_VIEW_TYPE,
			new SpreadsheetEditorProvider(context),
			{ supportsMultipleEditorsPerDocument: true }
		);
	}

	openCustomDocument(uri: vscode.Uri): vscode.CustomDocument {
		return { uri, dispose: () => undefined };
	}

	async resolveCustomEditor(document: vscode.CustomDocument, webviewPanel: vscode.WebviewPanel): Promise<void> {
		const webview = webviewPanel.webview;
		webview.options = { enableScripts: true };
		const title = path.basename(document.uri.fsPath);
		const filePath = document.uri.fsPath;
		let open = true;
		webviewPanel.onDidDispose(() => {
			open = false;
		});
		const show = async (): Promise<void> => {
			if (!open) {
				return;
			}
			const nonce = Math.random().toString(36).slice(2);
			try {
				const runtime = await ensureMdSparrowRuntime(this.context);
				const sheet = await readSpreadsheet(runtime, filePath, await schemaNear(filePath), path.dirname(filePath));
				if (open) {
					webview.html = renderSpreadsheetHtml(sheet, title, nonce, spreadsheetWebviewDir(this.context.extensionUri.fsPath));
				}
			} catch (error) {
				if (open) {
					const message = error instanceof Error ? error.message : 'Табличный документ не прочитан.';
					webview.html = renderSpreadsheetMessageHtml(title, message, nonce);
				}
			}
		};
		webview.onDidReceiveMessage(async (message: { type?: string; row?: number; column?: number; text?: string; parameter?: boolean }) => {
			const { row, column } = message;
			if (message.type !== 'setText' || row === undefined || column === undefined) {
				return;
			}
			await runMdSparrowMutation(async () => {
				if (!open && !(await fileExists(filePath))) {
					void vscode.window.showErrorMessage('Текст ячейки не записан: файл удалён или перемещён.');
					return;
				}
				const error = await saveSpreadsheetCell(
					this.context,
					filePath,
					{ row, column, text: message.text ?? '', parameter: message.parameter === true },
					await schemaNear(filePath)
				);
				if (error) {
					void vscode.window.showErrorMessage(error);
				}
				await show();
			});
		});
		await runMdSparrowMutation(show);
	}
}

async function schemaNear(filePath: string): Promise<string> {
	let dir = path.dirname(filePath);
	for (let level = 0; level < 8; level += 1) {
		for (const name of ['Configuration.xml', 'Configuration.mdo']) {
			const candidate = path.join(dir, name);
			try {
				await fs.access(candidate);
				const flag = await mdSparrowSchemaFlagFromConfigurationXml(candidate);
				if (flag) {
					return flag;
				}
			} catch {
				// выше по дереву
			}
		}
		const parent = path.dirname(dir);
		if (parent === dir) {
			break;
		}
		dir = parent;
	}
	return FALLBACK_SCHEMA;
}
