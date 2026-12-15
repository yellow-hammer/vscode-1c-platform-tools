/**
 * Просмотр файла табличного документа по двойному щелчку, как у файлов конфигурации.
 *
 * Лист читает md-sparrow: и XML макета, и двоичный `*.mxl`.
 */

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { mdSparrowSchemaFlagFromConfigurationXml } from '../metadata/mdSparrowSchemaVersion';
import type { PropertyPaletteViewProvider } from '../properties/propertyPaletteView';
import { showSpreadsheet } from './openSpreadsheetPanel';

export const SPREADSHEET_VIEW_TYPE = '1c-platform-tools.spreadsheet';

/** Версия схем, если у файла рядом нет выгрузки: модель табличного документа от версии не зависит. */
const FALLBACK_SCHEMA = 'V2_21';

export class SpreadsheetEditorProvider implements vscode.CustomReadonlyEditorProvider {
	private constructor(
		private readonly context: vscode.ExtensionContext,
		private readonly propertyPalette: PropertyPaletteViewProvider
	) {}

	static register(context: vscode.ExtensionContext, propertyPalette: PropertyPaletteViewProvider): vscode.Disposable {
		return vscode.window.registerCustomEditorProvider(
			SPREADSHEET_VIEW_TYPE,
			new SpreadsheetEditorProvider(context, propertyPalette),
			{ webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: true }
		);
	}

	openCustomDocument(uri: vscode.Uri): vscode.CustomDocument {
		return { uri, dispose: () => undefined };
	}

	async resolveCustomEditor(document: vscode.CustomDocument, webviewPanel: vscode.WebviewPanel): Promise<void> {
		const file = document.uri.fsPath;
		webviewPanel.webview.options = { enableScripts: true };
		await showSpreadsheet(this.context, webviewPanel, {
			templateXmlFsPath: file,
			propertyPalette: this.propertyPalette,
			title: path.basename(file),
			cwd: path.dirname(file),
			schemaFlag: await schemaNear(file),
		});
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
