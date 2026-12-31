/**
 * Вкладка табличного документа: лист читает md-sparrow, расширение его показывает.
 */

import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import * as vscode from 'vscode';
import { beginOpenPanel, endOpenPanel, revealOpenPanel, renamedContentTitle, trackOpenContentPanel } from '../editors/openPanels';
import { metadataFileVersion, watchMetadataFile, watchMetadataSupport, type MetadataFileWatch } from '../metadata/metadataFileChanges';
import { ensureMdSparrowRuntime } from '../metadata/mdSparrowBootstrap';
import { runMdSparrowMutation } from '../metadata/mdSparrowMutationQueue';
import { supportReadonlyReason } from '../metadata/mdSparrowParams';
import type { PropertyPaletteViewProvider } from '../properties/propertyPaletteView';
import { cellAt, cellEdit, cellProperties } from './spreadsheetCellProperties';
import { readSpreadsheet } from './readSpreadsheet';
import { renderSpreadsheetHtml, renderSpreadsheetMessageHtml, spreadsheetWebviewDir, type SpreadsheetDto } from './spreadsheetHtml';
import { saveSpreadsheetCell, type CellAddress, type SpreadsheetCellEdit } from './saveSpreadsheetCell';

export interface SpreadsheetPanelInput {
	templateXmlFsPath: string;
	title: string;
	cwd: string;
	schemaFlag: string;
	propertyPalette?: PropertyPaletteViewProvider;
}

/** Открывает макет табличного документа. Повторный щелчок показывает ту же вкладку. */
export async function openSpreadsheetPanel(
	context: vscode.ExtensionContext,
	input: SpreadsheetPanelInput
): Promise<void> {
	const file = input.templateXmlFsPath;
	if (revealOpenPanel('spreadsheet', file)) {
		return;
	}
	if (!beginOpenPanel('spreadsheet', file)) {
		return;
	}
	try {
		const panel = vscode.window.createWebviewPanel(
			'1cSpreadsheet',
			input.title,
			vscode.ViewColumn.Active,
			{ enableScripts: true, retainContextWhenHidden: true }
		);
		await showSpreadsheet(context, panel, input, true);
	} finally {
		endOpenPanel('spreadsheet', file);
	}
}

/**
 * Показывает лист и подключает правку ячеек.
 *
 * @param context - Контекст расширения
 * @param panel - Вкладка листа
 * @param input - Файл макета и параметры чтения
 * @param fromTree - Вкладка из дерева следует за переименованием объекта
 * @returns Промис, который разрешается после загрузки страницы
 */
export async function showSpreadsheet(
	context: vscode.ExtensionContext,
	panel: vscode.WebviewPanel,
	input: SpreadsheetPanelInput,
	fromTree = false
): Promise<void> {
	const dir = spreadsheetWebviewDir(context.extensionUri.fsPath);
	const palette = input.propertyPalette;
	const owner = randomUUID();
	let sheet: SpreadsheetDto | undefined;
	let selection: CellAddress | undefined;
	let closed = false;
	let version: string;
	let readonlyReason: string | undefined;
	let watch: MetadataFileWatch | undefined;
	panel.onDidDispose(() => {
		closed = true;
		palette?.clear(owner);
		watch?.dispose();
	});

	const watchFile = (): void => {
		watch?.dispose();
		watch = watchMetadataFile(input.templateXmlFsPath, version);
		watch.onDidChange(() => void panel.webview.postMessage({ type: 'externalChange' }));
	};
	if (fromTree) {
		trackOpenContentPanel('spreadsheet', input.templateXmlFsPath, panel, (file, name) => {
			input.templateXmlFsPath = file;
			input.title = renamedContentTitle(input.title, name);
			panel.title = input.title;
			if (watch) {
				watchFile();
			}
		});
	}

	const save = async (edit: SpreadsheetCellEdit): Promise<void> => {
		const current = watch;
		if (readonlyReason || !current) {
			throw new Error(readonlyReason || 'Макет недоступен для записи.');
		}
		await runMdSparrowMutation(() => current.run(async () => {
			const failure = await saveSpreadsheetCell(context, input.templateXmlFsPath, edit, input.schemaFlag, version);
			if (failure) {
				throw new Error(failure);
			}
			version = await current.remember();
		}));
	};

	const showSelection = (): void => {
		if (!palette || !sheet || !selection) {
			return;
		}
		const address = selection;
		const source = sheet;
		const state = cellProperties(source, address);
		const editable = !readonlyReason && state.groups.some((group) => group.rows.some((row) => !row.readonly));
		palette.show(owner, state, !editable ? undefined : async (edits) => {
			if (!sheet || (source !== sheet && !isDeepStrictEqual(cellProperties(source, address), cellProperties(sheet, address)))) {
				throw new Error('Ячейка изменилась. Выберите её заново.');
			}
			await save(cellEdit(source, address, edits));
			await panel.webview.postMessage({ type: 'externalChange' });
			return undefined;
		});
	};
	panel.onDidChangeViewState(() => {
		if (!panel.active) {
			palette?.clear(owner);
		} else if (palette?.owner !== owner) {
			showSelection();
		}
	});

	const render = () => {
		if (sheet) {
			const nonce = Math.random().toString(36).slice(2);
			panel.webview.html = renderSpreadsheetHtml(sheet, input.title, nonce, dir, version, readonlyReason);
		}
	};
	if (fromTree) {
		watchMetadataSupport(panel, () => input.templateXmlFsPath, async () => {
			const runtime = await ensureMdSparrowRuntime(context);
			const reason = await supportReadonlyReason(runtime, input.templateXmlFsPath, input.cwd, 'Макет доступен только для просмотра.');
			if (closed || reason === readonlyReason) {
				return;
			}
			readonlyReason = reason;
			render();
			if (palette?.owner === owner) {
				palette.refreshAccess(owner, !reason, showSelection);
			}
		});
	}
	const load = async (): Promise<void> => {
		const file = input.templateXmlFsPath;
		try {
			const runtime = await ensureMdSparrowRuntime(context);
			const nextVersion = await metadataFileVersion(file);
			const [nextSheet, reason] = await Promise.all([
				readSpreadsheet(runtime, file, input.schemaFlag, input.cwd),
				file.toLowerCase().endsWith('.mxl') ? undefined
					: supportReadonlyReason(runtime, file, input.cwd, 'Макет доступен только для просмотра.'),
			]);
			if (closed) {
				return;
			}
			sheet = nextSheet;
			version = nextVersion;
			readonlyReason = reason;
			render();
			watchFile();
			if (palette?.owner === owner && (!palette.hasDraft || readonlyReason)) {
				showSelection();
			}
		} catch (error) {
			if (!closed) {
				sheet = undefined;
				palette?.clear(owner);
				const message = error instanceof Error ? error.message : 'Табличный документ не прочитан.';
				panel.webview.html = renderSpreadsheetMessageHtml(input.title, message, dir, /\.xml$/i.test(file));
			}
		}
	};

	panel.webview.onDidReceiveMessage(async (message: { type?: string } & Partial<SpreadsheetCellEdit>) => {
		if (message.type === 'source' && !sheet && /\.xml$/i.test(input.templateXmlFsPath)) {
			await vscode.commands.executeCommand('vscode.openWith', vscode.Uri.file(input.templateXmlFsPath), 'default');
			return;
		}
		if (message.type === 'reload') {
			await load();
			return;
		}
		const { row, column, text, parameter } = message;
		if (!sheet || typeof row !== 'number' || typeof column !== 'number'
			|| !Number.isInteger(row) || !Number.isInteger(column) || row < 0 || column < 0) {
			return;
		}
		if (message.type === 'select') {
			if (selection?.row !== row || selection.column !== column || palette?.owner !== owner || !palette.hasDraft) {
				selection = { row, column };
				showSelection();
			}
			return;
		}
		const cell = cellAt(sheet, { row, column });
		if (message.type !== 'setText' || readonlyReason || !cell?.editable
			|| typeof text !== 'string' || parameter !== Boolean(cell.parameter)) {
			return;
		}
		try {
			await save({ row, column, text, parameter });
			cell.text = text;
			if (!closed) {
				await panel.webview.postMessage({ type: 'cellSaved', row, column, version });
				if (selection?.row === row && selection.column === column) {
					palette?.updateText(owner, 'text', text);
				}
			}
		} catch (failure) {
			const error = failure instanceof Error ? failure.message : 'Не удалось записать ячейку.';
			if (closed || !await panel.webview.postMessage({ type: 'saveFailed', row, column, error })) {
				void vscode.window.showErrorMessage(error);
			}
		}
	});
	await load();
}
