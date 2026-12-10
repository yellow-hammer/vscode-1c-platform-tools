/**
 * Запись текста ячейки через md-sparrow: и XML макета, и файл `*.mxl`.
 */

import * as path from 'node:path';
import * as vscode from 'vscode';
import { ensureMdSparrowRuntime } from '../metadata/mdSparrowBootstrap';
import { runMdSparrowParamsMutation } from '../metadata/mdSparrowParams';

export interface SpreadsheetCellEdit {
	row: number;
	column: number;
	text: string;
	parameter: boolean;
}

/**
 * Пишет текст ячейки.
 *
 * @param context - Контекст расширения
 * @param filePath - Файл табличного документа
 * @param edit - Ячейка и её новый текст
 * @param schemaFlag - Версия схем выгрузки; пустая строка — V2_21
 * @returns Промис, который разрешается текстом отказа; undefined, если текст записан
 */
export async function saveSpreadsheetCell(
	context: vscode.ExtensionContext,
	filePath: string,
	edit: SpreadsheetCellEdit,
	schemaFlag: string
): Promise<string | undefined> {
	try {
		const runtime = await ensureMdSparrowRuntime(context);
		const result = await runMdSparrowParamsMutation(
			runtime,
			{
				op: 'cf-spreadsheet-set-cell',
				objectXml: filePath,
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
	} catch (error) {
		return `Текст ячейки не записан. ${error instanceof Error ? error.message : String(error)}`;
	}
}
