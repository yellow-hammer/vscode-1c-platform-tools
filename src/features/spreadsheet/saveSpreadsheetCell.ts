/**
 * Запись ячейки через md-sparrow: и XML макета, и файл `*.mxl`.
 */

import * as path from 'node:path';
import * as vscode from 'vscode';
import { ensureMdSparrowRuntime } from '../metadata/mdSparrowBootstrap';
import { templateWriteConflict } from '../metadata/metadataFileChanges';
import { runMdSparrowParamsMutation } from '../metadata/mdSparrowParams';

export interface CellAddress {
	row: number;
	column: number;
}

export interface SpreadsheetCellEdit extends CellAddress {
	text?: string;
	parameter?: boolean;
	format?: Record<string, string | number | boolean>;
}

/** Пишет содержимое и оформление ячейки. При отказе возвращает текст ошибки. */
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
			payloadJson: JSON.stringify(edit),
		},
		{ cwd: path.dirname(filePath) }
	);
	if (result.exitCode !== 0) {
		return (result.stderr.trim() || result.stdout.trim() || 'Ячейка не записана.').slice(0, 400);
	}
	return undefined;
}
