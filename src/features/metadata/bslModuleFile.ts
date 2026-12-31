/**
 * Файл модуля `.bsl` рядом с объектом метаданных.
 *
 * @module bslModuleFile
 */

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { findHandlerLine } from '../../shared/bslDeclaration';

/**
 * Переходит к объявлению в текущем тексте модуля с учётом несохранённых правок.
 * @param file Путь к модулю
 * @param method Имя процедуры или функции
 * @returns Промис, который разрешается после перехода или сообщения об отсутствии метода
 */
export async function openBslMethod(file: string, method: string): Promise<void> {
	const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
	const line = findHandlerLine(doc.getText(), method);
	if (line < 0) {
		void vscode.window.showErrorMessage(`Метод «${method}» не найден.`);
		return;
	}
	await vscode.window.showTextDocument(doc, { preview: false, selection: new vscode.Range(line, 0, line, 0) });
}

/** UTF-8 BOM: конфигуратор пишет модули с ним. */
const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);

/** Что стало с файлом модуля. */
export type ModuleFileState =
	/** Файл был на месте. */
	| 'exists'
	/** Файла не было, создан пустой. */
	| 'created'
	/** Текстового модуля не бывает: рядом лежит двоичный. */
	| 'binary';

/**
 * Гарантирует существование файла модуля: если файла нет, создаёт пустой вместе с каталогом.
 *
 * Пустой модуль поверх двоичного не создаётся: у защищённого паролем модуля
 * исходный код лежит в `.bin`, и текстовый файл рядом сделал бы обратную
 * загрузку неоднозначной.
 *
 * @param modulePath Полный путь к `.bsl`.
 */
export async function ensureBslModuleFile(modulePath: string): Promise<ModuleFileState> {
	if (await exists(modulePath)) {
		return 'exists';
	}
	const binary = path.join(path.dirname(modulePath), `${path.basename(modulePath, '.bsl')}.bin`);
	if (await exists(binary)) {
		return 'binary';
	}
	await fs.mkdir(path.dirname(modulePath), { recursive: true });
	try {
		await fs.writeFile(modulePath, UTF8_BOM, { flag: 'wx' });
		return 'created';
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
			return 'exists';
		}
		throw error;
	}
}

async function exists(file: string): Promise<boolean> {
	try {
		await fs.access(file);
		return true;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
			return false;
		}
		throw error;
	}
}
