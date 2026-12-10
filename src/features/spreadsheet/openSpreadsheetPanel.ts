/**
 * Вкладка табличного документа: лист читает md-sparrow, расширение его показывает.
 */

import * as vscode from 'vscode';
import { beginOpenPanel, endOpenPanel, revealOpenPanel, renamedContentTitle, trackOpenContentPanel } from '../editors/openPanels';
import { fileExists } from '../metadata/dcsTargets';
import { ensureMdSparrowRuntime } from '../metadata/mdSparrowBootstrap';
import { runMdSparrowMutation } from '../metadata/mdSparrowMutationQueue';
import { readSpreadsheet } from './readSpreadsheet';
import { renderSpreadsheetHtml, renderSpreadsheetMessageHtml, spreadsheetWebviewDir, type SpreadsheetDto } from './spreadsheetHtml';
import { saveSpreadsheetCell } from './saveSpreadsheetCell';

export interface SpreadsheetPanelInput {
	templateXmlFsPath: string;
	title: string;
	cwd: string;
	schemaFlag: string;
}

/** Открывает макет табличного документа. Повторный щелчок показывает ту же вкладку. */
export async function openSpreadsheetPanel(
	context: vscode.ExtensionContext,
	input: SpreadsheetPanelInput
): Promise<void> {
	if (revealOpenPanel('spreadsheet', input.templateXmlFsPath)) {
		return;
	}
	if (!beginOpenPanel('spreadsheet', input.templateXmlFsPath)) {
		return;
	}
	try {
		const runtime = await ensureMdSparrowRuntime(context);
		let sheet: SpreadsheetDto;
		try {
			sheet = await runMdSparrowMutation(() => readSpreadsheet(runtime, input.templateXmlFsPath, input.schemaFlag, input.cwd));
		} catch (error) {
			void vscode.window.showErrorMessage(error instanceof Error ? error.message : 'Табличный документ не прочитан.');
			return;
		}
		const panel = vscode.window.createWebviewPanel(
			'1cSpreadsheet',
			input.title,
			vscode.ViewColumn.Active,
			{ enableScripts: true, retainContextWhenHidden: true }
		);
		const isOpen = trackOpenContentPanel('spreadsheet', input.templateXmlFsPath, panel, (file, name) => {
			input.templateXmlFsPath = file;
			input.title = renamedContentTitle(input.title, name);
			panel.title = input.title;
		});
		const webviewDir = spreadsheetWebviewDir(context.extensionUri.fsPath);
		panel.webview.html = renderSpreadsheetHtml(sheet, input.title, Math.random().toString(36).slice(2), webviewDir);
		const show = async (): Promise<void> => {
			if (!isOpen()) {
				return;
			}
			const nonce = Math.random().toString(36).slice(2);
			try {
				const next = await readSpreadsheet(runtime, input.templateXmlFsPath, input.schemaFlag, input.cwd);
				if (isOpen()) {
					panel.webview.html = renderSpreadsheetHtml(next, input.title, nonce, webviewDir);
				}
			} catch (error) {
				if (isOpen()) {
					const message = error instanceof Error ? error.message : 'Табличный документ не прочитан.';
					panel.webview.html = renderSpreadsheetMessageHtml(input.title, message, nonce);
				}
			}
		};
		panel.webview.onDidReceiveMessage(async (message: { type?: string; row?: number; column?: number; text?: string; parameter?: boolean }) => {
			const { row, column } = message;
			if (message.type !== 'setText' || row === undefined || column === undefined) {
				return;
			}
			await runMdSparrowMutation(async () => {
				if (!isOpen() && !(await fileExists(input.templateXmlFsPath))) {
					void vscode.window.showErrorMessage('Текст ячейки не записан: файл удалён или перемещён.');
					return;
				}
				const error = await saveSpreadsheetCell(
					context,
					input.templateXmlFsPath,
					{ row, column, text: message.text ?? '', parameter: message.parameter === true },
					input.schemaFlag
				);
				if (error) {
					void vscode.window.showErrorMessage(error);
				}
				await show();
			});
		});
	} finally {
		endOpenPanel('spreadsheet', input.templateXmlFsPath);
	}
}
