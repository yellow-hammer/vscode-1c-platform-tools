/**
 * Запись текста ячейки через md-sparrow: и XML макета, и файл `*.mxl`.
 */

import * as path from 'node:path';
import * as vscode from 'vscode';
import { ensureMdSparrowRuntime } from '../metadata/mdSparrowBootstrap';
import { templateWriteConflict } from '../metadata/metadataFileChanges';
import { runMdSparrowMutation } from '../metadata/mdSparrowMutationQueue';
import { runMdSparrowParamsMutation } from '../metadata/mdSparrowParams';

export interface SpreadsheetCellEdit {
	row: number;
	column: number;
	text: string;
	parameter: boolean;
}

/** Пишет текст ячейки. При отказе возвращает текст ошибки. */
export async function saveSpreadsheetCell(
	context: vscode.ExtensionContext,
	filePath: string,
	edit: SpreadsheetCellEdit,
	schemaFlag: string,
	version: string
): Promise<string | undefined> {
	const runtime = await ensureMdSparrowRuntime(context);
	const conflict = await templateWriteConflict(filePath, version);
	if (conflict) {
		return conflict;
	}
	const result = await runMdSparrowParamsMutation(
		runtime,
		{
			op: 'cf-spreadsheet-set-cell',
			objectXml: filePath,
			expectedSha256: version,
			schemaVersion: schemaFlag || 'V2_21',
			payloadJson: JSON.stringify({
				row: edit.row,
				column: edit.column,
				text: edit.text,
				parameter: edit.parameter,
			}),
		},
		{ cwd: path.dirname(filePath) }
	);
	if (result.exitCode !== 0) {
		return (result.stderr.trim() || result.stdout.trim() || 'Текст ячейки не записан.').slice(0, 400);
	}
	return undefined;
}

/** Сохраняет правки вкладки по очереди. При отказе редактор оставляет текст в ячейке. */
export function registerSpreadsheetEdits(
	panel: vscode.WebviewPanel,
	isOpen: () => boolean,
	apply: (edit: SpreadsheetCellEdit) => Promise<string | undefined>
): void {
	panel.webview.onDidReceiveMessage(async (message: { type?: string } & Partial<SpreadsheetCellEdit>) => {
		const { row, column, text, parameter } = message;
		if (message.type !== 'setText' || row === undefined || column === undefined || typeof text !== 'string') {
			return;
		}
		let error: string | undefined;
		try {
			error = await runMdSparrowMutation(() => apply({ row, column, text, parameter: parameter === true }));
		} catch (failure) {
			error = failure instanceof Error ? failure.message : 'Не удалось записать ячейку.';
		}
		if (error && (!isOpen() || !await panel.webview.postMessage({ type: 'saveFailed', error }))) {
			void vscode.window.showErrorMessage(error);
		}
	});
}
