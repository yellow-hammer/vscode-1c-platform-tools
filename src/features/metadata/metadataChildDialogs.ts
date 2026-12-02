import * as vscode from 'vscode';

/**
 * Запрашивает имя нового или переименованного узла состава.
 *
 * @param title Заголовок диалога
 * @param value Текущее имя при переименовании
 * @returns Промис, который разрешается введённым именем или undefined при отмене
 */
export async function askChildName(title: string, value?: string): Promise<string | undefined> {
	const name = await vscode.window.showInputBox({
		title,
		value,
		placeHolder: 'Имя',
		validateInput: (input) => (!input.trim() ? 'Введите имя.' : null),
	});
	const trimmed = name?.trim();
	return trimmed && trimmed !== value ? trimmed : undefined;
}

/**
 * Просит подтвердить удаление узла состава.
 *
 * @param name Имя узла
 * @param withFiles Узлу принадлежат отдельные файлы
 * @returns Промис, который разрешается true при подтверждении
 */
export async function confirmChildDelete(name: string, withFiles = false): Promise<boolean> {
	return (await vscode.window.showWarningMessage(
		`Удалить «${name}»${withFiles ? ' вместе с файлами' : ''}?`,
		{ modal: true },
		'Удалить'
	)) === 'Удалить';
}

/**
 * Запрашивает параметры нового макета СКД.
 *
 * @param askMakeMain Владелец позволяет назначить макет основной схемой
 * @returns Промис, который разрешается параметрами или undefined при отмене
 */
export async function askDcsTemplate(askMakeMain: boolean): Promise<{ name: string; makeMain?: boolean } | undefined> {
	const name = await askChildName('Новая схема компоновки данных');
	if (!name || !askMakeMain) {
		return name ? { name } : undefined;
	}
	const pick = await vscode.window.showQuickPick(
		[
			{ label: 'Да', description: 'Заполнить свойство «Основная схема компоновки данных»', main: true },
			{ label: 'Нет', main: false },
		],
		{ placeHolder: 'Назначить макет основной схемой компоновки данных отчёта?' }
	);
	return pick ? { name, makeMain: pick.main } : undefined;
}
