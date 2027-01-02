/**
 * Регистрация БСП для внешней обработки и внешнего отчёта.
 *
 * Генерирует в объектном модуле функцию `СведенияОВнешнейОбработке` по канону
 * подсистемы «Дополнительные отчёты и обработки» и, для обработки, каркас
 * `ВыполнитьКоманду`. Блок самодостаточен: свой `#Если Сервер` и свои области,
 * поэтому дописывается и в непустой модуль.
 *
 * @module bspRegistration
 */

import * as path from 'node:path';
import * as vscode from 'vscode';
import type { CommandExecutionOptions, StructuredCommandResult } from '../../shared/commandExecutionTypes';
import { moduleFileOf } from '../../shared/objectPaths';
import { directoryKey, externalEntry, resolveProjectLayout } from '../../shared/projectLayout';
import { isPunct, lowerName, tokenize } from '../../shared/oneScriptLexer';

/** Параметры генерации: у отчёта и обработки различаются вид и тип команды. */
interface BspRegistrationInput {
	readonly report: boolean;
	readonly presentation: string;
	readonly commandId: string;
}

const REGISTRATION_NAME = 'СведенияОВнешнейОбработке';
const REGISTRATION_NAME_LOWER = REGISTRATION_NAME.toLowerCase();

function registrationOffset(source: string): number | undefined {
	const tokens = tokenize(source);
	return tokens.find((token, index) => {
		const keyword = lowerName(token);
		return (keyword === 'функция' || keyword === 'function')
			&& lowerName(tokens[index + 1]) === REGISTRATION_NAME_LOWER
			&& isPunct(tokens[index + 2], '(');
	})?.start;
}

async function showRegistration(
	document: vscode.TextDocument,
	offset = registrationOffset(document.getText()) ?? 0
): Promise<void> {
	const position = document.positionAt(offset);
	await vscode.window.showTextDocument(document, { preview: false, selection: new vscode.Range(position, position) });
}

/**
 * Находит обработку или отчёт в проекте вызова, независимо от выделения в дереве.
 *
 * @param root - Корень проекта
 * @param opts - Путь к описанию объекта и представление команды
 * @returns Промис, который разрешается результатом записи модуля
 */
export async function registerBspForAgent(
	root: string | undefined,
	opts: CommandExecutionOptions
): Promise<StructuredCommandResult> {
	const failure = (stderr: string) => ({ success: false, exitCode: 1, stdout: '', stderr });
	if (!root || !opts.objectPath?.trim()) {
		return failure('Укажите в objectPath путь к файлу .xml или .mdo внешней обработки или отчёта в проекте.');
	}
	const target = directoryKey(path.resolve(root, opts.objectPath.trim()));
	const layout = await resolveProjectLayout(root);
	const objects = [...layout.processors, ...layout.reports, ...layout.testProcessors];
	const object = objects.find((entry) => directoryKey(externalEntry(entry)) === target);
	if (!object) {
		return failure('В проекте не найдена внешняя обработка или отчёт с указанным файлом описания.');
	}
	const presentation = opts.presentation?.trim() ?? object.file;
	if (!presentation || /[\r\n]/.test(presentation)) {
		return failure('Укажите представление команды БСП в одну строку.');
	}
	const artifact = moduleFileOf(externalEntry(object), 'object');
	try {
		const added = await addBspRegistration(vscode.Uri.file(artifact), object.kind === 'report', presentation, false);
		const stdout = added ? 'Регистрация БСП добавлена.' : 'Регистрация БСП уже есть.';
		return { success: true, exitCode: 0, stdout, stderr: '', artifact, data: { added } };
	} catch (error) {
		return failure((error as Error).message);
	}
}

/**
 * Добавляет регистрацию или открывает её объявление, если оно уже есть.
 * @param moduleUri - Объектный модуль
 * @param report - Внешний отчёт
 * @param name - Предлагаемое или переданное агентом представление
 * @param interactive - Запросить представление и открыть регистрацию в редакторе
 * @returns Промис, который разрешается признаком записи нового блока на диск
 */
export async function addBspRegistration(moduleUri: vscode.Uri, report: boolean, name: string, interactive = true): Promise<boolean> {
	const exists = await vscode.workspace.fs.stat(moduleUri).then(() => true, (error: unknown) => {
		if (error instanceof vscode.FileSystemError && error.code === 'FileNotFound') {
			return false;
		}
		throw error;
	});
	const document = exists ? await vscode.workspace.openTextDocument(moduleUri) : undefined;
	if (!interactive && document?.isDirty) {
		throw new Error('В модуле объекта есть несохранённые изменения. Сохраните или отмените их перед регистрацией БСП.');
	}
	const existingOffset = document && registrationOffset(document.getText());
	if (document && existingOffset !== undefined) {
		if (interactive) {
			await showRegistration(document, existingOffset);
		}
		return false;
	}

	const presentation = interactive ? await vscode.window.showInputBox({
		title: 'Представление команды',
		value: name,
		validateInput: (value) => (!value.trim() ? 'Введите представление.' : null),
	}) : name;
	if (!presentation) {
		return false;
	}
	const block = buildBspRegistration({
		report,
		// Апостроф закрыл бы строку внутри НСтр, а кавычка в литерале удваивается
		presentation: presentation.trim().replaceAll(/['"]/g, '""'),
		commandId: report ? 'ОткрытьФорму' : 'ВыполнитьОбработку',
	});

	if (!document) {
		await vscode.workspace.fs.createDirectory(vscode.Uri.file(path.dirname(moduleUri.fsPath)));
		await vscode.workspace.fs.writeFile(moduleUri, new TextEncoder().encode('\uFEFF' + block));
		if (interactive) {
			await showRegistration(await vscode.workspace.openTextDocument(moduleUri));
		}
		return true;
	}

	const source = document.getText();
	const addedOffset = interactive ? registrationOffset(source) : undefined;
	if (addedOffset !== undefined) {
		await showRegistration(document, addedOffset);
		return false;
	}
	const eol = document.eol === vscode.EndOfLine.LF ? '\n' : '\r\n';
	const separator = source ? (source.endsWith('\n') ? eol : eol + eol) : '';
	const edit = new vscode.WorkspaceEdit();
	edit.insert(moduleUri, document.positionAt(source.length), separator + block.replaceAll('\r\n', eol));
	const wasClean = !document.isDirty;
	if (!await vscode.workspace.applyEdit(edit)) {
		throw new Error('Не удалось добавить регистрацию БСП в объектный модуль.');
	}
	const saved = wasClean && await document.save();
	if (interactive) {
		await showRegistration(document);
	} else if (!saved) {
		throw new Error('Не удалось сохранить модуль объекта с регистрацией БСП.');
	}
	return saved;
}

function buildBspRegistration(input: BspRegistrationInput): string {
	const kind = input.report
		? 'ДополнительныеОтчетыИОбработкиКлиентСервер.ВидОбработкиДополнительныйОтчет()'
		: 'ДополнительныеОтчетыИОбработкиКлиентСервер.ВидОбработкиДополнительнаяОбработка()';
	const use = input.report
		? 'ДополнительныеОтчетыИОбработкиКлиентСервер.ТипКомандыОткрытиеФормы()'
		: 'ДополнительныеОтчетыИОбработкиКлиентСервер.ТипКомандыВызовСерверногоМетода()';
	const lines = [
		'#Если Сервер Или ТолстыйКлиентОбычноеПриложение Или ВнешнееСоединение Тогда',
		'',
		'#Область ПрограммныйИнтерфейс',
		'',
		`// Возвращает сведения о внешн${input.report ? 'ем отчёте' : 'ей обработке'}.`,
		'//',
		'// Возвращаемое значение:',
		'//   Структура - Подробнее см. ДополнительныеОтчетыИОбработки.СведенияОВнешнейОбработке().',
		'//',
		`Функция ${REGISTRATION_NAME}() Экспорт`,
		'\tПараметрыРегистрации = ДополнительныеОтчетыИОбработки.СведенияОВнешнейОбработке();',
		`\tПараметрыРегистрации.Вид = ${kind};`,
		'\tПараметрыРегистрации.Версия = "1.0";',
		'\tПараметрыРегистрации.Информация = НСтр("ru = \'\'");',
		'',
		'\tКоманда = ПараметрыРегистрации.Команды.Добавить();',
		`\tКоманда.Представление = НСтр("ru = '${input.presentation}'");`,
		`\tКоманда.Идентификатор = "${input.commandId}";`,
		`\tКоманда.Использование = ${use};`,
		'\tКоманда.ПоказыватьОповещение = Ложь;',
		'',
		'\tВозврат ПараметрыРегистрации;',
		'КонецФункции',
		'',
		'#КонецОбласти',
	];
	if (!input.report) {
		lines.push(
			'',
			'#Область ОбработчикиСобытий',
			'',
			'// Выполняет команду обработки.',
			'//',
			'// Параметры:',
			'//   ИдентификаторКоманды - Строка - идентификатор из СведенияОВнешнейОбработке().',
			'//   ПараметрыВыполнения - Структура - контекст выполнения команды.',
			'//',
			'Процедура ВыполнитьКоманду(ИдентификаторКоманды, ПараметрыВыполнения) Экспорт',
			`\tЕсли ИдентификаторКоманды = "${input.commandId}" Тогда`,
			'\t\t// Код команды.',
			'\tКонецЕсли;',
			'КонецПроцедуры',
			'',
			'#КонецОбласти'
		);
	}
	lines.push('', '#КонецЕсли', '');
	return lines.join('\r\n');
}
