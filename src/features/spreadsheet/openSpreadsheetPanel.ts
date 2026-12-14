/**
 * Вкладка табличного документа: лист читает md-sparrow, расширение его показывает.
 */

import * as vscode from 'vscode';
import { beginOpenPanel, endOpenPanel, revealOpenPanel, renamedContentTitle, trackOpenContentPanel } from '../editors/openPanels';
import { metadataFileVersion } from '../metadata/metadataFileChanges';
import { ensureMdSparrowRuntime } from '../metadata/mdSparrowBootstrap';
import { runMdSparrowParamsRead } from '../metadata/mdSparrowParams';
import { renderSpreadsheetHtml, spreadsheetWebviewDir, type SpreadsheetDto } from './spreadsheetHtml';
import { registerSpreadsheetEdits, saveSpreadsheetCell } from './saveSpreadsheetCell';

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
		let version = await metadataFileVersion(input.templateXmlFsPath);
		const result = await runMdSparrowParamsRead(
			runtime,
			{ op: 'cf-spreadsheet-get', objectXml: input.templateXmlFsPath, schemaVersion: input.schemaFlag || 'V2_21' },
			{ cwd: input.cwd }
		);
		if (result.exitCode !== 0) {
			const detail = (result.stderr.trim() || result.stdout.trim() || `код ${result.exitCode}`).slice(0, 400);
			void vscode.window.showErrorMessage(`Табличный документ не прочитан. ${detail}`);
			return;
		}
		let sheet: SpreadsheetDto;
		try {
			sheet = JSON.parse(result.stdout.trim()) as SpreadsheetDto;
		} catch {
			void vscode.window.showErrorMessage('Табличный документ не прочитан.');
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
		const show = (next: SpreadsheetDto): void => {
			const nonce = Math.random().toString(36).slice(2);
			panel.webview.html = renderSpreadsheetHtml(next, input.title, nonce, spreadsheetWebviewDir(context.extensionUri.fsPath), version);
		};
		show(sheet);
		registerSpreadsheetEdits(panel, isOpen, async (edit) => {
			const file = input.templateXmlFsPath;
			const error = await saveSpreadsheetCell(context, file, edit, input.schemaFlag, version);
			if (error || !isOpen()) {
				return error;
			}
			const nextVersion = await metadataFileVersion(file);
			const refreshed = await runMdSparrowParamsRead(
				runtime,
				{ op: 'cf-spreadsheet-get', objectXml: file, schemaVersion: input.schemaFlag || 'V2_21' },
				{ cwd: input.cwd }
			);
			if (refreshed.exitCode !== 0) {
				return 'Ячейка записана. Откройте макет заново.';
			}
			if (isOpen()) {
				const next = JSON.parse(refreshed.stdout.trim()) as SpreadsheetDto;
				version = nextVersion;
				show(next);
			}
			return undefined;
		});
	} finally {
		endOpenPanel('spreadsheet', input.templateXmlFsPath);
	}
}
