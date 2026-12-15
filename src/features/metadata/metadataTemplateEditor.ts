import * as vscode from 'vscode';
import type { PropertyPaletteViewProvider } from '../properties/propertyPaletteView';
import { openSpreadsheetPanel } from '../spreadsheet/openSpreadsheetPanel';
import { findTemplateContent } from '../spreadsheet/templateContent';
import { openDcsEditorPanel } from './dcsEditorPanel';
import { ensureMdSparrowRuntime } from './mdSparrowBootstrap';
import { mdSparrowFileReader } from './mdSparrowFileInfo';
import { runMdSparrowMutation } from './mdSparrowMutationQueue';

/**
 * Открывает содержимое макета в редакторе его вида.
 *
 * @param context Контекст расширения
 * @param target Путь владельца или описания, имя и параметры открытия макета
 * @returns Промис, который разрешается после открытия редактора или сообщения пользователю
 */
export async function openMetadataTemplate(context: vscode.ExtensionContext, target: {
	objectXml: string;
	name?: string;
	title: string;
	cwd: string;
	schema: () => Promise<string | undefined>;
	requireDcs?: boolean;
	propertyPalette?: PropertyPaletteViewProvider;
}): Promise<void> {
	const content = await findTemplateContent(target.objectXml, target.name);
	if (!content) {
		void vscode.window.showInformationMessage('Файл макета не найден.');
		return;
	}
	const runtime = await ensureMdSparrowRuntime(context);
	const kind = await mdSparrowFileReader(runtime).templateKind(content);
	if (target.requireDcs && kind !== 'dcs') {
		void vscode.window.showInformationMessage('Макет не является схемой компоновки данных.');
		return;
	}
	if (kind === 'binary') {
		void vscode.window.showInformationMessage('Двоичный макет открывается средствами платформы.');
		return;
	}
	if (kind === 'text') {
		const document = await vscode.workspace.openTextDocument(vscode.Uri.file(content));
		await vscode.window.showTextDocument(document, { preview: false });
		return;
	}
	const schema = await target.schema();
	if (schema === undefined) {
		return;
	}
	const params = { templateXmlFsPath: content, title: target.title, cwd: target.cwd, schemaFlag: schema };
	if (kind === 'dcs') {
		await openDcsEditorPanel(context, { ...params, enqueueMutation: runMdSparrowMutation });
	} else {
		await openSpreadsheetPanel(context, { ...params, propertyPalette: target.propertyPalette });
	}
}
