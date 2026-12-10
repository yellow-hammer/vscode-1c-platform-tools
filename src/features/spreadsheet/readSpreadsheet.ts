/**
 * Чтение табличного документа через md-sparrow: и XML макета, и файл `*.mxl`.
 */

import type { MdSparrowRuntime } from '../metadata/mdSparrowBootstrap';
import { runMdSparrowParamsRead } from '../metadata/mdSparrowParams';
import type { MdSparrowRunResult } from '../metadata/mdSparrowRunner';
import type { SpreadsheetDto } from './spreadsheetHtml';

/**
 * Читает лист.
 *
 * @param runtime - Запуск md-sparrow
 * @param filePath - Файл табличного документа
 * @param schemaFlag - Версия схем выгрузки; пустая строка — V2_21
 * @param cwd - Рабочий каталог md-sparrow
 * @returns Промис, который разрешается листом
 * @throws {Error} Если лист не прочитан
 */
export async function readSpreadsheet(
	runtime: MdSparrowRuntime,
	filePath: string,
	schemaFlag: string,
	cwd: string
): Promise<SpreadsheetDto> {
	let result: MdSparrowRunResult;
	try {
		result = await runMdSparrowParamsRead(
			runtime,
			{ op: 'cf-spreadsheet-get', objectXml: filePath, schemaVersion: schemaFlag || 'V2_21' },
			{ cwd }
		);
	} catch (error) {
		throw new Error(`Табличный документ не прочитан. ${error instanceof Error ? error.message : String(error)}`);
	}
	if (result.exitCode !== 0) {
		const detail = (result.stderr.trim() || result.stdout.trim() || `код ${result.exitCode}`).slice(0, 400);
		throw new Error(`Табличный документ не прочитан. ${detail}`);
	}
	try {
		return JSON.parse(result.stdout.trim()) as SpreadsheetDto;
	} catch {
		throw new Error('Табличный документ не прочитан.');
	}
}
